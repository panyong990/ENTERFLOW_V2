import {createHash} from 'node:crypto';
import {id,rows,requireThat,ok,failure} from './core.js';
import {readWarehouseSnapshot} from '../services/warehouse-read-snapshot.js';
import {manilaDate} from '../../../shared/quotationValidity.mjs';

const quote='JOIN quotation q ON q.inquiry_id=i.inquiry_id';
const po=quote+' JOIN purchase_order p ON p.quotation_id=q.quotation_id';
const job=po+' JOIN job_order j ON j.po_id=p.po_id';
const invoice=po+' JOIN sales_invoice v ON v.po_id=p.po_id';
// Full mutable business rows (never account/session/credential tables) make
// child-only changes and deletion visible without relying on parent timestamps.
// Only opaque digests leave this service. Document bytes are always fetched
// through the existing uncached authorized document route, not this contract.
export const clientVersionSources=[
 ['inquiry','i.*,c.company_name', 'JOIN client c ON c.client_id=i.client_id'],
 ['items','t.*,ft.filter_type_name','JOIN inquiry_item t ON t.inquiry_id=i.inquiry_id JOIN filter_type ft ON ft.filter_type_id=t.filter_type_id'],
 ['quotations','q.*',quote],
 ['lines','t.*,u.abbreviation',quote+' JOIN quotation_item t ON t.quotation_id=q.quotation_id JOIN unit_of_measure u ON u.uom_id=t.uom_id'],
 ['addons','t.*',quote+' JOIN quotation_addon t ON t.quotation_id=q.quotation_id'],
 ['revisions','t.*',quote+' JOIN quotation_revision_request t ON t.quotation_id=q.quotation_id'],
 ['cancellations','t.*','JOIN cancellation_request t ON t.inquiry_id=i.inquiry_id'],
 ['purchaseOrders','p.*,dm.method_name',po+' LEFT JOIN delivery_method dm ON dm.delivery_method_id=p.delivery_method_id'],
 ['invoices','v.*',invoice],
 ['payments','t.*',invoice+' JOIN payment_transaction t ON t.invoice_id=v.invoice_id'],
 ['proofs','t.*',invoice+' JOIN proof_of_payment t ON t.invoice_id=v.invoice_id'],
 ['proofFiles','t.*',invoice+' JOIN proof_of_payment r ON r.invoice_id=v.invoice_id JOIN proof_of_payment_file t ON t.receipt_id=r.receipt_id'],
 ['jobs','j.*,dm.method_name',job+' LEFT JOIN delivery_method dm ON dm.delivery_method_id=j.delivery_method_id'],
 ['jobItems','t.*',job+' JOIN job_order_item t ON t.jo_id=j.jo_id'],
 ['stages','t.*,s.stage_name,s.stage_order',job+' JOIN job_order_stage t ON t.jo_id=j.jo_id JOIN production_stage s ON s.stage_id=t.stage_id'],
 ['deliveries','t.*,dm.method_name',job+' JOIN delivery t ON t.jo_id=j.jo_id LEFT JOIN delivery_method dm ON dm.delivery_method_id=t.delivery_method_id'],
 ['deliveryItems','t.*',job+' JOIN delivery d ON d.jo_id=j.jo_id JOIN delivery_item t ON t.delivery_id=d.delivery_id'],
 ['waybills','t.*',job+' JOIN delivery d ON d.jo_id=j.jo_id JOIN waybill t ON t.delivery_id=d.delivery_id'],
 ['receipts','t.*',job+' JOIN delivery d ON d.jo_id=j.jo_id JOIN delivery_receipt t ON t.delivery_id=d.delivery_id'],
 ['signedReceipts','t.*',job+' JOIN delivery d ON d.jo_id=j.jo_id JOIN delivery_receipt dr ON dr.delivery_id=d.delivery_id JOIN signed_delivery_receipt t ON t.delivery_receipt_id=dr.delivery_receipt_id'],
 ['documents','CAST(t.document_id AS CHAR) documentId,t.storage_status,t.file_name,t.mime_type,CAST(t.size_bytes AS CHAR) sizeBytes,t.uploaded_at',`JOIN document t ON (
 EXISTS(SELECT 1 FROM inquiry_item ii WHERE ii.inquiry_id=i.inquiry_id AND ii.sketch_document_id=t.document_id)
 OR EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id WHERE q.inquiry_id=i.inquiry_id AND p.po_document_id=t.document_id)
 OR EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id JOIN sales_invoice v ON v.po_id=p.po_id JOIN payment_transaction tx ON tx.invoice_id=v.invoice_id WHERE q.inquiry_id=i.inquiry_id AND tx.official_receipt_document_id=t.document_id)
 OR EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id JOIN sales_invoice v ON v.po_id=p.po_id JOIN proof_of_payment r ON r.invoice_id=v.invoice_id JOIN proof_of_payment_file f ON f.receipt_id=r.receipt_id WHERE q.inquiry_id=i.inquiry_id AND f.document_id=t.document_id)
 OR EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id JOIN job_order j ON j.po_id=p.po_id JOIN delivery d ON d.jo_id=j.jo_id JOIN delivery_receipt dr ON dr.delivery_id=d.delivery_id LEFT JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id WHERE q.inquiry_id=i.inquiry_id AND (dr.document_id=t.document_id OR sr.document_id=t.document_id)))`],
 ['audit','CAST(t.audit_event_id AS CHAR) eventId,t.subject_type,CAST(t.subject_id AS CHAR) subjectId,t.action,t.reason,t.occurred_at,JSON_EXTRACT(t.after_value,\'$.discountPercent\') discountPercent,JSON_EXTRACT(t.after_value,\'$.pricingSummary\') pricingSummary,JSON_EXTRACT(t.after_value,\'$.deliveryMethodId\') deliveryMethodId,JSON_EXTRACT(t.after_value,\'$.deliveryMethodLabel\') deliveryMethodLabel',`JOIN audit_event t ON (
 t.subject_type='quotation' AND EXISTS(SELECT 1 FROM quotation q WHERE q.inquiry_id=i.inquiry_id AND q.quotation_id=t.subject_id)
 OR t.subject_type='purchase_order' AND EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id WHERE q.inquiry_id=i.inquiry_id AND p.po_id=t.subject_id)
 OR t.subject_type='quotation_revision_request' AND EXISTS(SELECT 1 FROM quotation q JOIN quotation_revision_request r ON r.quotation_id=q.quotation_id WHERE q.inquiry_id=i.inquiry_id AND r.request_id=t.subject_id)
 OR t.subject_type='sales_invoice' AND EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id JOIN sales_invoice v ON v.po_id=p.po_id WHERE q.inquiry_id=i.inquiry_id AND v.invoice_id=t.subject_id)
 OR t.subject_type='delivery' AND EXISTS(SELECT 1 FROM quotation q JOIN purchase_order p ON p.quotation_id=q.quotation_id JOIN job_order j ON j.po_id=p.po_id JOIN delivery d ON d.jo_id=j.jo_id WHERE q.inquiry_id=i.inquiry_id AND d.delivery_id=t.subject_id))
 AND t.action IN ('quotation.drafted','quotation.sent','quotation.accepted','quotation.rejected','purchase_order.validated','purchase_order.rejected','quotation.revision_fulfilled','invoice.issued','payment.official_receipt_issued','delivery.sent_to_client')`],
];
export function canonicalVersion(value){
 if(value instanceof Date)return value.toISOString();
 if(Array.isArray(value))return value.map(canonicalVersion);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonicalVersion(value[k])]));
 return value;
}
export function digestOrderParts(parts,day=manilaDate()+':'+new Date().toISOString().slice(0,10)){
 // Feed the same canonical JSON bytes one source at a time. Avoid retaining
 // every source's canonical strings plus a second whole-graph JSON allocation.
 const hash=createHash('sha256').update('[1,'+JSON.stringify(day)+',[');
 for(let index=0;index<parts.length;index++){
  const[kind,records]=parts[index];
  if(index)hash.update(',');
  hash.update(JSON.stringify([kind,records.map(r=>JSON.stringify(canonicalVersion(r))).sort()]));
 }
 return hash.update(']]').digest('hex');
}
// Partition each returned row once, rather than rescanning the entire child
// result for every selected inquiry. Keep source/row order and all raw values.
export function appendOrderVersionRows(grouped,kind,values){
 const buckets=new Map([...grouped.keys()].map(orderId=>[orderId,[]]));
 for(const row of values){
  const bucket=buckets.get(String(row.versionOrderId));
  requireThat(bucket,'SERVICE_UNAVAILABLE');
  bucket.push(row);
 }
 for(const[orderId,bucket]of buckets)grouped.get(orderId).push([kind,bucket]);
}
export function createClientOrderVersionService({db}){
 return async (clientId,query)=>{try{
  requireThat(id(clientId),'FORBIDDEN');
  requireThat(query&&Object.keys(query).length===1&&typeof query.ids==='string','VALIDATION_ERROR');
  const ids=query.ids.split(',');requireThat(ids.length>0&&ids.length<=100&&ids.every(id)&&new Set(ids).size===ids.length,'VALIDATION_ERROR');
  return await readWarehouseSnapshot(db,async c=>{
   const grouped=new Map(ids.map(id=>[id,[]]));let owned=[];
   for(const[kind,columns,joins]of clientVersionSources){
    let values;try{values=await rows(c,`SELECT CAST(i.inquiry_id AS CHAR) versionOrderId,${columns} FROM inquiry i ${joins} WHERE i.client_id=? AND i.inquiry_id IN (${ids.map(()=>'?').join(',')})`,[clientId,...ids]);}
    catch(error){if(kind!=='addons'||error?.code!=='ER_NO_SUCH_TABLE')throw error;values=[];}
    if(kind==='inquiry'){owned=values.map(r=>String(r.versionOrderId));requireThat(owned.length===ids.length&&owned.every(id=>grouped.has(id)),'NOT_FOUND');}
    appendOrderVersionRows(grouped,kind,values);
   }
   return ok({contract:'client-order-graph-v1',items:owned.map(id=>({id,version:digestOrderParts(grouped.get(id))}))});
  });
 }catch(error){return failure(error);}};
}
