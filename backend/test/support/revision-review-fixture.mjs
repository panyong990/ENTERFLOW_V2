import assert from 'node:assert/strict';
import { fixture } from '../phase2-service-fixture.mjs';
import { createSalesOrdersService } from '../../src/phase2/workflows.js';
export function revisionReviewFixture(options = {}) {
  const h = fixture({ ...options, handler(sql, p, s) {
    if (sql.startsWith('SELECT rr.*')) {
      assert.match(sql, /rr.request_id=\? AND q.inquiry_id=\? FOR UPDATE/);
      return p[0] === s.request.id && p[1] === '19' ? [{ ...s.request, request_id: s.request.id, quotation_id: s.request.quotationId, quotationIsCurrent: s.quote.current, quotationStatus: s.quote.status }] : [];
    }
    if (sql.startsWith('SELECT request_id FROM cancellation_request')) return s.pendingCancellation ? [{ request_id: '70' }] : [];
    if (sql.startsWith('SELECT p.po_id FROM purchase_order')) return s.hasPO ? [{ po_id: '80' }] : [];
    if (sql.startsWith('UPDATE quotation_revision_request')) {
      assert.match(sql, /WHERE request_id=\? AND status='pending'/);
      assert.equal(s.request.status, 'pending');
      Object.assign(s.request, { status: p[0], reviewNote: p[2], decidedAt: '2026-12-08T03:45:00Z' });
      return { affectedRows: 1 };
    }
    if (sql.startsWith('SELECT CAST(request_id AS CHAR)')) return [{ ...s.request }];
  } });
  Object.assign(h.state, { request: { id: '49', quotationId: '59', status: 'pending', reason: 'Please consider a discount' }, quote: { current: 1, status: 'sent', amount: '425225.88' } });
  h.state.inquiry.status = 'quotation';
  return { ...h, service: createSalesOrdersService(h) };
}
