import test from 'node:test';
import assert from 'node:assert/strict';
import { createProductionJobOrdersService } from './production-job-orders.service.js';

const names = [
  'Molding','Cutting of Steel Plate','Spotting of Filter Core',
  'Assembling','Inserting of Filter Media','Trimming',
  'Top/Bottom Cap Sealing (Heating)','Gasket / O-Ring Fitting',
  'Quality / Product Inspection'
];

const header = {
  id: '501', reference: 'JO-TEST', orderId: '91',
  clientId: '7', clientName: 'Synthetic client',
  inquiryReference: 'INQ-TEST', purchaseOrderId: '401',
  purchaseOrderReference: 'PO-TEST',
  acceptedQuotationId: '31', acceptedQuotationReference: 'Q-TEST',
  status: 'in_production', productionDueDate: '2026-12-31',
  quantity: '10', itemCount: 1, firstItemName: 'Synthetic filter',
  pendingShortageCount: 0, poDocumentStatus: 'available'
};

const stages = names.map((label, position) => ({
  jobOrderId: '501', id: String(601 + position),
  stageId: String(position + 1), label, position,
  status: position === 0 ? 'completed' : 'pending'
}));

function database(options = {}) {
  const calls = [];
  const jobs = options.jobs ?? [header];

  const connection = {
    async execute(sql, params = []) {
      calls.push({ sql, params });

      if (sql.startsWith('SELECT COUNT(*)')) {
        return [[{ total: jobs.length }]];
      }
      if (sql.includes('FROM job_order j JOIN purchase_order')) {
        return [jobs];
      }
      if (sql.includes('FROM job_order_stage js JOIN production_stage')) {
        return [options.stages ?? stages];
      }
      if (sql.includes('FROM production_stage_event e')) {
        return [[{
          id: '701', stagePosition: 0, stageLabel: 'Molding',
          action: 'completed', performedBy: '8',
          occurredAt: '2026-11-28T00:00:00Z'
        }]];
      }
      if (sql.includes('FROM job_order_item WHERE')) {
        return [options.items ?? [{
          id: '801', itemName: 'Synthetic filter',
          quantity: 10, od1: '100.0000', sketchDocumentId: '901'
        }]];
      }
      if (sql.includes('FROM production_plan') ||
          sql.includes('FROM material_shortage_report r')) return [[]];

      throw new Error('Unexpected SQL: ' + sql);
    },
    release() {}
  };

  return {
    calls,
    db: { async getConnection() { return connection; } }
  };
}

test('list returns actual references, quantities and sequential progress', async () => {
  const h = database();
  const result = await createProductionJobOrdersService(h)
    .list({ q: 'PO-TEST', status: 'jo' });

  assert.equal(result.success, true);
  const job = result.data.items[0];

  assert.equal(job.id, '501');
  assert.equal(job.purchaseOrderReference, 'PO-TEST');
  assert.equal(job.quantity, '10');
  assert.equal(job.filterName, 'Synthetic filter');
  assert.equal(job.currentStageCursor, 1);
  assert.equal(job.currentStageLabel, names[1]);
  assert.equal(job.stageCoverage, 'valid');

  assert.ok(h.calls.some(c => c.params.includes('prepared')));
  assert.ok(h.calls.some(c => c.sql.includes('j.archived_at IS NULL')));
});

test('missing or nonsequential stages never manufacture progress', async () => {
  for (const records of [
    [],
    stages.slice(0, 8),
    stages.map((s, i) => i === 3 ? {...s, status:'completed'} : s)
  ]) {
    const h = database({ stages: records });
    const result = await createProductionJobOrdersService(h).list();
    assert.equal(result.data.items[0].currentStageCursor, null);
    assert.equal(result.data.items[0].allStagesCompleted, false);
  }
});

test('Production list and detail expose the saved final delivery method and keep missing methods null', async () => {
  for (const deliveryMethodLabel of ['AP Cargo', null]) {
    const h = database({ jobs: [{ ...header, deliveryMethodLabel }] });
    const service = createProductionJobOrdersService(h);
    const list = await service.list();
    const detail = await service.detail('501');
    assert.equal(list.data.items[0].deliveryMethodLabel, deliveryMethodLabel);
    assert.equal(detail.data.deliveryMethodLabel, deliveryMethodLabel);

    const reads = h.calls.filter(call => call.sql.includes('dm.method_name deliveryMethodLabel'));
    assert.equal(reads.length, 2);
    for (const { sql } of reads) {
      assert.match(sql, /LEFT\s+JOIN\s+delivery_method\s+dm\s+ON\s+dm\.delivery_method_id\s*=\s*j\.delivery_method_id/);
      assert.doesNotMatch(sql, /dm\.is_active/);
    }
  }
});

test('bounded calendar search preserves a saved product name on multi-line Job Orders', async () => {
  const h = database({ jobs: [{ ...header, itemCount: 2 }] });
  const result = await createProductionJobOrdersService(h).list({
    status: 'all', dueFrom: '2026-12-01', dueTo: '2026-12-31', q: 'Synthetic filter'
  });
  assert.equal(result.success, true);
  assert.equal(result.data.items[0].firstItemName, 'Synthetic filter');
  assert.equal(result.data.items[0].productSummary, '2 product lines');
  assert.equal(result.data.items[0].itemCount, 2);
  assert.ok(h.calls.some(call => call.sql.includes('ji.item_name LIKE ?') &&
    call.params.includes('%Synthetic filter%') && call.params.includes('2026-12-01')));
});

test('all nine stages done does not imply Warehouse handover', async () => {
  const h = database({
    stages: stages.map(s => ({...s, status:'completed'}))
  });
  const result = await createProductionJobOrdersService(h).list();
  const job = result.data.items[0];
  assert.equal(job.allStagesCompleted, true);
  assert.equal(job.currentStageCursor, 9);
  assert.equal(job.status, 'in_production');
});

test('detail preserves JO identity, specifications and recorded actor', async () => {
  const h = database();
  const result = await createProductionJobOrdersService(h).detail('501');

  assert.equal(result.success, true);
  const job = result.data;

  assert.equal(job.id, '501');
  assert.equal(job.orderItemId, '801');
  assert.equal(job.od1, '100.0000');
  assert.equal(job.items[0].sketchDocumentId, '901');
  assert.equal(job.trace.acceptedQuotationReference, 'Q-TEST');
  assert.equal(job.purchaseOrder.reference, 'PO-TEST');
  assert.equal(job.poDocumentAvailable, true);
  assert.equal(job.productionEvents[0].action, 'done');
  assert.equal(job.productionEvents[0].recordedAction, 'completed');
  assert.equal(job.productionEvents[0].performedBy, '8');

  assert.ok(h.calls.some(c =>
    c.sql.includes('ORDER BY e.occurred_at DESC,e.stage_event_id DESC')));

  assert.doesNotMatch(JSON.stringify(result),
    /objectPath|password|fileBytes/);
});

test('multiple product lines are not flattened into a single product', async () => {
  const h = database({
    jobs: [{...header, itemCount: 2}],
    items: [
      {id:'801', itemName:'First', od1:'100'},
      {id:'802', itemName:'Second', od1:'200'}
    ]
  });

  const result = await createProductionJobOrdersService(h).detail('501');

  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.filterName, null);
  assert.equal(result.data.orderItemId, null);
  assert.equal(result.data.od1, undefined);
});

test('invalid and missing Job Orders fail safely', async () => {
  const h = database({ jobs: [] });
  const service = createProductionJobOrdersService(h);

  assert.equal((await service.detail('0')).code, 'VALIDATION_ERROR');
  assert.equal(h.calls.length, 0);
  assert.equal((await service.detail('501')).code, 'NOT_FOUND');
});
