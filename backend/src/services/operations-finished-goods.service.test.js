import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createOperationsFinishedGoodsService,
  normalizeOperationsFinishedGoods
} from './operations-finished-goods.service.js';

test('Operations finished goods rejects unauthorized roles before database access', async () => {
  const service = createOperationsFinishedGoodsService({
    db: null,
    snapshot: () => {
      throw new Error('Unexpected database access');
    }
  });

  for (const actor of [
    null,
    { accountType: 'client', roleCode: 'operations' },
    { accountType: 'employee', roleCode: 'warehouse' },
    { accountType: 'employee', roleCode: 'sales' },
    { accountType: 'employee', roleCode: 'admin' }
  ]) {
    assert.deepEqual(await service.list(actor), {
      success: false,
      code: 'FORBIDDEN'
    });
  }
});

test('Operations finished goods validates filters before database access', async () => {
  const service = createOperationsFinishedGoodsService({
    db: null
  });

  const result = await service.list({
    accountType: 'employee',
    roleCode: 'operations'
  }, { month: '99' });

  assert.equal(result.code, 'VALIDATION_ERROR');
});

test('Manufactured products do not become registered inventory', () => {
  const result = normalizeOperationsFinishedGoods({
    items: [{
      id: 'completed-job:1',
      source: 'completed-job',
      itemName: 'Air Filter',
      qtyInStock: 10,
      bufferMin: 5,
      quantityStatus: 'verified',
      thresholdStatus: 'verified'
    }]
  });

  const item = result.items[0];

  assert.equal(item.qtyInStock, null);
  assert.equal(item.bufferMin, null);
  assert.equal(item.quantityStatus, 'unknown');
  assert.equal(item.thresholdStatus, 'unknown');
});

test('Registered inventory preserves recorded stock', () => {
  const result = normalizeOperationsFinishedGoods({
    items: [{
      id: 'catalog:1',
      source: 'catalog',
      qtyInStock: 6,
      bufferMin: 15,
      quantityStatus: 'verified',
      thresholdStatus: 'verified'
    }]
  });

  assert.equal(result.items[0].qtyInStock, 6);
  assert.equal(result.items[0].bufferMin, 15);
});
