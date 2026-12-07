import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountingService} from './accounting.js';
import {validateLedgerQuery,ledgerFilter} from './accounting-ledger-read.js';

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
  if(query.status&&query.status!=='ALL')visible=query.status==='PAID/COMPLETED'?[]:visible.filter(r=>r.proofStatus===({'AWAITING VERIFICATION':'pending',VERIFIED:'verified',REJECTED:'rejected'}[query.status]));
  visible.sort((a,b)=>b.issuedOn.localeCompare(a.issuedOn)||(BigInt(a.id)<BigInt(b.id)?1:-1));
  const calls=[],controls=[];
  const db={async getConnection(){return {async query(sql){controls.push(sql);},async rollback(){controls.push('ROLLBACK');},release(){controls.push('RELEASE');},destroy(){controls.push('DESTROY');},async execute(sql,p=[]){
    calls.push({sql,p});assert.equal((sql.match(/\?/g)??[]).length,p.length);assert.doesNotMatch(sql,/^(?:INSERT|UPDATE|DELETE|ALTER|DROP)/);
    if(sql.includes('SELECT COUNT(DISTINCT e.id)'))return [[{total:visible.length}]];
    if(sql.includes('SELECT e.*')){assert.match(sql,/ORDER BY e.issuedOn DESC,CAST\(e.id AS UNSIGNED\) DESC LIMIT \? OFFSET \?/);return [visible.slice(Number(p.at(-1)),Number(p.at(-1))+Number(p.at(-2))).map(r=>({...r}))];}
    if(sql.startsWith('SELECT CAST(r.receipt_id')&&sql.includes(' paymentType'))return [all.filter(r=>p.includes(r.id)).map(r=>({id:String(10000+Number(r.id)),invoiceId:r.id,orderId:r.orderId,paymentType:r.section==='downpayment'?'DOWNPAYMENT':'BALANCE_PAYMENT',verificationStatus:r.proofStatus,submittedAmount:'100.00',verifiedAmount:r.proofStatus==='verified'?'100.00':null,proofFileId:'55'}))];
    if(sql.startsWith('SELECT CAST(r.receipt_id'))return [all.filter(r=>p.includes(r.id)).map(r=>({id:String(10000+Number(r.id)),invoiceId:r.id,orderId:r.orderId,verificationStatus:r.proofStatus,fileId:'55'}))];
    if(sql.startsWith('SELECT CAST(t.invoice_id'))return [options.receipts??[]];
    throw Error('Unexpected isolated SQL');
  }};}};
  return {all,visible,calls,controls,service:createAccountingService({db})};
}
for(const section of ['downpayment','active-cycle'])test(`${section}: five previews, ten per page, >100 records and accurate distinct totals`,async()=>{
  const h=fixture({section}),preview=await h.service.ledgerPage(actor,{section,pageSize:'5'});assert.equal(preview.success,true,JSON.stringify(preview));assert.equal(preview.data.items.length,5);assert.equal(preview.data.total,130);
  const ids=[];
  for(let page=1;page<=13;page++){
    const r=await h.service.ledgerPage(actor,{section,page:String(page),pageSize:'10'});assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,130);assert.equal(r.data.items.length,10);assert.equal(r.data.payments.length,10);assert.equal(r.data.proofs.length,10);ids.push(...r.data.items.map(r=>r.id));
  }
  assert.equal(new Set(ids).size,130);assert.deepEqual(ids,h.visible.map(r=>r.id));assert.ok(h.controls.includes('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));assert.ok(h.controls.includes('ROLLBACK'));
});
test('search, business PO, dates and supported historical-proof statuses apply before count and pagination',async()=>{
  for(const query of [{section:'downpayment',q:'Needle beyond hundred'},{section:'downpayment',q:'PO-125'},{section:'active-cycle',from:'2026-12-01',to:'2026-12-31'},{section:'downpayment',status:'VERIFIED'},{section:'downpayment',status:'REJECTED'},{section:'active-cycle',status:'AWAITING VERIFICATION'},{section:'active-cycle',status:'PAID/COMPLETED'}]){
    const h=fixture(query),r=await h.service.ledgerPage(actor,{...query,page:'1',pageSize:'10'});assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.total,h.visible.length);assert.deepEqual(r.data.items.map(r=>r.id),h.visible.slice(0,10).map(r=>r.id));
    const [count,page]=h.calls;assert.deepEqual(page.p.slice(0,-2),count.p);assert.equal(count.sql.slice(count.sql.lastIndexOf(' WHERE ')),page.sql.slice(page.sql.lastIndexOf(' WHERE '),page.sql.lastIndexOf(' ORDER BY ')));
  }
});
test('authoritative classification reuses the exact payment projection and keeps settlement/pending proof boundaries',()=>{
  const setup=ledgerFilter(validateLedgerQuery({section:'downpayment'})).sql;
  assert.match(setup,/NOT EXISTS.*paymentType IN \('BALANCE_PAYMENT','FULL_PAYMENT'\)/);assert.match(setup,/outstandingAmount=0 AND e.hasPendingProof=0/);
  const verified=ledgerFilter(validateLedgerQuery({section:'downpayment',status:'VERIFIED'}));assert.match(verified.sql,/fp.paymentType='DOWNPAYMENT'/);assert.deepEqual(verified.params,['verified']);
  const cycle=ledgerFilter(validateLedgerQuery({section:'active-cycle',status:'REJECTED'}));assert.doesNotMatch(cycle.sql,/fp.paymentType='DOWNPAYMENT'/);assert.deepEqual(cycle.params,['rejected']);
});
test('page clamping and genuinely empty results return valid metadata',async()=>{
  const h=fixture(),r=await h.service.ledgerPage(actor,{section:'downpayment',page:'999',pageSize:'10'});assert.equal(r.data.page,13);assert.equal(r.data.items.length,10);
  const empty=fixture({q:'not found'}),e=await empty.service.ledgerPage(actor,{section:'downpayment',q:'not found'});assert.deepEqual(e.data,{items:[],payments:[],proofs:[],total:0,page:1,pageSize:10});assert.equal(empty.calls.length,2);
});
test('unauthorized identities, unsupported financial filters, extra fields and invalid pagination fail before connection',async()=>{
  const h=fixture();for(const roleCode of ['operations','owner','admin','sales','client'])assert.equal((await h.service.ledgerPage({...actor,roleCode},{section:'downpayment'})).code,'FORBIDDEN');
  for(const bad of [{section:'other'},{section:'downpayment',status:'PAID/COMPLETED'},{section:'active-cycle',status:'OVERDUE'},{section:'downpayment',page:'0'},{section:'downpayment',pageSize:'101'},{section:'downpayment',page:'1e2'},{section:'downpayment',q:'x'.repeat(255)},{section:'downpayment',from:'2026-02-30'},{section:'downpayment',from:'2026-12-05',to:'2026-01-01'},{section:'downpayment',userId:'2'}])assert.equal((await h.service.ledgerPage(actor,bad)).code,'VALIDATION_ERROR',JSON.stringify(bad));
  assert.equal(h.calls.length,0);assert.equal(h.controls.length,0);
});
test('page reads have a fixed bulk-query count and receipt metadata is not fabricated',async()=>{
  const h=fixture(),r=await h.service.ledgerPage(actor,{section:'downpayment',pageSize:'10'});assert.equal(h.calls.length,5);assert.ok(r.data.items.every(r=>r.officialReceiptStatus==='not_issued'));assert.ok(h.calls.slice(2).every(c=>c.p.length===10));
  const id=h.visible[0].id,receipt={invoiceId:id,paymentCount:2,linkedCount:1,documentCount:1,documentId:'55'};
  const conflict=fixture({}, {receipts:[receipt]}),c=await conflict.service.ledgerPage(actor,{section:'downpayment'});assert.equal(c.data.items[0].officialReceiptStatus,'conflict');
});

test('incoming fulfillment scope remains physical and includes financially closed records',()=>{
  const q=validateLedgerQuery({section:'fulfillment',page:'14',pageSize:'10'});
  assert.equal(q.page,14);const filter=ledgerFilter(q);
  assert.match(filter.sql,/fulfillmentStatus='completed'/);
  assert.match(filter.sql,/signedDeliveryReceiptReceivedAt IS NOT NULL/);
  assert.doesNotMatch(filter.sql,/NOT .*status='paid'|paymentType IN/);
  assert.throws(()=>validateLedgerQuery({section:'fulfillment',status:'VERIFIED'}));
  assert.match(ledgerFilter(validateLedgerQuery({section:'downpayment'})).sql,/NOT .*outstandingAmount=0 AND e.hasPendingProof=0/);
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
  const filter=ledgerFilter(validateLedgerQuery(query));assert.equal(filter.sql,"(e.status='paid' AND e.outstandingAmount=0 AND e.hasPendingProof=0)");
  for(const extra of [{q:'Old settled needle'},{from:'2025-01-01',to:'2025-01-01'},{page:'999'}]){
    const h=fixture({...query,...extra}),r=await h.service.ledgerPage(actor,{...query,...extra,pageSize:'10'});assert.equal(r.success,true);assert.equal(r.data.total,h.visible.length);assert.deepEqual(r.data.items.map(i=>i.id),h.visible.slice((r.data.page-1)*10,r.data.page*10).map(i=>i.id));
  }
});
