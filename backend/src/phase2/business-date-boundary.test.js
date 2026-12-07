import test from 'node:test';
import assert from 'node:assert/strict';
import {invoiceDisplay} from './reads.js';
import {manilaToday} from '../../../src/app/components/productionCalendarModel.mjs';
import {formatWorkflowDate,formatWorkflowTimestamp} from '../../../src/app/workflowTimestamps.mjs';
import {buildOwnerPaymentReport} from './owner-payments-calculation.js';
import {accountingPeriod,buildAccountingDashboard} from '../services/accounting-dashboard.service.js';

// Step413-B approved Manila calendar-day policy; stored dates remain unchanged.
for(const instant of ['2026-12-06T15:59:59Z','2026-12-06T16:00:00Z','2026-12-06T23:59:59Z','2026-12-07T00:00:00Z']){
  test(`business date boundary characterization at ${instant}`,t=>{
    t.mock.timers.enable({apis:['Date'],now:new Date(instant)});
    const utcDay=instant.slice(0,10),businessDay=manilaToday();
    const row={status:'issued',dueOn:'2026-12-06',outstandingAmount:'20.00'};
    assert.equal(invoiceDisplay(row).isOverdue,businessDay>'2026-12-06');
    assert.equal(businessDay,instant<'2026-12-06T16:00:00Z'?'2026-12-06':'2026-12-07');
    assert.equal(formatWorkflowDate(row.dueOn),'Dec 6, 2026');
    assert.equal(invoiceDisplay({...row,outstandingAmount:'0.00'}).isOverdue,false);
    assert.equal(invoiceDisplay({...row,status:'cancelled'}).isOverdue,false);
    if(utcDay!==businessDay)console.log(JSON.stringify({approvedPolicy:'GD-022 Asia/Manila',instant,invoiceUtcDay:utcDay,ownerManilaDay:businessDay,dueOn:row.dueOn}));
  });
}
test('calendar dates retain their recorded day while payment and signed receipt instants display in Manila',()=>{
  assert.equal(formatWorkflowDate('2026-12-06T00:00:00.000Z'),'Dec 6, 2026');
  assert.match(formatWorkflowTimestamp('2026-12-06T16:00:00Z'),/^Dec 7, 2026/);
  assert.match(formatWorkflowTimestamp('2026-12-06T23:59:59Z'),/^Dec 7, 2026/);
  assert.equal(formatWorkflowDate('2026-02-30'),'Date unavailable');
});

test('shared invoice and Owner receivables agree across approved Manila due-day boundary, settlement and missing cycle evidence',t=>{
 for(const instant of ['2026-12-19T15:59:59.999Z','2026-12-19T16:00:00Z']){
  t.mock.timers.enable({apis:['Date'],now:new Date(instant)});
  const invoice={id:'1',poId:'1',clientId:'1',clientName:'Synthetic',amount:'100.00',status:'partially_paid',issuedAt:'2026-11-20T01:00:00Z',dueOn:'2026-12-19',cycleStartedOn:'2026-12-04',cycleStartedAt:'2026-12-04T08:00:00Z'};
  for(const amount of ['20.00','100.00']){
   const report=buildOwnerPaymentReport({month:'2026-12',now:new Date(instant),invoices:[{...invoice,status:amount==='100.00'?'paid':'partially_paid'}],payments:[{id:'1',invoiceId:'1',amount,status:'approved',approvedAt:'2026-11-20T02:00:00Z'}]});
   assert.equal(invoiceDisplay({status:'issued',dueOn:invoice.dueOn,outstandingAmount:amount==='100.00'?'0.00':'80.00'}).isOverdue,report.receivables.overdueCount===1);
   for(const paymentTermCode of ['NET15','NET30']){
    const accounting=buildAccountingDashboard({invoices:[{...invoice,status:amount==='100.00'?'paid':'partially_paid'}],payments:[{id:'1',invoiceId:'1',amount,status:'approved',approvedAt:'2026-11-20T02:00:00Z'}]},[{id:invoice.id,paymentTermCode,hasPendingProof:'0'}],new Date(instant),0);
    assert.equal(accounting.overdueCount,report.receivables.overdueCount);
    assert.equal(accounting.totalReceivables,report.overallPosition.remainingBalance);
   }
  }
  const incomplete=buildOwnerPaymentReport({month:'2026-12',now:new Date(instant),invoices:[{...invoice,status:'issued',cycleStartedAt:null}],payments:[]});assert.equal(incomplete.receivables.overdueCount,0);assert.equal(incomplete.receivables.unverified,'100.00');
  t.mock.timers.reset();
 }
});
