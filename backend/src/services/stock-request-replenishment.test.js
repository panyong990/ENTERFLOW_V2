import test from 'node:test';
import assert from 'node:assert/strict';
import { createStockRequestsService } from './stock-requests.service.js';

const warehouse = {
  accountType: 'employee',
  roleCode: 'warehouse',
  userId: '9'
};

function harness({
  quantity = '2.0000',
  quantityStatus = 'verified',
  status = 'pending',
  unit = 'pc',
  failAt = null
} = {}) {
  const calls = [];
  const faults = [];
  const unexpected = [];

  let state = {
    quantity,
    status,
    movements: [],
    observations: [],
    audits: []
  };

  let snapshot;

  function inject(stage) {
    if (failAt === stage) {
      faults.push(stage);
      throw new Error('Injected failure: ' + stage);
    }
  }

  const connection = {
    async beginTransaction() {
      calls.push('BEGIN');
      snapshot = structuredClone(state);
    },

    async commit() {
      calls.push('COMMIT');
    },

    async rollback() {
      calls.push('ROLLBACK');
      state = structuredClone(snapshot);
    },

    release() {},

    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('FROM stock_request sr JOIN inquiry') && sql.includes('sr.requested_by_user_id')) {
        assert.deepEqual(params,['501']);
        return [[{userId:'8',inquiryReference:'INQ-091',status:state.status}]];
      }
      if (sql.startsWith('INSERT INTO notification')) {
        inject('notification');
        assert.equal(params.length,8);assert.equal(params[0],'8');
        assert.equal(params[3],'stock_request');assert.deepEqual(params.slice(0,4),params.slice(4));
        return [{affectedRows:1}];
      }


      const normalized = sql.trim().replace(/\s+/g, ' ');

      const placeholders = [...sql].filter(c => c === '?').length;

      if (placeholders !== params.length) {
        unexpected.push({
          sql,
          params,
          problem: 'Placeholder count mismatch'
        });

        throw new Error('Placeholder count mismatch');
      }

      if (/^SELECT/i.test(normalized)) {
        if (normalized.includes('FROM user_account')) {
          return [[{
            userId: '9',
            roleCode: 'warehouse',
            status: 'active',
            mustChangePassword: 0,
            clientId: null
          }]];
        }

        if (normalized.includes('FROM stock_request_item')) {
          return [[{
            stock_request_item_id: '601',
            raw_material_id: '61',
            qty_requested: '5.0000',
            qty_available: null,
            uom_id: '1'
          }]];
        }

        if (normalized.includes('FROM stock_request')) {
          return [[{
            id: '91',
            stock_request_id: '501',
            inquiry_id: '91',
            status: state.status
          }]];
        }

        if (normalized.includes('FROM inquiry')) {
          return [[{
            id: '91',
            inquiry_id: '91',
            clientId: '7',
            status: 'quotation'
          }]];
        }

        if (normalized.includes('FROM raw_material')) {
          return [[{
            material_id: '61',
            uom_id: '1',
            qty_in_stock: state.quantity,
            quantity_status: quantityStatus,
            is_active: 1
          }]];
        }

        if (normalized.includes('FROM unit_of_measure')) {
          return [[{
            uom_id: '1',
            abbreviation: unit
          }]];
        }

        if (normalized.includes('FROM stock_movement')) {
          const existing = state.movements.find(
            movement => movement[8] === params[0]
          );

          return [existing ? [{ movement_id: '1' }] : []];
        }
      }

      if (normalized.startsWith('INSERT INTO stock_movement')) {
        inject('movement');
        state.movements.push([...params]);
        return [{ affectedRows: 1, insertId: '1' }];
      }

      if (normalized.startsWith('UPDATE raw_material')) {
        inject('inventory');
        state.quantity = params[0];
        return [{ affectedRows: 1 }];
      }

      if (normalized.startsWith('UPDATE stock_request_item')) {
        inject('response');
        state.observations.push([...params]);
        return [{ affectedRows: 1 }];
      }

      if (normalized.startsWith('UPDATE stock_request SET')) {
        inject('request');
        state.status = params[0];
        return [{ affectedRows: 1 }];
      }

      if (normalized.startsWith('INSERT INTO audit_event')) {
        inject('audit');
        state.audits.push([...params]);
        return [{ affectedRows: 1, insertId: '1' }];
      }

      unexpected.push({ sql, params });
      throw new Error('Unhandled test SQL: ' + sql);
    }
  };

  return {
    calls,
    faults,
    unexpected,
    get state() {
      return state;
    },
    service: createStockRequestsService({
      db: {
        getConnection: async () => connection
      }
    })
  };
}

function command(added = '3', expected = '2', overrides = {}) {
  return {
    status: 'responded',
    lines: [],
    replenishment: {
      confirmed: true,
      operationId: '12345678-1234-4234-8234-123456789abc',
      reason: 'Received physical stock',
      items: [{
        materialId: '61',
        expectedQuantity: expected,
        addedQuantity: added
      }],
      ...overrides
    }
  };
}

async function run(h, body, actor = warehouse) {
  const result = await h.service.process(actor, '501', body);

  assert.deepEqual(
    h.unexpected,
    [],
    'Unexpected simulated SQL contract'
  );

  if (result.code === 'SERVICE_UNAVAILABLE' && !h.faults.length) {
    assert.fail(
      'Unexpected service failure. SQL trace: ' +
      JSON.stringify(h.calls)
    );
  }

  return result;
}

function unchanged(h, quantity = '2.0000') {
  assert.equal(h.state.quantity, quantity);
  assert.equal(h.state.movements.length, 0);
}

test('01 - Ordinary response preserves inventory', async () => {
  const h = harness();

  const result = await run(h, {
    status: 'responded',
    lines: []
  });

  assert.equal(result.success, true, result.code);
  assert.equal(result.data.status, 'update_requested');
  unchanged(h);
  assert.ok(h.calls.includes('COMMIT'));
});

test('02 - Sufficient replenishment resolves request', async () => {
  const h = harness();
  const result = await run(h, command());

  assert.equal(result.success, true, result.code);
  assert.equal(result.data.status, 'updated');
  assert.equal(result.data.observations[0].currentQuantity, '5.0000');
  assert.equal(result.data.observations[0].shortageQuantity, '0.0000');
  assert.equal(h.state.quantity, '5.0000');
  assert.equal(h.state.status, 'updated');
  assert.equal(h.state.movements.length, 1);
  assert.equal(h.state.observations.length, 1);
  assert.equal(h.state.audits.length, 1);

  const movement = h.state.movements[0];

  assert.deepEqual(
    movement.slice(3, 6),
    ['2.0000', '5.0000', '3.0000']
  );

  assert.equal(movement[0], '61');
  assert.equal(movement[7], '9');
  assert.match(movement[1], /SR-501/);
  assert.match(movement[8], /^sr:/);
  assert.ok(h.calls.includes('COMMIT'));
});

test('03 - Partial replenishment keeps request open', async () => {
  const h = harness();
  const result = await run(h, command('1'));

  assert.equal(result.success, true, result.code);
  assert.equal(result.data.status, 'update_requested');
  assert.equal(h.state.quantity, '3.0000');
  assert.equal(result.data.observations[0].shortageQuantity, '2.0000');
  assert.equal(h.state.movements.length, 1);
});

test('04 - Duplicate operation cannot replenish twice', async () => {
  const h = harness();
  const body = command('1');

  const first = await run(h, body);
  assert.equal(first.success, true, first.code);

  const second = await run(h, body);

  assert.equal(second.success, false);
  assert.equal(second.code, 'DUPLICATE_REQUEST');
  assert.equal(h.state.quantity, '3.0000');
  assert.equal(h.state.movements.length, 1);
  assert.equal(h.calls.filter(c => c === 'COMMIT').length, 1);
});

test('05 - Stale inventory is rejected', async () => {
  const h = harness({ quantity: '1.0000' });
  const result = await run(h, command());

  assert.equal(result.code, 'STALE_RECORD');
  unchanged(h, '1.0000');
  assert.ok(h.calls.includes('ROLLBACK'));
});

for (const added of ['0', '-1', '0.5']) {
  test('Invalid piece replenishment: ' + added, async () => {
    const h = harness();
    const result = await run(h, command(added));

    assert.equal(result.success, false);
    assert.equal(result.code, 'VALIDATION_ERROR');
    unchanged(h);
  });
}

test('09 - Fractional measurement remains supported', async () => {
  const h = harness({ unit: 'kg' });
  const result = await run(h, command('0.5'));

  assert.equal(result.success, true, result.code);
  assert.equal(h.state.quantity, '2.5000');
  assert.equal(h.state.movements.length, 1);
});

test('10 - Explicit confirmation is mandatory', async () => {
  const h = harness();

  const result = await run(
    h,
    command('3', '2', { confirmed: false })
  );

  assert.equal(result.code, 'VALIDATION_ERROR');
  unchanged(h);
});

test('11 - Unrelated material cannot be replenished', async () => {
  const h = harness();
  const body = command();

  body.replenishment.items[0].materialId = '999';

  const result = await run(h, body);

  assert.equal(result.code, 'VALIDATION_ERROR');
  unchanged(h);
});

test('12 - Duplicate material entries rejected', async () => {
  const h = harness();
  const body = command();

  body.replenishment.items.push({
    ...body.replenishment.items[0]
  });

  const result = await run(h, body);

  assert.equal(result.code, 'VALIDATION_ERROR');
  unchanged(h);
});

test('13 - Unverified inventory rejected', async () => {
  const h = harness({
    quantityStatus: 'provisional_sample'
  });

  const result = await run(h, command());

  assert.equal(result.code, 'INVENTORY_UNAVAILABLE');
  unchanged(h);
});

test('14 - Sales cannot replenish Warehouse inventory', async () => {
  const h = harness();

  const result = await run(h, command(), {
    ...warehouse,
    roleCode: 'sales'
  });

  assert.equal(result.success, false);
  assert.equal(result.code, 'FORBIDDEN');
  unchanged(h);
  assert.equal(h.calls.includes('COMMIT'), false);
});

test('15 - Resolved requests remain read-only', async () => {
  const h = harness({ status: 'updated' });
  const result = await run(h, command());

  assert.equal(result.code, 'INVALID_STATE');
  unchanged(h);
});

for (const failAt of [
  'movement',
  'inventory',
  'response',
  'request',
  'audit',
  'notification'
]) {
  test('Atomic rollback at ' + failAt, async () => {
    const h = harness({ failAt });
    const result = await run(h, command());

    assert.equal(result.success, false);

    // Verify the intended failure was actually reached.
    assert.deepEqual(h.faults, [failAt]);

    unchanged(h);

    assert.equal(h.state.status, 'pending');
    assert.equal(h.state.observations.length, 0);
    assert.equal(h.state.audits.length, 0);
    assert.ok(h.calls.includes('ROLLBACK'));
    assert.ok(!h.calls.includes('COMMIT'));
  });
}

test("DECIMAL boundary accepts maximum supported stock", async () => {
  const h = harness({
    quantity: "99999999999.9998",
    unit: "kg"
  });

  const result = await run(
    h, command("0.0001", "99999999999.9998")
  );

  assert.equal(result.success, true, JSON.stringify(result));
  assert.equal(h.state.quantity, "99999999999.9999");
  assert.equal(h.state.movements.length, 1);
  assert.ok(h.calls.includes("COMMIT"));
});

test("DECIMAL boundary rejects stock overflow", async () => {
  const h = harness({
    quantity: "99999999999.9999",
    unit: "kg"
  });

  const result = await run(
    h, command("0.0001", "99999999999.9999")
  );

  assert.equal(result.success, false);
  assert.equal(result.code, "VALIDATION_ERROR");
  unchanged(h, "99999999999.9999");
  assert.equal(h.state.observations.length, 0);
  assert.equal(h.state.audits.length, 0);
  assert.ok(h.calls.includes("ROLLBACK"));
  assert.ok(!h.calls.includes("COMMIT"));
});
