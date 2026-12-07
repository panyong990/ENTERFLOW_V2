import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseOrderReference, purchaseOrderReferenceSql, businessPurchaseOrderReferenceSql, publicPurchaseOrder, presentPurchaseOrderReferences } from './purchase-order-reference.js';
import { createPhase2Reads, invoiceColumns } from './reads.js';
import { createClientPortalService, createSalesOrdersService } from './workflows.js';
import { createDocumentWorkflowsService } from './documents.js';
import { createSalesNotificationsService } from './notifications.js';
import { createProductionJobOrdersService } from './production.js';
import { createMockDocumentStorage } from '../storage/document-storage.js';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';

const legacy = 'PO-b0effe61-c2b5-4402-8b91-b88fa2bab855';
const pdf = { filename: 'po.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.7\noffline fixture') };

test('existing PO identities are permanent, unique and grow beyond 999 without inquiry numbering', () => {
  const ids = ['1', '2', '3', '4', '15', '16', '999', '1000', '1001', '9007199254740993', '18446744073709551615'];
  const refs = ids.map(purchaseOrderReference);
  assert.deepEqual(refs.slice(0, 9), ['PO-001', 'PO-002', 'PO-003', 'PO-004', 'PO-015', 'PO-016', 'PO-999', 'PO-1000', 'PO-1001']);
  assert.equal(new Set(refs).size, ids.length);
  for (const id of ids) assert.equal(purchaseOrderReference(id), purchaseOrderReference(id));
  assert.equal(refs.at(-2), 'PO-9007199254740993');
  for (const id of [1, '0', '01', '-1', '18446744073709551616']) assert.throws(() => purchaseOrderReference(id));
  assert.match(purchaseOrderReferenceSql(), /GREATEST\(3,CHAR_LENGTH/);
  assert.throws(() => purchaseOrderReferenceSql('p.po_id; DELETE'));
  const row = { id: '16', reference: legacy, orderId: '19', fileId: '701' };
  assert.equal(publicPurchaseOrder(row).reference, 'PO-016');
  assert.equal(publicPurchaseOrder(row).legacyReference, legacy);
  assert.equal(row.reference, legacy);
});

function submissions(firstId = '1000') {
  const pos = [], decisions = new Map();
  let next = BigInt(firstId);
  const h = fixture({ role: 'client', handler(sql, p, state) {
    if (sql.includes('FROM user_account u JOIN role r') && !sql.includes('FOR SHARE')) return [];
    if (sql.includes('FROM delivery_method WHERE')) return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
    if (sql.includes('FROM quotation_addon qa')) return [{deliveryMethodId:'82',deliveryMethodLabel:'Lalamove'}];
    if (sql.includes('FROM quotation WHERE inquiry_id=')) return [{ id: '59', paymentTermCode: 'NET15', downpaymentPercent: '20', downpaymentAmount: '20.00' }];
    if (sql.startsWith('SELECT CAST(p.po_id')) return pos.length ? [{ id: pos.at(-1).id }] : [];
    if (sql.startsWith('SELECT p.*,q.status')) return pos.length ? [{ ...pos.at(-1), po_id: pos.at(-1).id, quoteStatus: 'accepted', documentStatus: 'available',quotation_id:'59',delivery_method_id:'82' }] : [];
    if (sql.startsWith('SELECT action FROM audit_event')) return decisions.has(p[0]) ? [{ action: decisions.get(p[0]) }] : [];
    if (sql.startsWith('SELECT invoice_id') || sql.startsWith('SELECT jo_id')) return [];
    if (sql.startsWith('INSERT INTO purchase_order')) {
      const id = String(next++);
      pos.push({ id, reference: p[0], documentId: p[2] });
      state.writes.push({ sql, params: p });
      return { affectedRows: 1, insertId: id };
    }
    if (sql.startsWith('INSERT INTO document') || sql.startsWith('UPDATE document')) {
      state.writes.push({ sql, params: p }); return { affectedRows: 1, insertId: '701' };
    }
    if (sql.startsWith('SELECT document_id FROM document')) return [{ document_id: p[0] }];
  }});
  return { ...h, pos, decisions };
}

test('upload-only submission and corrected resubmission use distinct PO IDs and retain legacy documents', async () => {
  const h = submissions();
  const service = createDocumentWorkflowsService({ ...h, storage: createMockDocumentStorage(), bucketName: 'offline-only' });
  const first = result(await service.uploadPurchaseOrder({ clientId: '29', userId: '9', orderId: '19', file: pdf }));
  assert.equal(first.id, '1000'); assert.equal(first.reference, 'PO-1000');
  assert.equal(first.legacyReference, h.pos[0].reference);
  assert.match(first.legacyReference, /^PO-[a-f0-9-]{36}$/);
  assert.equal(h.wrote('purchase_order')[0].params[2], first.fileId);
  assert(h.wrote('purchase_order')[0].sql.includes('delivery_method_id'));
  assert.equal(h.wrote('purchase_order')[0].params[4], '82');
  result(await service.uploadPurchaseOrder({ clientId: '29', userId: '9', orderId: '19', file: pdf }), 'PURCHASE_ORDER_ALREADY_EXISTS');
  h.decisions.set(first.id, 'purchase_order.rejected');
  const second = result(await service.uploadPurchaseOrder({ clientId: '29', userId: '9', orderId: '19', file: pdf }));
  assert.equal(second.reference, 'PO-1001'); assert.notEqual(second.legacyReference, first.legacyReference);
  assert.equal(h.pos.length, 2); assert.equal(publicPurchaseOrder(h.pos[0]).reference, first.reference);
  assert.equal(h.decisions.get(first.id), 'purchase_order.rejected');
  assert(h.wrote('purchase_order').every(c => c.sql.startsWith('INSERT')));
});

test('JSON submission also returns the display reference without changing the stored UUID', async () => {
  const h = submissions('16');
  const po = result(await createClientPortalService(h).submitPurchaseOrder('29', '9', '19', { documentId: '701', quotationId: '59' }));
  assert.equal(po.id, '16'); assert.equal(po.reference, 'PO-016'); assert.equal(po.orderId, '19');
  assert.equal(po.legacyReference, h.pos[0].reference);
});

test('overlapping submissions use independent database-assigned PO identities', async () => {
  const saved = await Promise.all(['1000', '1002', '1001'].map(async id => {
    const h = submissions(id);
    return result(await createClientPortalService(h).submitPurchaseOrder('29', '9', '19', { documentId: '701' }));
  }));
  assert.deepEqual(saved.map(po => po.reference), ['PO-1000', 'PO-1002', 'PO-1001']);
  assert.equal(new Set(saved.map(po => po.reference)).size, 3);
});

test('Client and Sales reads retain the same PO reference, UUID, quotation and file IDs', async () => {
  for (const clientId of [null, '29']) {
    const h = fixture({ handler(sql) {
      if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '19', reference: 'INQ-legacy' }];
      if (sql.startsWith('SELECT CAST(p.po_id')) return [{ id: '16', reference: legacy, acceptedQuotationId: '59', fileId: '701', documentStatus: 'available', originalFilename: 'po.pdf', decisionAction: 'purchase_order.rejected' }];
    }});
    const reads = createPhase2Reads({ ...h, clientId });
    const first = result(await reads.purchaseOrder('19')), second = result(await reads.purchaseOrder('19'));
    assert.equal(first.reference, 'PO-016'); assert.equal(first.legacyReference, legacy);
    assert.equal(first.acceptedQuotationId, '59'); assert.equal(first.files[0].id, '701');
    assert.equal(first.status, 'rejected'); assert.deepEqual(first, second);
    assert(h.calls.filter(c => c.sql.includes('FROM purchase_order')).every(c => c.params[0] === '19'));
  }
});

for (const decision of ['validated', 'rejected']) test(`PO ${decision} retains internal inquiry and PO audit IDs`, async () => {
  const h = submissions('16');
  h.pos.push({ id: '16', reference: legacy }); h.state.inquiry.status = 'po'; h.state.user.roleCode = 'sales'; h.state.user.clientId = null;
  const output = result(await createSalesOrdersService(h).processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '16', decision, reason: 'Offline review' }));
  assert.equal(output.status, decision);
  const audit = h.calls.find(c => c.sql.startsWith('INSERT INTO audit_event'));
  assert.equal(audit.params[3], '16');
  assert.equal(h.calls.find(c => c.sql.startsWith('SELECT p.*,q.status')).params[0], '19');
  h.decisions.set('16', `purchase_order.${decision}`);
  result(await createSalesOrdersService(h).processPurchaseOrder('19', actor('sales'), { purchaseOrderId: '16', decision, reason: 'Repeated review' }), 'PURCHASE_ORDER_ALREADY_DECIDED');
});

test('production trace keeps the submission ID and displays the stable business reference', async () => {
  const h = fixture({ handler(sql) {
    if (sql.startsWith('SELECT COUNT')) return [{ total: 1 }];
    if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '15', reference: 'INQ-legacy', purchaseOrderId: '16', legacyPurchaseOrderReference: legacy }];
    if (sql.includes('FROM job_order j JOIN purchase_order p')) {
      assert.match(sql,/p\.po_id=j\.po_id/);
      assert.match(sql,/q\.quotation_id=p\.quotation_id/);
      assert.match(sql,/WHERE j\.jo_id=\?/);
      assert.ok(sql.includes(businessPurchaseOrderReferenceSql()));

      return [{
        id: '100',
        purchaseOrderId: '16',
        purchaseOrderReference: purchaseOrderReference('15'),
        legacyPurchaseOrderReference: legacy,
        acceptedQuotationId: '59',
        paymentTermCode: 'NET15',
        poDocumentStatus: 'available',
        itemCount: 0,
        pendingShortageCount: 0,
        unresolvedShortageCount: 0
      }];
    }
    return [];
  }});
  const row = result(await createPhase2Reads(h).list({})).items[0];
  assert.equal(row.reference, 'INQ-015'); assert.equal(row.purchaseOrderReference, 'PO-016');
  assert.equal(row.purchaseOrderId, '16'); assert.equal(row.legacyPurchaseOrderReference, legacy);
  const job = result(await createProductionJobOrdersService(h).detail('100'));
  assert.equal(job.purchaseOrder.reference, 'PO-015'); assert.equal(job.purchaseOrder.legacyReference, legacy);
  assert.equal(job.trace.purchaseOrderId, '16'); assert.equal(job.trace.purchaseOrderReference, 'PO-015');
  const detailQuery = h.calls.find(c =>
    /^SELECT\s+CAST\(j.jo_id AS CHAR\)/.test(c.sql) && c.sql.includes('FROM job_order j JOIN purchase_order p')
  );
  assert.ok(detailQuery);
  assert.deepEqual(detailQuery.params, ['100']);
  assert.equal(job.trace.legacyPurchaseOrderReference, legacy);
  assert.equal(job.purchaseOrder.id, '16');
});

test('an old UUID PO document is still retrieved using its original numeric IDs and ownership', async () => {
  const h = fixture({ role: 'client', handler(sql, p) {
    if (sql.includes('FROM document d JOIN purchase_order')) {
      assert.deepEqual(p, ['701', '16', '29']);
      assert.match(sql, /p.po_id/); assert(!sql.includes('po_no'));
      return [{ originalFilename: 'po.pdf', mimeType: 'application/pdf', bucketName: 'offline', objectKey: 'existing-key', generation: '1' }];
    }
  }});
  const service = createDocumentWorkflowsService({ ...h, storage: { async get(input) { assert.equal(input.objectKey, 'existing-key'); return { buffer: pdf.buffer }; } } });
  const doc = result(await service.retrieveFile({ fileId: '701', purchaseOrderId: '16', actor: actor('client') }));
  assert.deepEqual(doc.buffer, pdf.buffer);
  result(await service.retrieveFile({ fileId: '701', purchaseOrderId: legacy, actor: actor('client') }), 'VALIDATION_ERROR');
});

test('notification PO UUIDs are formatted without rewriting original text or unrelated references', async () => {
  const original = [{ title: `Received ${legacy}`, message: `INQ-019 / ${legacy}` }];
  const displayed = await presentPurchaseOrderReferences({ async execute(sql, p) { assert(sql.startsWith('SELECT')); assert.deepEqual(p, [legacy]); return [[{ id: '16', legacyReference: legacy }]]; } }, original);
  assert.equal(displayed[0].title, 'Received PO-016'); assert.equal(displayed[0].message, 'INQ-019 / PO-016');
  assert.equal(original[0].title, `Received ${legacy}`);
});

test('inquiry and notification search include short and legacy PO references within existing scopes', async () => {
  for (const q of ['PO-016', legacy]) {
    const h = fixture({ handler: sql => sql.startsWith('SELECT COUNT') ? [{ total: 0, unread: 0 }] : [] });
    result(await createPhase2Reads({ ...h, clientId: '29' }).list({ q }));
    const query = h.calls.find(c => c.sql.startsWith('SELECT COUNT'));
    assert.match(query.sql, /i.client_id=\?/); assert.match(query.sql, /sp.po_no LIKE \?/); assert.match(query.sql, /CAST\(sp.po_id AS CHAR\)/);
    assert.deepEqual(query.params, ['29', ...Array(6).fill(`%${q}%`), q]);
    result(await createSalesNotificationsService(h).list('9', { q }));
    const notifications = h.calls.filter(c => c.sql.startsWith('SELECT COUNT')).at(-1);
    assert.match(notifications.sql, /WHERE user_id=\?/); assert.match(notifications.sql, /np.po_no LIKE \?/);
    assert.match(notifications.sql, /LOCATE\(CONCAT\('PO-'/); assert.equal(notifications.params[0], '9');
  }
  assert.match(invoiceColumns, /CAST\(p.po_id AS CHAR\) purchaseOrderId/);
  assert.match(invoiceColumns, /p.po_no legacyPurchaseOrderReference/);
});
