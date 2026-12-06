import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSalesCollections,buildWeeklySubmissions} from './sales-dashboard-calculation.js';
import {buildOwnerPaymentReport} from './owner-payments-calculation.js';
import {decodeOwnerPaymentRows} from './financial-report-source.js';
const now=new Date('2026-12-06T06:00:00Z');
const invoice={id:'1',poId:'1',clientId:'1',clientName:'Synthetic',amount:'100.02',status:'paid',issuedAt:'2026-11-01T00:00:00.000Z'};
const payment=(id,amount,approvedAt,paymentType)=>({id,invoiceId:'1',amount,approvedAt,paymentType,status:'approved'});
const source={invoices:[invoice],payments:[payment('1','50.01','2026-11-30T15:59:59.999Z','DOWNPAYMENT'),payment('2','50.01','2026-11-30T16:00:00.000Z','BALANCE')]};
test('Manila month-start approval includes balance on an earlier-month invoice; exact cents and historical cutoff agree with CEO',()=>{
  const r=buildSalesCollections(source,now);
  assert.equal(r.currentMonthVerifiedRevenue,'50.01');
  assert.equal(r.verifiedRevenue,'100.02');
  assert.equal(r.monthlyVerifiedRevenue[4].amount,'50.01');
  for(const row of r.monthlyVerifiedRevenue) assert.equal(row.amount,buildOwnerPaymentReport({...source,month:row.month,now}).monthlySummary.paymentsApplied);
});
test('Manila midnight selects new reporting month and historical buckets never include later approvals',()=>{
  const fixture={invoices:[{...invoice,status:'partially_paid'}],payments:[source.payments[0]]};
  const r=buildSalesCollections(fixture,new Date('2026-11-30T15:59:59.999Z'));
  assert.equal(r.reportingMonth,'2026-11'); assert.equal(r.currentMonthVerifiedRevenue,'50.01');
  assert.equal(buildSalesCollections(source,new Date('2026-11-30T16:00:00.000Z')).reportingMonth,'2026-12');
});
test('Legitimate zero collections are exact and future financial evidence fails closed',()=>{
  assert.equal(buildSalesCollections({invoices:[],payments:[]},now).currentMonthVerifiedRevenue,'0.00');
  assert.throws(()=>buildSalesCollections(source,new Date('2026-11-30T15:59:59.999Z')),/chronology/);
});
test('Sales January year boundary uses Manila approvals for both 20% and 50% downpayments',()=>{
  for (const amount of ['20.00','50.00']) {
    const fixture={invoices:[{...invoice,amount:'100.00',status:'partially_paid'}],payments:[payment('1',amount,'2026-12-31T16:00:00.000Z','DOWNPAYMENT')]};
    const r=buildSalesCollections(fixture,new Date('2026-12-31T16:00:00.000Z'));
    assert.equal(r.reportingMonth,'2027-01'); assert.equal(r.currentMonthVerifiedRevenue,amount);
    assert.equal(r.monthlyVerifiedRevenue[4].amount,'0.00');
  }
});
for(const eventCount of ['0','2']) test('Missing/duplicate financial audit evidence '+eventCount,()=>{
  assert.throws(()=>decodeOwnerPaymentRows([{kind:'invoice',payload:{...invoice,eventCount,auditAmount:invoice.amount}},{kind:'guard',payload:{invalidEvents:'0'}}]),/audit event/);
});
test('Inconsistent audit money fails closed',()=>{
  assert.throws(()=>decodeOwnerPaymentRows([{kind:'invoice',payload:{...invoice,eventCount:'1',auditAmount:'100.01'}},{kind:'guard',payload:{invalidEvents:'0'}}]),/differs/);
});
const receipt=(id,receivedAt)=>({id,quotationId:'1',inquiryId:'1',eventQuotationId:'1',eventInquiryId:'1',eventCount:'1',receivedAt});
test('Sunday UTC belongs to Monday Manila; distinct PO resubmissions count, prior-week and future events excluded',()=>{
  const r=buildWeeklySubmissions([receipt('1','2026-11-29T15:59:59.999Z'),receipt('2','2026-11-29T16:00:00.000Z'),receipt('3','2026-11-29T16:01:00.000Z'),receipt('4','2026-12-06T06:00:00.001Z')],now);
  assert.equal(r.weekStart,'2026-11-30'); assert.deepEqual(r.weeklyOrders,[{date:'2026-11-30',orders:2}]);
  assert.equal(buildWeeklySubmissions([receipt('1','2026-11-29T15:59:59.999Z')],new Date('2026-11-29T15:59:59.999Z')).weekStart,'2026-11-23');
});
for(const change of [{eventCount:'2'},{eventCount:'0'},{eventQuotationId:'2'},{eventInquiryId:'2'},{receivedAt:'2026-02-30T00:00:00.000Z'}]) test('Unverified receipt cannot inflate weekly counts: '+JSON.stringify(change),()=>{
  assert.throws(()=>buildWeeklySubmissions([{...receipt('1','2026-11-29T16:00:00.000Z'),...change}],now));
});
test('Repeated source PO IDs are rejected',()=>{
  const r=receipt('1','2026-11-29T16:00:00.000Z'); assert.throws(()=>buildWeeklySubmissions([r,r],now));
});
