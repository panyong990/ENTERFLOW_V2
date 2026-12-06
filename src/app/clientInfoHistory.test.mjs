import test from 'node:test';
import assert from 'node:assert/strict';
import { filterClientOrderHistory, formatPhilippineTimestamp, loadClientOrderHistory, mapClientOrderHistory, paginateClientOrderHistory } from './clientInfoHistory.mjs';

test('client order mapper retains persisted references, dates, statuses, amount and associated job orders', () => {
  const mapped = mapClientOrderHistory([{
    id: '51', reference: 'INQ-51', createdAt: '2026-12-04T00:30:00.000Z', status: 'po', stageLabel: 'Purchase Order',
    businessPurchaseOrderReference: 'PO-51', invoiceAmount: '2460109.57', itemCount: 1, paymentTermLabel: '15-Day Terms'
  }], { '51': [{
    id: '91', reference: 'JO-91', purchaseOrderId: '71', itemNames: 'Panel filter', quantity: '4',
    statusCode: 'in_production', status: 'In production', productionStageLabel: 'Assembly', completed: false
  }] });
  assert.equal(mapped.transactions[0].po, 'PO-51');
  assert.equal(mapped.transactions[0].date, 'Dec 4, 2026, 8:30 AM');
  assert.equal(mapped.transactions[0].status, 'Purchase Order');
  assert.equal(mapped.transactions[0].amount, '2460109.57');
  assert.equal(mapped.transactions[0].paymentInfo, '15-Day Terms');
  assert.equal(mapped.jobs[0].jo, 'JO-91');
  assert.equal(mapped.jobs[0].product, 'Panel filter');
  assert.equal(mapped.jobs[0].status, 'active');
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

test('client history uses the selected client filter, follows result pagination, and loads each order job list', async () => {
  const calls = [];
  const result = await loadClientOrderHistory('21', async (filters) => {
    calls.push(['orders', filters]);
    return filters.page === 1
      ? { items: [{ id: '51', reference: 'INQ-51', itemCount: 0 }], total: 2 }
      : { items: [{ id: '52', reference: 'INQ-52', itemCount: 0 }], total: 2 };
  }, async id => {
    calls.push(['jobs', id]);
    return { jobOrders: [] };
  });
  assert.deepEqual(calls.filter(call => call[0] === 'orders').map(call => [call[1].clientId, call[1].page]), [['21', 1], ['21', 2]]);
  assert.deepEqual(calls.filter(call => call[0] === 'jobs').map(call => call[1]), ['51', '52']);
  assert.equal(result.transactions.length, 2);
  assert.equal(result.transactions[0].amount, null);
});
