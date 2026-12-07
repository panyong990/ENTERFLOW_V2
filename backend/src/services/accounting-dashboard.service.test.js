import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { accountingPeriod, buildAccountingDashboard, createAccountingDashboardService } from './accounting-dashboard.service.js';
import { createAccountingRouter } from '../routes/accounting.routes.js';
import { hasPermission } from '../config/permissions.js';


const actor = { userId: '9', roleCode: 'accounting', accountType: 'employee' };
const now = new Date('2026-12-04T08:00:00Z');
const invoiceId = '9007199254740993';

function invoice(id = invoiceId, overrides = {}) {
  return {
    id, poId: id, clientId: '1', clientName: 'Synthetic Client',
    amount: '100.00', status: 'partially_paid',
    issuedAt: '2026-11-10T00:00:00.000Z',
    dueOn: '2026-12-05',
    cycleStartedOn: '2026-11-20',
    cycleStartedAt: '2026-11-20T04:00:00.000Z',
    paymentTermCode: 'NET15',
    ...overrides
  };
}

function payment(id = '1', invoiceId = '9007199254740993', overrides = {}) {
  return {
    id, invoiceId, amount: '20.00',
    status: 'approved', paymentType: 'DOWNPAYMENT',
    approvedAt: '2026-11-30T16:15:00.000Z',
    paidOn: '2026-11-30',
    ...overrides
  };
}

const termsFor = invoices => invoices.map(v => ({
  id: v.id, paymentTermCode: v.paymentTermCode, hasPendingProof: '0'
}));

function build(invoices = [invoice()], payments = [payment()], clock = now) {
  return buildAccountingDashboard(
    { invoices, payments }, termsFor(invoices), clock, 0
  );
}

function datedInvoice(id, dueOn, overrides = {}) {
  const start = new Date(dueOn + 'T00:00:00Z');
  start.setUTCDate(start.getUTCDate() - 15);
  const cycleStartedOn = start.toISOString().slice(0, 10);

  return invoice(id, {
    dueOn, cycleStartedOn,
    cycleStartedAt: cycleStartedOn + 'T04:00:00.000Z',
    ...overrides
  });
}

test('All six sections reconcile with verified financial records', () => {
  const result = build([
    invoice(),
    datedInvoice('2', '2026-12-03', {
      status: 'issued', amount: '50.00'
    })
  ]);

  assert.equal(result.totalReceivables, '130.00');
  assert.equal(result.collectedThisMonth, '20.00');
  assert.equal(result.overdueAmount, '50.00');
  assert.equal(result.overdueCount, 1);
  assert.equal(result.partialPaymentsCount, 1);
  assert.equal(result.collectedPaymentCount, 1);
  assert.equal(result.upcomingDueDates.length, 1);
  assert.equal(result.partialPayments[0].verifiedAmount, '20.00');
  assert.equal(result.partialPayments[0].outstandingAmount, '80.00');
  assert.equal(result.partialPayments[0].progressPercent, 20);
});

test('Collections use Manila approval time instead of stored payment date', () => {
  assert.equal(build().collectedThisMonth, '20.00');

  const previousMonth = build(
    [invoice()],
    [payment('1', invoiceId, {
      approvedAt: '2026-11-30T15:59:59.999Z'
    })]
  );

  assert.equal(previousMonth.collectedThisMonth, '0.00');
  assert.equal(previousMonth.totalReceivables, '80.00');
});

test('Future approved payments fail closed', () => {
  assert.throws(() => build(
    [invoice()],
    [payment('1', invoiceId, {
      approvedAt: '2026-12-31T04:00:00.000Z'
    })]
  ), /chronology/);
});

test('Overpayments are rejected rather than clamped to zero', () => {
  for (const amount of ['110.00', '199999999999999999.98']) {
    assert.throws(() => build(
      [invoice()], [payment('1', invoiceId, { amount })]
    ), /Overpayment/);
  }
});

test('Fully paid invoices contribute collections but no receivable', () => {
  const result = build(
    [invoice(invoiceId, { status: 'paid' })],
    [payment('1', invoiceId, { amount: '100.00' })]
  );

  assert.equal(result.totalReceivables, '0.00');
  assert.equal(result.collectedThisMonth, '100.00');
  assert.equal(result.partialPaymentsCount, 0);
  assert.deepEqual(result.upcomingDueDates, []);
});

test('Unsupported invoice and payment histories fail closed', () => {
  for (const status of ['draft', 'cancelled', 'voided']) {
    assert.throws(() => build([invoice(invoiceId, { status })], []));
  }
  for (const status of ['pending', 'rejected', 'unverified']) {
    assert.throws(() => build(
      [invoice()], [payment('1', invoiceId, { status })]
    ));
  }
});

test('Invoice status must reconcile to approved transactions', () => {
  assert.throws(() => build([invoice(invoiceId, { status: 'paid' })]));
  assert.throws(() => build([invoice(invoiceId, { status: 'issued' })]));
});

test('Equal-valued payment transactions count independently', () => {
  const result = build([invoice()], [
    payment(),
    payment('2', invoiceId, { paymentType: 'BALANCE' })
  ]);
  assert.equal(result.collectedThisMonth, '40.00');
  assert.equal(result.collectedPaymentCount, 2);
});

test('Duplicate and orphan financial identities are rejected', () => {
  assert.throws(() => build([invoice(), invoice()]));
  assert.throws(() => build([invoice()], [payment(), payment()]));
  assert.throws(() => build([], [payment()]));
});

test('Exact cents and large invoice identities are preserved', () => {
  const result = build(
    [invoice(invoiceId, { amount: '9007199254740993.11' })],
    [payment('1', invoiceId, { amount: '0.10' }),
     payment('2', invoiceId, { amount: '0.20' })]
  );

  assert.equal(result.collectedThisMonth, '0.30');
  assert.equal(result.totalReceivables, '9007199254740992.81');
  assert.equal(result.partialPayments[0].id, invoiceId);
});

test('Manila midnight, year rollover and leap month are deterministic', () => {
  assert.equal(accountingPeriod('2026-12-31T15:59:59Z').today, '2026-12-31');
  assert.equal(accountingPeriod('2026-12-31T16:00:00Z').today, '2027-01-01');
  assert.equal(accountingPeriod('2028-02-28T16:00:00Z').today, '2028-02-29');
  assert.equal(accountingPeriod('2028-02-28T16:00:00Z').monthEndExclusive, '2028-03-01');
});

test('Due today is not overdue; next seven days includes days 0 and 7', () => {
  const invoices = [
    '2026-12-03', '2026-12-04', '2026-12-11', '2026-12-12'
  ].map((date, i) => datedInvoice(String(i + 1), date, {
    status: 'issued'
  }));

  const result = build(invoices, []);
  assert.equal(result.overdueCount, 1);
  assert.deepEqual(result.upcomingDueDates.map(r => r.daysUntilDue), [0, 7]);
});

test('Verified NET15 and NET30 retain recorded due dates', () => {
  for (const paymentTermCode of ['NET15', 'NET30']) {
    const result = build([invoice(invoiceId, {
      paymentTermCode,
      ...(paymentTermCode === 'NET30' ? {
        cycleStartedOn: '2026-11-05',
        cycleStartedAt: '2026-11-05T04:00:00.000Z',
        issuedAt: '2026-11-01T00:00:00.000Z'
      } : {})
    })]);
    assert.equal(result.upcomingDueDates[0].dueOn, '2026-12-05');
  }
});

test('Missing verified signed receipt cannot create overdue or upcoming rows', () => {
  const result = build([invoice(invoiceId, {
    dueOn: '2026-12-03', cycleStartedAt: null
  })]);
  assert.equal(result.totalReceivables, '80.00');
  assert.equal(result.overdueAmount, '0.00');
  assert.deepEqual(result.upcomingDueDates, []);
  assert.equal(result.partialPayments[0].daysUntilDue, null);
});

test('Missing cycle and due date retain receivables without inventing dates', () => {
  const result = build([invoice(invoiceId, {
    dueOn: null, cycleStartedOn: null, cycleStartedAt: null
  })]);
  assert.equal(result.totalReceivables, '80.00');
  assert.equal(result.overdueCount, 0);
  assert.deepEqual(result.upcomingDueDates, []);
  assert.equal(result.partialPaymentsCount, 1);
});

test('Contradictory dated payment terms fail closed', () => {
  assert.throws(() => build([invoice(invoiceId, {
    paymentTermCode: 'OTHER'
  })]), /payment term/);
});

test('Lists retain due-date and numeric-ID ordering', () => {
  const invoices = [
    datedInvoice('10', '2026-12-05'),
    datedInvoice('2', '2026-12-05'),
    datedInvoice('1', '2026-12-03')
  ];

  const result = build(invoices, invoices.map(v => payment(v.id, v.id)));
  assert.deepEqual(result.upcomingDueDates.map(r => r.id), ['2', '10']);
  assert.equal(result.partialPayments[0].id, '1');
  assert.equal(result.partialPayments[0].isOverdue, true);
});

test('Empty source returns genuine zero totals and empty lists', () => {
  const result = build([], []);
  assert.equal(result.totalReceivables, '0.00');
  assert.equal(result.collectedThisMonth, '0.00');
  assert.equal(result.overdueAmount, '0.00');
  assert.equal(result.partialPaymentsCount, 0);
  assert.deepEqual(result.upcomingDueDates, []);
  assert.deepEqual(result.partialPayments, []);
});

test('Malformed money and missing payment term metadata fail closed', () => {
  assert.throws(() => build([invoice(invoiceId, { amount: 'NaN' })]));
  assert.throws(() => buildAccountingDashboard(
    { invoices: [invoice()], payments: [payment()] }, [], now, 0
  ));
});

function database({ fail = false, invalidEvents = '0', missingAudit = false } = {}) {
  const calls = [];
  const connection = {
    async query(sql) {
      calls.push({ sql });
      return [[]];
    },
    async execute(sql, params) {
      calls.push({ sql, params });
      if (fail) throw Error('Private database details');

      if (sql.trim().startsWith('WITH invoice_events AS')) {
        return [[
          { kind: 'invoice', payload: {
            ...invoice(), eventCount: missingAudit ? '0' : '1',
            auditAmount: '100.00'
          }},
          { kind: 'payment', payload: {
            ...payment(), eventCount: '1', auditAmount: '20.00'
          }},
          { kind: 'guard', payload: { invalidEvents } }
        ]];
      }

      if (sql.includes('fulfillmentCompletedCount')) {
        return [[{ fulfillmentCompletedCount: '7' }]];
      }

      assert.match(sql.trim(), /^SELECT CAST/);
      assert.match(sql, /payment_terms paymentTermCode/);
      return [termsFor([invoice()])];
    },
    async rollback() { calls.push({ sql: 'ROLLBACK' }); },
    release() {},
    destroy() {}
  };

  return { calls, async getConnection() { return connection; } };
}

test('Service shares verified financial source inside one read-only snapshot', async () => {
  const db = database();
  const result = await createAccountingDashboardService({
    db, now: () => now
  }).dashboard(actor);

  assert.equal(result.success, true);
  assert.equal(result.data.totalReceivables, '80.00');
  assert.equal(result.data.collectedThisMonth, '20.00');

  const reads = db.calls.filter(c => /^(WITH|SELECT)/.test(c.sql.trim()));
  assert.equal(reads.length, 3);
  assert.match(reads[0].sql, /payment[.]confirmed/);
  assert.match(reads[0].sql, /payment[.]reminder_sent/);
  assert.match(reads[1].sql, /payment_terms paymentTermCode/);
  assert.match(reads[1].sql, /hasPendingProof/);
  assert.match(reads[2].sql, /fulfillmentCompletedCount/);
  assert.match(reads[2].sql, /signed_delivery_receipt/);
  assert.match(reads[2].sql, /delivery_item/);
  assert.equal(result.data.totalInvoices, 1);
  assert.equal(result.data.totalBilled, '100.00');
  assert.equal(result.data.pendingCollection, '80.00');
  assert.equal(result.data.paidAndClosed, '0.00');
  assert.equal(result.data.pendingInvoiceCount, 1);
  assert.equal(result.data.fulfillmentCompletedCount, 7);
  assert.ok(db.calls.some(c =>
    c.sql === 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'
  ));
  assert.equal(db.calls.at(-1).sql, 'ROLLBACK');
});

test('Missing audit evidence and unsupported events fail closed', async () => {
  for (const db of [
    database({ missingAudit: true }),
    database({ invalidEvents: '1' })
  ]) {
    const result = await createAccountingDashboardService({
      db, now: () => now
    }).dashboard(actor);

    assert.equal(result.success, false);
    assert.equal(result.code, 'SERVICE_UNAVAILABLE');
    assert.equal(result.data, undefined);
  }
});

test('Service authorization and validation happen before database checkout', async () => {
  const service = createAccountingDashboardService({ db: null });
  for (const roleCode of ['owner','admin','sales','operations','production','warehouse','logistics','client']) assert.equal((await service.dashboard({ ...actor, roleCode })).code, 'FORBIDDEN');
  assert.equal((await service.dashboard({ ...actor, accountType: 'client' })).code, 'FORBIDDEN');
  assert.equal((await service.dashboard(actor, { month: '2026-01' })).code, 'VALIDATION_ERROR');
});
test('Database failures return unavailable, not zero or empty metrics', async () => {
  const result = await createAccountingDashboardService({ db: database({ fail: true }) }).dashboard(actor);
  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVICE_UNAVAILABLE');
  assert.equal(result.data, undefined);
});

async function http(t, { role = 'accounting', accountType = 'employee', denied = '', fail = false } = {}) {
  const token = 'a'.repeat(64), app = express();
  app.use('/api/accounting', createAccountingRouter({
    dashboardService: createAccountingDashboardService({ db: database({ fail }), now: () => now }),
    validateSessionService: async value => value === token ? { userId: '9', sessionId: '1', active: 1, roleCode: role, accountType } : null,
    updateSessionActivityService: async () => true,
    permissionChecker: (roleCode, resource, action) => resource !== denied && hasPermission(roleCode, resource, action)
  }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path = '/dashboard', auth = true) => fetch(`http://127.0.0.1:${server.address().port}/api/accounting${path}`, { headers: auth ? { Cookie: `enterflow_session=${token}` } : {} });
}
test('Dashboard HTTP requires authentication and rejects every unauthorized role/account', async t => {
  const request = await http(t);
  assert.equal((await request('/dashboard', false)).status, 401);
  for (const role of ['owner','admin','sales','operations','production','warehouse','logistics','client']) assert.equal((await (await http(t, { role }))()).status, 403);
  assert.equal((await (await http(t, { accountType: 'client' }))()).status, 403);
});
test('Dashboard enforces existing invoice/payment permissions and returns a no-store envelope', async t => {
  for (const denied of ['invoices','payments']) assert.equal((await (await http(t, { denied }))()).status, 403);
  const response = await (await http(t))();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal((await response.json()).data.partialPaymentsCount, 1);
});
test('Dashboard rejects unsupported queries and sanitizes database errors', async t => {
  assert.equal((await (await http(t))('/dashboard?month=2026-01')).status, 400);
  const response = await (await http(t, { fail: true }))();
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /Private/);
});


test('Global financial metrics retain pending proof exclusion', () => {
  const invoices = [
    invoice('1', { status: 'paid' }),
    invoice('2', { status: 'paid' }),
    invoice('3')
  ];
  const payments = [
    payment('1', '1', { amount: '100.00' }),
    payment('2', '2', { amount: '100.00' }),
    payment('3', '3')
  ];
  const terms = termsFor(invoices);
  terms[1].hasPendingProof = '1';

  const data = buildAccountingDashboard(
    { invoices, payments }, terms, now, 7
  );

  assert.equal(data.totalInvoices, 3);
  assert.equal(data.totalBilled, '300.00');
  assert.equal(data.pendingCollection, '80.00');
  assert.equal(data.paidAndClosed, '100.00');
  assert.equal(data.pendingInvoiceCount, 1);
  assert.equal(data.fulfillmentCompletedCount, 7);

  assert.throws(() => buildAccountingDashboard(
    { invoices, payments }, terms, now, -1
  ));

  assert.throws(() => buildAccountingDashboard(
    { invoices, payments },
    terms.map(r => ({ ...r, hasPendingProof: 'unknown' })),
    now, 7
  ));
});

test('Bounded previews never truncate global financial totals', () => {
  const invoices = Array.from({ length: 201 }, (_, i) =>
    datedInvoice(String(i + 1), '2026-12-05'));

  const payments = invoices.map(v => payment(v.id, v.id));
  const data = build(invoices, payments);

  assert.equal(data.totalInvoices, 201);
  assert.equal(data.pendingInvoiceCount, 201);
  assert.equal(data.partialPaymentsCount, 201);
  assert.equal(data.totalBilled, '20100.00');
  assert.equal(data.totalReceivables, '16080.00');
  assert.equal(data.collectedThisMonth, '4020.00');
  assert.equal(data.partialPayments.length, 200);
  assert.equal(data.upcomingDueDates.length, 200);
  assert.equal(data.partialPayments[0].id, '2');
  assert.ok(!data.upcomingDueDates.some(r => r.id === '1'));
});
