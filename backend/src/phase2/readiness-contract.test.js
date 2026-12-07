import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase2Reads } from './reads.js';
import { fixture, result } from '../../test/phase2-service-fixture.mjs';
import { readyForJobOrder, pipelineColumn } from '../../../src/app/components/sales/pipelineModel.mjs';

const event = (sequence, action, decidedAt) => ({ sequence, action: `purchase_order.${action}`, decidedAt });
async function purchaseOrder(records, clientId = null) {
  const h = fixture({ handler(sql, params) {
    if (/^\s*SELECT\s+COUNT\(\*\) paymentCount/.test(sql)) { assert.match(sql,/FROM payment_transaction t/);return [{paymentCount:0,linkedCount:0,documentCount:0,documentId:null}]; }
    if (sql.includes('FROM inquiry i JOIN client')) {
      assert.deepEqual(params, clientId ? ['19', clientId] : ['19']);
      return [{ id: '19', reference: 'legacy' }];
    }
    if (sql.includes('FROM purchase_order p JOIN quotation')) {
      assert.deepEqual(params, ['19']);
      assert.match(sql, /subject_type='purchase_order' AND e.subject_id=p.po_id/);
      assert.match(sql, /WHERE q.inquiry_id=\?/);
      return records;
    }
  }});
  const value = result(await createPhase2Reads({ ...h, clientId }).purchaseOrder('19'));
  assert(h.calls.every(call => call.sql === 'RELEASE' || call.sql.startsWith('SELECT')));
  return value;
}

test('PO clearance is the latest exact-submission Sales validation timestamp, never an upload or payment date', async () => {
  for (const clientId of [null, '29']) {
    const value = await purchaseOrder([
      { id: '16', receivedAt: '2026-11-27', acceptedQuotationId: '9', decisionEvents: [event('3', 'validated', '2026-11-28T02:00:00Z')] },
      { id: '15', receivedAt: '2026-11-26', decisionEvents: [event('1', 'rejected', '2026-11-27T02:00:00Z')] },
    ], clientId);
    assert.equal(value.id, '16'); assert.equal(value.clearedAt, '2026-11-28T02:00:00Z'); assert.equal(value.cleared, true);
    assert.equal(value.submissions[0].clearedAt, null); assert.equal(value.submissions[0].cleared, false);
  }
});

test('new corrections, later rejections and legacy decisions without timestamps cannot inherit clearance', async () => {
  const previous = { id: '15', decisionEvents: [event('1', 'validated', '2026-11-27T02:00:00Z')] };
  for (const latest of [
    { id: '16', receivedAt: '2026-11-28', decisionEvents: [] },
    { id: '16', decisionEvents: [event('3', 'rejected', '2026-11-28T02:00:00Z'), event('2', 'validated', '2026-11-27T02:00:00Z')] },
    { id: '16', decisionAction: 'purchase_order.validated' },
  ]) {
    const value = await purchaseOrder([latest, previous]);
    assert.equal(value.clearedAt, null); assert.equal(value.cleared, false);
    assert.equal(value.submissions[0].clearedAt, '2026-11-27T02:00:00Z');
  }
});

test('Phase 2 issuance automatically releases the invoice, with exact invoice-scoped downpayment evidence', async () => {
  const h = fixture({ handler(sql, params) {
    if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '19', reference: 'legacy' }];
    if (sql.includes('FROM sales_invoice v JOIN purchase_order')) {
      assert.deepEqual(params, ['19']);
      assert.match(sql, /CAST\(v.invoice_date AS CHAR\) issuedOn/);
      assert.match(sql, /e.subject_type='sales_invoice' AND e.subject_id=v.invoice_id AND e.action='invoice.issued' ORDER BY e.audit_event_id ASC LIMIT 1\) issuedAt,NULL sentAt/);
      assert.match(sql, /SUM\(t.amount\).*t.invoice_id=v.invoice_id AND t.transaction_type='DOWNPAYMENT' AND t.approval_status='approved'/s);
      assert.match(sql, /p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id WHERE i.inquiry_id=\?/);
      assert.doesNotMatch(sql, /invoice_date sentAt|created_at sentAt/);
      return [{ id: '69', orderId: '19', purchaseOrderId: '16', status: 'partially_paid', issuedOn: '2026-11-28', issuedAt: '2026-11-28T03:00:00Z', sentAt: null,
        amount: '100.00', requiredDownpayment: '20.00', verifiedDownpaymentAmount: '20.00', verifiedAmount: '20.00', outstandingAmount: '80.00' }];
    }
  }});
  const invoice = result(await createPhase2Reads(h).invoices('19'))[0];
  assert.equal(invoice.sentAt, null);
  const po = await purchaseOrder([{ id: '16', acceptedQuotationId: '9', receivedAt: '2026-11-27', decisionEvents: [event('1', 'validated', '2026-11-28T02:00:00Z')] }]);
  const detail = { id: '19', purchaseOrderId: '16', stageCode: 'po', jobOrders: [], purchaseOrders: [po],
    quotations: [{ id: '9', status: 'accepted', isCurrent: true }], invoices: [invoice],
    payments: [{ invoiceId: '69', verificationStatus: 'verified', verifiedAmount: '20.00' }] };
  assert.equal(readyForJobOrder(detail), true);
  assert.equal(pipelineColumn({ id: '19', purchaseOrderId: '16', stageCode: 'po' }, detail), 'ready');
  const issuedAt = invoice.issuedAt;
  invoice.issuedAt = null;
  assert.equal(readyForJobOrder(detail), false);
  invoice.issuedAt = issuedAt;
  po.clearedAt = null;
  assert.equal(readyForJobOrder(detail), false);
});

test('ownership failure stops before reading PO or invoice metadata', async () => {
  const h = fixture({ handler(sql, params) {
    assert.match(sql, /FROM inquiry i JOIN client/); assert.deepEqual(params, ['19', '29']);
    return [];
  }});
  const reads = createPhase2Reads({ ...h, clientId: '29' });
  assert.equal((await reads.purchaseOrder('19')).code, 'NOT_FOUND');
  assert.equal((await reads.invoices('19')).code, 'NOT_FOUND');
  assert(h.calls.every(call => call.sql === 'RELEASE' || call.sql.includes('FROM inquiry i JOIN client')));
});
