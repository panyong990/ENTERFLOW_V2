import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountingService} from './accounting.js';
import {validateLedgerQuery,ledgerFilter} from './accounting-ledger-read.js';
import {DatabaseSync} from 'node:sqlite';
import {ledgerActivationColumns,ledgerBadgeSql,ledgerLifecycleSql} from './accounting-ledger-policy.js';
import {manilaDate} from '../../../shared/quotationValidity.mjs';

const actor={userId:'9',roleCode:'accounting',accountType:'employee'};
function fixture(query={},options={}){
  const all=Array.from({length:260},(_,n)=>({id:String(n+1),orderId:String(n+1001),reference:'INV-'+String(n+1).padStart(3,'0'),legacyInvoiceReference:'LEGACY-'+n,companyName:n===124?'Needle beyond hundred':'Client',businessPurchaseOrderReference:'PO-'+(n+1),issuedOn:n%2?'2026-12-05':'2026-11-01',amount:'1000.00',requiredDownpayment:'200.00',verifiedAmount:'100.00',verifiedDownpaymentAmount:'100.00',outstandingAmount:'900.00',status:'partially_paid',paymentTermCode:'NET30',quotationReference:'QT-STORED',section:n<130?'downpayment':'active-cycle',hasPendingProof:n%3===0?1:0,proofStatus:['pending','verified','rejected'][n%3]}));
  all.push({...all[0],id:'901',status:'paid',outstandingAmount:'0.00',hasPendingProof:0,proofStatus:'verified'});
  if(query.section==='history')for(let n=1;n<=137;n++)all.push({...all[0],id:String(1000+n),reference:'SETTLED-'+n,companyName:n===125?'Old settled needle':'Settled client',issuedOn:n%2?'2026-12-05':'2025-01-01',status:'paid',outstandingAmount:'0.00',hasPendingProof:n>135?1:0,verifiedAmount:'1000.00'});
  const settled=r=>r.status==='paid'&&r.outstandingAmount==='0.00'&&!r.hasPendingProof;
  let visible=all.filter(r=>query.section==='history'?settled(r):r.section===(query.section??'downpayment')&&!settled(r));
  if(query.q)visible=visible.filter(r=>[r.reference,r.companyName,r.businessPurchaseOrderReference].some(v=>v.toLowerCase().includes(query.q.toLowerCase())));
  if(query.from)visible=visible.filter(r=>r.issuedOn>=query.from);
  if(query.to)visible=visible.filter(r=>r.issuedOn<=query.to);
  if(query.status&&query.status!=='ALL')visible=visible.filter(r=>r.proofStatus===({'AWAITING VERIFICATION':'pending',VERIFIED:'verified',REJECTED:'rejected'}[query.status]));
  visible.sort((a,b)=>b.issuedOn.localeCompare(a.issuedOn)||(BigInt(a.id)<BigInt(b.id)?1:-1));
  const calls=[],controls=[];
  const db={async getConnection(){return {async query(sql){controls.push(sql);},async rollback(){controls.push('ROLLBACK');},release(){controls.push('RELEASE');},destroy(){controls.push('DESTROY');},async execute(sql,p=[]){
    calls.push({sql,p});assert.equal((sql.match(/\?/g)??[]).length,p.length);assert.doesNotMatch(sql,/^(?:INSERT|UPDATE|DELETE|ALTER|DROP)/);
    if(sql.includes('SELECT COUNT(DISTINCT e.id)'))return [[{total:visible.length}]];
    if(sql.includes('SELECT e.*')){assert.match(sql,/ORDER BY e.issuedOn DESC,CAST\(e.id AS UNSIGNED\) DESC LIMIT \? OFFSET \?/);return [visible.slice(Number(p.at(-1)),Number(p.at(-1))+Number(p.at(-2))).map(r=>({...r}))];}
    if(sql.startsWith('SELECT CAST(r.receipt_id')&&sql.includes(' paymentType'))return [all.filter(r=>p.includes(r.id)).map(r=>({id:String(10000+Number(r.id)),invoiceId:r.id,orderId:r.orderId,paymentType:r.section==='downpayment'?'DOWNPAYMENT':'BALANCE_PAYMENT',verificationStatus:r.proofStatus,submittedAmount:'100.00',verifiedAmount:r.proofStatus==='verified'?'100.00':null,proofFileId:'55'}))];
    if(sql.startsWith('SELECT CAST(r.receipt_id'))return [all.filter(r=>p.includes(r.id)).map(r=>({id:String(10000+Number(r.id)),invoiceId:r.id,orderId:r.orderId,verificationStatus:r.proofStatus,fileId:'55'}))];
    if(sql.startsWith('SELECT CAST(t.payment_id'))return [(options.transactions??[]).filter(t=>p.includes(t.invoiceId))];
    if(sql.startsWith('SELECT CAST(t.invoice_id'))return [options.receipts??[]];
    throw Error('Unexpected isolated SQL');
  }};}};
  return {all,visible,calls,controls,service:createAccountingService({db})};
}
test('approved transaction history includes independent credits, retains decimal strings and scopes to the invoice',async()=>{
 const h=fixture({q:'PO-1'}, {transactions:[{id:'9007199254740993',invoiceId:'1',proofId:null,paymentType:'BALANCE',verifiedAmount:'0.08',paidOn:'2026-12-08'},{id:'2',invoiceId:'1',proofId:'10001',paymentType:'DOWNPAYMENT',verifiedAmount:'99.92'},{id:'3',invoiceId:'999',verifiedAmount:'100'}]});
 const result=await h.service.ledgerPage(actor,{section:'downpayment',q:'PO-1',pageSize:'100'});assert.equal(result.success,true);
 const target=result.data.items.find(i=>i.id==='1');assert.equal(target.verifiedTransactions.length,2);assert.equal(target.verifiedTransactions[0].id,'9007199254740993');assert.equal(target.verifiedTransactions[0].paymentType,'BALANCE_PAYMENT');assert.equal(target.verifiedTransactions[0].verifiedAmount,'0.08');
 const read=h.calls.find(c=>c.sql.startsWith('SELECT CAST(t.payment_id'));assert.match(read.sql,/t.approval_status='approved'/);assert.match(read.sql,/r.invoice_id=t.invoice_id/);assert.ok(!read.p.includes('999'));
});
for(const section of ['downpayment','active-cycle'])test(`${section}: five previews, ten per page, >100 records and accurate distinct totals`,async()=>{
  const h=fixture({section}),preview=await h.service.ledgerPage(actor,{section,pageSize:'5'});assert.equal(preview.success,true,JSON.stringify(preview));assert.equal(preview.data.items.length,5);assert.equal(preview.data.total,130);
  const ids=[];
  for(let page=1;page<=13;page++){
    const r=await h.service.ledgerPage(actor,{section,page:String(page),pageSize:'10'});assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,130);assert.equal(r.data.items.length,10);assert.equal(r.data.payments.length,10);assert.equal(r.data.proofs.length,10);ids.push(...r.data.items.map(r=>r.id));
  }
  assert.equal(new Set(ids).size,130);assert.deepEqual(ids,h.visible.map(r=>r.id));assert.ok(h.controls.includes('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));assert.ok(h.controls.includes('ROLLBACK'));
});
test('search, business PO, dates and supported historical-proof statuses apply before count and pagination',async()=>{
  for(const query of [{section:'downpayment',q:'Needle beyond hundred'},{section:'downpayment',q:'PO-125'},{section:'active-cycle',from:'2026-12-01',to:'2026-12-31'},{section:'downpayment',status:'VERIFIED'},{section:'downpayment',status:'REJECTED'},{section:'active-cycle',status:'AWAITING VERIFICATION'},{section:'active-cycle',status:'OVERDUE'}]){
    const h=fixture(query),r=await h.service.ledgerPage(actor,{...query,page:'1',pageSize:'10'});assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,h.visible.length);assert.deepEqual(r.data.items.map(r=>r.id),h.visible.slice(0,10).map(r=>r.id));
    const [count,page]=h.calls;assert.deepEqual(page.p.slice(0,-2),count.p);assert.equal(count.sql.slice(count.sql.lastIndexOf(' WHERE ')),page.sql.slice(page.sql.lastIndexOf(' WHERE '),page.sql.lastIndexOf(' ORDER BY ')));
  }
});
test('lifecycle and badge filters use exactly the values selected before paging', async()=>{
  const q=validateLedgerQuery({section:'active-cycle',status:'OVERDUE'});
  assert.deepEqual(ledgerFilter(q), {sql:"e.status IN ('issued','partially_paid','paid') AND e.ledgerSection=? AND e.ledgerStatus=?",params:['active-cycle','OVERDUE']});
  const h=fixture(q),result=await h.service.ledgerPage(actor,{section:'active-cycle',status:'OVERDUE'});
  assert.equal(result.success,true);
  for(const {sql,p} of h.calls){assert.match(sql,/invoice_lifecycle.*ledgerSection/s);assert.match(sql,/ledgerStatus=\?/);assert.doesNotMatch(sql,/legacy_payments|paymentType IN/);assert.equal(p[1],h.calls[0].p[1]);}
});
test('page clamping and genuinely empty results return valid metadata',async()=>{
  const h=fixture(),r=await h.service.ledgerPage(actor,{section:'downpayment',page:'999',pageSize:'10'});assert.equal(r.data.page,13);assert.equal(r.data.items.length,10);
  const empty=fixture({q:'not found'}),e=await empty.service.ledgerPage(actor,{section:'downpayment',q:'not found'});assert.deepEqual(e.data,{items:[],payments:[],proofs:[],total:0,page:1,pageSize:10});assert.equal(empty.calls.length,2);
});
test('unauthorized identities, unsupported financial filters, extra fields and invalid pagination fail before connection',async()=>{
  const h=fixture();for(const roleCode of ['operations','owner','admin','sales','client'])assert.equal((await h.service.ledgerPage({...actor,roleCode},{section:'downpayment'})).code,'FORBIDDEN');
  for(const bad of [{section:'other'},{section:'downpayment',status:'PAID/COMPLETED'},{section:'active-cycle',status:'PAID/COMPLETED'},{section:'downpayment',page:'0'},{section:'downpayment',pageSize:'101'},{section:'downpayment',page:'1e2'},{section:'downpayment',q:'x'.repeat(255)},{section:'downpayment',from:'2026-02-30'},{section:'downpayment',from:'2026-12-05',to:'2026-01-01'},{section:'downpayment',userId:'2'}])assert.equal((await h.service.ledgerPage(actor,bad)).code,'VALIDATION_ERROR',JSON.stringify(bad));
  assert.equal(h.calls.length,0);assert.equal(h.controls.length,0);
});
test('page reads have a fixed bulk-query count and receipt metadata is not fabricated',async()=>{
  const h=fixture(),r=await h.service.ledgerPage(actor,{section:'downpayment',pageSize:'10'});assert.equal(h.calls.length,6);assert.ok(r.data.items.every(r=>r.officialReceiptStatus==='not_issued'));assert.ok(h.calls.slice(2).every(c=>c.p.length===10));
  const id=h.visible[0].id,receipt={invoiceId:id,paymentCount:2,linkedCount:1,documentCount:1,documentId:'55'};
  const conflict=fixture({}, {receipts:[receipt]}),c=await conflict.service.ledgerPage(actor,{section:'downpayment'});assert.equal(c.data.items[0].officialReceiptStatus,'conflict');
});

test('retained physical API scope and the on-demand reminder preview stay independent of lifecycle membership',async()=>{
  const q=validateLedgerQuery({section:'fulfillment',page:'14',pageSize:'10'});
  assert.equal(q.page,14);
  assert.match(ledgerFilter(q).sql,/fulfillmentStatus='completed'.*signedDeliveryReceiptReceivedAt IS NOT NULL/);
  assert.throws(()=>validateLedgerQuery({section:'fulfillment',status:'VERIFIED'}));
  const h=fixture({section:'reminder-preview'});
  const result=await h.service.ledgerPage(actor,{section:'reminder-preview',q:'INV-005',downpaymentStatus:'VERIFIED',cycleStatus:'OVERDUE',pageSize:'15'});
  assert.equal(result.success,true);
  assert.equal((h.calls[0].sql.match(/LIMIT 5/g)??[]).length,3);
  assert.equal(h.calls[0].p.filter(value=>value==='INV-005').length,18);
  assert.ok(h.calls[0].p.includes('verified'));
});

test('settled history traverses >100 exact financially closed invoices and excludes pending proofs independently of fulfillment',async()=>{
  const query={section:'history'},h=fixture(query),ids=[];
  assert.equal(h.visible.length,136);
  for(let page=1;page<=14;page++){
    const r=await h.service.ledgerPage(actor,{...query,page:String(page),pageSize:'10'});
    assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,136);assert.equal(r.data.page,page);
    assert.ok(r.data.items.every(i=>i.status==='paid'&&i.outstandingAmount==='0.00'&&!i.hasPendingProof));ids.push(...r.data.items.map(i=>i.id));
  }
  assert.equal(new Set(ids).size,136);assert.deepEqual(ids,h.visible.map(i=>i.id));
  const filter=ledgerFilter(validateLedgerQuery(query));assert.deepEqual(filter.params,['history']);
  for(const extra of [{q:'Old settled needle'},{from:'2025-01-01',to:'2025-01-01'},{page:'999'}]){
    const h=fixture({...query,...extra}),r=await h.service.ledgerPage(actor,{...query,...extra,pageSize:'10'});assert.equal(r.success,true);assert.equal(r.data.total,h.visible.length);assert.deepEqual(r.data.items.map(i=>i.id),h.visible.slice((r.data.page-1)*10,r.data.page*10).map(i=>i.id));
  }
});

test('lifecycle SQL evaluates original activation, Manila aging, proof precedence and exact settlement', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(`
      CREATE TABLE job_order(jo_id,po_id);
      CREATE TABLE delivery(delivery_id,jo_id,status);
      CREATE TABLE delivery_receipt(delivery_receipt_id,delivery_id);
      CREATE TABLE signed_delivery_receipt(signed_dr_id,delivery_receipt_id,document_id,received_at);
      CREATE TABLE document(document_id,storage_status);
      CREATE TABLE audit_event(subject_type,subject_id,action);
      CREATE TABLE proof_of_payment(receipt_id,invoice_id,sent_at,review_status);
      INSERT INTO job_order VALUES (1,1);
      INSERT INTO delivery VALUES (1,1,'delivered'),(2,1,'picked_up');
      INSERT INTO delivery_receipt VALUES (1,1),(2,2);
      INSERT INTO signed_delivery_receipt VALUES (1,1,1,'2026-12-04 10:00:00'),(2,2,2,'2026-12-11 10:00:00');
      INSERT INTO document VALUES (1,'available'),(2,'available');
      INSERT INTO audit_event VALUES ('signed_delivery_receipt',1,'delivery_receipt.signed'),('signed_delivery_receipt',2,'delivery_receipt.signed');
    `);

    // SQLite executes the same CASE and receipt evidence expressions. Adapt
    // only MySQL's date-add syntax for this in-memory test.
    const lifecycle = ledgerLifecycleSql
      .replace("DATE_ADD(e.paymentCycleStartedAt,INTERVAL IF(e.paymentTermCode='NET15',15,30) DAY)",
        "DATE(e.paymentCycleStartedAt,CASE WHEN e.paymentTermCode='NET15' THEN '+15 days' ELSE '+30 days' END)");
    const classify = db.prepare(`WITH
      incoming AS (SELECT 1 invoice_id,1 po_id,:start delivered_date,:start paymentCycleStartedAt,
        :status status,:balance outstandingAmount,:pending hasPendingProof,:terms paymentTermCode,
        :due dueOn,:today ledgerToday,
        :paid verifiedAmount,:downpayment verifiedDownpaymentAmount,20 requiredDownpayment),
      evidence AS (SELECT v.*,'2026-12-01' issuedOn ${ledgerActivationColumns}
        FROM incoming v CROSS JOIN (SELECT :cutoff ledgerAsOf) clock),
      stage AS (SELECT e.*, ${lifecycle} ledgerSection FROM evidence e)
      SELECT ledgerSection,${ledgerBadgeSql} ledgerStatus FROM stage e`);
    const beforeMidnight = new Date('2026-12-19T15:59:59.999Z');
    const afterMidnight = new Date('2026-12-19T16:00:00.000Z');
    const base = {start:'2026-12-04',status:'partially_paid',balance:80,pending:0,terms:'NET15',
      due:'2026-12-19',today:manilaDate(beforeMidnight),cutoff:'2026-12-19 15:59:59.999',paid:20,downpayment:20};
    const expect = (change,section,status) => {
      const result=classify.get({...base,...change});
      assert.deepEqual([result.ledgerSection,result.ledgerStatus],[section,status]);
      return result;
    };
    expect({start:null,due:null},'downpayment','VERIFIED');
    expect({start:null,due:null,paid:0,downpayment:0},'downpayment','AWAITING DOWNPAYMENT');
    expect({},'active-cycle','PARTIAL');
    expect({terms:'NET30',due:'2027-01-03'},'active-cycle','PARTIAL');
    expect({status:'issued',paid:0,downpayment:0},'active-cycle','PAYMENT REQUIRED');
    expect({today:manilaDate(afterMidnight)},'active-cycle','OVERDUE');
    expect({due:'2026-12-18'},'downpayment','VERIFIED');
    expect({pending:1,today:manilaDate(afterMidnight)},'active-cycle','AWAITING VERIFICATION');
    expect({status:'paid',balance:0},'history','PAID');
    expect({status:'paid',balance:0.01},'downpayment','UNAVAILABLE');
    expect({status:'paid',balance:-0.01},'downpayment','UNAVAILABLE');
    expect({status:'paid',balance:0,pending:1},'downpayment','AWAITING VERIFICATION');

    db.exec("INSERT INTO proof_of_payment VALUES (1,1,'2026-12-03 08:00:00','rejected')");
    expect({},'active-cycle','PARTIAL');
    expect({start:null,due:null,paid:0,downpayment:0},'downpayment','REJECTED');
    db.exec("INSERT INTO proof_of_payment VALUES (2,1,'2026-12-05 08:00:00','rejected')");
    expect({today:manilaDate(afterMidnight)},'active-cycle','REJECTED');
    db.exec("INSERT INTO proof_of_payment VALUES (3,1,'2026-12-06 08:00:00','verified')");
    expect({today:manilaDate(afterMidnight)},'active-cycle','OVERDUE');
    db.exec("UPDATE signed_delivery_receipt SET received_at='2026-12-04 11:00:00' WHERE signed_dr_id=2");
    expect({},'active-cycle','PARTIAL');
    db.exec('DELETE FROM audit_event');
    expect({},'active-cycle','PARTIAL');
    db.exec("UPDATE document SET storage_status='unavailable'");
    expect({},'downpayment','VERIFIED');
  } finally {
    db.close();
  }
});
