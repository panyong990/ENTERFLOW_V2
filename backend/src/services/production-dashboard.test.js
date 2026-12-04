import test from 'node:test';
import assert from 'node:assert/strict';
import { createProductionJobOrdersService } from './production-job-orders.service.js';

const totals = {
  activeJobs: '105',
  inProgress: '70',
  overdue: '12',
  completedThisMonth: '8'
};

function harness(records, fail = false, recentlyCompleted = []) {
  const calls = [];
  let released = false;

  const db = {
    async getConnection() {
      return {
        async execute(sql, params) {
          calls.push({ sql, params });
          if (fail) throw new Error('Synthetic DB failure');
          if (sql.includes('WITH recent AS')) {
            if (recentlyCompleted instanceof Error) throw recentlyCompleted;
            return [recentlyCompleted];
          }
          return [records];
        },
        release() { released = true; }
      };
    }
  };

  return {
    service: createProductionJobOrdersService({ db }),
    calls,
    released: () => released
  };
}

test('Dashboard totals are independent of limited preview', async () => {
  const h = harness([{
    ...totals, id: '501', reference: 'JO-TEST',
    clientName: 'Synthetic client', itemCount: 2, firstItemName: 'Saved panel', rush: 1,
    stageRowId: null
  }]);

  const result = await h.service.dashboard();

  assert.equal(result.success, true);
  assert.equal(result.data.activeJobs, '105');
  assert.equal(result.data.completedThisMonth, '8');
  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.items[0].productSummary, '2 product lines');
  assert.equal(result.data.items[0].firstItemName, 'Saved panel');
  assert.equal(result.data.items[0].itemCount, 2);
  assert.equal(result.data.items[0].rush, true);
  assert.equal(result.data.items[0].currentStageCursor, null);
  assert.equal(h.calls.length, 2);
  assert.match(h.calls[0].sql, /LIMIT 20/);
  assert.match(h.calls[0].sql, /INTERVAL 8 HOUR/);
  assert.ok(h.released());
});

test('Empty database returns actual zero totals', async () => {
  const h = harness([{
    activeJobs:'0', inProgress:'0',
    overdue:'0', completedThisMonth:'0', id:null
  }]);

  const result = await h.service.dashboard();

  assert.equal(result.data.activeJobs, '0');
  assert.deepEqual(result.data.items, []);
  assert.deepEqual(result.data.recentlyCompleted, []);
});

test('recent completions use a bounded read across all dates and retain timestamp order and saved fields', async () => {
  const completedRows = [
    ['90071992547409933', 'delivered', '2026-11-17T16:03:02.245000Z'],
    ['90071992547409932', 'ready_for_dispatch', '2026-11-17T16:03:02.245000Z'],
    ['90071992547409938', 'delivered', '2026-10-01T00:00:00.000000Z'],
    ['90071992547409940', 'ready_for_dispatch', '2026-08-31T00:00:00.000000Z'],
    ['90071992547409942', 'delivered', '2025-12-31T00:00:00.000000Z']
  ].map(([id, status, completedAt], index) => ({
    id, status, completedAt, reference: `JO-2025-${id}`, clientName: 'Recorded client',
    itemCount: index === 0 ? '2' : '1', firstItemName: 'Saved media', quantity: '18.0000'
  }));
  const h = harness([{ ...totals, id: null }], false, completedRows);
  const result = await h.service.dashboard();
  assert.equal(result.success, true);
  const sql = h.calls[1].sql;
  assert.match(sql, /^\s*WITH recent AS \(/);
  assert.match(sql, /j\.archived_at IS NULL\s+AND j\.status IN \('ready_for_dispatch','delivered'\)\s+AND j\.completed_at IS NOT NULL/);
  assert.match(sql, /j\.completed_at <= UTC_TIMESTAMP\(3\)/);
  assert.match(sql, /ORDER BY j\.completed_at DESC,j\.jo_id DESC\s+LIMIT 5\s*\)/);
  assert.match(sql, /FROM recent j\s+ORDER BY j\.completed_at DESC,j\.jo_id DESC\s*$/);
  assert.doesNotMatch(sql, /due_date|completedThisMonth|completed_at\s*>=|FROM job_order_stage/);
  assert.match(sql, /SUM\(ji\.quantity\).*\) quantity/s);
  assert.ok(h.calls.every(call => /^\s*WITH /.test(call.sql)));
  assert.deepEqual(result.data.recentlyCompleted, completedRows.map((row, index) => ({
    ...row, itemCount: Number(row.itemCount), productSummary: index === 0 ? '2 product lines' : 'Saved media'
  })));
  assert.deepEqual(Object.fromEntries(Object.keys(totals).map(key => [key, result.data[key]])), totals);
});

test('Recorded nine-stage progress drives overview', async () => {
  const names = [
    'Molding','Cutting of Steel Plate','Spotting of Filter Core',
    'Assembling','Inserting of Filter Media','Trimming',
    'Top/Bottom Cap Sealing (Heating)','Gasket / O-Ring Fitting',
    'Quality / Product Inspection'
  ];

  const h = harness(names.map((name, index) => ({
    ...totals, id:'501', reference:'JO-TEST',
    itemCount:1, firstItemName:'Filter',
    stageRowId:String(index+1),
    stageLabel:name, stagePosition:index,
    stageStatus:index === 0 ? 'completed' : 'pending'
  })));

  const result = await h.service.dashboard();

  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.items[0].currentStageCursor, 1);
  assert.equal(result.data.items[0].currentStageLabel, names[1]);
});

test('Database failure is not an empty dashboard', async () => {
  const h = harness([], true);
  const result = await h.service.dashboard();

  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVICE_UNAVAILABLE');
  assert.ok(h.released());
});

test('a failure reading recent completions reports an unavailable dashboard', async () => {
  const h = harness([{ ...totals, id: null }], false, new Error('Synthetic recent read failure'));
  const result = await h.service.dashboard();
  assert.equal(result.success, false);
  assert.equal(result.code, 'SERVICE_UNAVAILABLE');
  assert.ok(h.released());
});
