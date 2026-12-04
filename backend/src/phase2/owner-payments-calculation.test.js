import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildOwnerPaymentReport,
  resolvePaymentPeriod
} from './owner-payments-calculation.js';

const now = new Date('2027-02-01T00:00:00Z');

const invoices = [
  {
    id: '1', poId: '1', clientId: '1',
    clientName: 'Synthetic Client A',
    amount: '100000.00',
    issuedAt: '2026-11-28T02:00:00Z',
    status: 'paid'
  },
  {
    id: '2', poId: '2', clientId: '1',
    clientName: 'Synthetic Client A',
    amount: '120000.00',
    issuedAt: '2026-12-02T02:00:00Z',
    status: 'partially_paid'
  },
  {
    id: '3', poId: '3', clientId: '2',
    clientName: 'Synthetic Client B',
    amount: '80000.00',
    issuedAt: '2026-12-03T02:00:00Z',
    status: 'issued'
  }
];

const payments = [
  {
    id: '1', invoiceId: '1',
    amount: '50000.00',
    approvedAt: '2026-11-29T02:00:00Z',
    paymentType: 'DOWNPAYMENT',
    status: 'approved'
  },
  {
    id: '2', invoiceId: '1',
    amount: '50000.00',
    approvedAt: '2026-11-30T16:15:00Z',
    paymentType: 'BALANCE',
    status: 'approved'
  },
  {
    id: '3', invoiceId: '2',
    amount: '30000.00',
    approvedAt: '2026-12-03T06:00:00Z',
    paymentType: 'DOWNPAYMENT',
    status: 'approved'
  }
];

function report(month, overrides = {}) {
  return buildOwnerPaymentReport({
    month, now, invoices, payments, ...overrides
  });
}

test('November monthly financial summary', () => {
  const r = report('2026-11');

  assert.equal(r.monthlySummary.newInvoices, '100000.00');
  assert.equal(r.monthlySummary.paymentsApplied, '50000.00');
  assert.equal(r.monthlySummary.remainingInvoiceBalance, '50000.00');
});

test('December receives the previous unpaid balance', () => {
  const r = report('2026-12');

  assert.equal(r.monthlySummary.previousUnpaidBalance, '50000.00');
  assert.equal(r.monthlySummary.newInvoices, '200000.00');
  assert.equal(r.monthlySummary.paymentsApplied, '80000.00');
  assert.equal(r.monthlySummary.remainingInvoiceBalance, '170000.00');
});

test('Philippine month boundary is respected', () => {
  const n = report('2026-11');
  const d = report('2026-12');

  assert.equal(n.paymentTransactions.length, 1);

  const payment = d.paymentTransactions.find(
    p => p.paymentId === '2'
  );

  assert.equal(payment.approvedDatePHT, '2026-12-01');
});

test('Historical invoice status does not use current status', () => {
  const n = report('2026-11');

  assert.equal(n.invoiceStatus.fullyPaid, 0);
  assert.equal(n.invoiceStatus.partiallyPaid, 1);
  assert.equal(n.invoiceRecords[0].remaining, '50000.00');
});

test('Multiple invoices are grouped by client ID', () => {
  const r = report('2026-12');

  const a = r.clientAccounts.find(
    c => c.clientId === '1'
  );

  assert.equal(a.invoiceCount, 2);
  assert.equal(a.billed, '220000.00');
  assert.equal(a.paid, '130000.00');
  assert.equal(a.remaining, '90000.00');
});

test('Company-wide totals include all clients', () => {
  const r = report('2026-12');

  assert.equal(r.overallPosition.clientCount, 2);
  assert.equal(r.overallPosition.totalBilled, '300000.00');
  assert.equal(r.overallPosition.totalPaid, '130000.00');
  assert.equal(r.overallPosition.remainingBalance, '170000.00');
  assert.equal(r.overallPosition.paidPercentage, 43.3);
});

test('Historical invoice counts reconcile', () => {
  const r = report('2026-12');

  assert.deepEqual(r.invoiceStatus, {
    fullyPaid: 1,
    partiallyPaid: 1,
    unpaid: 1
  });
});

test('No-activity month retains unpaid balance', () => {
  const r = report('2027-01');

  assert.equal(r.monthlySummary.newInvoices, '0.00');
  assert.equal(r.monthlySummary.paymentsApplied, '0.00');
  assert.equal(r.monthlySummary.remainingInvoiceBalance, '170000.00');
});

test('Empty company has no fabricated payment percentage', () => {
  const r = report('2026-11', {
    invoices: [],
    payments: []
  });

  assert.equal(r.overallPosition.remainingBalance, '0.00');
  assert.equal(r.overallPosition.paidPercentage, null);
});

test('Duplicate payment is rejected', () => {
  assert.throws(() => report('2026-12', {
    payments: [...payments, payments[0]]
  }), /duplicate payment/i);
});

test('Overpayment is rejected', () => {
  assert.throws(() => report('2026-12', {
    payments: [
      ...payments,
      {
        ...payments[1],
        id: '4',
        amount: '0.01'
      }
    ]
  }), /Overpayment/);
});

test('Payment before invoice issuance is rejected', () => {
  assert.throws(() => report('2026-12', {
    payments: [
      {
        ...payments[0],
        approvedAt: '2026-11-01T00:00:00Z'
      },
      ...payments.slice(1)
    ]
  }), /chronology/);
});

test('Unsupported cancellation requires review', () => {
  assert.throws(() => report('2026-12', {
    invoices: [
      { ...invoices[0], status: 'cancelled' },
      ...invoices.slice(1)
    ]
  }), /Unsupported historical invoice status/);
});

test('Current invoice status must reconcile', () => {
  assert.throws(() => report('2026-12', {
    invoices: [
      { ...invoices[0], status: 'issued' },
      ...invoices.slice(1)
    ]
  }), /Invoice status mismatch/);
});

test('Current month uses actual reporting instant', () => {
  const r = resolvePaymentPeriod(
    '2026-12',
    new Date('2026-12-04T06:30:00Z')
  );

  assert.equal(r.monthToDate, true);
  assert.equal(r.asOfDate, '2026-12-04');

  assert.equal(
    r.end,
    Date.parse('2026-12-04T06:30:00Z') + 1
  );
});

test('Future reporting month is rejected', () => {
  assert.throws(
    () => report('2027-03'),
    /Invalid reporting month/
  );
});

test('Decimal monetary amounts reconcile exactly', () => {
  const r = report('2026-12', {
    invoices: [
      {
        ...invoices[0],
        amount: '100.03',
        status: 'partially_paid'
      }
    ],
    payments: [
      {
        ...payments[0],
        amount: '33.34'
      }
    ]
  });

  assert.equal(r.overallPosition.remainingBalance, '66.69');
});