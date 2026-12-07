import test from 'node:test';
import assert from 'node:assert/strict';

import {
  decodeOwnerPaymentRows,
  validateOwnerPaymentsQuery,
  presentOwnerPaymentReport,
  createOwnerPaymentsService
} from './owner-analytics-payments.js';

import {
  buildOwnerPaymentReport
} from './owner-payments-calculation.js';

const now = new Date(
  '2026-12-04T06:30:00Z'
);

const invoice = {
  id:'1',
  poId:'2',
  clientId:'1',
  clientName:'Synthetic Client',
  amount:'100000.00',
  status:'partially_paid',
  issuedAt:'2026-11-28T02:00:00.000Z',
  eventCount:'1',
  auditAmount:'100000.00'
};

const payment = {
  id:'1',
  invoiceId:'1',
  amount:'50000.00',
  status:'approved',
  paymentType:'DOWNPAYMENT',
  approvedAt:'2026-11-30T16:15:00.000Z',
  eventCount:'1',
  auditAmount:'50000.00'
};

function fixtures() {
  return [
    {
      kind:'invoice',
      payload:JSON.stringify(invoice)
    },
    {
      kind:'payment',
      payload:payment
    },
    {
      kind:'guard',
      payload:{invalidEvents:'0'}
    }
  ];
}

test('Financial records decode with verified audit history', () => {
  const result = decodeOwnerPaymentRows(fixtures());

  assert.equal(result.invoices.length,1);
  assert.equal(result.payments.length,1);

  assert.equal(
    result.invoices[0].eventCount,
    undefined
  );
});

test('Missing issuance history is rejected', () => {
  const records = fixtures();

  records[0].payload = {
    ...invoice,
    eventCount:'0'
  };

  assert.throws(
    () => decodeOwnerPaymentRows(records),
    /Missing or duplicate/
  );
});

test('Altered financial amount is rejected', () => {
  const records = fixtures();

  records[0].payload = {
    ...invoice,
    amount:'100001.00'
  };

  assert.throws(
    () => decodeOwnerPaymentRows(records),
    /differs from audit history/
  );
});

test('Unsupported financial events fail closed', () => {
  const records = fixtures();

  records[2].payload = {
    invalidEvents:'1'
  };

  assert.throws(
    () => decodeOwnerPaymentRows(records),
    /Unsupported historical/
  );
});

test('Missing history guard is rejected', () => {
  assert.throws(
    () => decodeOwnerPaymentRows(
      fixtures().slice(0,2)
    ),
    /history guard/
  );
});

test('Invalid reporting queries are rejected', () => {
  for (const query of [
    {month:'2027-01'},
    {month:['2026-11','2026-12']},
    {section:'unknown'},
    {page:'0'},
    {pageSize:'101'},
    {clientId:'1'},
    {unexpected:'value'}
  ]) {
    assert.equal(
      validateOwnerPaymentsQuery(query,now),
      null
    );
  }
});

test('Invalid request does not access the database', async () => {
  const db = new Proxy({}, {
    get() {
      throw new Error('Unexpected database access');
    }
  });

  const service = createOwnerPaymentsService({
    db,
    clock:() => now
  });

  const result = await service.report({
    month:'invalid'
  });

  assert.equal(result.success,false);
  assert.equal(result.code,'VALIDATION_ERROR');
});

test('Monthly totals survive pagination and client filters', () => {
  const report = buildOwnerPaymentReport({
    month:'2026-12',
    now,
    ...decodeOwnerPaymentRows(fixtures())
  });

  const query = validateOwnerPaymentsQuery({
    month:'2026-12',
    section:'payments',
    clientId:'999',
    page:'1',
    pageSize:'15'
  },now);

  const result = presentOwnerPaymentReport(
    report,
    query
  );

  assert.equal(
    result.monthlySummary.previousUnpaidBalance,
    '100000.00'
  );

  assert.equal(
    result.monthlySummary.paymentsApplied,
    '50000.00'
  );

  assert.equal(
    result.overallPosition.remainingBalance,
    '50000.00'
  );

  assert.equal(result.records.total,0);
  assert.deepEqual(result.records.items,[]);
  assert.equal(result.clientAccounts,undefined);
  assert.equal(result.invoiceRecords,undefined);
  assert.equal(result.paymentTransactions,undefined);
});

test('Authorized reminder-only audit action is supported without becoming a payment or invoice value', async () => {
  const {readOwnerFinancialSource}=await import('./financial-report-source.js');
  const source=await readOwnerFinancialSource({async execute(sql) {
    assert.match(sql,/e\.action NOT IN \([\s\S]*?'invoice\.issued',[\s\S]*?'payment\.official_receipt_issued',[\s\S]*?'payment\.reminder_sent'/);
    assert.match(sql,/OR NOT EXISTS \([\s\S]*?FROM sales_invoice/);
    assert.match(sql,/e\.action<>'payment\.confirmed'/);
    return [fixtures()];
  }});
  assert.equal(source.invoices.length,1); assert.equal(source.payments.length,1);
  const report=buildOwnerPaymentReport({...source,month:'2026-12',now});
  assert.equal(report.monthlySummary.paymentsApplied,'50000.00');
  assert.equal(report.overallPosition.totalBilled,'100000.00');
});
