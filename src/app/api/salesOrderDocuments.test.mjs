import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';

const require = createRequire(import.meta.url);

function adapter() {
  const source = readFileSync(new URL('./salesOrderDocuments.js', import.meta.url), 'utf8');
  const compiled = transformSync(source, { loader: 'js', format: 'cjs' });
  const module = new Module(new URL('./salesOrderDocuments.fixture.cjs', import.meta.url).pathname);
  module.paths = require.resolve.paths('react');
  module.require = request => {
    if (request === './client') return { api: (path, options) => ({ path, options }) };
    return require(request);
  };
  module._compile(compiled.code, 'salesOrderDocuments.fixture.cjs');
  return module.exports;
}

test('quotation and purchase-order adapters construct exact order-scoped endpoints', () => {
  const { listSalesQuotations, getSalesPurchaseOrder, processSalesPurchaseOrder } = adapter();
  const signal = new AbortController().signal;
  assert.equal(listSalesQuotations('18446744073709551615', signal).path, '/api/sales/orders/18446744073709551615/quotations');
  assert.equal(getSalesPurchaseOrder('18446744073709551615', signal).path, '/api/sales/orders/18446744073709551615/purchase-order');
  assert.equal(listSalesQuotations('1', signal).options.signal, signal);
  assert.deepEqual(processSalesPurchaseOrder('18446744073709551615', { purchaseOrderId: '9007199254740993', decision: 'validated' }, signal), {
    path: '/api/sales/orders/18446744073709551615/purchase-order/process',
    options: { method: 'POST', body: { purchaseOrderId: '9007199254740993', decision: 'validated' }, signal },
  });
});

test('quotation mapping preserves revision status and monetary strings', () => {
  const { mapSalesQuotation } = adapter();
  const result = mapSalesQuotation({ id: '9007199254740993', revisionNumber: 2, status: 'superseded', totalAmount: '123456789012345678.90', sent: false, lines: [{ id: '3', quotationId: '9007199254740993', orderItemId: '4' }], files: [{ id: '5', quotationId: '9007199254740993' }] });
  assert.equal(result.id, '9007199254740993');
  assert.equal(result.revisionNumber, 2);
  assert.equal(result.status, 'superseded');
  assert.equal(result.totalAmount, '123456789012345678.90');
  assert.equal(result.lines[0].orderItemId, '4');
  assert.equal(result.files[0].id, '5');
});

test('purchase-order mapping preserves received and cleared distinctions and safe file metadata', () => {
  const { mapSalesPurchaseOrder } = adapter();
  const result = mapSalesPurchaseOrder({ id: '18446744073709551615', acceptedQuotationId: '9007199254740993', received: false, cleared: false, files: [{ id: '7', originalFilename: 'purchase-order.pdf', mimeType: 'application/pdf' }] });
  assert.equal(result.id, '18446744073709551615');
  assert.equal(result.acceptedQuotationId, '9007199254740993');
  assert.equal(result.received, false);
  assert.equal(result.cleared, false);
  assert.deepEqual(result.files[0], { id: '7', originalFilename: 'purchase-order.pdf', mimeType: 'application/pdf' });
});

test('document adapters do not create file URLs or file contents', () => {
  const { mapSalesQuotation, mapSalesPurchaseOrder } = adapter();
  const quotation = mapSalesQuotation({ files: [{ id: '1', originalFilename: 'quote.pdf', state: 'available' }] });
  const purchaseOrder = mapSalesPurchaseOrder({ files: [{ id: '2', originalFilename: 'po.pdf', state: 'available' }] });
  for (const file of [...quotation.files, ...purchaseOrder.files]) {
    assert.equal(Object.hasOwn(file, 'dataUrl'), false);
    assert.equal(Object.hasOwn(file, 'downloadUrl'), false);
    assert.equal(Object.hasOwn(file, 'storagePath'), false);
  }
});

test('PO file mapping preserves its own parent identifier rather than substituting the outer PO', () => {
  const { mapSalesPurchaseOrder } = adapter();
  const mapped = mapSalesPurchaseOrder({ id: '17', files: [{ id: '701', purchaseOrderId: '16' }, { id: '702', purchaseOrderId: '17' }] });
  assert.deepEqual(mapped.files.map(file => [file.id, file.purchaseOrderId]), [['701', '16'], ['702', '17']]);
});

test('split PO metadata restores the explicit file association for each submission without guessing missing IDs', () => {
  const { mapSalesPurchaseOrder } = adapter();
  const current = mapSalesPurchaseOrder({
    id: '17', fileId: '9007199254740993', originalFilename: 'new.jpg', mimeType: 'image/jpeg', documentStatus: 'available',
    files: [{ id: '9007199254740993', originalFilename: 'new.jpg' }],
    submissions: [
      { id: '15', fileId: '701', originalFilename: 'rejected.pdf', documentStatus: 'failed' },
      { id: '16', files: [{ originalFilename: 'unlinked.pdf' }] }
    ]
  });
  assert.deepEqual(current.files.map(file => [file.id, file.purchaseOrderId, file.mimeType, file.state]),
    [['9007199254740993', '17', 'image/jpeg', 'available']]);
  assert.deepEqual(current.submissions[0].files.map(file => [file.id, file.purchaseOrderId, file.originalFilename, file.state]),
    [['701', '15', 'rejected.pdf', 'failed']]);
  assert.equal(current.submissions[1].files[0].id, undefined);
  assert.equal(current.submissions[1].files[0].purchaseOrderId, undefined);
  const conflicting = mapSalesPurchaseOrder({ id: '17', fileId: '701', files: [{ id: '701', purchaseOrderId: '16' }] });
  assert.deepEqual(conflicting.files, [{ id: '701', purchaseOrderId: '16' }]);
});

test('PO timestamp mapping preserves exact file upload times and keeps submission and receipt separate', () => {
  const { mapSalesPurchaseOrder } = adapter();
  const map = (submittedAt) => mapSalesPurchaseOrder({
    id: '17', fileId: '701', uploadedAt: '2026-11-28T10:30:00Z', submittedAt, receivedAt: '2026-11-28',
    files: [{ id: '701', purchaseOrderId: '17' }],
    submissions: [{ id: '16', fileId: '699', submittedAt: '2026-11-27T09:33:00Z', uploadedAt: null,
      files: [{ id: '699', purchaseOrderId: '16', uploadedAt: '2026-11-27T09:31:00Z' }] }],
  });
  const current = map('2026-11-28T10:35:00Z');
  assert.equal(current.files[0].uploadedAt, '2026-11-28T10:30:00Z');
  assert.equal(current.submittedAt, '2026-11-28T10:35:00Z');
  assert.equal(current.receivedAt, '2026-11-28');
  assert.equal(current.submissions[0].files[0].uploadedAt, '2026-11-27T09:31:00Z');
  assert.equal(map(undefined).files[0].uploadedAt, undefined);
});
