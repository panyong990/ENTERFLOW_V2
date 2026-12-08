// Run with the mock-database preload. All accounts and sessions are synthetic.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createAuthRouter } from './auth.routes.js';
import { createAuthService } from '../services/auth.service.js';

test('portal separation through the actual service and HTTP cookie boundary', async t => {
  const accounts = [
    { id: '1', email: 'client@example.invalid', username: 'client-alias', accountType: 'client', roleCode: 'client', companyStatus: 'active', status: 'active' },
    { id: '2', email: 'staff@example.invalid', username: 'staff-alias', accountType: 'employee', roleCode: 'admin', status: 'active', mustChangePassword: 1 },
    { id: '3', email: 'inactive@example.invalid', username: 'inactive', accountType: 'employee', roleCode: 'sales', status: 'inactive' },
    { id: '4', email: 'company@example.invalid', username: 'inactive-company', accountType: 'client', roleCode: 'client', companyStatus: 'inactive', status: 'active' },
  ];
  const sessions = [];
  const checks = [];
  const service = createAuthService({
    db: { async execute(sql, params) {
      // Model the existing SQL eligibility predicates, including company status.
      assert.match(sql, /cl.status='active'/);
      assert.match(sql, /r.role_name='Client' AND cu.client_user_id IS NOT NULL/);
      assert.match(sql, /r.role_name<>'Client' AND cu.client_user_id IS NULL/);
      return [accounts.filter(a => (a.email === params[0] || a.username === params[1])
        && (a.accountType === 'employee' || a.companyStatus === 'active'))
        .map(a => ({ ...a, passwordHash: 'synthetic-hash', displayName: 'Synthetic' }))];
    } },
    verifyPassword: async (hash, password) => { checks.push(hash); return password === 'synthetic-password'; },
    createSession: async id => { sessions.push(id); return { token: 'b'.repeat(64) }; },
    dummyPasswordHash: 'dummy-hash', maxAccountAttempts: 4,
  });
  const origin = 'http://localhost:5173';
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthRouter({
    appOrigin: origin, loginService: service.login,
    rateLimit: (_request, _response, next) => next(),
  }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const login = (identifier, portal, password = 'synthetic-password') => fetch(`http://127.0.0.1:${server.address().port}/api/auth/login`, {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password, portal, roleCode: 'admin', accountType: 'employee' }),
  });
  const denied = async (...args) => {
    const before = sessions.length;
    const r = await login(...args);
    assert.equal(r.status, 401);
    assert.deepEqual(await r.json(), { success: false, message: 'Invalid login credentials.' });
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(sessions.length, before);
  };
  for (const portal of [undefined, null, '', 'employee', 'CLIENT', {}, []]) await denied('staff-alias', portal);
  assert.equal(checks.length, 0);
  await denied('inactive', 'staff');
  await denied('inactive-company', 'client');
  await denied('unknown', 'client');
  assert.deepEqual(checks, ['dummy-hash', 'dummy-hash', 'dummy-hash']);
  await denied('client-alias', 'client', 'wrong-password');
  await denied('staff-alias', 'staff', 'wrong-password');
  for (const a of accounts.slice(0, 2)) {
    const correct = a.accountType === 'client' ? 'client' : 'staff';
    const wrong = correct === 'client' ? 'staff' : 'client';
    await denied(a.email, wrong);
    await denied(a.username, wrong);
    assert.equal(sessions.length, Number(a.id) - 1);
    const r = await login(a.email, correct);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('set-cookie'), /HttpOnly/);
    const body = await r.json();
    assert.equal(body.data.accountType, a.accountType);
    assert.equal(body.data.roleCode, a.roleCode);
    assert.equal(body.data.mustChangePassword, a.accountType === 'employee');
    assert.equal(body.token, undefined);
    // Successful login clears the previous budget; all new wrong-portal
    // aliases consume the same budget and cannot clear it.
    const before = sessions.length;
    for (let i = 0; i < 4; i++) await denied(i % 2 ? a.email : a.username, wrong);
    const blocked = await login(a.username, correct);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal(blocked.headers.get('set-cookie'), null);
    assert.equal(sessions.length, before);
  }
  assert.deepEqual(sessions, ['1', '2']);
});
