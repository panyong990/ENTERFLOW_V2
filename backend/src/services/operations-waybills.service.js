import { currentCompanyAddressSql, readWithCompanyAddress } from './company-address-projection.js';
import { ok, failure, rows, one, id, requireThat, object, paging, text } from '../phase2/core.js';
import { deliveryFrom } from '../phase2/reads.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { purchaseOrderReferenceSql } from '../phase2/purchase-order-reference.js';
import { firstWaybillVerificationJoin } from './waybill-history.service.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';
import { hasPermission } from '../config/permissions.js';

export const operationsWaybillAllowed = (actor, checker = hasPermission) =>
  actor?.accountType === 'employee' && actor.roleCode === 'operations' && id(actor.userId) &&
  checker('operations', 'deliveries', 'read') && checker('operations', 'production', 'read');

const unprocessed = `NOT EXISTS(SELECT 1 FROM waybill pending_wb JOIN audit_event verified
  ON verified.subject_type='waybill' AND verified.subject_id=pending_wb.waybill_id
  AND verified.action='waybill.scan_verified' WHERE pending_wb.delivery_id=d.delivery_id)`;
export const operationsReadyEligibility = `d.status='pending' AND j.status='ready_for_dispatch'
  AND j.completed_at IS NOT NULL AND j.archived_at IS NULL
  AND i.status NOT IN ('cancelled','archived','rejected') AND ${unprocessed}
  AND NOT EXISTS(SELECT 1 FROM audit_event handed WHERE handed.subject_type='delivery'
    AND handed.subject_id=d.delivery_id AND handed.action='delivery.handed_off')
  AND EXISTS(SELECT 1 FROM delivery_item eligible_item JOIN job_order_item eligible_jo_item
    ON eligible_jo_item.jo_item_id=eligible_item.jo_item_id AND eligible_jo_item.jo_id=d.jo_id
    WHERE eligible_item.delivery_id=d.delivery_id AND eligible_item.quantity>0)
  AND NOT EXISTS(SELECT 1 FROM delivery_item invalid_item LEFT JOIN job_order_item owned
    ON owned.jo_item_id=invalid_item.jo_item_id AND owned.jo_id=d.jo_id
    WHERE invalid_item.delivery_id=d.delivery_id AND (owned.jo_item_id IS NULL OR invalid_item.quantity<=0))`;
const readyFrom = `${deliveryFrom} LEFT JOIN waybill w ON w.delivery_id=d.delivery_id`;
const historyFrom = `${deliveryFrom} JOIN waybill w ON w.delivery_id=d.delivery_id ${firstWaybillVerificationJoin}
  LEFT JOIN user_account u ON u.user_id=a.actor_user_id`;

function calendarDay(value) {
  requireThat(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value));
  const time = Date.parse(`${value}T00:00:00Z`);
  requireThat(Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === value);
  return time;
}
export function validateOperationsWaybillQuery(query = {}, now = new Date()) {
  object(query, ['tab','q','dateFilter','from','to','method','page','pageSize']);
  const tab = query.tab ?? 'ready'; requireThat(['ready','history'].includes(tab));
  const q = query.q === undefined ? '' : text(query.q,200,false).trim();
  const method = query.method ?? ''; requireThat(method === '' || id(method));
  const dateFilter = query.dateFilter ?? 'all'; requireThat(['all','today','7days','30days','custom'].includes(dateFilter));
  for (const key of ['from','to']) requireThat(query[key] === undefined || typeof query[key] === 'string' && query[key].length > 0);
  for (const key of ['page','pageSize']) requireThat(query[key] === undefined || typeof query[key] === 'string' && /^[1-9]\d*$/.test(query[key]));
  const page = paging({ page: query.page ?? '1', pageSize: query.pageSize ?? '25' });
  let from = null, to = null;
  const today = new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
  if (dateFilter === 'custom') {
    requireThat(Boolean(query.from || query.to));
    if (query.from) from = calendarDay(query.from);
    if (query.to) to = calendarDay(query.to)+86400000;
    requireThat(from === null || to === null || from < to);
  } else {
    requireThat(query.from === undefined && query.to === undefined);
    if (dateFilter !== 'all') {
      from = calendarDay(today) - ({ today:0,'7days':6,'30days':29 }[dateFilter])*86400000;
      to = calendarDay(today)+86400000;
    }
  }
  const sqlDate = time => new Date(time-8*3600000).toISOString().slice(0,19).replace('T',' ');
  return { ...page, tab, q, method, from: from === null ? null : sqlDate(from), to: to === null ? null : sqlDate(to) };
}
const columns = `CAST(d.delivery_id AS CHAR) id,CAST(j.jo_id AS CHAR) jobOrderId,
  ${jobOrderReferenceSql()} jo,CAST(w.waybill_id AS CHAR) waybillId,w.waybill_no waybill,
  c.company_name client,CAST(dm.delivery_method_id AS CHAR) methodId,dm.method_name method,
  d.status shipmentStatus,j.status jobStatus,${purchaseOrderReferenceSql()} po,i.contact_person contact,
  DATE_FORMAT(d.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') createdAt`;

async function attachItems(c, records) {
  if (!records.length) return records;
  const ids = [...new Set(records.map(r => r.id))];
  const allocations = await rows(c, `SELECT CAST(di.delivery_id AS CHAR) deliveryId,
    CAST(di.delivery_item_id AS CHAR) id,CAST(ji.jo_item_id AS CHAR) itemId,ji.item_name name,
    CAST(di.quantity AS CHAR) quantity,ji.item_code itemCode,ji.enterfil_pn enterFilPN
    FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id JOIN job_order_item ji
      ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id
    WHERE di.delivery_id IN (${ids.map(() => '?').join(',')}) ORDER BY di.delivery_id,ji.line_no,di.delivery_item_id`, ids);
  const byId = new Map(ids.map(value => [value, []]));
  const seen = new Set();
  for (const a of allocations) {
    if (seen.has(a.id)) continue;
    seen.add(a.id); byId.get(a.deliveryId)?.push({ itemId:a.itemId,name:a.name,quantity:a.quantity,itemCode:a.itemCode,enterFilPN:a.enterFilPN });
  }
  return records.map(r => ({ ...r, items:byId.get(r.id) ?? [] }));
}

export function createOperationsWaybillsService({ db, permissionChecker = hasPermission, now = () => new Date() }) {
  const read = async (actor, validate, work) => {
    if (!operationsWaybillAllowed(actor,permissionChecker)) return {success:false,code:'FORBIDDEN'};
    try { const value=validate(); return await readWarehouseSnapshot(db, c=>work(c,value)); }
    catch(error) { return failure(error); }
  };
  async function header(c, target) {
    return readWithCompanyAddress(structured => one(c, `SELECT ${columns},w.qr_identifier qrIdentifier,
      DATE_FORMAT(w.printed_at,'%Y-%m-%dT%H:%i:%s.%fZ') printedAt,
      DATE_FORMAT(d.dispatch_date,'%Y-%m-%d') dispatchedAt,DATE_FORMAT(d.estimated_delivery_date,'%Y-%m-%d') estimatedDeliveryDate,
      NULLIF(TRIM(q.place_of_delivery),'') deliveryAddress,
      ${currentCompanyAddressSql('c.', structured)} clientAddress,
      (SELECT CASE WHEN COUNT(*)=1 THEN MAX(v.invoice_no) ELSE NULL END FROM sales_invoice v WHERE v.po_id=p.po_id) salesInvoiceReference,
      (SELECT DATE_FORMAT(MIN(verified.occurred_at),'%Y-%m-%dT%H:%i:%s.%fZ') FROM audit_event verified
       WHERE verified.subject_type='waybill' AND verified.subject_id=w.waybill_id AND verified.action='waybill.scan_verified') processedAt,
      (SELECT processor.full_name FROM audit_event scan JOIN user_account processor ON processor.user_id=scan.actor_user_id
       WHERE scan.subject_type='waybill' AND scan.subject_id=w.waybill_id AND scan.action='waybill.scan_verified'
       ORDER BY scan.occurred_at,scan.audit_event_id LIMIT 1) processedBy
      FROM ${readyFrom} WHERE d.delivery_id=? AND ((${operationsReadyEligibility}) OR
      EXISTS(SELECT 1 FROM audit_event done WHERE done.subject_type='waybill' AND done.subject_id=w.waybill_id AND done.action='waybill.scan_verified'))`,[target]));
  }
  const validateId = target => { requireThat(id(target)); return target; };
  return {
    list:(actor,query={})=>read(actor,()=>validateOperationsWaybillQuery(query,now()),async(c,f)=>{
      const from=f.tab==='ready'?readyFrom:historyFrom;
      const predicates=[f.tab==='ready'?operationsReadyEligibility:'1=1'],params=[];
      if(f.q) {
        predicates.push(`(LOCATE(LOWER(?),LOWER(${jobOrderReferenceSql()}))>0 OR LOCATE(LOWER(?),LOWER(w.waybill_no))>0
          OR LOCATE(LOWER(?),LOWER(c.company_name))>0 OR EXISTS(SELECT 1 FROM delivery_item sdi JOIN job_order_item sji
          ON sji.jo_item_id=sdi.jo_item_id AND sji.jo_id=d.jo_id WHERE sdi.delivery_id=d.delivery_id
          AND (LOCATE(LOWER(?),LOWER(sji.item_name))>0 OR LOCATE(LOWER(?),LOWER(sji.item_code))>0 OR LOCATE(LOWER(?),LOWER(sji.enterfil_pn))>0)))`);
        params.push(...Array(6).fill(f.q));
      }
      if(f.method) {predicates.push('d.delivery_method_id=?');params.push(f.method);}
      const date=f.tab==='ready'?'d.created_at':'a.occurred_at';
      if(f.from) {predicates.push(`${date}>=?`);params.push(f.from);}
      if(f.to) {predicates.push(`${date}<?`);params.push(f.to);}
      const where=predicates.join(' AND ');
      // One metadata round trip, not separate calls for both counters, filters
      // and filtered total. Complete totals never depend on the page query.
      const meta=await one(c, `SELECT
        (SELECT COUNT(DISTINCT d.delivery_id) FROM ${from} WHERE ${where}) total,
        (SELECT COUNT(DISTINCT d.delivery_id) FROM ${readyFrom} WHERE ${operationsReadyEligibility}) ready,
        (SELECT COUNT(DISTINCT w.waybill_id) FROM ${historyFrom}) history,
        (SELECT JSON_ARRAYAGG(JSON_OBJECT('id',CAST(delivery_method_id AS CHAR),'name',method_name)) FROM delivery_method) methods`,params);
      const methods=typeof meta.methods==='string'?JSON.parse(meta.methods):meta.methods??[];
      requireThat(Array.isArray(methods)&&methods.every(m=>m&&id(m.id)&&typeof m.name==='string'),'SERVICE_UNAVAILABLE');
      methods.sort((a,b)=>a.name.localeCompare(b.name)||(BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0));
      const extra=f.tab==='ready'?`NULL processedAt,NULL processedBy`:`DATE_FORMAT(a.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') processedAt,u.full_name processedBy`;
      const records=await rows(c,`SELECT ${columns},${extra} FROM ${from} WHERE ${where}
        ORDER BY ${date} DESC,d.delivery_id DESC LIMIT ? OFFSET ?`,[...params,String(f.pageSize),String(f.offset)]);
      return ok({items:await attachItems(c,records),counts:{ready:String(meta.ready),history:String(meta.history)},methods,total:String(meta.total),page:f.page,pageSize:f.pageSize});
    }),
    detail:(actor,target)=>read(actor,()=>validateId(target),async c=>{
      const record=await header(c,target);if(!record)return {success:false,code:'NOT_FOUND'};
      const [result]=await attachItems(c,[record]);
      const {qrIdentifier,clientAddress,deliveryAddress,salesInvoiceReference,dispatchedAt,estimatedDeliveryDate,printedAt,...safe}=result;
      return ok(safe);
    }),
    waybill:(actor,target)=>read(actor,()=>validateId(target),async c=>{
      const r=await header(c,target);if(!r?.waybillId)return {success:false,code:'NOT_FOUND'};
      const [record]=await attachItems(c,[r]);
      return ok({id:record.id,jobOrderId:record.jobOrderId,jobOrderReference:record.jo,companyName:record.client,
        purchaseOrderReference:record.po,salesInvoiceReference:record.salesInvoiceReference,deliveryMethodLabel:record.method,
        clientAddress:record.clientAddress,deliveryAddress:record.deliveryAddress,dispatchedAt:record.dispatchedAt,estimatedDeliveryDate:record.estimatedDeliveryDate,
        waybillItems:record.items.map(item=>({name:item.name,quantity:item.quantity})),
        waybills:[{id:record.waybillId,shipmentId:record.id,reference:record.waybill,qrIdentifier:record.qrIdentifier,printedAt:record.printedAt}]});
    })
  };
}
