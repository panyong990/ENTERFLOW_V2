import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createPhase2OperationsRouter} from './phase2-operations.routes.js';
async function harness(t,{role='accounting',accountType='employee',allowed=true}={}){
  const calls=[];
  const db={async getConnection(){return {async query(){},async rollback(){},release(){},destroy(){},async execute(sql,p=[]){calls.push({sql,p});if(sql.startsWith('SELECT COUNT(DISTINCT CASE'))return [[{ready:0,generated:0,signed:0,fulfilled:0}]];if(sql.startsWith('SELECT COUNT(DISTINCT d.delivery_id)'))return [[{total:0}]];if(sql.includes('LIMIT ?'))return [[]];throw Error('Unexpected offline SQL');}};}};
  const app=express();app.use('/api/phase2',createPhase2OperationsRouter({db,validateSessionService:async()=>({active:1,userId:'9',sessionId:'19',roleCode:role,accountType}),updateSessionActivityService:async()=>true,permissionChecker:()=>allowed}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {calls,request:(query='view=page&pageSize=6',auth=true)=>fetch(`http://127.0.0.1:${server.address().port}/api/phase2/accounting/delivery-receipts?${query}`,{headers:auth?{Cookie:'enterflow_session='+'a'.repeat(64)}:{}})};
}
test('actual Accounting route returns no-store paginated contract and preserves legacy array',async t=>{
  const h=await harness(t),r=await h.request('view=page&page=100&pageSize=6');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual((await r.json()).data,{items:[],total:0,page:1,pageSize:6,summary:{ready:0,generated:0,signed:0,fulfilled:0}});const old=await h.request('limit=100');assert.equal(old.status,200);assert.deepEqual((await old.json()).data,[]);
});
test('Accounting route rejects missing session, non-Accounting roles, client account and missing permission',async t=>{
  const h=await harness(t);assert.equal((await h.request(undefined,false)).status,401);assert.equal(h.calls.length,0);
  for(const options of [{role:'operations'},{role:'logistics'},{role:'warehouse'},{role:'production'},{role:'sales'},{role:'client',accountType:'client'},{allowed:false}]){const denied=await harness(t,options);assert.equal((await denied.request()).status,403);assert.equal(denied.calls.length,0);}
});
test('actual route validates paging/search/filter/sort and unsupported fields before SQL',async t=>{
  const h=await harness(t);for(const query of ['view=page&pageSize=100','view=page&page=-1','view=page&filter=invalid','view=page&sort=invalid','view=page&q[x]=bad','view=page&userId=11'])assert.equal((await h.request(query)).status,400);assert.equal(h.calls.length,0);
});
