import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createAccountingRouter} from './accounting.routes.js';
import {createAccountingService} from '../services/accounting.service.js';

async function harness(t,{role='accounting',accountType='employee',invoiceRead=true,paymentRead=true,invoices=[]}={}){
  const calls=[];
  const db={async getConnection(){return {async query(){},async rollback(){},release(){},destroy(){},async execute(sql,p=[]){
    calls.push({sql,p});
    if(sql.includes('SELECT COUNT(DISTINCT e.id)'))return [[{total:String(invoices.length)}]];
    if(sql.includes('SELECT e.*'))return [invoices];
    if(invoices.length&&/^SELECT CAST\((?:r\.receipt_id|t\.invoice_id|t\.payment_id) AS CHAR\)/.test(sql))return [[]];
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
test('ledger response serializes classified MySQL-shaped rows with exact money and proof flags',async t=>{
  const item={id:'71',orderId:'81',reference:'INV-071',status:'partially_paid',
    amount:'9007199254740993.25',requiredDownpayment:'1000.00',verifiedDownpaymentAmount:'1000.00',
    verifiedAmount:'1000.00',outstandingAmount:'9007199254739993.25',hasPendingProof:0,
    paymentTermCode:'NET15',paymentCycleStartedAt:null,dueOn:null,
    ledgerSection:'downpayment',ledgerStatus:'VERIFIED',ledgerMatchingReceiptThrough:null};
  const h=await harness(t,{invoices:[item]});
  const response=await h.request('section=downpayment&status=VERIFIED');
  assert.equal(response.status,200);
  const [serialized]=(await response.json()).data.items;
  const {ledgerMatchingReceiptThrough,...publicItem}=item;
  assert.deepEqual(serialized,{...publicItem,paymentTermLabel:'15-Day Terms',isOverdue:false,
    officialReceiptDocumentId:null,officialReceiptReference:null,officialReceiptIssuedAt:null,officialReceiptStatus:'not_issued'});
  for(const {sql,p} of h.calls.slice(0,2)){
    assert.match(sql,/e\.ledgerSection=\? AND e\.ledgerStatus=\?/);
    assert.deepEqual(p.slice(2,4),['downpayment','VERIFIED']);
  }
});
test('unsupported query fields and unsupported financial status filters are rejected without SQL',async t=>{
  const h=await harness(t);for(const query of ['section=downpayment&userId=10','section=downpayment&pageSize=101','section=active-cycle&status=PAID%2FCOMPLETED','section=downpayment&status=PAID%2FCOMPLETED'])assert.equal((await h.request(query)).status,400);assert.equal(h.calls.length,0);
});
