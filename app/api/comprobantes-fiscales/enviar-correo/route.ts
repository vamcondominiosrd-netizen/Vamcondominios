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
 const usuario=await auth.auth.getUser(token);
 if(usuario.error||!usuario.data.user)return fail('Sesión inválida',401);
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
 if(Number(d.itbis||0)>0)return fail('Comprobante requiere desglose fiscal; revise antes de enviar',409);
 const s=createClient(url,key,{auth:{persistSession:false}});
 const co=await s.from('condominios').select('empresa_id').eq('id',c).single();
 const owners=await s.from('propietarios_apartamentos').select('id,no_apartamento,nombre_propietario,cedula,correo,auth_user_id').eq('condominio_id',c);
 const norm=(v:unknown)=>String(v??'').trim().toUpperCase().replace(/\s+/g,'');
 const matches=(owners.data||[]).filter(x=>norm(x.no_apartamento)===norm(d.codigo_apartamento)&&norm(x.nombre_propietario)===norm(d.propietario)&&(!d.documento_propietario||norm(x.cedula)===norm(d.documento_propietario)));
 if(co.error||!co.data?.empresa_id||owners.error||matches.length!==1)return fail('Empresa o propietario no identificado de forma inequívoca');
 const o=matches[0],dest=String(o.correo||'').trim(); if(!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(dest))return fail('Correo registrado inválido');
 
 
 const prev=await s.from('comunicaciones_envios').select('id,comunicacion_id,estado,enviado_at,destino').eq('condominio_id',c).eq('unidad_id',u).eq('propietario_id',o.id).eq('periodo',p).eq('canal','EMAIL').contains('payload',{documento_fiscal_id:d.id}).order('id',{ascending:false});
 const re=await s.from('vam_cf_reenvios').select('id,comunicacion_id,estado,enviado_at,destino').eq('documento_fiscal_id',d.id).eq('condominio_id',c).eq('unidad_id',u).order('id',{ascending:false});
 if(prev.error||re.error)return fail('No se pudo verificar historial',500);
 const originales=prev.data||[], reenvios=re.data||[];
 const historial=[...reenvios.map(h=>({...h,id:`R:${h.id}`})),...originales.map(h=>({...h,id:`E:${h.id}`}))];
 if(b.confirmar!==true)return NextResponse.json({ok:true,destino:dest,ncf:d.ncf,historial});
 if(b.masivo===true&&(historial.length||b.reenviar===true||b.ncf_confirmado!==d.ncf))return fail('Envío masivo bloqueado: historial existente o NCF cambiado',409);
 if(b.destino_confirmado!==dest)return fail('El destinatario cambió; vuelva a confirmar');
 if(historial.some(h=>h.estado==='ENVIANDO'))return fail('Existe un envío en proceso; revise el historial',409);
 const anterior=historial[0];
 if(anterior&&(b.reenviar!==true||String(b.ultimo_envio_id)!==anterior.id))return fail('Confirme el reenvío desde el historial actualizado',409);
 if(!anterior&&b.reenviar===true)return fail('El historial cambió; vuelva a consultar',409);
 const bcc=String(process.env.VAM_EMAIL_BCC||'').trim();
 if(bcc&&!/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(bcc))return fail('Correo de control VAM inválido',500);
 const copiaOculta=bcc&&bcc.toLowerCase()!==dest.toLowerCase()?{bcc:[bcc]}:{};
 const pdf=facturaPdf(d),filename=`Factura_${d.codigo_apartamento}_${p}.pdf`,titulo=`Factura ${d.ncf} - ${p}`,mensaje=`Adjuntamos su factura de mantenimiento ${p} y gas ${d.periodo_gas}. Gracias por su colaboración. VAM Administración de Condominios.`;
 const base={empresa_id:co.data.empresa_id,condominio_id:c,propietario_id:o.id,unidad_id:u,periodo:p};
 let tabla='comunicaciones_envios', registroId:number, clave:string;
 if(anterior){
  const original=originales[0];
  if(!original)return fail('No se encontró la comunicación original',409);
  const log=await s.from('vam_cf_reenvios').insert({documento_fiscal_id:d.id,condominio_id:c,unidad_id:u,comunicacion_id:original.comunicacion_id,destino:dest,estado:'ENVIANDO',reenviado_por:usuario.data.user.id,envio_anterior:anterior.id,idempotency_key:`vam-fiscal-${c}-${d.id}-${anterior.id}`}).select('id,idempotency_key').single();
  if(log.error||!log.data){console.error('VAM reenvío:',log.error?.code);return fail(log.error?.code==='23505'?'Ya existe una solicitud para este envío; consulte el historial':'No se pudo registrar reenvío',log.error?.code==='23505'?409:500);}
  tabla='vam_cf_reenvios'; registroId=log.data.id; clave=log.data.idempotency_key;
 }else{
  const comm=await s.from('comunicaciones_propietarios').insert({...base,user_id:o.auth_user_id,tipo:'FACTURA_FISCAL',titulo,mensaje,monto:d.total_factura,estado:'ENVIADA'}).select('id').single();
  if(comm.error||!comm.data)return fail('No se pudo registrar comunicación; revise historial',409);
  const log=await s.from('comunicaciones_envios').insert({...base,comunicacion_id:comm.data.id,canal:'EMAIL',proveedor:'RESEND',destino:dest,estado:'ENVIANDO',intentos:1,payload:{documento_fiscal_id:d.id,ncf:d.ncf,archivo:filename}}).select('id').single();
  if(log.error||!log.data)return fail('No se pudo registrar envío',500);
  registroId=log.data.id; clave=`vam-fiscal-${c}-${d.id}-inicial`;
 }
 const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:`Bearer ${resend}`,'Content-Type':'application/json','Idempotency-Key':clave},body:JSON.stringify({from,to:[dest],...copiaOculta,subject:titulo,text:mensaje,html:`<div style="font-family:Arial;color:#14233d;max-width:600px;margin:auto"><div style="background:#14233d;color:#e5c16b;padding:24px;text-align:center"><h1>VAM</h1>Administración de Condominios</div><h2>Su factura mensual está disponible</h2><p>Estimado propietario:</p><p>Adjuntamos su comprobante fiscal de mantenimiento y gas.</p><p>NCF: <b>${String(d.ncf).replace(/[^A-Z0-9]/g,'')}</b></p><p>Período: ${p}</p><p>Total: RD$ ${Number(d.total_factura).toFixed(2)}</p><p>Gracias por su colaboración.</p></div>`,attachments:[{filename,content:pdf.toString('base64')}]})});
 const result=await r.json().catch(()=>({}));
 const accepted=r.ok&&typeof result.id==='string';
 if(!accepted&&(r.status>=500||r.status===409||r.ok))return fail('Resultado incierto; revise Resend antes de reintentar',502);
 const upd=await s.from(tabla).update(accepted?{estado:'ENVIADO',provider_message_id:result.id,enviado_at:new Date().toISOString()}:{estado:'FALLIDO',error_envio:`Resend HTTP ${r.status}`}).eq('id',registroId);
 if(upd.error)return fail('Resultado del envío requiere conciliación; no reintente automáticamente',500);
 if(!accepted)return fail('Resend no confirmó el envío',502);
 return NextResponse.json({ok:true,mensaje:anterior?'Reenvío aceptado por Resend':'Correo aceptado por Resend'});
 }catch{return fail('Operación no confirmada; revise historial antes de reintentar',500);}
}
