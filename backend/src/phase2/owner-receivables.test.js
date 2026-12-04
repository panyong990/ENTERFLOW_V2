import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOwnerPaymentReport } from './owner-payments-calculation.js';

const now = new Date('2026-12-31T15:59:59Z');

const invoice = {
  id:'1',
  poId:'1',
  clientId:'1',
  clientName:'Synthetic client',
  amount:'1000.00',
  status:'partially_paid',
  issuedAt:'2026-11-20T01:00:00Z',
  dueOn:'2026-12-19',
  cycleStartedOn:'2026-12-04',
  cycleStartedAt:'2026-12-04T08:34:11.486Z'
};

const payment = {
  id:'1',
  invoiceId:'1',
  amount:'200.00',
  status:'approved',
  approvedAt:'2026-11-20T02:00:00Z'
};

function report(month='2026-12', changes={}, clock=now) {
  return buildOwnerPaymentReport({
    month,
    now:clock,
    invoices:[{...invoice,...changes}],
    payments:[payment]
  });
}

test('partially paid invoice becomes overdue after due date', () => {
  const r=report();
  assert.equal(r.receivables.overdue,'800.00');
  assert.equal(r.receivables.overdueCount,1);
  assert.equal(r.invoiceRecords[0].paymentStatus,'partially_paid');
  assert.equal(r.invoiceRecords[0].receivableStatus,'overdue');
});

test('invoice is not overdue on its due date', () => {
  const r=report('2026-12',{},new Date('2026-12-19T10:00:00Z'));
  assert.equal(r.receivables.overdue,'0.00');
  assert.equal(r.receivables.notYetDue,'800.00');
});

test('Philippine midnight changes overdue classification', () => {
  const before=report('2026-12',{},new Date('2026-12-19T15:59:59Z'));
  const after=report('2026-12',{},new Date('2026-12-19T16:00:00Z'));
  assert.equal(before.receivables.overdue,'0.00');
  assert.equal(after.receivables.overdue,'800.00');
});

test('historical month excludes a subsequently assigned due date', () => {
  const r=report('2026-11');
  assert.equal(r.receivables.awaitingDueDate,'800.00');
  assert.equal(r.receivables.overdue,'0.00');
  assert.equal(r.invoiceRecords[0].dueOn,null);
});

test('no assigned deadline is not overdue', () => {
  const r=report('2026-12',{
    dueOn:null,
    cycleStartedOn:null,
    cycleStartedAt:null
  });
  assert.equal(r.receivables.awaitingDueDate,'800.00');
});

test('missing receipt evidence is explicitly unverified', () => {
  const r=report('2026-12',{cycleStartedAt:null});
  assert.equal(r.receivables.unverified,'800.00');
  assert.equal(r.receivables.overdue,'0.00');
});

test('stored Accounting due date is preserved across UTC and PHT', () => {
  const r=report('2026-12',{
    dueOn:'2026-12-29',
    cycleStartedOn:'2026-11-29',
    cycleStartedAt:'2026-11-29T21:27:56.866Z'
  });
  assert.equal(r.invoiceRecords[0].dueOn,'2026-12-29');
  assert.equal(r.receivables.overdue,'800.00');
});

test('later payment does not erase historical overdue balance', () => {
  const paidInvoice={...invoice,status:'paid'};
  const laterPayment={
    ...payment,id:'2',amount:'800.00',
    approvedAt:'2027-01-05T02:00:00Z'
  };

  const input={
    now:new Date('2027-01-06T02:00:00Z'),
    invoices:[paidInvoice],
    payments:[payment,laterPayment]
  };

  const december=buildOwnerPaymentReport({...input,month:'2026-12'});
  const january=buildOwnerPaymentReport({...input,month:'2027-01'});

  assert.equal(december.receivables.overdue,'800.00');
  assert.equal(january.receivables.overdue,'0.00');
  assert.equal(january.invoiceRecords[0].receivableStatus,'fully_paid');
});

test('fully paid invoices do not contribute to receivables', () => {
  const r=buildOwnerPaymentReport({
    month:'2026-12',
    now,
    invoices:[{...invoice,status:'paid'}],
    payments:[{...payment,amount:'1000.00'}]
  });

  assert.equal(r.overallPosition.remainingBalance,'0.00');
  assert.equal(r.receivables.overdueCount,0);
  assert.equal(r.invoiceRecords[0].receivableStatus,'fully_paid');
});
