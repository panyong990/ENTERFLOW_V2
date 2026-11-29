import test from 'node:test';
import assert from 'node:assert/strict';
import { formatWorkflowDate, formatWorkflowTimestamp, purchaseOrderFileUploadedAt } from './workflowTimestamps.mjs';

test('UTC and offset timestamps describe the same Manila local time', () => {
  assert.equal(formatWorkflowTimestamp('2026-11-28T10:30:00.123000Z'), 'Nov 28, 2026, 6:30 PM');
  assert.equal(formatWorkflowTimestamp('2026-11-28T18:30:00+08:00'), 'Nov 28, 2026, 6:30 PM');
  assert.equal(formatWorkflowTimestamp('2026-11-28T17:05:00Z'), 'Nov 29, 2026, 1:05 AM');
});

test('calendar dates keep their recorded day and missing or ambiguous timestamps stay unavailable', () => {
  assert.equal(formatWorkflowDate('2026-11-28'), 'Nov 28, 2026');
  assert.equal(formatWorkflowDate('2026-11-28T00:00:00.000Z'), 'Nov 28, 2026');
  assert.equal(formatWorkflowTimestamp('2026-11-28'), 'Nov 28, 2026');
  for (const value of [null, undefined, {}, '2026-11-28T10:30:00', '2026-02-30T10:30:00Z']) {
    assert.equal(formatWorkflowTimestamp(value), 'Date unavailable');
  }
});

test('only the associated file supplies upload time, including historical and incomplete PO metadata', () => {
  const legacy = { id: '17', fileId: '701', uploadedAt: '2026-11-28T10:30:00Z' };
  const current = { ...legacy, submittedAt: '2026-11-28T10:34:00Z' };
  const file = { id: '701', purchaseOrderId: '17' };
  assert.equal(purchaseOrderFileUploadedAt(legacy, file), null);
  assert.equal(purchaseOrderFileUploadedAt(current, file), legacy.uploadedAt);
  assert.equal(purchaseOrderFileUploadedAt(current, { ...file, id: '702' }), null);
  assert.equal(purchaseOrderFileUploadedAt(current, { ...file, purchaseOrderId: '16' }), null);
  assert.equal(purchaseOrderFileUploadedAt(current, { ...file, uploadedAt: '2026-11-28T08:30:00Z' }), '2026-11-28T08:30:00Z');
});
