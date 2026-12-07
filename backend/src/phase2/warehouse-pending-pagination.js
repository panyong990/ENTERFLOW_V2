import {object,requireThat,paging,text,date,one,rows,ok} from './core.js';
import {jobOrderReferenceSql} from './job-order-reference.js';

export const pendingWaybillPredicate = `NOT EXISTS (
  SELECT 1 FROM waybill pending_wb JOIN audit_event verified
    ON verified.subject_type='waybill' AND verified.subject_id=pending_wb.waybill_id
    AND verified.action='waybill.scan_verified'
  WHERE pending_wb.delivery_id=d.delivery_id
)`;

export async function pagedPendingWaybills(c,query,{from,columns}) {
  object(query,['view','pendingWaybillsOnly','page','pageSize','q','from','to']);
  requireThat(query.view==='pending-waybills'&&query.pendingWaybillsOnly===true);
  for(const key of ['page','pageSize'])requireThat(query[key]===undefined||typeof query[key]==='string'&&/^[1-9]\d*$/.test(query[key]));
  const {page:requested,pageSize}=paging({...query,pageSize:query.pageSize??'12'});
  const q=query.q===undefined?'':text(query.q,254,false),where=[pendingWaybillPredicate],params=[];
  if(q){where.push(`(LOCATE(?,CONCAT_WS(' ',CAST(d.delivery_id AS CHAR),${jobOrderReferenceSql()},c.company_name))>0 OR EXISTS(SELECT 1 FROM delivery_item di JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id WHERE di.delivery_id=d.delivery_id AND LOCATE(?,ji.item_name)>0))`);params.push(q,q);}
  if(query.from){date(query.from);where.push('DATE(COALESCE(d.dispatch_date,d.estimated_delivery_date))>=?');params.push(query.from);}
  if(query.to){date(query.to);where.push('DATE(COALESCE(d.dispatch_date,d.estimated_delivery_date))<=?');params.push(query.to);}
  requireThat(!query.from||!query.to||query.from<=query.to);
  const filter=where.join(' AND '),count=await one(c,`SELECT COUNT(DISTINCT d.delivery_id) total FROM ${from} WHERE ${filter}`,params);
  const total=Number(count.total);requireThat(Number.isSafeInteger(total)&&total>=0,'SERVICE_UNAVAILABLE');
  const page=Math.min(requested,Math.max(1,Math.ceil(total/pageSize)));
  const items=await rows(c,`SELECT ${columns} FROM ${from} WHERE ${filter} ORDER BY d.created_at DESC,d.delivery_id DESC LIMIT ? OFFSET ?`,[...params,String(pageSize),String((page-1)*pageSize)]);
  // Load only this page's persisted lines in the same read snapshot. Dispatch
  // summaries no longer need one full document/detail request per shipment.
  const lines=items.length?await rows(c,`SELECT CAST(di.delivery_id AS CHAR) shipmentId,ji.item_name name,CAST(di.quantity AS CHAR) quantity
    FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id
    JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id
    WHERE di.delivery_id IN (${items.map(()=>'?').join(',')}) ORDER BY ji.line_no,di.delivery_item_id`,items.map(row=>row.id)):[];
  return ok({items:items.map(row=>({...row,waybillItems:lines.filter(line=>line.shipmentId===row.id).map(({name,quantity})=>({name,quantity}))})),total,page,pageSize});
}
