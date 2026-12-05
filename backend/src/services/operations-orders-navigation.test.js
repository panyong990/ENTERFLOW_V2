import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateOperationsNavigation,
  operationsNavigationWhere
} from './operations-orders-navigation.js';
import {
  createOperationsOrdersService
} from './operations-orders.service.js';

const actor = {
  userId: '1',
  accountType: 'employee',
  roleCode: 'operations'
};

const sections = [
  'inquiry', 'quotation', 'ready', 'jobs'
];

const expressions = {
  hasJobOrder: 'EXISTS (SELECT 1 FROM job_order)',
  quotationStatus: 'quotation_status',
  ready: 'readiness',
  poStatus: 'po_status',
  pendingRevision: 'pending_revision'
};

for (const section of sections) {
  test('Valid navigation section: ' + section, () => {
    const result = validateOperationsNavigation({
      section,
      page: '1',
      pageSize: '10'
    });

    assert.equal(result.success, true);
    assert.equal(result.data.section, section);
    assert.equal(result.data.page, 1);
    assert.equal(result.data.pageSize, 10);
  });
}

test('Reject invalid navigation parameters', () => {
  for (const query of [
    {section: 'invalid'},
    {section: 'jobs', page: '0'},
    {section: 'jobs', pageSize: '0'},
    {section: 'jobs', dateRange: 'invalid'},
    {section: 'jobs', followUpStatus: 'invalid'},
    {section: 'jobs', status: 'archived'},
    {section: 'jobs', dateRange: 'custom',
      fromDate: '2026-12-10', toDate: '2026-12-01'}
  ]) {
    assert.equal(
      validateOperationsNavigation(query).success,
      false
    );
  }
});

test('Pipeline sections exclude existing job orders', () => {
  for (const section of ['inquiry','quotation','ready']) {
    const result = operationsNavigationWhere({
      section,
      dateRange: 'all',
      followUpStatus: 'all'
    }, expressions);

    assert.match(result.where.join(' '), /NOT EXISTS/);
  }
});

test('Ready section uses authoritative readiness', () => {
  const result = operationsNavigationWhere({
    section: 'ready',
    dateRange: 'all',
    followUpStatus: 'all'
  }, expressions);

  assert.ok(result.where.join(' ').includes('(readiness)=1'));
});

test('Date and follow-up filters use bound values', () => {
  const result = operationsNavigationWhere({
    section: 'quotation',
    dateRange: 'custom',
    fromDate: '2026-12-01',
    toDate: '2026-12-05',
    followUpStatus: 'poPending'
  }, expressions);

  assert.deepEqual(result.values, [
    'pending', '2026-12-01', '2026-12-05'
  ]);

  assert.match(result.where.join(' '), /INTERVAL 8 HOUR/);
});

function fixture({total = 24, fail = false} = {}) {
  const calls = [];
  const lifecycle = [];

  const db = {
    async getConnection() {
      lifecycle.push('acquire');

      return {
        async query(sql) {
          lifecycle.push(sql);
          return [[]];
        },

        async execute(sql, params = []) {
          calls.push({sql, params});

          if (fail) throw new Error('Synthetic failure');

          assert.match(sql, /^\s*SELECT\b/i);
          assert.equal(
            (sql.match(/\?/g) || []).length,
            params.length
          );

          if (sql.includes('COUNT(DISTINCT i.inquiry_id) total')) {
            return [[{total}]];
          }

          if (sql.includes('inquiryId,CAST(j.jo_id')) {
            return [[
              {inquiryId: '91', id: '11',
                reference: 'JO-2026-0011'},
              {inquiryId: '91', id: '12',
                reference: 'JO-2026-0012'},
              {inquiryId: '92', id: '13',
                reference: 'JO-2026-0013'}
            ]];
          }

          return [[{
            id: '91',
            reference: 'INQ-091',
            companyName: 'Example Company',
            stageCode: 'po',
            itemCount: 1,
            totalQuantity: 10,
            readyForJobOrder: 1,
            hasJobOrder: 0,
            pendingCancellation: 0
          }]];
        },

        async rollback() {
          lifecycle.push('rollback');
        },

        release() {
          lifecycle.push('release');
        },

        destroy() {
          lifecycle.push('destroy');
        }
      };
    }
  };

  return {
    service: createOperationsOrdersService({db}),
    calls,
    lifecycle
  };
}

for (const section of sections) {
  test('Bounded read-only page: ' + section, async () => {
    const {service, calls, lifecycle} = fixture();

    const result = await service.list(actor, {
      section,
      page: '2',
      pageSize: '10',
      q: 'Example',
      dateRange: 'last7Days'
    });

    assert.equal(result.success, true, JSON.stringify(result));
    assert.equal(result.data.total, 24);
    assert.equal(result.data.page, 2);
    assert.equal(result.data.pageSize, 10);

    assert.equal(calls.length, section === 'jobs' ? 3 : 2);

    for (const call of calls.slice(0, 2)) {
      assert.ok(call.sql.includes(
        "i.status NOT IN ('rejected','archived')"
      ));
      assert.ok(call.sql.includes("i.status <> 'cancelled'"));
    }

    assert.deepEqual(
      calls[1].params.slice(0, -2),
      calls[0].params
    );

    assert.deepEqual(
      calls[1].params.slice(-2),
      ['10', '10']
    );

    assert.deepEqual(lifecycle, [
      'acquire',
      'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
      'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY',
      'rollback',
      'release'
    ]);

    if (section === 'jobs') {
      assert.deepEqual(
        result.data.items[0].jobOrders.map(row => row.id),
        ['11', '12']
      );
    }
  });
}

test('Requested page clamps to final available page', async () => {
  const {service, calls} = fixture({total: 24});

  const result = await service.list(actor, {
    section: 'ready',
    page: '99',
    pageSize: '10'
  });

  assert.equal(result.success, true);
  assert.equal(result.data.page, 3);
  assert.deepEqual(calls[1].params.slice(-2), ['10','20']);
});

test('Unauthorized navigation performs no database access', async () => {
  const {service, lifecycle} = fixture();

  const result = await service.list({
    ...actor, roleCode: 'sales'
  }, {section: 'jobs'});

  assert.equal(result.code, 'FORBIDDEN');
  assert.deepEqual(lifecycle, []);
});

test('Failed navigation releases read-only snapshot', async () => {
  const {service, lifecycle} = fixture({fail: true});

  const result = await service.list(actor, {
    section: 'inquiry'
  });

  assert.equal(result.success, false);
  assert.deepEqual(lifecycle.slice(-2), [
    'rollback', 'release'
  ]);
});
