import {object,requireThat,paging,text,rows,ok,id} from './core.js';
import {purchaseOrderReferenceSql} from './purchase-order-reference.js';
import {jobOrderReferenceSql} from './job-order-reference.js';
import {inquiryReferenceSql} from './inquiry-reference.js';

export const accountingDeliveryEligibility = `d.status<>'cancelled' AND EXISTS(SELECT 1 FROM waybill aw WHERE aw.delivery_id=d.delivery_id AND aw.printed_at IS NOT NULL)`;
const generated = `EXISTS(SELECT 1 FROM delivery_receipt r WHERE r.delivery_id=d.delivery_id)`;
const signed = `EXISTS(SELECT 1 FROM delivery_receipt r JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=r.delivery_receipt_id JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available' WHERE r.delivery_id=d.delivery_id AND sr.received_at IS NOT NULL)`;
// Match the existing UI's first recorded timestamp, rather than creation time.
const recorded = `COALESCE(d.dispatch_date,(SELECT MAX(w.printed_at) FROM waybill w WHERE w.delivery_id=d.delivery_id),d.delivered_date,(SELECT MAX(r.generated_at) FROM delivery_receipt r WHERE r.delivery_id=d.delivery_id),'1970-01-01')`;

export async function pagedAccountingDeliveries(c,query,{from,columns}) {
  object(query,['view','page','pageSize','q','filter','sort','deliveryId']);
  requireThat(query.view==='page');
  requireThat(query.page===undefined || typeof query.page==='string' && /^[1-9]\d*$/.test(query.page));
  requireThat(query.pageSize===undefined || query.pageSize==='6');
  const {page:requestedPage}=paging({...query,pageSize:6});
  const filter=query.filter??'all',sort=query.sort??'newest';
  requireThat(['all','ready','generated','signed'].includes(filter));
  requireThat(['newest','oldest'].includes(sort));
  const q=query.q===undefined?'':text(query.q,254,false);
  const where=[accountingDeliveryEligibility],params=[];
  if(query.deliveryId!==undefined){requireThat(id(query.deliveryId));where.push('d.delivery_id=?');params.push(query.deliveryId);}
  if(filter==='ready')where.push(`NOT ${generated}`);
  if(filter==='generated')where.push(generated);
  if(filter==='signed')where.push(signed);
  if(q){
    where.push(`(LOCATE(LOWER(?),LOWER(CONCAT_WS(' ',${inquiryReferenceSql()},${jobOrderReferenceSql()},${purchaseOrderReferenceSql()},i.inquiry_no,j.jo_no,p.po_no,c.company_name,dm.method_name)))>0
      OR EXISTS(SELECT 1 FROM waybill w WHERE w.delivery_id=d.delivery_id AND LOCATE(LOWER(?),LOWER(w.waybill_no))>0)
      OR EXISTS(SELECT 1 FROM delivery_receipt r WHERE r.delivery_id=d.delivery_id AND LOCATE(LOWER(?),LOWER(r.dr_no))>0)
      OR EXISTS(SELECT 1 FROM delivery_item di JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id WHERE di.delivery_id=d.delivery_id AND LOCATE(LOWER(?),LOWER(ji.item_name))>0))`);
    params.push(q,q,q,q);
  }
  const [summary]=await rows(c,`SELECT COUNT(DISTINCT CASE WHEN NOT ${generated} THEN d.delivery_id END) AS \`ready\`,
    COUNT(DISTINCT CASE WHEN ${generated} THEN d.delivery_id END) AS \`generated\`,
    COUNT(DISTINCT CASE WHEN ${signed} THEN d.delivery_id END) AS \`signed\`,
    COUNT(DISTINCT CASE WHEN d.status IN ('delivered','picked_up') AND ${signed} THEN d.delivery_id END) AS \`fulfilled\`
    FROM ${from} WHERE ${accountingDeliveryEligibility}`);
  for(const key of ['ready','generated','signed','fulfilled']){
    summary[key]=Number(summary[key]);requireThat(Number.isSafeInteger(summary[key])&&summary[key]>=0,'SERVICE_UNAVAILABLE');
  }
  const [count]=await rows(c,`SELECT COUNT(DISTINCT d.delivery_id) total FROM ${from} WHERE ${where.join(' AND ')}`,params);
  const total=Number(count.total);requireThat(Number.isSafeInteger(total)&&total>=0,'SERVICE_UNAVAILABLE');
  const page=Math.min(requestedPage,Math.max(1,Math.ceil(total/6))),direction=sort==='newest'?'DESC':'ASC';
  const items=total?await rows(c,`SELECT ${columns},${purchaseOrderReferenceSql()} purchaseOrderReference FROM ${from} WHERE ${where.join(' AND ')} ORDER BY ${recorded} ${direction},d.delivery_id ${direction} LIMIT ? OFFSET ?`,[...params,'6',String((page-1)*6)]):[];
  if(items.length){
    const ids=items.map(r=>r.id),marks=ids.map(()=>'?').join(',');
    const waybills=await rows(c,`SELECT CAST(delivery_id AS CHAR) shipmentId,CAST(waybill_id AS CHAR) id,waybill_no reference,printed_at printedAt FROM waybill WHERE delivery_id IN (${marks}) AND printed_at IS NOT NULL ORDER BY printed_at DESC,waybill_id DESC`,ids);
    const receipts=await rows(c,`SELECT CAST(delivery_id AS CHAR) shipmentId,CAST(delivery_receipt_id AS CHAR) id,dr_no reference,generated_at generatedAt,CAST(document_id AS CHAR) documentId FROM delivery_receipt WHERE delivery_id IN (${marks}) ORDER BY generated_at DESC,delivery_receipt_id DESC`,ids);
    const products=await rows(c,`SELECT CAST(di.delivery_id AS CHAR) shipmentId,ji.item_name name,CAST(di.quantity AS CHAR) quantity FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id WHERE di.delivery_id IN (${marks}) ORDER BY ji.line_no,di.delivery_item_id`,ids);
    for(const item of items){item.waybills=waybills.filter(w=>w.shipmentId===item.id);item.deliveryReceipts=receipts.filter(r=>r.shipmentId===item.id);item.waybillItems=products.filter(p=>p.shipmentId===item.id);}
  }
  return ok({items,total,page,pageSize:6,summary});
}
