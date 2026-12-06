import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createAccountingRouter} from './accounting.routes.js';
import {createAccountingService} from '../services/accounting.service.js';

async function harness(t,{role='accounting',accountType='employee',invoiceRead=true,paymentRead=true}={}){
  const calls=[];
  const db={async getConnection(){return {async query(){},async rollback(){},release(){},destroy(){},async execute(sql,p=[]){
    calls.push({sql,p});
    if(sql.includes('SELECT COUNT(DISTINCT e.id)'))return [[{total:'0'}]];
    if(sql.includes('SELECT e.*'))return [[]];
    throw Error('Unexpected isolated SQL');
  }};}};
  const app=express();app.use('/api/accounting',createAccountingRouter({service:createAccountingService({db}),validateSessionService:async()=>({active:1,userId:'9',sessionId:'19',roleCode:role,accountType}),updateSessionActivityService:async()=>true,permissionChecker:(r,resource,action)=>r==='accounting'&&action==='read'&&(resource==='invoices'?invoiceRead:resource==='payments'&&paymentRead)}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {calls,request:(query='section=downpayment',{auth=true}={})=>fetch(`http://127.0.0.1:${server.address().port}/api/accounting/ledger-page?${query}`,{headers:auth?{Cookie:'enterflow_session='+'a'.repeat(64)}:{}})};
}
test('ledger page returns authenticated no-store metadata and empty payments/proofs through actual service',async t=>{
  const h=await harness(t),r=await h.request('section=active-cycle&page=9&pageSize=10');assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.deepEqual((await r.json()).data,{items:[],payments:[],proofs:[],total:0,page:1,pageSize:10});assert.equal(h.calls.length,2);
});
test('ledger requires session, Accounting employee and both invoice/payment read permissions',async t=>{
  const h=await harness(t);assert.equal((await h.request(undefined,{auth:false})).status,401);assert.equal(h.calls.length,0);
  for(const options of [{role:'operations'},{role:'owner'},{role:'sales'},{accountType:'client'},{invoiceRead:false},{paymentRead:false}]){
    const denied=await harness(t,options);assert.equal((await denied.request()).status,403);assert.equal(denied.calls.length,0);
  }
});
test('unsupported query fields and disabled financial status filters are rejected without SQL',async t=>{
  const h=await harness(t);for(const query of ['section=downpayment&userId=10','section=downpayment&pageSize=101','section=active-cycle&status=OVERDUE','section=downpayment&status=PAID%2FCOMPLETED'])assert.equal((await h.request(query)).status,400);assert.equal(h.calls.length,0);
});
