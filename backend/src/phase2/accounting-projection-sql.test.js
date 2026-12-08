import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {accountingLedgerPaymentColumns,accountingPaymentFrom} from './accounting-read-projections.js';

test('actual payment projection selects available evidence and scopes approved credits to their invoice',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.function('DATE_FORMAT',(value,_pattern)=>value?.slice(0,10)??null);
  db.exec(`CREATE TABLE proof_of_payment(receipt_id,invoice_id,amount_declared,review_status,review_note,sent_at,reviewed_at,payment_method_id,note);
    CREATE TABLE sales_invoice(invoice_id,po_id); CREATE TABLE purchase_order(po_id,quotation_id);
    CREATE TABLE quotation(quotation_id,inquiry_id);CREATE TABLE payment_method(payment_method_id,method_name);
    CREATE TABLE payment_transaction(payment_id,invoice_id,client_receipt_id,approval_status,amount,date_paid,transaction_type);
    CREATE TABLE proof_of_payment_file(receipt_id,document_id);CREATE TABLE document(document_id,storage_status);
    INSERT INTO proof_of_payment VALUES(1,10,'50000.00','verified',NULL,'2026-12-08T02:00:00Z','2026-12-08T03:00:00Z',1,'Reference Unicode');
    INSERT INTO sales_invoice VALUES(10,20);INSERT INTO purchase_order VALUES(20,30);INSERT INTO quotation VALUES(30,40);
    INSERT INTO payment_method VALUES(1,'Bank Transfer');
    INSERT INTO payment_transaction VALUES(51,10,1,'approved',50000,'2026-12-08','DOWNPAYMENT'),(52,99,1,'approved',99999,'2026-12-09','BALANCE');
    INSERT INTO proof_of_payment_file VALUES(1,1),(1,2),(1,3);
    INSERT INTO document VALUES(1,'unavailable'),(2,'available'),(3,'available');`);
  const data=db.prepare(`SELECT ${accountingLedgerPaymentColumns} FROM ${accountingPaymentFrom} WHERE r.receipt_id=?`).all(1);
  assert.equal(data.length,1);assert.equal(data[0].proofFileId,'2');assert.equal(data[0].verifiedAmount,50000);assert.equal(data[0].paymentType,'DOWNPAYMENT');assert.equal(data[0].paidOn,'2026-12-08');assert.equal(data[0].invoiceId,'10');
  assert.equal(data[0].evidenceComplete,0);
  db.exec("UPDATE document SET storage_status='available'");
  assert.equal(db.prepare(`SELECT ${accountingLedgerPaymentColumns} FROM ${accountingPaymentFrom}`).get().evidenceComplete,1);
  db.exec("UPDATE document SET storage_status='unavailable'");
  const unavailable=db.prepare(`SELECT ${accountingLedgerPaymentColumns} FROM ${accountingPaymentFrom}`).get();
  assert.equal(unavailable.proofFileId,null);assert.equal(unavailable.evidenceComplete,0);
 }finally{db.close();}
});
