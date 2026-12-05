// Run with --import ./backend/test/support/mock-database.js. The import hook
// blocks any accidental access to the configured MySQL singleton.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createLogisticsRouter} from './logistics.routes.js';
import {createPhase2OperationsRouter} from './phase2-operations.routes.js';
import {createLogisticsService} from '../services/logistics.service.js';
async function harness(t,role='logistics') {
  let queries=0;
  const db={async getConnection(){return {release(){},destroy(){},async query(){},async rollback(){},async execute(sql,p){queries++;
    if(sql.startsWith('SELECT COUNT(DISTINCT'))return [[{total:'126'}]];
    assert.match(sql,/LIMIT \? OFFSET \?/);assert.deepEqual(p.slice(-2),['10','10']);return [Array.from({length:10},(_,n)=>({id:String(n+11),status:'pending'}))];
  }};}};
  const options={validateSessionService:async()=>({userId:'9',sessionId:'19',roleCode:role,accountType:'employee',active:1}),updateSessionActivityService:async()=>true};
  const app=express();app.use('/api/logistics',createLogisticsRouter({...options,service:createLogisticsService({db})}));app.use('/api/phase2',createPhase2OperationsRouter({...options,db,appOrigin:'http://localhost:3107'}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {queries:()=>queries,request:(path,method='GET',body,auth=true)=>fetch(`http://127.0.0.1:${server.address().port}/api/${path}`,{method,headers:{...(auth?{Cookie:'enterflow_session='+'a'.repeat(64)}:{}),Origin:'http://localhost:3107','Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})})};
}
test('authenticated page contract returns items, full total, page and size with no-store',async t=>{
  const h=await harness(t);const response=await h.request('logistics/shipments?view=active&page=2&pageSize=10');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const {data}=await response.json();assert.equal(data.total,126);assert.equal(data.page,2);assert.equal(data.pageSize,10);assert.equal(data.items.length,10);assert.equal(h.queries(),2);
});
test('page authentication, input validation and employee role are enforced before querying',async t=>{
  const h=await harness(t);assert.equal((await h.request('logistics/shipments?view=active','GET',undefined,false)).status,401);assert.equal((await h.request('logistics/shipments?view=active&pageSize=1000')).status,400);assert.equal(h.queries(),0);
  const operations=await harness(t,'operations');assert.equal((await operations.request('logistics/shipments?view=active')).status,403);assert.equal(operations.queries(),0);
});
test('Operations cannot patch status/tracking, send receipts, submit signed receipts or upload delivery files',async t=>{
  const h=await harness(t,'operations');
  for(const [path,method,body] of [['logistics/deliveries/41','PATCH',{status:'delivered',receivedBy:'Recipient'}],['logistics/deliveries/41','PATCH',{trackingLink:'https://example.test'}],['logistics/deliveries/41/send-to-client','POST',{confirmed:true}],['logistics/deliveries/41/signed-receipt','POST',{documentId:'71'}],['documents/deliveries/41','POST',{}]]){
    assert.equal((await h.request('phase2/'+path,method,body)).status,403);
  }
  assert.equal(h.queries(),0);
});
