import test from 'node:test';
import assert from 'node:assert/strict';
import { createProductionJobOrdersService } from './production-job-orders.service.js';

const totals = {
  activeJobs: '105',
  inProgress: '70',
  overdue: '12',
  completedThisMonth: '8'
};

function harness(records, fail = false) {
  const calls = [];
  let released = false;

  const db = {
    async getConnection() {
      return {
        async execute(sql, params) {
          calls.push({ sql, params });
          if (fail) throw new Error('Synthetic DB failure');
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
    clientName: 'Synthetic client', itemCount: 2,
    stageRowId: null
  }]);

  const result = await h.service.dashboard();

  assert.equal(result.success, true);
  assert.equal(result.data.activeJobs, '105');
  assert.equal(result.data.completedThisMonth, '8');
  assert.equal(result.data.items.length, 1);
  assert.equal(result.data.items[0].productSummary, '2 product lines');
  assert.equal(result.data.items[0].currentStageCursor, null);
  assert.equal(h.calls.length, 1);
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