import test from 'node:test';
import assert from 'node:assert/strict';
import { publicInquiry, createPhase2Reads } from './reads.js';
import { fixture, result } from '../../test/phase2-service-fixture.mjs';

test('inquiry summary exposes the inquiry reference without inventing purchase-order documents', () => {
  const row = publicInquiry({ id: '23', reference: 'legacy-inquiry', clientId: '29', status: 'inquiry', purchaseOrderId: null }, null);
  assert.equal(row.reference, 'INQ-023');
  assert.equal(row.purchaseOrderId, undefined);
  assert.equal(row.purchaseOrderReference, undefined);
  assert.equal(row.businessPurchaseOrderReference, undefined);
});

test('genuine purchase-order summary is projected only from persisted purchase-order identity', () => {
  const row = publicInquiry({ id: '23', reference: 'legacy-inquiry', clientId: '29', status: 'quotation', purchaseOrderId: '72', businessPurchaseOrderId: '71' }, null);
  assert.equal(row.reference, 'INQ-023');
  assert.equal(row.purchaseOrderId, '72');
  assert.equal(row.purchaseOrderReference, 'PO-072');
  assert.equal(row.businessPurchaseOrderReference, 'PO-071');
});

test('job-history response establishes inquiry association through quotation and PO IDs', async () => {
  const h = fixture({ handler(sql, params) {
    if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '23', clientId: '29' }];
    if (sql.includes('FROM job_order j JOIN purchase_order')) {
      assert.deepEqual(params, ['23']);
      assert.match(sql, /p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=\?/);
      assert.doesNotMatch(sql, /jo_no=|po_no=|inquiry_no=/);
      return [];
    }
  } });
  const data = result(await createPhase2Reads(h).jobOrders('23'));
  assert.equal(data.orderId, '23');
  assert.deepEqual(data.jobOrders, []);
});
