import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createAccountingRouter } from './accounting.routes.js';
import { hasPermission } from '../config/permissions.js';

async function harness(t, { role = 'accounting', denied = false, origin = 'https://app.example.test' } = {}) {
  const token = 'a'.repeat(64), calls = [];
  const app = express();
  app.use('/api/accounting', createAccountingRouter({
    service: { listInvoices: async () => ({ success: true, data: [] }), getInvoice: async () => ({ success: false }), listPayments: async () => ({ success: true, data: [] }), getPayment: async () => ({ success: false }) },
    remindersService: { async send(actor, body) { calls.push({ actor, body }); return { success: true, data: { sent: [{ invoiceId: '91', reference: 'INV-091', recipientCount: 1 }], skipped: [], sentCount: 1, skippedCount: 0 } }; } },
    validateSessionService: async value => value === token ? { userId: '9', sessionId: '1', active: 1, roleCode: role, accountType: 'employee' } : null,
    updateSessionActivityService: async () => true,
    permissionChecker: (roleCode, resource, action) => !(denied && resource === 'payments' && action === 'create') && hasPermission(roleCode, resource, action),
    appOrigin: origin,
  }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return { calls, async post({ auth = true, requestOrigin = origin, body = { invoiceIds: ['91'] } } = {}) {
    return fetch(`http://127.0.0.1:${server.address().port}/api/accounting/reminders`, { method: 'POST', headers: { ...(auth ? { Cookie: `enterflow_session=${token}` } : {}), Origin: requestOrigin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  } };
}

test('reminder POST requires session, Accounting role, create permission, and same origin', async t => {
  const noSession = await harness(t);
  assert.equal((await noSession.post({ auth: false })).status, 401);
  const wrongRole = await harness(t, { role: 'sales' });
  assert.equal((await wrongRole.post()).status, 403);
  const noPermission = await harness(t, { denied: true });
  assert.equal((await noPermission.post()).status, 403);
  const wrongOrigin = await harness(t);
  assert.equal((await wrongOrigin.post({ requestOrigin: 'https://attacker.example.test' })).status, 403);
});

test('authorized reminder POST returns backend-confirmed results without exposing account data', async t => {
  const h = await harness(t);
  const response = await h.post();
  assert.equal(response.status, 200);
  const payload = await response.json();
  assert.deepEqual(payload.data.sent, [{ invoiceId: '91', reference: 'INV-091', recipientCount: 1 }]);
  assert.equal(h.calls[0].actor.userId, '9');
  assert.equal(h.calls[0].actor.roleCode, 'accounting');
  assert.equal(h.calls[0].actor.accountType, 'employee');
  assert.deepEqual(h.calls[0].body, { invoiceIds: ['91'] });
});
