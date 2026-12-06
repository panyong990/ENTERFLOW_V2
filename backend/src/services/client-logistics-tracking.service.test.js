import test from 'node:test';
import assert from 'node:assert/strict';
import { createClientPortalService } from './client-portal.service.js';

function harness({ clientId = '21', inquiryId = '73', shipment = null } = {}) {
  const calls = [];
  const connection = {
    async execute(sql, params) {
      calls.push({ sql, params });
      if (/WHERE i\.inquiry_id=\? AND i\.client_id=\?/.test(sql)) {
        return [[...(String(params[0]) === inquiryId && String(params[1]) === clientId ? [{ id: inquiryId }] : [])]];
      }
      if (sql.startsWith('SELECT CAST(d.delivery_id AS CHAR) id')) return [[...(shipment ? [shipment] : [])]];
      if (sql.includes('FROM waybill') || sql.includes('FROM delivery_receipt') || sql.includes('FROM signed_delivery_receipt')) return [[]];
      throw new Error(`Unexpected synthetic delivery read: ${sql}`);
    },
    release() {}
  };
  return { calls, service: createClientPortalService({ db: { getConnection: async () => connection } }) };
}

test('authenticated Client delivery read returns the saved URL, JO and receipt only after sharing', async () => {
  const trackingLink = 'https://carrier.com/track/delivery-73';
  const h = harness({ shipment: {
    id: '9007199254741101', jobOrderId: '9007199254741102', orderId: '73', jobOrderReference: 'JO-73',
    deliveryMethodLabel: 'Lalamove', status: 'in_transit', trackingLink,
    deliveryReceiptSentToClientAt: '2026-12-05T08:00:00.000Z',
    clientReceiptReference: 'DR-73', clientReceiptDocumentId: '9007199254741103',
    clientReceiptSentAt: '2026-12-05T08:00:00.000Z', clientSignedReceiptDocumentId: null,
    clientSignedReceiptReceivedAt: null, clientSignedReceiptFilename: null
  } });
  const result = await h.service.delivery('21', '73');
  assert.equal(result.success, true);
  const row = result.data.shipments[0];
  assert.equal(row.id, '9007199254741101');
  assert.equal(row.jobOrderId, '9007199254741102');
  assert.equal(row.jobOrderReference, 'JO-73');
  assert.equal(row.trackingLink, trackingLink);
  assert.equal(row.clientReceiptReference, 'DR-73');
  assert.equal(row.clientReceiptDocumentId, '9007199254741103');
  assert.match(h.calls[0].sql, /WHERE i\.inquiry_id=\? AND i\.client_id=\?/);
  assert.deepEqual(h.calls[0].params, ['73', '21']);
  assert.match(h.calls[1].sql, /d\.tracking_link trackingLink/);
  assert.deepEqual(h.calls[1].params, ['73']);
});

test('authenticated Client delivery read withholds unshared tracking data', async () => {
  const h = harness({ shipment: {
    id: '74', jobOrderId: '84', orderId: '73', deliveryMethodLabel: 'Lalamove', status: 'in_transit',
    trackingLink: 'https://carrier.com/track/delivery-73', deliveryReceiptSentToClientAt: null
  } });
  const result = await h.service.delivery('21', '73');
  assert.equal(result.success, true);
  assert.equal(result.data.shipments[0].trackingLink, null);
});

test('a different Client cannot read another Client delivery or tracking URL', async () => {
  const h = harness({ shipment: {
    id: '9007199254741101', jobOrderId: '9007199254741102', deliveryMethodLabel: 'Lalamove',
    status: 'in_transit', trackingLink: 'https://carrier.com/private'
  } });
  const result = await h.service.delivery('22', '73');
  assert.equal(result.success, false);
  assert.equal(result.code, 'NOT_FOUND');
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0].sql, /WHERE i\.inquiry_id=\? AND i\.client_id=\?/);
  assert.deepEqual(h.calls[0].params, ['73', '22']);
});
