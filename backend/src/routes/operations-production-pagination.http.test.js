// Execute with backend/test/support/mock-database.js preloaded. This blocks
// accidental use of the configured MySQL singleton, even during route imports.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createProductionRouter} from './production.routes.js';
import {createPhase2OperationsRouter} from './phase2-operations.routes.js';
import {createProductionJobOrdersService} from '../services/production-job-orders.service.js';

async function harness(t,{role='operations',allowed=true}={}){
  const calls=[],controls=[];
  const db={async getConnection(){return {async query(sql){controls.push(sql);},async rollback(){controls.push('ROLLBACK');},release(){},destroy(){},async execute(sql,p=[]){
    calls.push({sql,p});
    if(sql.includes('SELECT COUNT(DISTINCT j.jo_id)')||sql.startsWith('SELECT COUNT(*)'))return [[{total:19}]];
    if(sql.includes('FROM job_order j JOIN purchase_order')){
      const count=Number(p.at(-2)),offset=Number(p.at(-1));
      return [Array.from({length:Math.min(count,19-offset)},(_,index)=>({id:String(index+offset+1),reference:'JO-'+(index+offset+1),purchaseOrderReference:'PO-501',status:'prepared',itemCount:1,quantity:'6',firstItemName:'Recorded product',unresolvedShortageCount:0,pendingShortageCount:0}))];
    }
    if(sql.includes('FROM job_order_stage js JOIN production_stage'))return [[]];
    throw Error('Unexpected isolated SQL');
  }};}};
  const options={validateSessionService:async()=>({active:1,userId:'9',sessionId:'19',roleCode:role,accountType:'employee'}),updateSessionActivityService:async()=>true,permissionChecker:(r,resource,action)=>allowed&&['operations','production','admin','owner'].includes(r)&&resource==='production'&&action==='read'};
  const app=express();app.use('/api/production',createProductionRouter({...options,service:createProductionJobOrdersService({db})}));app.use('/api/phase2',createPhase2OperationsRouter({...options,db,appOrigin:'http://localhost:3107'}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {calls,controls,request:(path,{auth=true,method='GET',body}={})=>fetch(`http://127.0.0.1:${server.address().port}/api/${path}`,{method,headers:{...(auth?{Cookie:'enterflow_session='+'a'.repeat(64)}:{}),Origin:'http://localhost:3107','Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})})};
}
test('Operations monitoring contract returns six rows and total/page/size from the actual route and service',async t=>{
  const h=await harness(t),response=await h.request('production/job-orders?view=monitoring&page=2&pageSize=6&stage=all&jobStatus=all&dueDate=all');assert.equal(response.status,200);assert.equal(response.headers.get('cache-control'),'no-store');
  const {data}=await response.json();assert.equal(data.items.length,6);assert.equal(data.items[0].id,'7');assert.equal(data.items[0].purchaseOrderReference,'PO-501');assert.equal(data.total,19);assert.equal(data.page,2);assert.equal(data.pageSize,6);assert.equal(h.calls.length,3);assert.ok(h.controls.includes('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));
});
test('Production Personnel retains legacy paging and priority order without monitoring parameters',async t=>{
  const h=await harness(t,{role:'production'}),response=await h.request('production/job-orders?page=2&pageSize=4&status=prepared');assert.equal(response.status,200);
  const {data}=await response.json();assert.equal(data.page,2);assert.equal(data.pageSize,4);assert.equal(data.items.length,4);assert.equal(data.items[0].id,'5');assert.equal(h.controls.length,0);assert.match(h.calls[1].sql,/ORDER BY rush DESC,j.due_date,j.jo_id LIMIT \? OFFSET \?/);assert.deepEqual(h.calls[1].p,['prepared','4','4']);
});
test('authentication, production-read permission, role restrictions and pagination validation remain enforced',async t=>{
  const h=await harness(t);assert.equal((await h.request('production/job-orders?view=monitoring',{auth:false})).status,401);assert.equal((await h.request('production/job-orders?view=monitoring&pageSize=101')).status,400);assert.equal(h.calls.length,0);
  for(const options of [{role:'logistics'},{allowed:false}]){const denied=await harness(t,options);assert.equal((await denied.request('production/job-orders?view=monitoring')).status,403);assert.equal(denied.calls.length,0);}
});
test('Operations cannot execute production stage, completion, plan or shortage mutations',async t=>{
  const h=await harness(t);
  for(const [path,body] of [['production/job-orders/1/stages',{stageId:'2',action:'start'}],['production/job-orders/1/complete',{}],['production/plans',{}],['production/job-orders/1/shortages/2/resolve',{}]]){
    assert.equal((await h.request('phase2/'+path,{method:'POST',body})).status,403);
  }
  assert.equal(h.calls.length,0);assert.equal(h.controls.length,0);
});
