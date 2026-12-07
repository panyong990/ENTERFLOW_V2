import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createOperationsWaybillsService,validateOperationsWaybillQuery,operationsReadyEligibility} from './operations-waybills.service.js';
import {createOperationsWaybillsRouter} from '../routes/operations-waybills.routes.js';
import {createWarehouseRouter} from '../routes/warehouse.routes.js';
import {hasPermission} from '../config/permissions.js';

const actor={userId:'9',accountType:'employee',roleCode:'operations'};
const now=()=>new Date('2026-12-05T02:00:00Z');
const base={id:'1',jobOrderId:'100',jo:'JO-100',waybillId:'5',waybill:'WB-ABC',client:'Client',methodId:'1',method:'Vehicle',shipmentStatus:'pending',jobStatus:'ready_for_dispatch',po:'PO-100',contact:'Contact',createdAt:'2026-12-05T00:00:00.000000Z',processedAt:null,processedBy:null,completed:true,archived:false,rejected:false,handedOff:false,validItems:true};
const allocation={deliveryId:'1',id:'91',itemId:'81',name:'Filter',quantity:'3',itemCode:'FG-A',enterFilPN:'PN-A',owned:true};
const eligible=r=>r.shipmentStatus==='pending'&&r.jobStatus==='ready_for_dispatch'&&r.completed&&!r.archived&&!r.rejected&&!r.handedOff&&!r.processedAt&&r.validItems;
function fixture({records=[base],allocations=[allocation],fail=false}={}) {
  const calls=[];
  const publicRow=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!['completed','archived','rejected','handedOff','validItems'].includes(k)));
  function filtered(sql,params) {
    const history=sql.includes('JOIN audit_event a');
    let result=records.filter(history?r=>Boolean(r.processedAt):eligible);
    let index=0;
    if(sql.includes('LOCATE(LOWER(?)')) {
      const q=params[index].toLowerCase();index+=6;
      result=result.filter(r=>[r.jo,r.waybill,r.client,...allocations.filter(a=>a.deliveryId===r.id).flatMap(a=>[a.name,a.itemCode,a.enterFilPN])].some(v=>v?.toLowerCase().includes(q)));
    }
    if(sql.includes('AND d.delivery_method_id=?')) {const method=params[index++];result=result.filter(r=>r.methodId===method);}
    for(const op of ['>=','<']) if(sql.includes((history?'a.occurred_at':'d.created_at')+op+'?')) {
      const boundary=params[index++].replace(' ','T')+'Z';result=result.filter(r=>op==='>='?(history?r.processedAt:r.createdAt)>=boundary:(history?r.processedAt:r.createdAt)<boundary);
    }
    return result;
  }
  const c={async query(sql){calls.push({sql});return [[]];},async execute(sql,params=[]) {
    calls.push({sql,params});assert.match(sql.trim(),/^SELECT/);if(fail)throw Error('Private SQL details');
    if(sql.includes(') ready,'))return [[{ready:records.filter(eligible).length,history:records.filter(r=>r.processedAt).length,
      total:filtered(sql.slice(0,sql.indexOf(') total,')),params).length,methods:[{id:'1',name:'Vehicle'},{id:'2',name:'Courier'}]}]];
    if(sql.includes('FROM delivery_method ORDER'))return [[{id:'1',name:'Vehicle'},{id:'2',name:'Courier'}]];
    if(sql.includes('w.qr_identifier qrIdentifier')) {
      const r=records.find(r=>r.id===params[0]&&(eligible(r)||r.processedAt));
      return [r?[{...publicRow(r),qrIdentifier:'QR-STORED',printedAt:'2026-12-04T00:00:00.000Z',clientAddress:'Current company address',deliveryAddress:'Recorded destination',salesInvoiceReference:'INV-100',dispatchedAt:null,estimatedDeliveryDate:null}]:[]];
    }
    if(sql.includes('COUNT(DISTINCT d.delivery_id) total'))return [[{total:filtered(sql,params).length}]];
    if(sql.includes('FROM delivery_item di JOIN delivery d'))return [allocations.filter(a=>params.includes(a.deliveryId)&&a.owned).map(({owned,...a})=>a)];
    if(sql.includes('c.company_name client')) {const size=Number(params.at(-2)),offset=Number(params.at(-1));return [filtered(sql,params).slice(offset,offset+size).map(publicRow)];}
    throw Error('Unexpected SELECT');
  },async rollback(){calls.push({sql:'ROLLBACK'});},release(){},destroy(){}};
  const db={async getConnection(){return c;}};
  return {calls,records,service:createOperationsWaybillsService({db,now}),db};
}
test('Ready excludes cancelled, archived, uncompleted, processed, handed-off and wrongly-owned records',async()=>{
  const records=[base,...[{shipmentStatus:'cancelled'},{jobStatus:'cancelled'},{archived:true},{completed:false},{rejected:true},{handedOff:true},{validItems:false},{processedAt:'2026-12-05T01:00:00.000000Z'}].map((values,i)=>({...base,id:String(i+2),...values}))];
  const h=fixture({records});const result=await h.service.list(actor);
  assert.equal(result.data.counts.ready,'1');assert.equal(result.data.counts.history,'1');assert.equal(result.data.items.length,1);
  const sql=h.calls.find(c=>c.sql.includes(') ready,')).sql;
  assert.ok(sql.includes(operationsReadyEligibility));assert.match(sql,/handed.action='delivery.handed_off'/);
  assert.match(sql,/owned.jo_item_id IS NULL/);assert.match(sql,/verified.action='waybill.scan_verified'/);
});
test('Partial shipments for the same JO retain their own products and allocated quantities',async()=>{
  const h=fixture({records:[base,{...base,id:'2',waybillId:'6',waybill:'WB-DEF'}],allocations:[allocation,{...allocation,id:'92',deliveryId:'2',quantity:'2'},{...allocation,id:'93',deliveryId:'2',itemId:'82',name:'Second item',quantity:'7'}]});
  const r=await h.service.list(actor);assert.equal(r.data.counts.ready,'2');
  assert.deepEqual(r.data.items.map(i=>i.items.map(a=>a.quantity)),[['3'],['2','7']]);
  const sql=h.calls.find(c=>c.sql.includes('FROM delivery_item di JOIN delivery d')).sql;
  assert.match(sql,/ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id/);
});
test('Repeated allocation joins do not multiply product quantities',async()=>{
  const r=await fixture({allocations:[allocation,allocation]}).service.list(actor);assert.equal(r.data.items[0].items.length,1);
});
test('History uses the Warehouse first verified scan and recorded employee, not shipment date',async()=>{
  const records=[{...base,processedAt:'2026-12-04T04:05:06.000000Z',processedBy:'Recorded Warehouse Employee',shipmentStatus:'delivered'}];
  const h=fixture({records});const r=await h.service.list(actor,{tab:'history'});
  assert.equal(r.data.items[0].processedAt,records[0].processedAt);assert.equal(r.data.items[0].processedBy,records[0].processedBy);
  const sql=h.calls.find(c=>c.sql.includes('u.full_name processedBy')).sql;
  assert.match(sql,/first_scan.action='waybill.scan_verified'/);assert.match(sql,/ORDER BY first_scan.occurred_at ASC, first_scan.audit_event_id ASC LIMIT 1/);
});
test('Counters are complete and independent of page, tab and search results',async()=>{
  const records=Array.from({length:60},(_,i)=>({...base,id:String(i+1),waybillId:String(i+100)}));records.push({...base,id:'70',processedAt:'2026-12-04T00:00:00.000000Z'});
  const h=fixture({records});let r=await h.service.list(actor,{page:'2'});
  assert.equal(r.data.counts.ready,'60');assert.equal(r.data.items.length,25);assert.equal(r.data.total,'60');
  r=await h.service.list(actor,{q:'no-match'});assert.equal(r.data.total,'0');assert.equal(r.data.counts.ready,'60');assert.equal(r.data.counts.history,'1');
});
test('Search, method and custom date filters use parameterized SQL and Manila boundaries',async()=>{
  const h=fixture();const r=await h.service.list(actor,{q:'FG-A',method:'1',dateFilter:'custom',from:'2026-12-05',to:'2026-12-05'});
  assert.equal(r.success,true);assert.equal(r.data.total,'1');
  const calls=h.calls.filter(c=>c.sql.includes('LOCATE(LOWER(?)'));
  assert.deepEqual(calls[0].params,['FG-A','FG-A','FG-A','FG-A','FG-A','FG-A','1','2026-12-04 16:00:00','2026-12-05 16:00:00']);
  assert.doesNotMatch(calls[0].sql,/FG-A/);
  assert.equal((await h.service.list(actor,{method:'2'})).data.total,'0');
});
test('Relative date filters use calendar days across month/year/leap boundaries',()=>{
  const r=validateOperationsWaybillQuery({dateFilter:'7days'},new Date('2026-12-31T16:00:00Z'));
  assert.equal(r.from,'2026-12-25 16:00:00');assert.equal(r.to,'2027-01-01 16:00:00');
  assert.equal(validateOperationsWaybillQuery({dateFilter:'today'},new Date('2028-02-28T16:00:00Z')).from,'2028-02-28 16:00:00');
});
test('Malformed query parameters/IDs fail before a database checkout',async()=>{
  const s=createOperationsWaybillsService({db:null});
  for(const q of [{page:'0'},{pageSize:'101'},{q:['x']},{method:'0'},{tab:'other'},{dateFilter:'custom'},{dateFilter:'custom',from:'2026-02-30'},{dateFilter:'custom',from:'2026-12-07',to:'2026-12-01'},{unknown:'x'}])assert.equal((await s.list(actor,q)).code,'VALIDATION_ERROR');
  assert.equal((await s.detail(actor,'1 OR 1=1')).code,'VALIDATION_ERROR');
});
test('Database errors are unavailable, not fabricated zero counts',async()=>{
  const r=await fixture({fail:true}).service.list(actor);assert.equal(r.code,'SERVICE_UNAVAILABLE');assert.equal(r.data,undefined);
});
test('A list is bounded to three read-only SELECTs without per-record requests',async()=>{
  const h=fixture();await h.service.list(actor);
  assert.equal(h.calls.filter(c=>c.sql.trim().startsWith('SELECT')).length,3);
  assert.ok(h.calls.some(c=>c.sql==='START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));assert.equal(h.calls.at(-1).sql,'ROLLBACK');
});
test('Warehouse processing and handoff are reflected on the next read without mirrored state',async()=>{
  const r={...base};const h=fixture({records:[r]});assert.equal((await h.service.list(actor)).data.counts.ready,'1');
  r.processedAt='2026-12-05T01:00:00.000000Z';r.processedBy='Warehouse';assert.equal((await h.service.list(actor)).data.counts.ready,'0');
  assert.equal((await h.service.list(actor,{tab:'history'})).data.counts.history,'1');
});
test('Detail projection excludes QR and storage internals; preview uses only the existing stored waybill',async()=>{
  const h=fixture();const d=await h.service.detail(actor,'1');assert.equal(d.success,true);assert.equal(d.data.items[0].quantity,'3');
  assert.equal('qrIdentifier'in d.data,false);assert.equal('clientAddress'in d.data,false);
  const w=await h.service.waybill(actor,'1');assert.equal(w.data.waybills[0].qrIdentifier,'QR-STORED');assert.equal(w.data.waybills[0].id,'5');
  assert.equal(w.data.deliveryAddress,'Recorded destination');
  assert.equal(w.data.clientAddress,'Current company address');
  assert.equal((await h.service.waybill(actor,'999')).code,'NOT_FOUND');
  assert.equal((await fixture({records:[{...base,waybillId:null,waybill:null}]}).service.waybill(actor,'1')).code,'NOT_FOUND');
});
test('Ineligible and unknown records cannot retrieve details or waybills',async()=>{
  const h=fixture({records:[{...base,archived:true}]});
  for(const target of ['1','999']){
    assert.equal((await h.service.detail(actor,target)).code,'NOT_FOUND');
    assert.equal((await h.service.waybill(actor,target)).code,'NOT_FOUND');
  }
});
test('Waybill monitoring exposes no JO document retrieval methods',()=>{
  const h=fixture();
  assert.equal(typeof h.service.jobDocuments,'undefined');
  assert.equal(typeof h.service.retrieveJobDocument,'undefined');
  assert.deepEqual(
    Object.keys(h.service).sort(),
    ['detail','list','waybill']
  );
  assert.equal(h.calls.length,0);
});
test('All non-Operations roles, client accounts and missing read permissions are rejected',async()=>{
  const s=createOperationsWaybillsService({db:null});
  for(const roleCode of ['warehouse','logistics','sales','production','accounting','owner','admin','client'])assert.equal((await s.list({...actor,roleCode})).code,'FORBIDDEN');
  assert.equal((await s.list({...actor,accountType:'client'})).code,'FORBIDDEN');
  for(const denied of ['deliveries','production'])assert.equal((await createOperationsWaybillsService({db:null,permissionChecker:(r,k)=>k!==denied}).list(actor)).code,'FORBIDDEN');
});
test('Removed JO document endpoints return 404 without database access',async t=>{
  const {h,request}=await http(t);
  for(const endpoint of [
    '/api/operations/waybills/1/job-documents',
    '/api/operations/waybills/1/job-items/81/files/701'
  ]){
    assert.equal((await request(endpoint)).status,404);
  }
  assert.equal(h.calls.length,0);
});

async function http(t,{role='operations',accountType='employee',denied='',fail=false}={}) {
  const token='c'.repeat(64),h=fixture({fail}),app=express();
  const auth={validateSessionService:async v=>v===token?{userId:'9',sessionId:'1',active:1,roleCode:role,accountType}:null,updateSessionActivityService:async()=>true};
  const checker=(r,k,a)=>k!==denied&&hasPermission(r,k,a);
  app.use('/api/operations/waybills',createOperationsWaybillsRouter({...auth,service:h.service,permissionChecker:checker}));
  app.use('/api/warehouse',createWarehouseRouter({...auth,permissionChecker:checker}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>server.close(resolve)));
  return{h,request:(path,method='GET',authenticated=true)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{method,headers:authenticated?{Cookie:`enterflow_session=${token}`}:{}})};
}
test('HTTP authentication, employee/role and resource permissions are enforced',async t=>{
  assert.equal((await(await http(t)).request('/api/operations/waybills','GET',false)).status,401);
  for(const role of ['warehouse','logistics','sales','production','accounting','owner','admin','client'])assert.equal((await(await http(t,{role})).request('/api/operations/waybills')).status,403);
  assert.equal((await(await http(t,{accountType:'client'})).request('/api/operations/waybills')).status,403);
  for(const denied of ['deliveries','production'])assert.equal((await(await http(t,{denied})).request('/api/operations/waybills')).status,403);
});
test('All monitoring mutation methods and Warehouse execution endpoints deny Operations before service calls',async t=>{
  const {h,request}=await http(t);
  for(const method of ['POST','PUT','PATCH','DELETE'])for(const path of ['/api/operations/waybills','/api/operations/waybills/1/print','/api/operations/waybills/1/pack'])assert.equal((await request(path,method)).status,403);
  assert.equal((await request('/api/warehouse/shipments/1/waybill/scan','POST')).status,403);assert.equal(h.calls.length,0);
});
test('HTTP list/detail/preview envelopes are no-store, invalid input is 400, unknown records 404 and failures sanitized',async t=>{
  const{request}=await http(t);for(const path of ['/api/operations/waybills','/api/operations/waybills/1','/api/operations/waybills/1/waybill']){const r=await request(path);assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).success,true);}
  assert.equal((await request('/api/operations/waybills?page=0')).status,400);assert.equal((await request('/api/operations/waybills/999')).status,404);
  const error=await(await http(t,{fail:true})).request('/api/operations/waybills');assert.equal(error.status,503);assert.doesNotMatch(await error.text(),/Private SQL/);
});
