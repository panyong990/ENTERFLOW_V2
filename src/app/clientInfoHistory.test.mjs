import test from 'node:test';
import assert from 'node:assert/strict';
import { filterClientOrderHistory, formatPhilippineTimestamp, loadClientOrderHistory, mapClientOrderHistory, paginateClientOrderHistory } from './clientInfoHistory.mjs';

const row = (id = '51') => ({ id, clientId: '21', reference: `INQ-${id}`, createdAt: '2026-12-04T00:30:00.000Z', status: 'inquiry', itemCount: 0 });
const history = (id = '51', changes = {}) => ({ detail: { ...row(id), items: [], payments: [], quotations: [], purchaseOrder: null, jobOrders: [], invoices: [], ...changes },
  delivery: { orderId: id, shipments: [], waybills: [], deliveryReceipts: [] } });
const quote = (id = '61', changes = {}) => ({ id, reference: `QT-${id}`, ...changes });
const po = (id = '71', changes = {}) => ({ id, reference: `PO-${id}`, acceptedQuotationId: '61', files: [], ...changes });
const map = h => mapClientOrderHistory([row()], { '51': h });

test('inquiry-only history retains its inquiry header and never fabricates linked documents from reference or stage', () => {
  const mapped = map(history());
  assert.equal(mapped.transactions[0].reference, 'INQ-51');
  assert.equal(mapped.transactions[0].po, '');
  assert.deepEqual(mapped.transactions[0].docs, []);
  assert.equal(mapped.transactions[0].date, 'Dec 4, 2026, 8:30 AM');
  assert.deepEqual(mapped.jobs, []);
  const h = history('51', { stageCode: 'delivered', latestQuotationReference: 'INQ-51', invoiceReference: 'INQ-51' });
  assert.deepEqual(map(h).transactions[0].docs, []);
});

test('quotation-only history keeps every revision with no fabricated PO', () => {
  const mapped = map(history('51', { quotations: [quote(), quote('62', { revisionDisplayReference: 'QT-061-R02', isCurrent: false })] }));
  assert.deepEqual(mapped.transactions[0].docs.map(d => [d.type, d.id, d.ref]), [['QT', '61', 'QT-61'], ['QT', '62', 'QT-061-R02']]);
  assert.equal(mapped.transactions[0].docs[1].kind, 'quotation');
});

test('genuine PO history retains rejected and resubmitted records even when business references coincide', () => {
  const first = po('71', { reference: 'PO-SAME', status: 'rejected', fileId: '701', documentStatus: 'available' });
  const second = po('72', { reference: 'PO-SAME', acceptedQuotationId: '62', fileId: '702', documentStatus: 'unavailable' });
  const mapped = map(history('51', { quotations: [quote(), quote('62')], purchaseOrder: { ...second, submissions: [first, second] } }));
  const docs = mapped.transactions[0].docs.filter(d => d.type === 'PO');
  assert.equal(docs.length, 2);
  assert.equal(docs[0].status, 'rejected');
  assert.equal(docs[0].source, '/api/documents/sales/purchase-order-files/701?purchaseOrderId=71');
  assert.equal(docs[1].source, undefined);
});

const downstream = () => history('51', { quotations: [quote()], purchaseOrder: { ...po(), submissions: [po()] },
  jobOrders: [{ id: '91', reference: 'JO-91', purchaseOrderId: '71', itemNames: 'Panel filter', quantity: '4', status: 'in_production' }],
  invoices: [{ id: '81', reference: 'INV-81', orderId: '51', quotationId: '61', purchaseOrderId: '71' }] });

test('JO, invoice and delivery documents require the exact PO, quotation, job and shipment chain', () => {
  const h = downstream();
  h.delivery = { orderId: '51', shipments: [{ id: '101', orderId: '51', jobOrderId: '91' }], waybills: [{ id: '111', shipmentId: '101', reference: 'WB-111' }], deliveryReceipts: [{ id: '121', shipmentId: '101', reference: 'DR-121' }] };
  const mapped = map(h);
  assert.deepEqual(mapped.transactions[0].docs.map(d => d.type), ['QT', 'PO', 'JO', 'INV', 'WB', 'DR']);
  assert.equal(mapped.jobs[0].orderId, '51');
  assert.equal(mapped.jobs[0].product, 'Panel filter');
  assert.equal(mapped.transactions[0].docs.find(d => d.type === 'INV').kind, 'invoice');
});

test('coincident display references and explicitly foreign relationships never attach documents across orders', () => {
  const h = downstream();
  h.detail.quotations.push(quote('666', { orderId: '52', reference: 'QT-61' }));
  h.detail.purchaseOrder.submissions.push(po('777', { acceptedQuotationId: '666', reference: 'PO-71' }));
  h.detail.jobOrders.push({ id: '999', reference: 'JO-91', purchaseOrderId: '777' });
  h.detail.invoices.push({ id: '888', reference: 'INV-81', orderId: '52', quotationId: '61', purchaseOrderId: '71' });
  h.detail.invoices.push({ id: '889', reference: 'INV-81', orderId: '51', quotationId: '666', purchaseOrderId: '71' });
  h.delivery = { orderId: '51', shipments: [{ id: '555', orderId: '52', jobOrderId: '91' }], waybills: [{ id: '444', reference: 'WB-111', shipmentId: '555' }], deliveryReceipts: [{ id: '333', reference: 'DR-121', shipmentId: '555' }] };
  const mapped = map(h);
  assert.deepEqual(mapped.transactions[0].docs.map(d => d.id), ['61', '71', '91', '81']);
  assert.deepEqual(mapped.jobs.map(j => j.id), ['91']);
});

test('unavailable or mismatched history is an error rather than confirmed document absence', () => {
  for (const changes of [{ quotations: null }, { purchaseOrder: undefined }, { purchaseOrder: po() }, { jobOrders: null }, { invoices: null }, { unavailableSections: ['quotations'] }, { id: '52' }, { clientId: '22' }]) {
    assert.throws(() => map(history('51', changes)), /unavailable|confirmed/);
  }
  const h = history(); h.delivery.orderId = '52';
  assert.throws(() => map(h), /unavailable/);
  assert.throws(() => mapClientOrderHistory([row()], {}), /confirmed/);
});

test('transaction timestamp formatter uses Asia/Manila and displays readable date and time', () => {
  assert.equal(formatPhilippineTimestamp('2026-12-03T16:15:00.000Z'), 'Dec 4, 2026, 12:15 AM');
});

test('five-record pagination runs after search and reports the filtered range', () => {
  const records = Array.from({ length: 12 }, (_, index) => ({ id: String(index + 1), item: `Order ${index + 1}`, po: `PO-${index + 1}`, status: 'In production', date: '' }));
  const filtered = filterClientOrderHistory(records, 'Order 1');
  assert.deepEqual(filtered.map(row => row.id), ['1', '10', '11', '12']);
  const page = paginateClientOrderHistory(records, 2);
  assert.equal(page.items.length, 5);
  assert.deepEqual([page.start, page.end, page.total, page.pageCount], [6, 10, 12, 3]);
  assert.equal(paginateClientOrderHistory(records, 9).page, 3);
});

test('client history scopes pagination and loads complete detail and delivery histories', async () => {
  const calls = [];
  const result = await loadClientOrderHistory('21', async filters => {
    calls.push(['orders', filters]);
    return filters.page === 1 ? { items: [row('51')], total: 2 } : { items: [row('52')], total: 2 };
  }, async id => { calls.push(['detail', id]); return history(id).detail; }, undefined,
  async id => { calls.push(['delivery', id]); return history(id).delivery; });
  assert.deepEqual(calls.filter(call => call[0] === 'orders').map(call => [call[1].clientId, call[1].page]), [['21', 1], ['21', 2]]);
  assert.deepEqual(calls.filter(call => call[0] === 'detail').map(call => call[1]), ['51', '52']);
  assert.deepEqual(calls.filter(call => call[0] === 'delivery').map(call => call[1]), ['51', '52']);
  assert.equal(result.transactions.length, 2);
  assert.equal(result.transactions[0].amount, null);
});

test('loader propagates document outages and rejects cross-client list responses', async () => {
  const list = async () => ({ items: [row()], total: 1 });
  await assert.rejects(loadClientOrderHistory('21', list, async () => { throw Error('Detail unavailable'); }, undefined, async () => history().delivery), /Detail unavailable/);
  await assert.rejects(loadClientOrderHistory('21', list, async () => history().detail, undefined, async () => { throw Error('Delivery unavailable'); }), /Delivery unavailable/);
  await assert.rejects(loadClientOrderHistory('22', list, async () => history().detail), /confirmed/);
});
