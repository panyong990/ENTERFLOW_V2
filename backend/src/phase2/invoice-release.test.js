import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalesOrdersService } from './workflows.js';
import { createPhase2Reads } from './reads.js';
import { createAccountingService } from './accounting.js';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';

function database({
  decision = 'purchase_order.validated', quoteStatus = 'accepted', isCurrent = 1,
  receiptLinks = { paymentCount: 0, linkedCount: 0, documentCount: 0, documentId: null },
  receiptDocument = null
} = {}) {
  let saved = null, inserts = 0;
  const h = fixture({ handler(sql, params, state) {
    if (sql.startsWith('SELECT p.*,q.total_amount')) {
      assert.match(sql, /JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=\? ORDER BY p.po_id DESC LIMIT 1 FOR UPDATE/);
      assert.deepEqual(params, ['19']);
      return [{ po_id: '16', total_amount: '100.00', payment_terms: 'NET15', quoteStatus, isCurrent }];
    }
    if (sql.startsWith('SELECT action FROM audit_event')) {
      assert.deepEqual(params, ['16']); assert.match(sql, /ORDER BY audit_event_id DESC LIMIT 1/);
      return decision ? [{ action: decision }] : [];
    }
    if (sql.startsWith('INSERT INTO sales_invoice')) {
      inserts++; state.writes.push({ sql, params });
      assert.equal(params[1], '16');
      saved = { id: '69', reference: params[0], orderId: '19', purchaseOrderId: '16', quotationId: '9',
        status: 'issued', issuedOn: '2026-11-28', issuedAt: null, sentAt: null, amount: '100.00', paymentTermCode: 'NET15',
        requiredDownpayment: '20.00', verifiedDownpaymentAmount: '0.00', verifiedAmount: '0.00', outstandingAmount: '100.00' };
      return { affectedRows: 1, insertId: '69' };
    }
    if (sql.startsWith('INSERT INTO audit_event') && params[1] === 'invoice.issued') {
      assert.equal(params[2], 'sales_invoice'); assert.equal(params[3], '69');
      saved.issuedAt = '2026-11-28T04:00:00.123000Z';
    }
    if (sql.includes('FROM sales_invoice v JOIN purchase_order')) return saved ? [{ ...saved }] : [];
    if (sql.includes('COUNT(t.official_receipt_document_id) linkedCount')) {
      assert.match(sql, /COUNT\(\*\) paymentCount/);
      assert.match(sql, /COUNT\(DISTINCT t.official_receipt_document_id\) documentCount/);
      assert.match(sql, /CAST\(MIN\(t.official_receipt_document_id\) AS CHAR\) documentId/);
      assert.match(sql, /FROM payment_transaction t\s+WHERE t.invoice_id=\?\s+AND t.approval_status='approved'/);
      assert.deepEqual(params, ['69']);
      return [receiptLinks];
    }
    if (sql.includes('CAST(document_id AS CHAR) documentId') && sql.includes('file_name filename')) {
      assert.match(sql, /FROM document\s+WHERE document_id=\?\s+AND storage_status='available'\s+AND mime_type='application\/pdf'/);
      assert.ok(receiptDocument, 'Only consistent receipt links should read a document');
      assert.deepEqual(params, [receiptDocument.documentId]);
      return [receiptDocument];
    }
    if (sql.includes('FROM quotation_item qi WHERE') || sql.includes('FROM quotation_item qi\n')) {
      assert.deepEqual(params, ['9']);
      return [{ id: '30', quantity: 2, unitPrice: '50.0000', lineTotal: '100.00' }];
    }
    if (sql.includes('FROM inquiry i JOIN client')) {
      if (params.length === 2) assert.deepEqual(params, ['19', '29']);
      return [{ id: '19', reference: 'legacy', clientId: '29' }];
    }
  }});
  h.state.inquiry.status = 'po';
  return { ...h, service: createSalesOrdersService(h), inserts: () => inserts };
}

for (const options of [
  { decision: null }, { decision: 'purchase_order.rejected' },
  { quoteStatus: 'sent' }, { isCurrent: 0 },
]) test(`invoice generation rejects ineligible current PO/quotation: ${JSON.stringify(options)}`, async () => {
  const h = database(options);
  const response = await h.service.generateInvoice('19', actor('sales'));
  assert.equal(response.success, false); assert.equal(h.inserts(), 0);
  assert.equal(h.state.writes.length, 0);
});

test('generation records issuance, automatically exposes the same invoice to Client/Accounting and replays without duplicates', async () => {
  const h = database();
  const issued = result(await h.service.generateInvoice('19', actor('sales')));
  assert.equal(issued.issuedAt, '2026-11-28T04:00:00.123000Z'); assert.equal(issued.sentAt, null);
  assert.equal(issued.status, 'issued'); assert.equal(issued.verifiedDownpaymentAmount, '0.00');
  const replay = result(await h.service.generateInvoice('19', actor('sales')));
  assert.equal(replay.id, issued.id); assert.equal(replay.issuedAt, issued.issuedAt); assert.equal(replay.idempotent, true);
  assert.equal(h.inserts(), 1);
  assert.equal(h.wrote('audit_event').filter(write => write.params[1] === 'invoice.issued').length, 1);
  assert.equal(h.wrote('notification').filter(write => write.params[1] === 'Invoice issued').length, 1);
  const client = result(await createPhase2Reads({ ...h, clientId: '29' }).invoices('19'))[0];
  assert.equal(client.id, issued.id); assert.equal(client.issuedAt, issued.issuedAt); assert.equal(client.quotationId, '9');
  assert.equal(client.officialReceiptStatus, 'not_issued');
  assert.equal(client.officialReceiptDocumentId, null);
  assert.equal(Object.hasOwn(client, 'sentAt'), false);
  const accounting = createAccountingService(h);
  const invoice = result(await accounting.getInvoice(actor('accounting'), '69'));
  assert.equal(invoice.id, issued.id); assert.equal(invoice.requiredDownpayment, '20.00');
  assert.equal(invoice.verifiedDownpaymentAmount, '0.00');
  assert.equal(invoice.lines[0].lineTotal, '100.00');
  assert.equal(h.state.writes.some(write => /payment_transaction|proof_of_payment/.test(write.sql)), false);
});

test('Client invoice read-back exposes a single available Official Receipt shared by the approved payments', async () => {
  const receiptDocument = { documentId: '501', filename: 'OR-2026-0069.pdf', issuedAt: '2026-11-29T01:00:00Z' };
  const h = database({ receiptLinks: { paymentCount: 2, linkedCount: 2, documentCount: 1, documentId: '501' }, receiptDocument });
  result(await h.service.generateInvoice('19', actor('sales')));
  const [invoice] = result(await createPhase2Reads({ ...h, clientId: '29' }).invoices('19'));
  assert.equal(invoice.officialReceiptStatus, 'issued');
  assert.equal(invoice.officialReceiptDocumentId, receiptDocument.documentId);
  assert.equal(invoice.officialReceiptReference, 'OR-2026-0069');
  assert.equal(invoice.officialReceiptIssuedAt, receiptDocument.issuedAt);
});

test('Client invoice read-back reports conflicting Official Receipt links without exposing a document', async () => {
  for (const receiptLinks of [
    { paymentCount: 2, linkedCount: 2, documentCount: 2, documentId: '501' },
    { paymentCount: 2, linkedCount: 1, documentCount: 1, documentId: '501' }
  ]) {
    const h = database({ receiptLinks });
    result(await h.service.generateInvoice('19', actor('sales')));
    const [invoice] = result(await createPhase2Reads({ ...h, clientId: '29' }).invoices('19'));
    assert.equal(invoice.officialReceiptStatus, 'conflict');
    assert.equal(invoice.officialReceiptDocumentId, null);
    assert.equal(invoice.officialReceiptReference, null);
  }
});

test('non-Sales actor cannot generate an invoice', async () => {
  const h = database();
  assert.equal((await h.service.generateInvoice('19', actor('accounting'))).code, 'FORBIDDEN');
  assert.equal(h.inserts(), 0);
});
