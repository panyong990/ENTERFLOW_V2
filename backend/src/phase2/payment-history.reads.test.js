import test from 'node:test';
import assert from 'node:assert/strict';
import {createPhase2Reads} from './reads.js';
import {ledgerLifecycleSql} from './accounting-ledger-policy.js';
test('Client invoice grouping reuses Accounting policy and masks internal receipt/proof evidence',async()=>{
 const connection={release(){},async execute(sql){
  if(sql.includes('FROM inquiry i JOIN client'))return [[{id:'20',clientId:'1'}]];
  if(sql.includes('COUNT(*) paymentCount'))return [[{paymentCount:0,linkedCount:0}]];
  assert(sql.includes(ledgerLifecycleSql));
  assert.match(sql,/document sd.*storage_status='available'/s);
  return [[{id:'6',orderId:'20',status:'partially_paid',amount:'734003.04',outstandingAmount:'587202.43',paymentTermCode:'NET15',ledgerSection:'downpayment',ledgerMatchingReceiptThrough:'private',hasPendingProof:0}]];
 }};
 const r=await createPhase2Reads({db:{getConnection:async()=>connection},clientId:'1'}).invoices('20');
 assert.equal(r.success,true);assert.equal(r.data[0].ledgerSection,'downpayment');
 assert.equal(r.data[0].ledgerMatchingReceiptThrough,undefined);assert.equal(r.data[0].hasPendingProof,undefined);
});
for(const clientId of [null,'1'])test(`payment history retains recorded transaction metadata and one row per proof (client=${clientId})`,async()=>{
 const calls=[];
 const proofs=[{id:'10',invoiceId:'6',paymentType:'DOWNPAYMENT',paidOn:'2026-12-04',submittedAmount:'146800.61',verifiedAmount:'146800.61',verificationStatus:'verified',privateField:'must not leak'}, {id:'11',invoiceId:'6',paymentType:null,paidOn:null,submittedAmount:'10.00',verifiedAmount:null,verificationStatus:'rejected',privateField:'must not leak'}];
 const connection={release(){},async execute(sql,params){
  calls.push({sql,params});
  if(sql.includes('FROM inquiry i JOIN client'))return [[{id:'20',clientId:'1'}]];
  if(sql.includes('FROM proof_of_payment r')){
   assert.match(sql,/paymentType/);assert.match(sql,/paidOn/);
   assert.match(sql,/t\.invoice_id=r\.invoice_id/);
   assert.match(sql,/COUNT\(DISTINCT t\.transaction_type\)/);
   assert.match(sql,/approval_status='approved'/);
   assert.doesNotMatch(sql,/LEFT JOIN payment_transaction|JOIN proof_of_payment_file/);
   return [proofs.map(row=>({...row}))];
  }
  if(sql.includes('FROM proof_of_payment_file'))return [[{receiptId:'10',fileId:'47'},{receiptId:'10',fileId:'48'}]];
  throw Error('Unexpected query');
 }};
 const result=await createPhase2Reads({db:{getConnection:async()=>connection},clientId}).payments('20');
 assert.equal(result.success,true);assert.equal(result.data.length,2);
 assert.equal(result.data[0].paymentType,'DOWNPAYMENT');assert.equal(result.data[0].paidOn,'2026-12-04');
 assert.equal(result.data[1].paymentType,null);assert.equal(result.data[1].paidOn,null);
 assert.equal(result.data[0].files.length,2);
 if(clientId)assert.equal(result.data[0].privateField,undefined);
 assert.deepEqual(calls[0].params,clientId?['20','1']:['20']);
});
