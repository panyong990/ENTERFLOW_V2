import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { accountingPeriod, buildAccountingDashboard, createAccountingDashboardService } from './accounting-dashboard.service.js';
import { createAccountingRouter } from '../routes/accounting.routes.js';
import { hasPermission } from '../config/permissions.js';

const actor = { userId: '9', roleCode: 'accounting', accountType: 'employee' };
const now = new Date('2026-12-04T08:00:00Z');
const period = accountingPeriod(now);
const invoice = { id: '9007199254740993', reference: 'INV-9007199254740993', client: 'Client A', amount: '100.00', verifiedAmount: '20.00', status: 'issued', dueOn: '2026-12-05', paymentCycleStartedAt: '2026-11-20', paymentTermCode: 'NET15' };
const payment = { id: '1', amount: '20.00', approvalStatus: 'approved', paidOn: '2026-12-01' };
const build = (invoices = [], payments = []) => buildAccountingDashboard(invoices, payments, period);

test('All six sections derive from persisted invoice balances and approved receipts', () => {
  const result = build([invoice, { ...invoice, id: '2', dueOn: '2026-12-03', amount: '50.00', verifiedAmount: '0.00' }], [payment]);
  assert.equal(result.totalReceivables, '130.00');
  assert.equal(result.collectedThisMonth, '20.00');
  assert.equal(result.overdueAmount, '50.00');
  assert.equal(result.overdueCount, 1);
  assert.equal(result.partialPaymentsCount, 1);
  assert.equal(result.upcomingDueDates.length, 1);
  assert.equal(result.partialPayments[0].verifiedAmount, '20.00');
  assert.equal(result.partialPayments[0].outstandingAmount, '80.00');
  assert.equal(result.partialPayments[0].progressPercent, 20);
});
test('Cancelled, voided and draft invoices never contribute to invoice metrics or lists', () => {
  for (const status of ['cancelled','voided','void','draft','paid']) {
    const result = build([{ ...invoice, status, dueOn: '2026-12-01' }]);
    assert.equal(result.totalReceivables, '0.00');
    assert.equal(result.overdueAmount, '0.00');
    assert.equal(result.partialPaymentsCount, 0);
    assert.deepEqual(result.upcomingDueDates, []);
  }
});
test('Fully paid, zero-value and overpaid invoices have no remaining receivable', () => {
  for (const values of [{ verifiedAmount: '100.00' }, { verifiedAmount: '120.00', status: 'paid' }, { amount: '0.00', verifiedAmount: '0.00' }]) {
    const result = build([{ ...invoice, dueOn: '2026-12-03', ...values }]);
    assert.equal(result.totalReceivables, '0.00');
    assert.equal(result.overdueAmount, '0.00');
    assert.equal(result.partialPaymentsCount, 0);
    assert.deepEqual(result.partialPayments, []);
  }
});
test('Pending, rejected and unverified payments are excluded from collected amounts', () => {
  const result = build([], [payment, ...['pending','rejected','unverified'].map((approvalStatus, i) => ({ ...payment, id: String(i + 2), amount: '999.00', approvalStatus }))]);
  assert.equal(result.collectedThisMonth, '20.00');
  assert.equal(result.collectedPaymentCount, 1);
});
test('Equal-valued downpayment and balance transactions count once each, not once per type or amount', () => {
  const result = build([], [{ ...payment, transactionType: 'DOWNPAYMENT' }, { ...payment, id: '2', transactionType: 'BALANCE' }]);
  assert.equal(result.collectedThisMonth, '40.00');
  assert.equal(result.collectedPaymentCount, 2);
});
test('Duplicate invoice or payment IDs fail rather than double-count', () => {
  assert.throws(() => build([invoice, invoice]), /Duplicate/);
  assert.throws(() => build([], [payment, payment]), /Duplicate/);
});
test('Exact decimal sums and large BIGINT invoice identities never pass through floating point', () => {
  const result = build([{ ...invoice, amount: '9007199254740993.11', verifiedAmount: '0.01' }], [{ ...payment, amount: '0.10' }, { ...payment, id: '2', amount: '0.20' }]);
  assert.equal(result.totalReceivables, '9007199254740993.10');
  assert.equal(result.collectedThisMonth, '0.30');
  assert.equal(result.partialPayments[0].id, invoice.id);
});
test('Verified SUM values beyond a single money column range safely settle an invoice', () => {
  const result = build([{ ...invoice, verifiedAmount: '199999999999999999.98' }]);
  assert.equal(result.totalReceivables, '0.00');
  assert.equal(result.partialPaymentsCount, 0);
});
test('Manila midnight, year rollover and leap-month boundaries are deterministic', () => {
  assert.equal(accountingPeriod('2026-12-31T15:59:59Z').today, '2026-12-31');
  assert.deepEqual(accountingPeriod('2026-12-31T16:00:00Z'), { today: '2027-01-01', monthStart: '2027-01-01', monthEndExclusive: '2027-02-01', timeZone: 'Asia/Manila' });
  assert.equal(accountingPeriod('2028-02-28T16:00:00Z').today, '2028-02-29');
  assert.equal(accountingPeriod('2028-02-28T16:00:00Z').monthEndExclusive, '2028-03-01');
});
test('Collected month is inclusive at start and exclusive at next month', () => {
  const result = build([], ['2026-11-30','2026-12-01','2026-12-31','2027-01-01'].map((paidOn, i) => ({ ...payment, id: String(i+1), paidOn })));
  assert.equal(result.collectedThisMonth, '40.00');
});
test('Due today is not overdue; next seven days includes today and the seventh day only', () => {
  const result = build(['2026-12-03','2026-12-04','2026-12-11','2026-12-12'].map((dueOn, i) => ({ ...invoice, id: String(i+1), dueOn })));
  assert.equal(result.overdueCount, 1);
  assert.deepEqual(result.upcomingDueDates.map(row => row.daysUntilDue), [0,7]);
});
test('Recorded dates are used unchanged for NET15 and NET30, with no recomputation', () => {
  for (const paymentTermCode of ['NET15','NET30']) {
    const result = build([{ ...invoice, paymentTermCode, paymentCycleStartedAt: '2026-01-01', dueOn: '2026-12-05' }]);
    assert.equal(result.upcomingDueDates[0].dueOn, '2026-12-05');
    assert.equal(result.upcomingDueDates[0].daysUntilDue, 1);
  }
});
test('Missing signed-DR cycle activation or recorded due date cannot create overdue/upcoming rows', () => {
  for (const values of [{ paymentCycleStartedAt: null }, { dueOn: null }, { paymentTermCode: 'OTHER' }]) {
    const result = build([{ ...invoice, dueOn: '2026-12-03', ...values }]);
    assert.equal(result.totalReceivables, '80.00');
    assert.equal(result.overdueAmount, '0.00');
    assert.deepEqual(result.upcomingDueDates, []);
    assert.equal(result.partialPaymentsCount, 1);
    assert.equal(result.partialPayments[0].daysUntilDue, null);
  }
});
test('Upcoming lists sort by recorded date and numeric ID; partial lists flag overdue first', () => {
  const result = build([{ ...invoice, id: '10' }, { ...invoice, id: '2' }, { ...invoice, id: '1', dueOn: '2026-12-03' }]);
  assert.deepEqual(result.upcomingDueDates.map(row => row.id), ['2','10']);
  assert.equal(result.partialPayments[0].isOverdue, true);
});
test('Empty data returns genuine zeros and empty lists', () => {
  const result = build();
  assert.equal(result.totalReceivables, '0.00');
  assert.equal(result.collectedThisMonth, '0.00');
  assert.equal(result.overdueAmount, '0.00');
  assert.equal(result.partialPaymentsCount, 0);
  assert.deepEqual(result.upcomingDueDates, []);
  assert.deepEqual(result.partialPayments, []);
});
test('Malformed financial or calendar data fails closed', () => {
  for (const row of [{ ...invoice, amount: 'NaN' }, { ...invoice, dueOn: '2026-02-30' }, { ...invoice, verifiedAmount: '-1.00' }]) assert.throws(() => build([row]));
});
function database({ fail = false } = {}) {
  const calls = [];
  const connection = {
    async query(sql) { calls.push({ sql }); return [[]]; },
    async execute(sql, params) {
      calls.push({ sql, params });
      assert.match(sql.trim(), /^SELECT/);
      if (fail) throw Error('Private database details');
      if (sql.includes('totalInvoices')) return [[{ totalInvoices: 3, totalBilled: '250.00', pendingCollection: '80.00', paidAndClosed: '100.00', pendingInvoiceCount: 1, overdueAmount: '0.00', overdueCount: 0, partialPaymentsCount: 1 }]];
      if (sql.includes('fulfillmentCompletedCount')) return [[{ fulfillmentCompletedCount: 7 }]];
      if (sql.includes('collectedThisMonth')) return [[{ collectedThisMonth: '20.00', collectedPaymentCount: 1 }]];
      return [sql.includes('FROM sales_invoice') ? [invoice] : [payment]];
    },
    async rollback() { calls.push({ sql: 'ROLLBACK' }); }, release() {}, destroy() {}
  };
  return { calls, async getConnection() { return connection; } };
}
test('Service uses bounded previews and independent global aggregates in one read-only snapshot', async () => {
  const db = database();
  const result = await createAccountingDashboardService({ db, now: () => now }).dashboard(actor);
  assert.equal(result.success, true);
  assert.equal(result.data.totalReceivables, '80.00');
  assert.equal(result.data.totalInvoices, 3);
  assert.equal(result.data.pendingInvoiceCount, 1);
  assert.equal(result.data.fulfillmentCompletedCount, 7);
  assert.equal(result.data.partialPaymentsCount, 1);
  const selects = db.calls.filter(call => /^SELECT/.test(call.sql));
  assert.equal(selects.length, 4);
  assert.match(selects[0].sql, /WHERE approval_status='approved' GROUP BY invoice_id/);
  assert.match(selects[0].sql, /overdueAmount/);
  assert.match(selects[2].sql, /ORDER BY invoice_id DESC LIMIT 200/);
  assert.deepEqual(selects[0].params, ['2026-12-04','2026-12-04']);
  assert.deepEqual(selects[3].params, ['2026-12-01','2027-01-01']);
  assert.ok(db.calls.some(call => call.sql === 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));
  assert.equal(db.calls.at(-1).sql, 'ROLLBACK');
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
