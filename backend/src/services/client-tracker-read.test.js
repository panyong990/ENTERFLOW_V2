import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase2Reads } from '../phase2/reads.js';
import { fixture, result } from '../../test/phase2-service-fixture.mjs';

// Offline database double only. No runtime configuration or live pool imports.
test('client invoices expose only the approved DOWNPAYMENT aggregate and retain parent IDs', async () => {
  const h = fixture({ handler(sql, params) {
    if (/^\s*SELECT\s+COUNT\(\*\) paymentCount/.test(sql)) { assert.match(sql,/FROM payment_transaction t/);return [{paymentCount:0,linkedCount:0,documentCount:0,documentId:null}]; }
    if (sql.includes('FROM inquiry i JOIN client')) { assert.deepEqual(params, ['19', '29']); return [{ id: '19', reference: 'INQ-legacy' }]; }
    if (sql.includes('FROM sales_invoice v JOIN purchase_order')) return [{
      id: '69', orderId: '19', purchaseOrderId: '16', reference: 'INV-69', status: 'issued',
      requiredDownpayment: '20.00', verifiedDownpaymentAmount: '20.00', verifiedAmount: '90.00', outstandingAmount: '10.00',
      internalNotes: 'private', recordedBy: 'private'
    }];
  }});
  const invoice = result(await createPhase2Reads({ ...h, clientId: '29' }).invoices('19'))[0];
  assert.equal(invoice.verifiedDownpaymentAmount, '20.00'); assert.equal(invoice.verifiedAmount, '90.00');
  assert.equal(invoice.requiredDownpayment, '20.00'); assert.equal(invoice.purchaseOrderId, '16'); assert.equal(invoice.status, 'issued');
  assert.equal(Object.hasOwn(invoice, 'internalNotes'), false); assert.equal(Object.hasOwn(invoice, 'recordedBy'), false);
  const query = h.calls.find(call => call.sql.startsWith('SELECT CAST(v.invoice_id') || call.sql.startsWith('SELECT e.*, CASE'));
  assert.match(query.sql, /SUM\(t.amount\) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.transaction_type='DOWNPAYMENT' AND t.approval_status='approved'/);
  assert.match(query.sql, /v.status IN \('issued','partially_paid','paid'\)/);
  assert(h.calls.every(call => call.sql === 'RELEASE' || call.sql.trimStart().startsWith('SELECT')));
});

test('client Job Order status retains its actual PO parent for tracker association', async () => {
  const h = fixture({ handler(sql) {
    if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '19', reference: 'INQ-legacy' }];
    if (sql.includes('FROM job_order j JOIN purchase_order')) return [{ id: '89', reference: 'JO-89', purchaseOrderId: '16', status: 'prepared', completedAt: null, currentStageLabel: null }];
  }});
  const job = result(await createPhase2Reads({ ...h, clientId: '29' }).jobOrders('19')).jobOrders[0];
  assert.equal(job.purchaseOrderId, '16'); assert.equal(job.statusCode, 'prepared'); assert.equal(job.completed, false);
  assert(h.calls.every(call => call.sql === 'RELEASE' || call.sql.trimStart().startsWith('SELECT')));
});
