import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPhase2OperationsRouter } from './phase2-operations.routes.js';
import { revisionReviewFixture } from '../../test/support/revision-review-fixture.mjs';

async function http(t) {
  const h = revisionReviewFixture(), origin = 'http://localhost:3107';
  const auth = { userId: '9', sessionId: '1', roleCode: 'sales', accountType: 'employee', active: 1, mustChangePassword: false };
  const app = express();
  app.use('/api/phase2', createPhase2OperationsRouter({ db: h.db, appOrigin: origin, validateSessionService: async token => token === 'a'.repeat(64) ? auth : null, updateSessionActivityService: async () => true }));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { ...h, auth, send: (body, options = {}) => fetch(`http://127.0.0.1:${server.address().port}/api/phase2/sales/orders/19/revisions/49/review`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: options.origin ?? origin, ...(options.anonymous ? {} : { Cookie: 'enterflow_session=' + 'a'.repeat(64) }) }, body: JSON.stringify(body),
  }) };
}
for (const decision of ['approved', 'rejected']) test(`authenticated HTTP ${decision} reaches the real transaction and persists its review note`, async t => {
  const h = await http(t);
  const response = await h.send({ decision, quotationId: '59', ...(decision === 'rejected' ? { reason: 'Recorded rejection response' } : { reviewNote: 'Prepare revised terms' }) });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.id, '49'); assert.equal(body.data.quotationId, '59'); assert.equal(body.data.status, decision);
  assert.equal(h.state.request.reviewNote, decision === 'rejected' ? 'Recorded rejection response' : 'Prepare revised terms');
  assert(h.calls.some(c => c.sql === 'COMMIT'));
  const duplicate = await h.send({ decision, reason: 'Duplicate' }); assert(duplicate.status >= 400); assert.equal(h.state.quote.amount, '425225.88');
});
test('HTTP session, origin, existing role/permission and reason validation protect revision decisions', async t => {
  const h = await http(t);
  assert.equal((await h.send({ decision: 'approved' }, { anonymous: true })).status, 401);
  assert.equal((await h.send({ decision: 'approved' }, { origin: 'https://foreign.invalid' })).status, 403);
  h.auth.roleCode = 'owner'; assert.equal((await h.send({ decision: 'approved' })).status, 403); h.auth.roleCode = 'sales';
  assert.equal(h.calls.length, 0);
  assert.equal((await h.send({ decision: 'rejected', reason: ' ' })).status, 400); assert.equal(h.state.request.status, 'pending');
  assert((await h.send({ decision: 'approved', quotationId: '60' })).status >= 400); assert.equal(h.state.request.status, 'pending');
});
