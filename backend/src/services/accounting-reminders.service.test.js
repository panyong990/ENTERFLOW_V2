import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountingRemindersService } from './accounting-reminders.service.js';

const actor = { userId: '9', roleCode: 'accounting', accountType: 'employee' };
const baseInvoice = {
  id: '9007199254740993', reference: 'INV-9007199254740993', clientId: '21', client: 'Client A', companyStatus: 'active',
  amount: '100.00', status: 'issued', dueOn: null, paymentCycleStartedAt: null, paymentTermCode: 'NET15',
  requiredDownpayment: '20.00', verifiedAmount: '0.00', verifiedDownpaymentAmount: '0.00', hasPendingProof: 0,
};

function harness({ invoice = baseInvoice, pending = false, noRecipients = false } = {}) {
  const calls = [];
  const notifications = [];
  let committed = false;
  const connection = {
    async beginTransaction() { calls.push({ sql: 'BEGIN' }); },
    async commit() { committed = true; calls.push({ sql: 'COMMIT' }); },
    async rollback() { calls.push({ sql: 'ROLLBACK' }); },
    release() {}, destroy() {},
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('FROM user_account u JOIN role r') && sql.includes('FOR SHARE')) return [[{ userId: '9', roleCode: 'accounting', status: 'active', mustChangePassword: 0, clientId: null, clientStatus: null }]];
      if (sql.includes('FROM sales_invoice v')) return [[invoice]];
      if (sql.includes('FROM client_user cu JOIN user_account')) return [noRecipients ? [] : [{ id: '201' }, { id: '202' }]];
      if (sql.includes('FROM notification') && sql.includes('created_at >= UTC_TIMESTAMP')) return [pending && notifications.length ? [{ id: '301' }] : []];
      if (sql.startsWith('INSERT INTO notification')) { notifications.push(params); return [{ insertId: String(300 + notifications.length), affectedRows: 1, warningStatus: 0 }]; }
      if (sql.startsWith('INSERT INTO audit_event')) return [{ insertId: '400', affectedRows: 1, warningStatus: 0 }];
      throw new Error(`Unexpected SQL in fixture: ${sql}`);
    },
  };
  const db = { async getConnection() { return connection; } };
  return { calls, notifications, get committed() { return committed; }, service: createAccountingRemindersService({ db }) };
}

test('required downpayment reminder reaches only active client memberships and records audit', async () => {
  const h = harness();
  const result = await h.service.send(actor, { invoiceIds: [baseInvoice.id] });
  assert.equal(result.success, true, JSON.stringify(result));
  assert.deepEqual(result.data.sent, [{ invoiceId: baseInvoice.id, reference: baseInvoice.reference, recipientCount: 2 }]);
  assert.equal(h.notifications.length, 2);
  assert.ok(h.notifications.every(row => row[3] === 'payments' && row[1] === `Payment reminder: ${baseInvoice.reference}`));
  assert.match(h.notifications[0][2], /required downpayment of PHP 20\.00/);
  assert.match(h.notifications[0][2], /no invoice due date is recorded/i);
  assert.ok(h.calls.some(call => call.sql.includes('payment.reminder_sent') || call.params?.[1] === 'payment.reminder_sent'));
  assert.ok(h.committed);
});

test('active NET payment cycle reminder requests outstanding balance and recorded due date', async () => {
  const invoice = { ...baseInvoice, status: 'partially_paid', dueOn: '2026-12-20', paymentCycleStartedAt: '2026-12-05', verifiedAmount: '35.00', verifiedDownpaymentAmount: '20.00' };
  const h = harness({ invoice });
  const result = await h.service.send(actor, { invoiceIds: [invoice.id] });
  assert.equal(result.data.sentCount, 1);
  assert.match(h.notifications[0][2], /invoice balance of PHP 65\.00/);
  assert.match(h.notifications[0][2], /Due date: 2026-12-20/);
});

test('closed, pending-proof, inactive-company and no-recipient records are skipped without notifications', async () => {
  for (const values of [
    { invoice: { ...baseInvoice, status: 'paid' } },
    { invoice: { ...baseInvoice, hasPendingProof: 1 } },
    { invoice: { ...baseInvoice, companyStatus: 'inactive' } },
    { noRecipients: true },
  ]) {
    const h = harness(values);
    const result = await h.service.send(actor, { invoiceIds: [baseInvoice.id] });
    assert.equal(result.data.sentCount, 0);
    assert.equal(result.data.skippedCount, 1);
    assert.equal(h.notifications.length, 0);
  }
});

test('a fulfilled downpayment cannot trigger a premature balance reminder', async () => {
  const invoice = { ...baseInvoice, verifiedAmount: '20.00', verifiedDownpaymentAmount: '20.00' };
  const h = harness({ invoice });
  const result = await h.service.send(actor, { invoiceIds: [invoice.id] });
  assert.equal(result.data.skipped[0].reason, 'PAYMENT_CYCLE_NOT_STARTED');
  assert.equal(h.notifications.length, 0);
});

test('the server applies the existing three-day cooldown and queries recent per-user payment reminders', async () => {
  const h = harness({ pending: true });
  const result = await h.service.send(actor, { invoiceIds: [baseInvoice.id, '2'] });
  assert.equal(result.data.sentCount, 1);
  assert.equal(result.data.skipped[0].reason, 'REMINDER_COOLDOWN');
  assert.match(h.calls.find(call => call.sql.includes('created_at >= UTC_TIMESTAMP'))?.sql ?? '', /INTERVAL 72 HOUR/);
});

test('input validation and authorization fail before any notification writes', async () => {
  const h = harness();
  assert.equal((await h.service.send({ ...actor, roleCode: 'sales' }, { invoiceIds: [baseInvoice.id] })).code, 'FORBIDDEN');
  for (const input of [{ invoiceIds: [] }, { invoiceIds: ['01'] }, { invoiceIds: [baseInvoice.id, baseInvoice.id] }, { invoiceIds: Array.from({ length: 101 }, (_, index) => String(index + 1)) }]) {
    assert.equal((await h.service.send(actor, input)).code, 'VALIDATION_ERROR');
  }
  assert.equal(h.notifications.length, 0);
});
