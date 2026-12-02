import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
export function facturaPdf(d: any): Buffer {
 const pdf = new jsPDF();
 const money = (v: unknown) => Number(v ?? 0).toLocaleString('es-DO',{minimumFractionDigits:2,maximumFractionDigits:2});
 pdf.setFontSize(14); pdf.text(pdf.splitTextToSize(String(d.nombre_emisor),180),15,18);
 pdf.setFontSize(11); pdf.text(`RNC: ${d.rnc_emisor} | NCF: ${d.ncf}`,15,36);
 pdf.text('FACTURA DE CONSUMO',15,44);
 autoTable(pdf,{startY:50,body:[['Propietario',d.propietario],['Documento',d.documento_propietario||'—'],['Apartamento',d.codigo_apartamento],['Fecha de emisión',d.fecha_emision],['Período',d.periodo]],theme:'plain'});
 autoTable(pdf,{head:[['Concepto / período','Importe RD$','Aplicado','Balance']],body:(d.detalle_cargos||[]).map((c:any)=>[`${c.concepto||c.tipo} / ${c.periodo}`,money(c.monto),money(c.monto_pagado),money(c.balance)])});
 autoTable(pdf,{body:[['Mantenimiento',money(d.total_mantenimiento)],['Gas '+d.periodo_gas,money(d.total_gas)],['Subtotal sin ITBIS',money(d.subtotal_sin_itbis)],['ITBIS',money(d.itbis)],['TOTAL RD$',money(d.total_factura)]]});
 if(d.detalle_gas?.length) autoTable(pdf,{head:[['Lecturas y consumo de gas','Detalle']],body:d.detalle_gas.flatMap((g:any)=>[['Anterior',`${g.lectura_anterior} (${g.fecha_lectura_anterior})`],['Actual',`${g.lectura_actual} (${g.fecha_lectura})`],['Consumo',String(g.consumo)],['Facturable',`${g.consumo_facturable} ${g.unidad_facturacion_codigo||''}`],['Precio unitario RD$',money(g.precio_unitario)]])});
 autoTable(pdf,{theme:'plain',body:[['No incluye deuda histórica. Pagos y balances al momento de emisión.'],['VAM Administración de Condominios | 829-792-9292']]});
 return Buffer.from(pdf.output('arraybuffer'));
}
