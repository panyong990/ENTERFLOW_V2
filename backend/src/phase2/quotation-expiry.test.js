import test from 'node:test';
import assert from 'node:assert/strict';
import { publicInquiry } from './reads.js';

const row = overrides => ({
  id: '14', reference: 'INQ-14', status: 'quotation', stageCode: 'quotation',
  latestQuotationStatus: 'sent', latestQuotationValidUntil: '2026-12-04',
  hasBlockingRevision: 0, hasDownstream: 0, ...overrides,
});

test('eligible expired current quotation is classified on read while inquiry history remains intact', () => {
  const result = publicInquiry(row(), false, '2026-12-05');
  assert.equal(result.latestQuotationStatus, 'expired');
  assert.equal(result.status, 'quotation');
  assert.equal(result.stageCode, 'quotation');
});

test('valid, accepted, revised, and downstream inquiries are not classified as expired', () => {
  for (const record of [
    row({ latestQuotationValidUntil: '2026-12-05' }),
    row({ latestQuotationStatus: 'accepted' }),
    row({ hasBlockingRevision: 1 }),
    row({ hasDownstream: 1 }),
    row({ status: 'po', stageCode: 'po' }),
  ]) {
    assert.equal(publicInquiry(record, false, '2026-12-05').latestQuotationStatus, record.latestQuotationStatus);
  }
});

test('only the current quotation status is considered; old superseded expirations are not selected', () => {
  const current = row({ latestQuotationStatus: 'sent', latestQuotationValidUntil: '2026-12-12' });
  assert.equal(publicInquiry(current, false, '2026-12-11').latestQuotationStatus, 'sent');
});
