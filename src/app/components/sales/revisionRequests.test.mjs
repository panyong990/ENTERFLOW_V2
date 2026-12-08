import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileRevisionRequests } from './revisionRequests.mjs';

test('one actual request ID reconciles summary and detail without losing its original note or creating duplicates', () => {
  const rows = reconcileRevisionRequests([{ id: '49', status: 'processed', note: 'Original request', requestedAt: 'recorded' }], [{ id: '49', quotationId: '59', status: 'approved', reviewNote: 'Recorded Sales note', fulfilled: 0 }]);
  assert.equal(rows.length, 1); assert.equal(rows[0].id, '49'); assert.equal(rows[0].quotationId, '59'); assert.equal(rows[0].status, 'approved'); assert.equal(rows[0].reason, 'Original request'); assert.equal(rows[0].reviewNote, 'Recorded Sales note');
});
test('distinct request identities with coincident notes/references remain separate; malformed summaries do not invent a request', () => {
  const rows = reconcileRevisionRequests([{ id: '49', note: 'Same note', quotationReference: 'QT-SAME' }, { id: '50', note: 'Same note', quotationReference: 'QT-SAME' }, null, { id: 'fabricated' }], []);
  assert.deepEqual(rows.map(row => row.id), ['49', '50']);
});
