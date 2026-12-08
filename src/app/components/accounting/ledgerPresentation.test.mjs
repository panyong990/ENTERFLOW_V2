import test from 'node:test';
import assert from 'node:assert/strict';
import {verifiedLedger,paymentReviewReasonError} from './ledgerPresentation.mjs';
const invoice=(verified='0.00',outstanding='100000.00')=>({id:'19',orderId:'29',amount:'100000.00',requiredDownpayment:'50000.00',verifiedAmount:verified,outstandingAmount:outstanding});
const proof=(id,status,amount='50000.00')=>({id,invoiceId:'19',orderId:'29',verificationStatus:status,verifiedAmount:status==='verified'?amount:null,submittedAmount:amount,paidOn:'2026-12-08'});
test('rejection reason uses the existing 2000-character and 4KB endpoint limits before a mutation',()=>{
 assert.equal(paymentReviewReasonError('Recorded reason'),'');assert.equal(paymentReviewReasonError('a'.repeat(2000)),'');
 for(const reason of ['', ' ', 'a'.repeat(2001), String.fromCharCode(0xD800),String.fromCharCode(0x4E2D).repeat(1500)])assert.ok(paymentReviewReasonError(reason));
});
for(const [label,records,verified,outstanding] of [
 ['no payments',[],'0.00','100000.00'],['pending',[proof('1','pending')],'0.00','100000.00'],
 ['downpayment verified',[proof('1','verified')],'50000.00','50000.00'],
 ['fully paid',[proof('1','verified'),proof('2','verified')],'100000.00','0.00'],
 ['rejected',[proof('1','rejected')],'0.00','100000.00']
])test('exact invoice arithmetic: '+label,()=>{const result=verifiedLedger(invoice(verified,outstanding),records);assert.equal(result.reconciled,true);if(result.entries.length)assert.equal(result.entries.at(-1).balance,outstanding);});
test('duplicate reads count once; foreign invoice and order proofs cannot become credits',()=>{
 const p=proof('9007199254740993','verified');const result=verifiedLedger(invoice('50000.00','50000.00'),[p,p,{...p,id:'2',invoiceId:'99'},{...p,id:'3',orderId:'99'}]);assert.equal(result.entries.length,1);assert.equal(result.reconciled,true);
});
test('authoritative transactions retain multiple credits per proof and approved payments without proof',()=>{
 const row=invoice('100000.00','0.00');row.verifiedTransactions=[{id:'1',invoiceId:'19',proofId:'41',verifiedAmount:'20000.00'},{id:'2',invoiceId:'19',proofId:'41',verifiedAmount:'30000.00'},{id:'3',invoiceId:'19',proofId:null,verifiedAmount:'50000.00'}];
 const result=verifiedLedger(row,[proof('41','verified','50000.00')]);assert.equal(result.entries.length,3);assert.equal(result.reconciled,true);assert.deepEqual(result.entries.map(e=>e.balance),['80000.00','50000.00','0.00']);
});
test('missing/conflicting amounts, incomplete history and over-credit do not fabricate a zero balance',()=>{
 for(const records of [[proof('1','verified',null)],[proof('1','verified','100000.01')],[proof('1','verified'),proof('1','verified','1.00')]])assert.equal(verifiedLedger(invoice(),records).reconciled,false);
 assert.equal(verifiedLedger({...invoice(),amount:null},[]).reconciled,false);
 assert.equal(verifiedLedger(invoice('50000.00','50000.00'),[]).reconciled,false);
 const result=verifiedLedger({...invoice('0.30','99999.70')},[proof('1','verified','0.10'),proof('2','verified','0.20')]);assert.equal(result.reconciled,true);
});
