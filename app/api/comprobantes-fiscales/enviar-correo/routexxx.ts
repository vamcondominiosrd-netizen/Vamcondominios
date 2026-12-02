import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { facturaPdf } from '@/app/lib/comprobantes-fiscales/pdf';
export const runtime='nodejs';
export async function POST(req:NextRequest){
 const fail=(mensaje:string,status=400)=>NextResponse.json({ok:false,mensaje},{status});
 try {
 const url=process.env.NEXT_PUBLIC_SUPABASE_URL, anon=process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, key=process.env.SUPABASE_SERVICE_ROLE_KEY, resend=process.env.RESEND_API_KEY, from=process.env.VAM_EMAIL_FROM;
 if(!url||!anon||!key||!resend||!from)return fail('Configuración de servidor incompleta',500);
 const token=req.headers.get('authorization')?.match(/^Bearer (.+)$/)?.[1]; if(!token)return fail('Sesión requerida',401);
 const b=await req.json(); const c=Number(b.condominio_id),u=Number(b.unidad_id),p=String(b.periodo||'');
 if(!Number.isSafeInteger(c)||c<=0||!Number.isSafeInteger(u)||u<=0||!/^\d{4}-(0[1-9]|1[0-2])$/.test(p))return fail('Parámetros inválidos');
 const auth=createClient(url,anon,{global:{headers:{Authorization:`Bearer ${token}`}},auth:{persistSession:false}});
 const perm=await auth.rpc('vam_cf_verificar_permiso',{p_condominio_id:c,p_emitir:true}); if(perm.error||perm.data!==true)return fail('Sin permiso fiscal',403);
 const doc=await auth.rpc('vam_cf_documento_por_unidad_periodo',{p_condominio_id:c,p_unidad_id:u,p_periodo:p}); const d=doc.data;
 if (doc.error) {
  console.error('VAM CF RPC:', doc.error.code, doc.error.message);
  return fail(`Error consultando comprobante: ${doc.error.code || 'RPC'}`, 500);
 }
 if (!d) return fail(`Comprobante no encontrado: ${c}/${u}/${p}`, 404);
 if (d.estado !== 'EMITIDO') {
  console.error('VAM CF estado inesperado:', typeof d, Array.isArray(d), d.estado);
  return fail(`Estado fiscal inesperado: ${typeof d.estado === 'string' ? d.estado : 'no disponible'}`);
 }
 if (!d.ncf) return fail('El documento recuperado no contiene NCF');
 const s=createClient(url,key,{auth:{persistSession:false}});
 const co=await s.from('condominios').select('empresa_id').eq('id',c).single();
 const owners=await s.from('propietarios_apartamentos').select('id,no_apartamento,nombre_propietario,cedula,correo,auth_user_id').eq('condominio_id',c);
 const norm=(v:unknown)=>String(v??'').trim().toUpperCase().replace(/\s+/g,'');
 const matches=(owners.data||[]).filter(x=>norm(x.no_apartamento)===norm(d.codigo_apartamento)&&norm(x.nombre_propietario)===norm(d.propietario)&&(!d.documento_propietario||norm(x.cedula)===norm(d.documento_propietario)));
 if(co.error||!co.data?.empresa_id||owners.error||matches.length!==1)return fail('Empresa o propietario no identificado de forma inequívoca');
 const o=matches[0],dest=String(o.correo||'').trim(); if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(dest))return fail('Correo registrado inválido');
 
 
 const prev=await s.from('comunicaciones_envios').select('id,estado,enviado_at,destino').eq('condominio_id',c).eq('unidad_id',u).eq('periodo',p).contains('payload',{documento_fiscal_id:d.id}).in('estado',['ENVIANDO','ENVIADO','ENTREGADO','LEIDO']);
 if(prev.error)return fail('No se pudo verificar historial',500);
 if(b.confirmar!==true)return NextResponse.json({ok:true,destino:dest,ncf:d.ncf,historial:prev.data});
 if(b.destino_confirmado!==dest)return fail('El destinatario cambió; vuelva a confirmar');
 if(prev.data?.length)return fail('Ya existe un envío registrado o en proceso',409);
 const pdf=facturaPdf(d),filename=`Factura_${d.codigo_apartamento}_${p}.pdf`,titulo=`Factura ${d.ncf} - ${p}`,mensaje=`Adjuntamos su factura de mantenimiento ${p} y gas ${d.periodo_gas}. Gracias por su colaboración. VAM Administración de Condominios.`;
 const base={empresa_id:co.data.empresa_id,condominio_id:c,propietario_id:o.id,unidad_id:u,periodo:p};
 const comm=await s.from('comunicaciones_propietarios').insert({...base,user_id:o.auth_user_id,tipo:'FACTURA_FISCAL',titulo,mensaje,monto:d.total_factura,estado:'ENVIADA'}).select('id').single();
 if(comm.error||!comm.data)return fail('No se pudo registrar comunicación',500);
 const log=await s.from('comunicaciones_envios').insert({...base,comunicacion_id:comm.data.id,canal:'EMAIL',proveedor:'RESEND',destino:dest,estado:'ENVIANDO',intentos:1,payload:{documento_fiscal_id:d.id,ncf:d.ncf,archivo:filename}}).select('id').single();
 if(log.error||!log.data)return fail('No se pudo registrar envío',500);
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${resend}`,'Content-Type':'application/json','Idempotency-Key':`vam-fiscal-${c}-${d.id}`},body:JSON.stringify({from,to:[dest],subject:titulo,text:mensaje,html:`<div style="font-family:Arial;color:#14233d;max-width:600px;margin:auto"><div style="background:#14233d;color:#e5c16b;padding:24px;text-align:center"><h1>VAM</h1>Administración de Condominios</div><h2>Su factura mensual está disponible</h2><p>Estimado propietario:</p><p>Adjuntamos su comprobante fiscal de mantenimiento y gas.</p><p>NCF: <b>${String(d.ncf).replace(/[^A-Z0-9]/g,'')}</b></p><p>Período: ${p}</p><p>Total: RD$ ${Number(d.total_factura).toFixed(2)}</p><p>Gracias por su colaboración.</p></div>`,attachments:[{filename,content:pdf.toString('base64')}]})});
 const result=await r.json().catch(()=>({}));
 const accepted=r.ok&&typeof result.id==='string';
 const upd=await s.from('comunicaciones_envios').update(accepted?{estado:'ENVIADO',provider_message_id:result.id,enviado_at:new Date().toISOString()}:{estado:'FALLIDO',error_envio:`Resend HTTP ${r.status}`}).eq('id',log.data.id);
 if(upd.error)return fail('Resultado del envío requiere conciliación; no reintente automáticamente',500);
 if(!accepted)return fail('Resend no confirmó el envío',502);
 return NextResponse.json({ok:true,mensaje:'Correo aceptado por Resend'});
 }catch{return fail('Operación no confirmada; revise historial antes de reintentar',500);}
}
