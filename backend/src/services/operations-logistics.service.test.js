import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createOperationsLogisticsService,validateOperationsLogisticsQuery,operationsShipmentEligibility} from './operations-logistics.service.js';
import {createOperationsLogisticsRouter} from '../routes/operations-logistics.routes.js';
import {createDocumentWorkflowsService} from './document-workflows.service.js';
import {logisticsHandoffPredicate} from '../phase2/logistics.js';
import {hasPermission} from '../config/permissions.js';

const actor={userId:'9',roleCode:'operations',accountType:'employee'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=','base64');
const base={id:'1',jobOrderId:'100',jo:'JO-100',waybillId:'5',waybill:'WB-ABC',client:'Client',methodId:'1',method:'Vehicle',status:'pending',handedOffAt:'2026-12-04T20:00:00.000000Z',dispatchDate:null,completionDate:null,completedAt:null,completedBy:null,handed:true,printed:true,availableDR:true,po:'PO-100',invoiceReferences:[{reference:'INV-001',legacyReference:'SI-LEGACY'}],receivedBy:null,driverName:'Driver',driverPhone:'Recorded driver phone',vehiclePlate:'TEST',trackingLink:null,deliveryAddress:'Recorded address',dispatchedBy:null};
const line={id:'91',deliveryId:'1',ownedItemId:'81',itemName:'Filter',quantity:'3',itemCode:'FG-A',enterFilPN:'PN-A'};
const valid=r=>r.handed&&r.printed&&r.availableDR&&['pending','in_transit','delivered','picked_up'].includes(r.status);
const now=()=>new Date('2026-12-05T02:00:00Z');
function fixture({records=[base],lines=[line],fail=false,jsonStrings=false,documents,role='operations'}={}){
  const calls=[],storageCalls=[];
  const clean=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!['handed','printed','availableDR'].includes(k)));
  function filtered(sql,params){
    const where=sql.slice(sql.lastIndexOf('WHERE d.status IN'));
    let result=records.filter(valid).filter(r=>where.includes("AND d.status IN ('pending','in_transit')")?['pending','in_transit'].includes(r.status):['delivered','picked_up'].includes(r.status));
    let index=0;if(where.includes('AND d.status=?')){const status=params[index++];result=result.filter(r=>r.status===status);}
    if(where.includes('AND d.delivery_method_id=?')){const method=params[index++];result=result.filter(r=>r.methodId===method);}
    if(where.includes('LOCATE(LOWER(?)')){const q=params[index].toLowerCase();index+=11;result=result.filter(r=>[r.jo,r.waybill,r.po,r.client,...r.invoiceReferences.flatMap(i=>[i.reference,i.legacyReference]),...lines.filter(l=>l.deliveryId===r.id&&l.ownedItemId).flatMap(i=>[i.itemName,i.itemCode,i.enterFilPN])].some(v=>v?.toLowerCase().includes(q)));}
    if(where.includes('handover.occurred_at>=?')){const from=Date.parse(params[index++].replace(' ','T')+'Z'),to=Date.parse(params[index++].replace(' ','T')+'Z');result=result.filter(r=>Date.parse(r.handedOffAt)>=from&&Date.parse(r.handedOffAt)<to);}
    if(where.includes('completion.occurred_at>=?')){const from=Date.parse(params[index++].replace(' ','T')+'Z'),to=Date.parse(params[index++].replace(' ','T')+'Z'),fromDay=params[index++],toDay=params[index++];result=result.filter(r=>r.completedAt?Date.parse(r.completedAt)>=from&&Date.parse(r.completedAt)<to:r.completionDate>=fromDay&&r.completionDate<toDay);}
    return result;
  }
  const c={async query(sql){calls.push({sql});return [[]];},async execute(sql,params=[]){
    calls.push({sql,params});assert.match(sql.trim(),/^SELECT/);if(fail)throw Error('Private SQL details');
    if(sql.includes(') metrics,')){
      const all=records.filter(valid);const metrics={activeDeliveries:String(all.filter(r=>['pending','in_transit'].includes(r.status)).length),pendingDelivery:String(all.filter(r=>r.status==='pending').length),delivered:String(all.filter(r=>['delivered','picked_up'].includes(r.status)).length)};
      const selected=sql.split(') metrics,')[1].split(') total,')[0];
      const methods=[...new Map(all.map(r=>[r.methodId,{id:r.methodId,name:r.method}])).values()];
      return [[{metrics:jsonStrings?JSON.stringify(metrics):metrics,total:filtered(selected,params).length,methods:jsonStrings?JSON.stringify(methods):methods}]];
    }
    if(sql.includes('FROM user_account u JOIN role r'))return [[{userId:'9',roleCode:role,status:'active',mustChangePassword:0,clientId:role==='client'?'44':null,clientStatus:'active'}]];
    if(sql.includes('FROM document d JOIN delivery_receipt dr')){
      const[file,delivery]=params;const record=records.find(r=>r.id===delivery&&valid(r));
      assert.match(sql,/dr.document_id=d.document_id OR sr.document_id=d.document_id/);
      if(role==='operations'){assert.match(sql,/ha?dr|hdr/);assert.ok(sql.includes("dx.status IN ('pending','in_transit','delivered','picked_up')"));assert.ok(sql.includes('sr.received_at IS NOT NULL'));}
      const storedFile={701:{delivery:'1',received:true},702:{delivery:'1',received:true},703:{delivery:'1',received:false}}[file];
      return[record&&storedFile?.delivery===delivery&&(role!=='operations'||storedFile.received)?[{originalFilename:'receipt.png',mimeType:'image/png',bucketName:'local',objectKey:'test-only/receipt.png',generation:null}]:[]];
    }
    if(sql.includes('FROM delivery_item di JOIN delivery d'))return [lines.filter(l=>params.includes(l.deliveryId))];
    if(sql.includes('FROM audit_event a LEFT JOIN user_account u'))return [[{id:'901',action:'delivery.handed_off',occurredAt:base.handedOffAt,employee:'Warehouse Employee',status:null}]];
    if(sql.includes("'receipt' kind"))return [[{id:'701',kind:'receipt',reference:'DR-1',filename:'receipt.png',mimeType:'image/png',storageStatus:'available',sizeBytes:String(png.length)}]];
    if(sql.includes('invoiceReferences')){
      const r=records.find(r=>r.id===params[0]&&valid(r));return[r?[{...clean(r),qrIdentifier:sql.includes('qrIdentifier')?'QR-STORED':undefined,printedAt:sql.includes('qrIdentifier')?'2026-12-04T01:00:00Z':undefined,estimatedDeliveryDate:null,clientAddress:'Persisted client address'}]:[]];
    }
    if(sql.includes('SELECT CAST(d.delivery_id AS CHAR) id FROM'))return [records.filter(r=>r.id===params[0]&&valid(r)).map(r=>({id:r.id}))];
    if(sql.includes('completed_user.full_name completedBy')){const result=filtered(sql,params),size=Number(params.at(-2)),offset=Number(params.at(-1));return[result.slice(offset,offset+size).map(r=>{
      const row=clean(r);for(const key of ['po','invoiceReferences','receivedBy','driverName','driverPhone','vehiclePlate','trackingLink','deliveryAddress','dispatchedBy'])delete row[key];return row;
    })];}
    throw Error('Unexpected SELECT');
  },async rollback(){calls.push({sql:'ROLLBACK'});},release(){},destroy(){}};
  const db={async getConnection(){return c;}};const storage={async get(args){storageCalls.push(args);return{buffer:png,mimeType:'image/png',generation:null};}};
  const service=createOperationsLogisticsService({db,storage,documents,now});return{db,storage,calls,storageCalls,service,records};
}
test('Counters count distinct eligible shipments, including multiple deliveries for the same JO',async()=>{
  const records=[base,{...base,id:'2',status:'in_transit'},{...base,id:'3',status:'delivered'},{...base,id:'4',status:'picked_up'},{...base,id:'5',status:'cancelled'}];
  const h=fixture({records});const r=await h.service.list(actor);assert.equal(r.success,true);assert.deepEqual(r.data.metrics,{activeDeliveries:'2',pendingDelivery:'1',delivered:'2'});assert.equal(r.data.items.length,2);
  const meta=h.calls.find(c=>c.sql.includes(') metrics,')).sql;assert.ok(meta.includes(logisticsHandoffPredicate));assert.match(meta,/COUNT\(DISTINCT CASE/);
});
test('Handoff audit, printed waybill and available DR are each required; production-ready alone is excluded',async()=>{
  const records=[base,...['handed','printed','availableDR'].map((key,i)=>({...base,id:String(i+2),[key]:false}))];const r=await fixture({records}).service.list(actor);
  assert.equal(r.data.metrics.activeDeliveries,'1');assert.equal(r.data.total,'1');
});
test('Complete counters are independent of filters and pagination beyond the old 100-row cap',async()=>{
  const records=Array.from({length:125},(_,i)=>({...base,id:String(i+1)}));const h=fixture({records});let r=await h.service.list(actor,{page:'2'});
  assert.equal(r.data.metrics.activeDeliveries,'125');assert.equal(r.data.items.length,25);assert.equal(r.data.total,'125');
  r=await h.service.list(actor,{q:'no-match'});assert.equal(r.data.total,'0');assert.equal(r.data.metrics.activeDeliveries,'125');
});
test('Partial shipment quantities and multi-line summaries reuse Logistics aggregation without duplicate sums',async()=>{
  const h=fixture({records:[base,{...base,id:'2'}],lines:[line,line,{...line,id:'92',deliveryId:'2',quantity:'2'},{...line,id:'93',deliveryId:'2',ownedItemId:'82',itemName:'Second',quantity:'1.125'}]});
  const r=await h.service.list(actor);assert.deepEqual(r.data.items.map(r=>r.quantity),['3','3.125']);assert.equal(r.data.items[1].itemSummary,'Filter +1 more');
  const sql=h.calls.find(c=>c.sql.includes('FROM delivery_item di JOIN delivery d')).sql;assert.match(sql,/ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id/);
});
test('Invalid allocation ownership yields unavailable quantities, not another JO product',async()=>{
  const r=await fixture({lines:[{...line,ownedItemId:null,itemName:null}]}).service.list(actor);assert.equal(r.data.items[0].quantity,null);assert.equal(r.data.items[0].itemSummary,null);assert.deepEqual(r.data.items[0].items,[]);
});
test('History preserves delivered/picked-up statuses and actual completion evidence without timestamp substitution',async()=>{
  const r=await fixture({records:[{...base,status:'picked_up',completedAt:'2026-12-04T18:00:00.000000Z',completionDate:'2026-12-04',completedBy:'Actual Employee'}]}).service.list(actor,{tab:'history'});
  assert.equal(r.data.items[0].status,'picked_up');assert.equal(r.data.items[0].completedAt,'2026-12-04T18:00:00.000000Z');assert.equal(r.data.items[0].completedBy,'Actual Employee');
  const noDate=await fixture({records:[{...base,status:'delivered'}]}).service.list(actor,{tab:'history'});assert.equal(noDate.data.items[0].completedAt,null);assert.equal(noDate.data.items[0].completionDate,null);
});
test('JO, waybill, PO, invoice, client and product searches are server-side and parameterized',async()=>{
  const h=fixture();for(const q of ['JO-100','WB-ABC','PO-100','INV-001','SI-LEGACY','Client','Filter','FG-A','PN-A'])assert.equal((await h.service.list(actor,{q})).data.total,'1',q);
  const sql=h.calls.find(c=>c.sql.includes(') metrics,')&&c.params.length).sql;assert.doesNotMatch(sql,/WB-ABC|SI-LEGACY/);assert.match(sql,/EXISTS\(SELECT 1 FROM sales_invoice/);assert.doesNotMatch(sql,/total_amount|payment_transaction/);
});
test('Method and status filters retain complete tab totals and historical methods regardless of active lookup status',async()=>{
  const r=await fixture({records:[base,{...base,id:'2',status:'in_transit',methodId:'2',method:'Inactive Historical Courier'}]}).service.list(actor,{status:'in_transit',method:'2'});
  assert.equal(r.data.total,'1');assert.equal(r.data.metrics.activeDeliveries,'2');assert.equal(r.data.methods[0].name,'Inactive Historical Courier');
});
test('Manila date boundaries use completion events or recorded completion dates only',async()=>{
  const records=[{...base,id:'1',status:'delivered',completedAt:'2026-12-04T17:00:00.000000Z'},{...base,id:'2',status:'picked_up',completionDate:'2026-12-05'},
    {...base,id:'3',status:'delivered',completedAt:'2026-12-04T15:59:00.000000Z'},{...base,id:'4',status:'delivered'}];
  const r=await fixture({records}).service.list(actor,{tab:'history',dateFilter:'today'});assert.deepEqual(r.data.items.map(r=>r.id),['1','2']);assert.equal(r.data.metrics.delivered,'4');
  const range=validateOperationsLogisticsQuery({dateFilter:'today'},new Date('2026-12-31T16:00:00Z'));assert.equal(range.from,'2026-12-31 16:00:00');assert.equal(range.toDay,'2027-01-02');
});
test('Native and string JSON results are handled and empty data returns real zeros',async()=>{
  for(const jsonStrings of [false,true]){const r=await fixture({records:[],jsonStrings}).service.list(actor);assert.deepEqual(r.data.metrics,{activeDeliveries:'0',pendingDelivery:'0',delivered:'0'});assert.deepEqual(r.data.items,[]);}
});
test('A populated list uses three bulk SELECTs inside one read-only snapshot',async()=>{
  const h=fixture();await h.service.list(actor);assert.equal(h.calls.filter(c=>c.sql.trim().startsWith('SELECT')).length,3);assert.ok(h.calls.some(c=>c.sql==='START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));assert.equal(h.calls.at(-1).sql,'ROLLBACK');
});
test('Invalid queries/IDs and unauthorized roles fail before database access',async()=>{
  const s=createOperationsLogisticsService({db:null});
  for(const roleCode of ['warehouse','logistics','sales','production','accounting','owner','admin','client'])assert.equal((await s.list({...actor,roleCode})).code,'FORBIDDEN');
  assert.equal((await s.list({...actor,accountType:'client'})).code,'FORBIDDEN');
  for(const q of [{tab:'x'},{page:'0'},{pageSize:'101'},{status:'picked_up'},{method:'0'},{q:['bad']},{dateFilter:'bad'},{unknown:'x'}])assert.equal((await s.list(actor,q)).code,'VALIDATION_ERROR');
  assert.equal((await s.detail(actor,'0')).code,'VALIDATION_ERROR');
});
test('Detail drawer projection contains references, shipment history and document metadata without finance/storage internals',async()=>{
  const r=await fixture().service.detail(actor,'1');assert.equal(r.success,true);assert.equal(r.data.po,'PO-100');assert.equal(r.data.invoiceReferences[0].reference,'INV-001');
  assert.equal(r.data.documents[0].available,true);assert.equal(r.data.events[0].employee,'Warehouse Employee');assert.equal(r.data.items[0].quantity,'3');
  assert.doesNotMatch(JSON.stringify(r.data),/objectKey|bucketName|invoiceAmount|total_amount|approval_status|QR-STORED/);
});
test('Canonical waybill viewing uses the stored identifiers and actual shipment items without writes',async()=>{
  const r=await fixture().service.waybill(actor,'1');assert.equal(r.success,true);assert.equal(r.data.waybills[0].qrIdentifier,'QR-STORED');assert.equal(r.data.waybillItems[0].quantity,'3');assert.equal(r.data.id,'1');assert.equal(r.data.deliveryAddress,'Recorded address');
});
test('Operations document retrieval is opt-in, handoff- and relationship-scoped, and rejects cross-shipment files before storage',async()=>{
  const h=fixture({records:[base,{...base,id:'2'}]});const disabled=createDocumentWorkflowsService({db:h.db,storage:h.storage});
  assert.equal((await disabled.retrieveDeliveryDocument({actor,deliveryId:'1',fileId:'701'})).code,'FORBIDDEN');assert.equal(h.storageCalls.length,0);
  assert.equal((await h.service.document(actor,'1','999')).code,'NOT_FOUND');assert.equal(h.storageCalls.length,0);
  assert.equal((await h.service.document(actor,'999','701')).code,'NOT_FOUND');assert.equal(h.storageCalls.length,0);
  assert.equal((await h.service.document(actor,'2','701')).code,'NOT_FOUND');assert.equal(h.storageCalls.length,0);
  assert.equal((await h.service.document(actor,'1','703')).code,'NOT_FOUND');assert.equal(h.storageCalls.length,0);
  const file=await h.service.document(actor,'1','701');assert.equal(file.success,true);assert.deepEqual(file.data.buffer,png);assert.equal(h.storageCalls.length,1);
  assert.equal((await h.service.document(actor,'1','702')).success,true);assert.equal(h.storageCalls.length,2);
  assert.equal((await fixture({records:[{...base,availableDR:false}]}).service.document(actor,'1','701')).code,'NOT_FOUND');
});
test('Existing Accounting and Logistics document-read scopes remain available without enabling Operations globally',async()=>{
  for(const role of ['accounting','logistics']){const h=fixture({role});const reader=createDocumentWorkflowsService({db:h.db,storage:h.storage});const r=await reader.retrieveDeliveryDocument({actor:{...actor,roleCode:role},deliveryId:'1',fileId:'701'});assert.equal(r.success,true);}
});
test('Unavailable database responses never return zero metrics',async()=>{
  const r=await fixture({fail:true}).service.list(actor);assert.equal(r.code,'SERVICE_UNAVAILABLE');assert.equal(r.data,undefined);
});
async function http(t,{role='operations',accountType='employee',denied=false,fail=false}={}){
  const token='d'.repeat(64),h=fixture({fail}),app=express();app.use('/api/operations/logistics',createOperationsLogisticsRouter({service:h.service,
    permissionChecker:(r,k,a)=>!denied&&hasPermission(r,k,a),validateSessionService:async v=>v===token?{userId:'9',sessionId:'1',roleCode:role,accountType,active:1}:null,updateSessionActivityService:async()=>true}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>server.close(resolve)));
  return{h,request:(path='',method='GET',auth=true)=>fetch(`http://127.0.0.1:${server.address().port}/api/operations/logistics${path}`,{method,headers:auth?{Cookie:`enterflow_session=${token}`}:{}})};
}
test('HTTP routes enforce authentication, employee/Operations identity and delivery read permissions',async t=>{
  assert.equal((await(await http(t)).request('','GET',false)).status,401);
  for(const role of ['warehouse','logistics','sales','production','accounting','owner','admin','client'])assert.equal((await(await http(t,{role})).request()).status,403);
  assert.equal((await(await http(t,{accountType:'client'})).request()).status,403);assert.equal((await(await http(t,{denied:true})).request()).status,403);
});
test('Operations mutation attempts are rejected before service, database or storage access',async t=>{
  const {h,request}=await http(t);for(const method of ['POST','PUT','PATCH','DELETE'])for(const path of ['','/1','/1/dispatch','/1/status','/1/signed-receipt'])assert.equal((await request(path,method)).status,403);assert.equal(h.calls.length,0);assert.equal(h.storageCalls.length,0);
});
test('HTTP responses use no-store envelopes, secure file headers and safe 400/404/503 errors',async t=>{
  const{request}=await http(t);for(const path of ['','/1','/1/waybill']){const r=await request(path);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).success,true);}
  const file=await request('/1/files/701');assert.equal(file.status,200);assert.match(file.headers.get('content-security-policy'),/sandbox/);assert.equal(file.headers.get('x-content-type-options'),'nosniff');assert.deepEqual(Buffer.from(await file.arrayBuffer()),png);
  assert.equal((await request('/1/files/999')).status,404);assert.equal((await request('?page=0')).status,400);const error=await(await http(t,{fail:true})).request();assert.equal(error.status,503);assert.doesNotMatch(await error.text(),/Private SQL/);
});
