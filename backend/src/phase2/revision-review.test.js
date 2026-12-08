import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';
import { revisionReviewFixture } from '../../test/support/revision-review-fixture.mjs';

const setup = revisionReviewFixture;
for (const decision of ['approved', 'rejected']) test(`${decision} persists only the request decision/note through the actual transaction and authoritative read-back`, async () => {
  const h = setup(), before = structuredClone(h.state.quote);
  const data = result(await h.service.reviewRevision('19', '49', { decision, quotationId: '59', reviewNote: 'Recorded Sales response' }, actor('sales')));
  assert.equal(data.status, decision); assert.equal(data.quotationId, '59'); assert.equal(data.reviewNote, 'Recorded Sales response'); assert.equal(data.decidedAt, '2026-12-08T03:45:00Z');
  assert.deepEqual(h.state.quote, before); assert.equal(h.state.inquiry.status, 'quotation');
  assert(h.calls.some(c => c.sql === 'COMMIT')); assert(!h.calls.some(c => c.sql === 'ROLLBACK'));
  assert(h.state.writes.some(w => w.params?.includes(`quotation.revision_${decision}`)));
  assert(!h.calls.some(c => /^INSERT INTO (quotation\(|purchase_order|sales_invoice|job_order)|UPDATE quotation SET|UPDATE inquiry/.test(c.sql)));
  result(await h.service.reviewRevision('19', '49', { decision }, actor('sales')), 'INVALID_STATE');
});
test('authorization is verified from the actual account and rejection requires a recorded reason', async () => {
  for (const identity of [{ ...actor('sales'), roleCode: 'owner' }, { ...actor('sales'), accountType: 'client' }]) {
    const h = setup(); result(await h.service.reviewRevision('19', '49', { decision: 'approved' }, identity), 'FORBIDDEN'); assert.equal(h.state.request.status, 'pending');
  }
  for (const response of ['', '   ', null, 'x'.repeat(5001)]) {
    const h = setup(); result(await h.service.reviewRevision('19', '49', { decision: 'rejected', reason: response }, actor('sales')), 'VALIDATION_ERROR'); assert.equal(h.state.request.status, 'pending'); assert(h.calls.some(c => c.sql === 'ROLLBACK'));
  }
});
test('stale quotation, request/order/quote mismatch, cancellation and PO restrictions fail before any decision write', async () => {
  const scenarios = [
    h => { h.state.quote.current = 0; }, h => { h.state.quote.status = 'accepted'; },
    h => { h.state.inquiry.status = 'cancelled'; }, h => { h.state.inquiry.status = 'po'; },
    h => { h.state.pendingCancellation = true; }, h => { h.state.hasPO = true; },
  ];
  for (const change of scenarios) { const h = setup(); change(h); assert.equal((await h.service.reviewRevision('19', '49', { decision: 'approved' }, actor('sales'))).success, false); assert.equal(h.state.request.status, 'pending'); assert(!h.calls.some(c => c.sql.startsWith('UPDATE quotation_revision_request'))); }
  for (const [orderId, requestId, quotationId] of [['20', '49', '59'], ['19', '50', '59'], ['19', '49', '60']]) {
    const h = setup(); assert.equal((await h.service.reviewRevision(orderId, requestId, { decision: 'approved', quotationId }, actor('sales'))).success, false); assert.equal(h.state.request.status, 'pending');
  }
});
test('rejection of an expired quotation request keeps the quotation expired', async () => {
  const h = setup(); h.state.quote.status = 'expired'; result(await h.service.reviewRevision('19', '49', { decision: 'rejected', reason: 'Recorded rejection' }, actor('sales'))); assert.equal(h.state.quote.status, 'expired'); assert.equal(h.state.inquiry.status, 'quotation');
});
test('audit failure rolls the actual transaction back; lost commit acknowledgement returns an uncertain outcome', async () => {
  const h = setup({ failAt: /^INSERT INTO audit_event/ }); result(await h.service.reviewRevision('19', '49', { decision: 'rejected', reason: 'Recorded rejection' }, actor('sales')), 'SERVICE_UNAVAILABLE'); assert.equal(h.state.request.status, 'pending'); assert(h.calls.some(c => c.sql === 'ROLLBACK'));
  const uncertain = setup({ commitLost: true }); result(await uncertain.service.reviewRevision('19', '49', { decision: 'approved' }, actor('sales')), 'WRITE_OUTCOME_UNKNOWN'); assert(uncertain.calls.some(c => c.sql === 'DESTROY'));
});
