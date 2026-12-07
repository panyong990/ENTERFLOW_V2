import test from 'node:test';
import assert from 'node:assert/strict';
import {createWarehouseService} from '../services/warehouse.service.js';
import {pagedPendingWaybills} from './warehouse-pending-pagination.js';
const actor={accountType:'employee',roleCode:'warehouse',userId:'7'};
function fixture(query={}){
  const records=Array.from({length:143},(_,i)=>({id:String(i+1),jobOrderId:String(i+1000),companyName:i===125?'Beyond hundred':'Client',estimatedDeliveryDate:i%2?'2025-01-01':'2026-12-06',verified:i>136}));
  const eligible=records.filter(r=>!r.verified&&(!query.q||r.companyName.includes(query.q))&&(!query.from||r.estimatedDeliveryDate>=query.from)&&(!query.to||r.estimatedDeliveryDate<=query.to)),calls=[],controls=[];
  const db={async getConnection(){return {async query(sql){controls.push(sql)},async rollback(){controls.push('ROLLBACK')},release(){},async execute(sql,p=[]){calls.push({sql,p});assert.doesNotMatch(sql,/^(INSERT|UPDATE|DELETE|ALTER)/);assert.equal((sql.match(/\?/g)??[]).length,p.length);
    if(sql.includes('WHERE di.delivery_id IN (')){assert.match(sql,/ji.jo_id=d.jo_id/);assert(p.length<=12);return [p.map(shipmentId=>({shipmentId,name:'Recorded '+shipmentId,quantity:'9007199254740993.01'}))];}
    assert.match(sql,/verified.action='waybill.scan_verified'/);assert.match(sql,/NOT EXISTS/);if(sql.startsWith('SELECT COUNT'))return [[{total:eligible.length}]];return [eligible.slice(Number(p.at(-1)),Number(p.at(-1))+Number(p.at(-2)))];}}}};
  return {service:createWarehouseService({db}),eligible,calls,controls};
}
test('pending dispatch: bounded unique traversal >100, full eligible search/dates, clamping and unchanged verification eligibility',async()=>{
  for(const filter of [{},{q:'Beyond hundred'},{from:'2025-01-01',to:'2025-01-01'}]){
    const h=fixture(filter),ids=[];for(let page=1;page<=Math.ceil(h.eligible.length/12);page++){
      const r=await h.service.listShipments(actor,{view:'pending-waybills',pendingWaybillsOnly:true,page:String(page),pageSize:'12',...filter});assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,h.eligible.length);ids.push(...r.data.items.map(i=>i.id));
      for(const item of r.data.items)assert.deepEqual(item.waybillItems,[{name:'Recorded '+item.id,quantity:'9007199254740993.01'}]);
    }
    assert.deepEqual(ids,h.eligible.map(i=>i.id));assert.equal(new Set(ids).size,ids.length);assert.deepEqual(h.calls[0].p,h.calls[1].p.slice(0,-2));assert.ok(h.controls.includes('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));
    const r=await h.service.listShipments(actor,{view:'pending-waybills',pendingWaybillsOnly:true,page:'999',pageSize:'12',...filter});assert.equal(r.data.page,Math.ceil(h.eligible.length/12));
  }
});
test('pending dispatch: role, malformed paging, invalid dates and injected fields fail closed',async()=>{
  const h=fixture(),q={view:'pending-waybills',pendingWaybillsOnly:true,page:'1'};
  assert.equal((await h.service.listShipments({...actor,roleCode:'sales'},q)).code,'FORBIDDEN');
  for(const extra of [{page:'0'},{page:'1e2'},{pageSize:'101'},{from:'2026-02-30'},{q:'x'.repeat(255)},{clientId:'9'}])assert.equal((await h.service.listShipments(actor,{...q,...extra})).code,'VALIDATION_ERROR');
  assert.equal(h.calls.length,0);
});

test('page lines keep partial shipments separate, preserve empty/unavailable lines and never borrow a sibling quantity',async()=>{
 const calls=[],c={execute:async(sql,p)=>{calls.push({sql,p});return [sql.startsWith('SELECT COUNT')?[{total:2}]:sql.includes('WHERE di.delivery_id IN (')?[{shipmentId:'18446744073709551615',name:'Recorded filter',quantity:'3'}]:[{id:'18446744073709551615',jobOrderId:'9007199254740993'},{id:'2',jobOrderId:'9007199254740993'}]];}};
 const result=await pagedPendingWaybills(c,{view:'pending-waybills',pendingWaybillsOnly:true,page:'1'},{from:'fixture',columns:'fixture'});
 assert.deepEqual(result.data.items.map(row=>row.waybillItems),[[{name:'Recorded filter',quantity:'3'}],[]]);
 assert.deepEqual(calls[2].p,['18446744073709551615','2']);assert.equal(calls.length,3);
});

test('empty dispatch population has no line query; failed line retrieval cannot report successful page persistence',async()=>{
 const query={view:'pending-waybills',pendingWaybillsOnly:true,page:'1'},options={from:'fixture',columns:'fixture'};let calls=0;
 const empty=await pagedPendingWaybills({execute:async()=>[++calls===1?[{total:0}]:[]]},query,options);
 assert.deepEqual(empty.data.items,[]);assert.equal(calls,2);
 await assert.rejects(pagedPendingWaybills({execute:async sql=>{if(sql.includes('WHERE di.delivery_id IN ('))throw Error('unavailable');return [sql.startsWith('SELECT COUNT')?[{total:1}]:[{id:'1'}]];}},query,options),/unavailable/);
});
