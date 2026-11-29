import test from 'node:test';
import assert from 'node:assert/strict';

import {
  planJobOrderInventory,
  applyJobOrderInventory
} from './job-order-inventory.js';

const lines = [
  {
    quotation_item_id: '10',
    quotationQuantity: '10.0000'
  }
];

function requirement(overrides = {}) {
  return {
    quotationItemId: '10',
    materialId: '1',
    uomId: '11',
    quantityPerFilter: '1.0000',
    orderedQuantity: '10.0000',
    ...overrides
  };
}

function fixture({
  requirements = [requirement()],
  stock = {},
  failUpdate = false
} = {}) {
  const calls = [];

  const c = {
    async execute(sql, params) {
      const query = sql.trim();
      calls.push({ query, params });

      if (query.includes('FROM quotation_item qi')) {
        return [requirements];
      }

      if (query.includes('FROM raw_material')) {
        return [[{
          materialId: params[0],
          uomId: '11',
          quantityOnHand: '14.0000',
          quantityStatus: 'verified',
          isActive: 1,
          ...stock
        }]];
      }

      if (query.startsWith('INSERT INTO stock_movement')) {
        return [{
          affectedRows: 1,
          insertId: '100',
          warningStatus: 0
        }];
      }

      if (query.startsWith('UPDATE raw_material')) {
        return [{
          affectedRows: failUpdate ? 0 : 1,
          warningStatus: 0
        }];
      }

      throw new Error('Unexpected SQL: ' + query);
    }
  };

  return { c, calls };
}

test('calculates actual INQ-015 carbon deduction', async () => {
  const { c } = fixture();

  const plan = await planJobOrderInventory(c, '10', lines);

  assert.deepEqual(plan, [{
    materialId: '1',
    uomId: '11',
    before: '14.0000',
    after: '4.0000',
    change: '-10.0000'
  }]);
});

test('planning locks inventory without writing', async () => {
  const { c, calls } = fixture();

  await planJobOrderInventory(c, '10', lines);

  assert.ok(calls.some(x =>
    x.query.includes('FOR UPDATE')
  ));

  assert.ok(calls.every(x =>
    x.query.startsWith('SELECT')
  ));
});

test('aggregates shared materials across products', async () => {
  const { c } = fixture({
    requirements: [
      requirement({
        quantityPerFilter: '0.5000'
      }),
      requirement({
        quotationItemId: '11',
        orderedQuantity: '4.0000'
      })
    ]
  });

  const plan = await planJobOrderInventory(c, '10', [
    ...lines,
    {
      quotation_item_id: '11',
      quotationQuantity: '4.0000'
    }
  ]);

  assert.equal(plan.length, 1);
  assert.equal(plan[0].change, '-9.0000');
  assert.equal(plan[0].after, '5.0000');
});

test('supports exact stock consumption', async () => {
  const { c } = fixture({
    stock: { quantityOnHand: '10.0000' }
  });

  const plan = await planJobOrderInventory(c, '10', lines);

  assert.equal(plan[0].after, '0.0000');
});

test('rejects insufficient stock without writing', async () => {
  const { c, calls } = fixture({
    stock: { quantityOnHand: '9.0000' }
  });

  await assert.rejects(
    planJobOrderInventory(c, '10', lines),
    { code: 'INVENTORY_UNAVAILABLE' }
  );

  assert.ok(calls.every(x =>
    x.query.startsWith('SELECT')
  ));
});

for (const [name, stock] of [
  ['unknown stock', {
    quantityStatus: 'unknown',
    quantityOnHand: null
  }],
  ['provisional stock', {
    quantityStatus: 'provisional_sample'
  }],
  ['inactive material', {
    isActive: 0
  }],
  ['mismatched units', {
    uomId: '99'
  }]
]) {
  test('rejects ' + name, async () => {
    const { c } = fixture({ stock });

    await assert.rejects(
      planJobOrderInventory(c, '10', lines),
      { code: 'INVENTORY_UNAVAILABLE' }
    );
  });
}

test('rejects missing BOM', async () => {
  const { c } = fixture({
    requirements: []
  });

  await assert.rejects(
    planJobOrderInventory(c, '10', lines),
    { code: 'INVENTORY_UNAVAILABLE' }
  );
});

test('rejects missing material mapping', async () => {
  const { c } = fixture({
    requirements: [
      requirement({
        materialId: null,
        quantityPerFilter: null
      })
    ]
  });

  await assert.rejects(
    planJobOrderInventory(c, '10', lines),
    { code: 'INVENTORY_UNAVAILABLE' }
  );
});

test('rejects quotation quantity mismatch', async () => {
  const { c } = fixture({
    requirements: [
      requirement({
        orderedQuantity: '11.0000'
      })
    ]
  });

  await assert.rejects(
    planJobOrderInventory(c, '10', lines),
    { code: 'INVENTORY_UNAVAILABLE' }
  );
});

test('rounds fractional consumption consistently', async () => {
  const { c } = fixture({
    requirements: [
      requirement({
        quantityPerFilter: '0.3333',
        orderedQuantity: '0.3333'
      })
    ]
  });

  const plan = await planJobOrderInventory(c, '10', [{
    quotation_item_id: '10',
    quotationQuantity: '0.3333'
  }]);

  assert.equal(plan[0].change, '-0.1111');
  assert.equal(plan[0].after, '13.8889');
});

test('records JO movement and updates stock', async () => {
  const { c, calls } = fixture();

  const plan = await planJobOrderInventory(c, '10', lines);

  await applyJobOrderInventory(
    c, { userId: '7' }, '25', 'JO-025', plan
  );

  const movement = calls.find(x =>
    x.query.startsWith('INSERT INTO stock_movement')
  );

  assert.deepEqual(movement.params, [
    '1',
    'Job Order material consumption',
    '14.0000',
    '4.0000',
    '-10.0000',
    '11',
    'JO-025',
    '25',
    '7',
    'jo-consumption:25:1'
  ]);

  const update = calls.find(x =>
    x.query.startsWith('UPDATE raw_material')
  );

  assert.deepEqual(update.params, [
    '4.0000',
    '1',
    '14.0000',
    '11'
  ]);
});

test('rejects stale inventory update', async () => {
  const { c } = fixture({
    failUpdate: true
  });

  const plan = await planJobOrderInventory(c, '10', lines);

  await assert.rejects(
    applyJobOrderInventory(
      c, { userId: '7' }, '25', 'JO-025', plan
    ),
    { code: 'STALE_RECORD' }
  );
});

test('rejects empty deduction plan', async () => {
  const { c, calls } = fixture();

  await assert.rejects(
    applyJobOrderInventory(
      c, { userId: '7' }, '25', 'JO-025', []
    ),
    { code: 'INVENTORY_UNAVAILABLE' }
  );

  assert.equal(calls.length, 0);
});
