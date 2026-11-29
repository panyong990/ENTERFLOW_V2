import { id } from './core.js';
import { isGeneratedQuotationReference, quotationDisplayReferences, searchQuotationAlias } from './quotation-display-reference.js';

const tokenPattern = /\b(?:INV|QT)-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}\b/giu;

// Presentation only. Resolve tokens already present in this recipient's messages;
// preserve stored text and use the collision-checked quotation aliases.
export async function presentNotificationDocumentReferences(c, records) {
  const tokens=[...new Set(records.flatMap(row=>[row.title,row.message].flatMap(value=>
    typeof value==='string' ? value.match(tokenPattern)??[] : [])).map(token=>token.toLowerCase()))];
  if(!tokens.length)return records;
  const replacements=new Map();
  for(let offset=0;offset<tokens.length;offset+=100) {
    const batch=tokens.slice(offset,offset+100);
    const invoices=batch.filter(token=>token.startsWith('inv-'));
    if(invoices.length) {
      // Matches the existing INV-NNN display expression in invoiceColumns.
      const [rows]=await c.execute(`SELECT CAST(invoice_id AS CHAR) id,invoice_no legacyReference FROM sales_invoice WHERE invoice_no IN (${invoices.map(()=>'?').join(',')})`,invoices);
      for(const row of rows)if(id(row.id))replacements.set(row.legacyReference.toLowerCase(),`INV-${row.id.padStart(3,'0')}`);
    }
    const quotations=batch.filter(isGeneratedQuotationReference);
    if(quotations.length) {
      const [rows]=await c.execute(`SELECT CAST(quotation_id AS CHAR) id,CAST(inquiry_id AS CHAR) inquiryId,quotation_no legacyReference FROM quotation WHERE quotation_no IN (${quotations.map(()=>'?').join(',')})`,quotations);
      const aliases=await quotationDisplayReferences(c,{inquiryIds:rows.map(row=>row.inquiryId)});
      for(const row of rows) {
        const alias=aliases.get(row.id);
        if(alias?.reference.toLowerCase()===row.legacyReference.toLowerCase())replacements.set(row.legacyReference.toLowerCase(),alias.revisionDisplayReference);
      }
    }
  }
  return records.map(row=>({...row,...Object.fromEntries(['title','message'].filter(field=>typeof row[field]==='string')
    .map(field=>[field,row[field].replace(tokenPattern,token=>replacements.get(token.toLowerCase())??token)]))}));
}

export async function notificationQuotationSearch(c, query) {
  if(!/^QT-\d{3,20}(?:-R\d{2,5})?$/i.test(query.trim()))return [];
  const match=await searchQuotationAlias(c,query);
  if(!match)return [];
  const [rows]=await c.execute(`SELECT quotation_no legacyReference FROM quotation WHERE ${match.quotationId?'quotation_id':'inquiry_id'}=?`,[match.quotationId??match.inquiryId]);
  return rows.map(row=>row.legacyReference);
}

export function notificationCategory(type) {
  if(['inquiry','quotation','purchase_order','cancellation','sales'].includes(type))return 'sales';
  if(['payment','payments','receipt','invoice'].includes(type))return 'payments';
  if(['delivery','logistics','waybill'].includes(type))return 'logistics';
  if(['inventory','warehouse','stock_request'].includes(type))return 'warehouse';
  return type==='production'?'production':'system';
}
