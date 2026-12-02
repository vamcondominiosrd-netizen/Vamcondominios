import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
export function facturaPdf(d: any): Buffer {
 const pdf = new jsPDF();
 const money = (v: unknown) => Number(v ?? 0).toLocaleString('es-DO',{minimumFractionDigits:2,maximumFractionDigits:2});
 pdf.setTextColor(20,35,61); pdf.setFontSize(14); pdf.text(pdf.splitTextToSize(String(d.nombre_emisor),180),15,18);
 pdf.setFontSize(11); pdf.text(`RNC: ${d.rnc_emisor} | NCF: ${d.ncf}`,15,36);
 pdf.setFont('helvetica','bold'); pdf.text('FACTURA DE CONSUMO',15,44); pdf.setFont('helvetica','normal');
 autoTable(pdf,{startY:50,body:[['Propietario',d.propietario],['Documento',d.documento_propietario||'—'],['Apartamento',d.codigo_apartamento],['Fecha de emisión',String(d.fecha_emision).split('-').reverse().join('/')],['Período',d.periodo]],theme:'plain'});
 autoTable(pdf,{head:[['Concepto / período','Importe RD$','Aplicado','Balance']],body:(d.detalle_cargos||[]).map((c:any)=>[`${c.concepto||c.tipo}${String(c.concepto||'').includes(c.periodo)?'':' / '+c.periodo}`,money(c.monto),money(c.monto_pagado),money(c.balance)])});
 autoTable(pdf,{body:[['Mantenimiento',money(d.total_mantenimiento)],['Gas '+d.periodo_gas,money(d.total_gas)],['Subtotal sin ITBIS',money(d.subtotal_sin_itbis)],['ITBIS',money(d.itbis)],['TOTAL RD$',money(d.total_factura)]]});
 if(d.detalle_gas?.length) autoTable(pdf,{head:[['Lecturas y consumo de gas','Detalle']],body:d.detalle_gas.flatMap((g:any)=>[['Anterior',`${g.lectura_anterior} (${g.fecha_lectura_anterior})`],['Actual',`${g.lectura_actual} (${g.fecha_lectura})`],['Consumo',String(g.consumo)],['Facturable',`${g.consumo_facturable} ${g.unidad_facturacion_codigo||''}`],['Precio unitario RD$',money(g.precio_unitario)]])});
 if(Number(d.condominio_id)===24){ const y=(pdf as any).lastAutoTable.finalY+5; if(y+32>270)pdf.addPage(); const top=y+32>270?15:y; pdf.addImage(readFileSync(join(process.cwd(),'public','sello-don-juan.png')).toString('base64'),'PNG',165,top,27,27); autoTable(pdf,{startY:top+30,theme:'plain',body:[['No incluye deuda histórica. Pagos y balances al momento de emisión.'],['VAM Administración de Condominios | 829-792-9292']]}); } else autoTable(pdf,{theme:'plain',body:[['No incluye deuda histórica. Pagos y balances al momento de emisión.']]});
 return Buffer.from(pdf.output('arraybuffer'));
}
