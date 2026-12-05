import test from 'node:test';
import assert from 'node:assert/strict';

import {
  readWarehouseSnapshot,
  loadWarehouseStock,
  loadInventoryActivity,
  createWarehouseDashboardReadService
} from './warehouse-dashboard-read.service.js';

function mockDatabase() {
  const calls = [];

  const connection = {
    async query(sql) {
      calls.push(sql);
    },
    async rollback() {
      calls.push('rollback');
    },
    release() {
      calls.push('release');
    },
    destroy() {
      calls.push('destroy');
    }
  };

  const db = {
    async getConnection() {
      calls.push('getConnection');
      return connection;
    }
  };

  return { db, connection, calls };
}

const warehouse = {
  accountType: 'employee',
  roleCode: 'warehouse'
};

const movement = {
  id: '9',
  itemType: 'raw_material',
  subject: 'Test Material',
  oldQty: null,
  newQty: '5.0000',
  quantityChange: null,
  reason: 'Physical count',
  unit: 'kg',
  actorId: '12',
  actorName: null,
  date: '2026-11-28T01:00:00.000Z'
};

test('Snapshot uses read-only repeatable-read transaction', async () => {
  const { db, calls } = mockDatabase();

  const value = await readWarehouseSnapshot(
    db,
    async () => 'result'
  );

  assert.equal(value, 'result');

  assert.deepEqual(calls, [
    'getConnection',
    'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
    'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY',
    'rollback',
    'release'
  ]);
});

test('Snapshot failure rolls back and releases connection', async () => {
  const { db, calls } = mockDatabase();

  await assert.rejects(
    readWarehouseSnapshot(db, async () => {
      throw new Error('Query failed');
    }),
    /Query failed/
  );

  assert.deepEqual(calls.slice(-2), [
    'rollback', 'release'
  ]);
});

test('Failed transaction setup discards connection', async () => {
  const { db, connection, calls } = mockDatabase();

  connection.query = async () => {
    throw new Error('Setup failed');
  };

  await assert.rejects(
    readWarehouseSnapshot(db, async () => null)
  );

  assert.equal(calls.at(-1), 'destroy');
  assert.equal(calls.includes('release'), false);
});

test('Rollback failure discards connection', async () => {
  const { db, connection, calls } = mockDatabase();

  connection.rollback = async () => {
    throw new Error('Rollback failed');
  };

  await assert.rejects(
    readWarehouseSnapshot(db, async () => null)
  );

  assert.equal(calls.at(-1), 'destroy');
  assert.equal(calls.includes('release'), false);
});

test('Inventory activity preserves unknown previous quantity', async () => {
  const activity = await loadInventoryActivity(
    {},
    async (connection, sql, params) => {
      assert.match(sql.trim(), /^SELECT\b/i);
      assert.match(sql, /LIMIT \?/);
      assert.deepEqual(params, [6]);
      assert.match(sql, /s\.qty_after - s\.qty_before/);
      assert.match(sql, /ORDER BY s.created_at DESC/);

      return [movement];
    }
  );

  assert.equal(activity[0].oldQty, null);
  assert.equal(activity[0].newQty, '5.0000');
  assert.equal(activity[0].quantityChange, null);
  assert.equal(activity[0].actorId, '12');
  assert.equal(activity[0].actorName, null);
  assert.equal(
    activity[0].title,
    'Stock adjustment'
  );
});

test('Finished goods activity uses pieces', async () => {
  const activity = await loadInventoryActivity(
    {},
    async () => [{
      ...movement,
      itemType: 'finished_good',
      unit: 'pcs'
    }]
  );

  assert.equal(activity[0].unit, 'pcs');

  assert.equal(
    activity[0].title,
    'Stock adjustment'
  );
});

test('Activity uses recorded reasons, exact signed changes and nullable actors', async () => {
  const entries = await loadInventoryActivity({}, async () => [
    { ...movement, reason: 'Restocked from supplier', actorName: 'Warehouse Fixture',
      oldQty: '0.0001', newQty: '5.0000', quantityChange: '4.9999', itemCode: 'RM-001' },
    { ...movement, id: '10', reason: 'Job Order material consumption', actorId: null,
      oldQty: '5.0000', newQty: '4.9999', quantityChange: '-0.0001', reference: 'JO-2026-0001' }
  ]);
  assert.deepEqual(entries.map(e => [e.kind, e.quantityChange, e.reference, e.actorName, e.actorId]), [
    ['restock', '4.9999', 'RM-001', 'Warehouse Fixture', '12'],
    ['consumption', '-0.0001', 'JO-2026-0001', null, null]
  ]);
});

test('Unauthorized actors cannot access dashboard data', async () => {
  const service = createWarehouseDashboardReadService({
    db: null
  });

  for (const actor of [
    null,
    { accountType: 'client', roleCode: 'warehouse' },
    { accountType: 'employee', roleCode: 'sales' },
    { accountType: 'employee', roleCode: 'admin' }
  ]) {
    assert.deepEqual(
      await service.getDashboard(actor),
      { success: false, code: 'FORBIDDEN' }
    );
  }
});

test('Operations stock loader retains its legacy catalog response contract', async () => {
  const connection = {};
  const result = await loadWarehouseStock(connection, async (conn, sql) => {
    assert.equal(conn, connection);
    if (sql.includes('FROM raw_material')) {
      return [
        { id: '9007199254740993', name: 'Fixture', qtyInStock: '2.5000', quantityStatus: 'verified',
          threshold: '2.5000', thresholdStatus: 'verified', unit: 'kg' },
        { id: '2', qtyInStock: null, quantityStatus: 'unknown' }
      ];
    }
    assert.match(sql, /FROM finished_good/);
    return [{ qtyInStock: '4', quantityStatus: 'verified' }, { qtyInStock: null, quantityStatus: 'unknown' }];
  });

  assert.deepEqual(result, {
    trackedRawMaterialItems: 2,
    finishedGoods: { recordedItems: 2, totalQuantity: null, verifiedQuantity: '4', unverifiedItems: 1, complete: false },
    lowStock: { confirmedItems: 1, unverifiedItems: 1, complete: false },
    lowStockAlerts: [{
      id: '9007199254740993', name: 'Fixture', current: '2.5000', minimum: '2.5000', unit: 'kg', status: 'low-stock'
    }]
  });
});

test('Warehouse V2 uses bounded stock and outstanding goods aggregates in the activity snapshot', async () => {
  const { db, connection, calls } = mockDatabase();
  let reads = 0;

  const service = createWarehouseDashboardReadService({
    db,
    queryRows: async (conn, sql, params) => {
      assert.equal(conn, connection);
      reads++;

      if (sql.includes('FROM raw_material')) {
        assert.match(sql, /WITH assessed AS/);
        assert.match(sql, /LIMIT \?/);
        assert.deepEqual(params, [5]);
        return [{ tracked: '1', confirmed: '0', unassessed: '0', id: null }];
      }
      if (sql.includes('WITH products AS')) {
        assert.match(sql, /shipment\.delivered/);
        return [{ recordedItems: '1', totalQuantity: '10', invalidLines: '0' }];
      }
      assert.doesNotMatch(sql, /\bFROM finished_good\b/);

      if (sql.includes('FROM stock_movement')) {
        return [movement];
      }

      return [];
    }
  });

  const result = await service.getDashboard(warehouse);

  assert.equal(result.success, true);
  assert.equal(result.data.trackedRawMaterialItems, 1);
  assert.equal(result.data.recentActivity.length, 1);
  assert.deepEqual(result.data.finishedGoods, { recordedItems: 1, totalQuantity: '10' });
  assert.equal(reads, 7);

  assert.equal(
    calls.filter(call => call === 'getConnection').length,
    1
  );
});

test('Failed database query is unavailable, not empty inventory', async () => {
  const { db } = mockDatabase();

  const service = createWarehouseDashboardReadService({
    db,
    queryRows: async () => {
      throw new Error('Database unavailable');
    }
  });

  const result = await service.getDashboard(warehouse);

  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVICE_UNAVAILABLE');
});
