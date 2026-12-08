import { currentCompanyAddressSql, readWithCompanyAddress } from './company-address-projection.js';
import {ok,failure,rows,one,id,object,requireThat,paging,text} from '../phase2/core.js';
import {deliveryFrom} from '../phase2/reads.js';
import {logisticsHandoffPredicate} from '../phase2/logistics.js';
import {jobOrderReferenceSql} from '../phase2/job-order-reference.js';
import {purchaseOrderReferenceSql} from '../phase2/purchase-order-reference.js';
import {attachShipmentItems} from './logistics-dashboard.service.js';
import {readWarehouseSnapshot} from './warehouse-read-snapshot.js';
import {hasPermission} from '../config/permissions.js';
import {createDocumentWorkflowsService} from './document-workflows.service.js';
import {validateDocumentBuffer} from '../storage/document-storage.js';

export const operationsLogisticsAllowed=(actor,checker=hasPermission)=>actor?.accountType==='employee'&&actor.roleCode==='operations'&&id(actor.userId)&&checker('operations','deliveries','read');
export const operationsShipmentEligibility=`d.status IN ('pending','in_transit','delivered','picked_up') AND ${logisticsHandoffPredicate}`;
const headerFrom=`${deliveryFrom}
  LEFT JOIN waybill w ON w.waybill_id=(SELECT wb.waybill_id FROM waybill wb WHERE wb.delivery_id=d.delivery_id
    AND wb.printed_at IS NOT NULL ORDER BY wb.printed_at DESC,wb.waybill_id DESC LIMIT 1)
  LEFT JOIN audit_event handover ON handover.audit_event_id=(SELECT ha.audit_event_id FROM audit_event ha
    WHERE ha.subject_type='delivery' AND ha.subject_id=d.delivery_id AND ha.action='delivery.handed_off'
    ORDER BY ha.occurred_at,ha.audit_event_id LIMIT 1)
  LEFT JOIN audit_event completion ON completion.audit_event_id=(SELECT ca.audit_event_id FROM audit_event ca
    WHERE ca.subject_type='delivery' AND ca.subject_id=d.delivery_id AND ca.action='delivery.status_changed'
      AND d.status IN ('delivered','picked_up') AND JSON_UNQUOTE(JSON_EXTRACT(ca.after_value,'$.status'))=d.status
    ORDER BY ca.occurred_at,ca.audit_event_id LIMIT 1)
  LEFT JOIN user_account completed_user ON completed_user.user_id=completion.actor_user_id`;
const columns=`CAST(d.delivery_id AS CHAR) id,CAST(j.jo_id AS CHAR) jobOrderId,${jobOrderReferenceSql()} jo,
  CAST(w.waybill_id AS CHAR) waybillId,w.waybill_no waybill,c.company_name client,
  CAST(dm.delivery_method_id AS CHAR) methodId,dm.method_name method,d.status,
  DATE_FORMAT(handover.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') handedOffAt,
  DATE_FORMAT(d.dispatch_date,'%Y-%m-%d') dispatchDate,DATE_FORMAT(d.delivered_date,'%Y-%m-%d') completionDate,
  DATE_FORMAT(completion.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') completedAt,completed_user.full_name completedBy`;
const invoiceReference=column=>`CONCAT('INV-',LPAD(CAST(${column} AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(${column} AS CHAR))),'0'))`;
const json=value=>typeof value==='string'?JSON.parse(value):value;
const dateTime=(time)=>new Date(time-8*3600000).toISOString().slice(0,19).replace('T',' ');

export function validateOperationsLogisticsQuery(query={},now=new Date()) {
  object(query,['tab','q','status','method','dateFilter','page','pageSize']);
  const tab=query.tab??'active';requireThat(['active','history'].includes(tab));
  const status=query.status??'';requireThat(status===''||(tab==='active'?['pending','in_transit']:['delivered','picked_up']).includes(status));
  const method=query.method??'';requireThat(method===''||id(method));
  const q=query.q===undefined?'':text(query.q,200,false).trim();
  const dateFilter=query.dateFilter??'all';requireThat(['all','today','7days','30days'].includes(dateFilter));
  for(const k of ['page','pageSize'])requireThat(query[k]===undefined||typeof query[k]==='string'&&/^[1-9]\d*$/.test(query[k]));
  const page=paging({page:query.page??'1',pageSize:query.pageSize??'25'});
  const today=new Date(now.getTime()+8*3600000).toISOString().slice(0,10);
  const end=Date.parse(today+'T00:00:00Z')+86400000;
  const start=end-({all:0,today:1,'7days':7,'30days':30}[dateFilter])*86400000;
  return {...page,tab,status,method,q,dateFilter,from:dateFilter==='all'?null:dateTime(start),to:dateFilter==='all'?null:dateTime(end),
    fromDay:new Date(start).toISOString().slice(0,10),toDay:new Date(end).toISOString().slice(0,10)};
}

async function shipmentItems(c,records) {
  if(!records.length)return [];
  const ids=records.map(r=>r.id);
  const allocations=await rows(c,`SELECT CAST(di.delivery_item_id AS CHAR) id,CAST(di.delivery_id AS CHAR) deliveryId,
    CAST(ji.jo_item_id AS CHAR) ownedItemId,ji.item_name itemName,CAST(di.quantity AS CHAR) quantity,ji.item_code itemCode,ji.enterfil_pn enterFilPN
    FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id LEFT JOIN job_order_item ji
    ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id
    WHERE di.delivery_id IN (${ids.map(()=>'?').join(',')}) ORDER BY di.delivery_id,ji.line_no,di.delivery_item_id`,ids);
  const items=new Map(ids.map(i=>[i,[]]));const seen=new Set();
  for(const row of allocations)if(row.ownedItemId&&!seen.has(row.id)){
    seen.add(row.id);items.get(row.deliveryId)?.push({itemId:row.ownedItemId,name:row.itemName,quantity:row.quantity,itemCode:row.itemCode,enterFilPN:row.enterFilPN});
  }
  return attachShipmentItems(records,allocations).map(r=>({...r,items:items.get(r.id)??[]}));
}

export function createOperationsLogisticsService({db,storage,permissionChecker=hasPermission,now=()=>new Date(),
  documents=createDocumentWorkflowsService({db,storage,operationsDeliveryRead:true})}) {
  const read=async(actor,validate,work)=>{
    if(!operationsLogisticsAllowed(actor,permissionChecker))return{success:false,code:'FORBIDDEN'};
    try{const value=validate();return await readWarehouseSnapshot(db,c=>work(c,value));}catch(e){return failure(e);}
  };
  const validateId=target=>{requireThat(id(target));return target;};
  async function header(c,target,preview=false) {
    return readWithCompanyAddress(structured => one(c,`SELECT ${columns},${purchaseOrderReferenceSql()} po,
      (SELECT JSON_ARRAYAGG(JSON_OBJECT('reference',${invoiceReference('iv.invoice_id')},'legacyReference',iv.invoice_no)) FROM sales_invoice iv WHERE iv.po_id=p.po_id) invoiceReferences,
      d.received_by receivedBy,d.driver_name driverName,d.driver_contact driverPhone,d.vehicle_plate vehiclePlate,
      d.tracking_link trackingLink,NULLIF(TRIM(q.place_of_delivery),'') deliveryAddress,
      (SELECT du.full_name FROM user_account du WHERE du.user_id=d.dispatched_by_user_id) dispatchedBy
      ${preview?`,w.qr_identifier qrIdentifier,DATE_FORMAT(w.printed_at,'%Y-%m-%dT%H:%i:%s.%fZ') printedAt,
        DATE_FORMAT(d.estimated_delivery_date,'%Y-%m-%d') estimatedDeliveryDate,
        ${currentCompanyAddressSql('c.', structured)} clientAddress`:''}
      FROM ${headerFrom} WHERE d.delivery_id=? AND ${operationsShipmentEligibility}`,[target]));
  }
  return {
    list:(actor,query={})=>read(actor,()=>validateOperationsLogisticsQuery(query,now()),async(c,f)=>{
      const predicates=[operationsShipmentEligibility,f.tab==='active'?"d.status IN ('pending','in_transit')":"d.status IN ('delivered','picked_up')"],params=[];
      if(f.status){predicates.push('d.status=?');params.push(f.status);}
      if(f.method){predicates.push('d.delivery_method_id=?');params.push(f.method);}
      if(f.q){predicates.push(`(LOCATE(LOWER(?),LOWER(${jobOrderReferenceSql()}))>0 OR LOCATE(LOWER(?),LOWER(j.jo_no))>0
        OR LOCATE(LOWER(?),LOWER(w.waybill_no))>0 OR LOCATE(LOWER(?),LOWER(${purchaseOrderReferenceSql()}))>0
        OR LOCATE(LOWER(?),LOWER(p.po_no))>0 OR LOCATE(LOWER(?),LOWER(c.company_name))>0
        OR EXISTS(SELECT 1 FROM sales_invoice si WHERE si.po_id=p.po_id AND (LOCATE(LOWER(?),LOWER(si.invoice_no))>0 OR LOCATE(LOWER(?),LOWER(${invoiceReference('si.invoice_id')}))>0))
        OR EXISTS(SELECT 1 FROM delivery_item sdi JOIN job_order_item sji ON sji.jo_item_id=sdi.jo_item_id AND sji.jo_id=d.jo_id
          WHERE sdi.delivery_id=d.delivery_id AND (LOCATE(LOWER(?),LOWER(sji.item_name))>0 OR LOCATE(LOWER(?),LOWER(sji.item_code))>0 OR LOCATE(LOWER(?),LOWER(sji.enterfil_pn))>0)))`);
        params.push(...Array(11).fill(f.q));}
      if(f.from){
        if(f.tab==='active'){predicates.push('handover.occurred_at>=? AND handover.occurred_at<?');params.push(f.from,f.to);}
        else{predicates.push('((completion.occurred_at IS NOT NULL AND completion.occurred_at>=? AND completion.occurred_at<?) OR (completion.occurred_at IS NULL AND d.delivered_date>=? AND d.delivered_date<?))');params.push(f.from,f.to,f.fromDay,f.toDay);}
      }
      const where=predicates.join(' AND ');
      const meta=await one(c,`SELECT
        (SELECT JSON_OBJECT('activeDeliveries',CAST(COUNT(DISTINCT CASE WHEN d.status IN ('pending','in_transit') THEN d.delivery_id END) AS CHAR),
          'pendingDelivery',CAST(COUNT(DISTINCT CASE WHEN d.status='pending' THEN d.delivery_id END) AS CHAR),
          'delivered',CAST(COUNT(DISTINCT CASE WHEN d.status IN ('delivered','picked_up') THEN d.delivery_id END) AS CHAR)) FROM ${deliveryFrom} WHERE ${operationsShipmentEligibility}) metrics,
        (SELECT COUNT(DISTINCT d.delivery_id) FROM ${headerFrom} WHERE ${where}) total,
        (SELECT JSON_ARRAYAGG(JSON_OBJECT('id',CAST(m.methodId AS CHAR),'name',m.methodName)) FROM
          (SELECT DISTINCT dm.delivery_method_id methodId,dm.method_name methodName FROM ${deliveryFrom} WHERE ${operationsShipmentEligibility}) m) methods`,params);
      const metrics=json(meta.metrics),methods=json(meta.methods)??[];
      requireThat(metrics&&['activeDeliveries','pendingDelivery','delivered'].every(k=>typeof metrics[k]==='string'&&/^\d+$/.test(metrics[k]))&&Array.isArray(methods),'SERVICE_UNAVAILABLE');
      methods.sort((a,b)=>a.name.localeCompare(b.name)||(BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0));
      const order=f.tab==='active'?'handover.occurred_at':"COALESCE(completion.occurred_at,CAST(d.delivered_date AS DATETIME))";
      const records=await rows(c,`SELECT ${columns} FROM ${headerFrom} WHERE ${where} ORDER BY ${order} DESC,d.delivery_id DESC LIMIT ? OFFSET ?`,[...params,String(f.pageSize),String(f.offset)]);
      return ok({metrics,methods,total:String(meta.total),page:f.page,pageSize:f.pageSize,items:await shipmentItems(c,records)});
    }),
    detail:(actor,target)=>read(actor,()=>validateId(target),async c=>{
      const record=await header(c,target);if(!record)return{success:false,code:'NOT_FOUND'};
      const[result]=await shipmentItems(c,[record]);
      const events=await rows(c,`SELECT CAST(a.audit_event_id AS CHAR) id,a.action,
        DATE_FORMAT(a.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') occurredAt,u.full_name employee,
        JSON_UNQUOTE(JSON_EXTRACT(a.after_value,'$.status')) status
        FROM audit_event a LEFT JOIN user_account u ON u.user_id=a.actor_user_id
        WHERE (a.subject_type='delivery' AND a.subject_id=? AND a.action IN ('delivery.created','delivery.handed_off','delivery.status_changed','delivery.sent_to_client','delivery.tracking_updated'))
        OR (a.subject_type='signed_delivery_receipt' AND a.action='delivery_receipt.signed' AND EXISTS(
          SELECT 1 FROM signed_delivery_receipt sr JOIN delivery_receipt dr ON dr.delivery_receipt_id=sr.delivery_receipt_id WHERE sr.signed_dr_id=a.subject_id AND dr.delivery_id=?))
        ORDER BY a.occurred_at,a.audit_event_id`,[target,target]);
      const files=await rows(c,`SELECT CAST(doc.document_id AS CHAR) id,'receipt' kind,dr.dr_no reference,
        doc.file_name filename,doc.mime_type mimeType,doc.storage_status storageStatus,CAST(doc.size_bytes AS CHAR) sizeBytes
        FROM delivery_receipt dr LEFT JOIN document doc ON doc.document_id=dr.document_id WHERE dr.delivery_id=?
        UNION ALL SELECT CAST(doc.document_id AS CHAR),'signed-receipt',dr.dr_no,doc.file_name,doc.mime_type,doc.storage_status,CAST(doc.size_bytes AS CHAR)
        FROM signed_delivery_receipt sr JOIN delivery_receipt dr ON dr.delivery_receipt_id=sr.delivery_receipt_id
        LEFT JOIN document doc ON doc.document_id=sr.document_id WHERE dr.delivery_id=? AND sr.received_at IS NOT NULL`,[target,target]);
      return ok({...result,invoiceReferences:json(result.invoiceReferences)??[],events,documents:files.map(f=>({id:f.id,kind:f.kind,reference:f.reference,
        filename:f.filename,mimeType:f.mimeType,available:Boolean(f.id&&f.storageStatus==='available'&&f.filename&&['application/pdf','image/png','image/jpeg'].includes(f.mimeType)&&Number(f.sizeBytes)>0)}))});
    }),
    waybill:(actor,target)=>read(actor,()=>validateId(target),async c=>{
      const r=await header(c,target,true);if(!r?.waybillId)return{success:false,code:'NOT_FOUND'};
      const[result]=await shipmentItems(c,[r]);const invoices=json(r.invoiceReferences)??[];
      return ok({id:r.id,jobOrderId:r.jobOrderId,jobOrderReference:r.jo,companyName:r.client,purchaseOrderReference:r.po,
        salesInvoiceReference:invoices.length===1?invoices[0].reference:null,deliveryMethodLabel:r.method,clientAddress:r.clientAddress,deliveryAddress:r.deliveryAddress,
        dispatchedAt:r.dispatchDate,estimatedDeliveryDate:r.estimatedDeliveryDate,waybillItems:result.quantity===null?[]:result.items.map(i=>({name:i.name,quantity:i.quantity})),
        waybills:[{id:r.waybillId,shipmentId:r.id,reference:r.waybill,qrIdentifier:r.qrIdentifier,printedAt:r.printedAt}]});
    }),
    document:async(actor,target,fileId)=>{
      const checked=await read(actor,()=>{validateId(target);validateId(fileId);},async c=>{
        const relation=await one(c,`SELECT CAST(d.delivery_id AS CHAR) id FROM ${deliveryFrom} WHERE d.delivery_id=? AND ${operationsShipmentEligibility}`,[target]);
        return relation?ok(relation):{success:false,code:'NOT_FOUND'};
      });
      if(!checked.success)return checked;
      try{const result=await documents.retrieveDeliveryDocument({actor,deliveryId:target,fileId});
        if(!result.success)return result;
        const f=result.data;requireThat(validateDocumentBuffer({buffer:f.buffer,filename:f.originalFilename,mimeType:f.mimeType,kind:'deliveryReceipt'}).success,'DOCUMENT_RETRIEVAL_FAILED');return result;
      }catch(e){return failure(e);}
    }
  };
}
