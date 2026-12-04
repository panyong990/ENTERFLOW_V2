import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createOperationsOrdersService
} from './operations-orders.service.js';

const actor = {
  userId: '1',
  accountType: 'employee',
  roleCode: 'operations'
};

test('Unauthorized roles are denied before database access', async () => {
  let connections = 0;

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        connections++;
        throw new Error('Unexpected database access');
      }
    }
  });

  for (const roleCode of [
    'sales','owner','admin','accounting',
    'warehouse','production','logistics','client'
  ]) {
    const result = await service.list({
      ...actor, roleCode
    });

    assert.equal(result.code, 'FORBIDDEN');
  }

  const result = await service.list({
    ...actor, accountType: 'client'
  });

  assert.equal(result.code, 'FORBIDDEN');
  assert.equal(connections, 0);
});

test('List and count exclude rejected inquiries and use read-only projections', async () => {
  const calls = [];

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        return {
          async execute(sql, params) {
            calls.push({sql, params});

            if (/COUNT\(\*\) total/.test(sql)) {
              return [[{total: 1}]];
            }

            return [[{
              id: '91',
              reference: 'INQ-091',
              companyName: 'Example Company',
              stageCode: 'quotation',
              latestQuotationStatus: 'draft',
              itemCount: '2',
              pendingCancellation: 0,
              hasJobOrder: 0
            }]];
          },
          release() {}
        };
      }
    }
  });

  const result = await service.list(actor, {});

  assert.equal(result.success, true);
  assert.equal(result.data.total, 1);
  assert.equal(result.data.items[0].stageCode, 'inquiry');
  assert.equal(result.data.items[0].itemCount, 2);
  assert.equal(calls.length, 2);

  for (const {sql} of calls) {
    assert.match(sql, /^\s*SELECT/i);

    assert.match(
      sql,
      /i\.status NOT IN \('rejected','archived'\)/
    );

    assert.doesNotMatch(
      sql,
      /cost_estimate|cost_estimate_material/i
    );
  }
});
test('Readiness uses invoice-specific evidence without exposing financial records', async () => {
  const calls = [];

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        return {
          async execute(sql, params) {
            calls.push({sql, params});

            if (/COUNT\(\*\) total/.test(sql)) {
              return [[{total: 4}]];
            }

            return [[
              {
                id:'1', stageCode:'po',
                readyForJobOrder:1, itemCount:1,
                hasJobOrder:0, pendingCancellation:0
              },
              {
                id:'2', stageCode:'po',
                readyForJobOrder:0, itemCount:1,
                hasJobOrder:0, pendingCancellation:0
              },
              {
                id:'3', stageCode:'quotation',
                latestQuotationStatus:'draft',
                readyForJobOrder:0, itemCount:1,
                hasJobOrder:0, pendingCancellation:0
              },
              {
                id:'4', stageCode:'delivered',
                readyForJobOrder:0, itemCount:1,
                hasJobOrder:1, pendingCancellation:0
              }
            ]];
          },
          release() {}
        };
      }
    }
  });

  const result = await service.list(actor, {});

  assert.equal(result.success, true);

  assert.deepEqual(
    result.data.items.map(row => row.pipelineColumn),
    ['ready','quotation','inquiry','other']
  );

  assert.deepEqual(
    result.data.items.map(row => row.readyForJobOrder),
    [true,false,false,false]
  );

  const sql = calls[1].sql;

  assert.match(sql, /sq\.status='accepted'/);
  assert.match(sql, /sq\.is_current=1/);
  assert.match(sql, /p\.received_date IS NOT NULL/);
  assert.match(sql, /MAX\(le\.audit_event_id\)/);
  assert.match(sql, /invoice\.issued/);
  assert.match(sql, /t\.invoice_id=v\.invoice_id/);
  assert.match(sql, /t\.transaction_type='DOWNPAYMENT'/);
  assert.match(sql, /t\.approval_status='approved'/);
  assert.match(sql, /r\.review_status='verified'/);
  assert.match(sql, /v\.po_id<>p\.po_id/);

  assert.doesNotMatch(
    JSON.stringify(result.data),
    /verifiedAmount|requiredDownpayment|proofFileId|costing|invoiceAmount/
  );

  assert.equal(calls.length, 2);
});

test('Operations projection rejects unexpected financial fields', async () => {
  const calls = [];

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        return {
          async execute(sql, params) {
            calls.push({sql, params});

            if (/COUNT\(\*\) total/.test(sql)) {
              return [[{total:1}]];
            }

            return [[{
              id:'13',
              reference:'INQ-013',
              stageCode:'po',
              itemCount:1,
              readyForJobOrder:1,
              hasJobOrder:0,
              pendingCancellation:0,
              internalCost:'1000.00',
              markup:'25.00',
              paymentProof:'restricted',
              verifiedAmount:'500.00',
              invoiceAmount:'2000.00',
              rejectionReason:'restricted'
            }]];
          },
          release() {}
        };
      }
    }
  });

  const response = await service.list(actor, {});

  assert.equal(response.success, true);

  const row = response.data.items[0];

  for (const field of [
    'internalCost',
    'markup',
    'paymentProof',
    'verifiedAmount',
    'invoiceAmount',
    'rejectionReason'
  ]) {
    assert.equal(Object.hasOwn(row, field), false);
  }

  assert.equal(row.readyForJobOrder, true);
  assert.equal(row.pipelineColumn, 'ready');

  assert.match(
    calls[1].sql,
    /SELECT COUNT\(\*\)\s+FROM purchase_order cp[\s\S]*?WHERE cq\.inquiry_id=i\.inquiry_id\s*\)=1/
  );
});

test('Detail rejects unauthorized roles and malformed IDs before database access', async () => {
  let connections = 0;

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        connections++;
        throw new Error('Unexpected database access');
      }
    }
  });

  const denied = await service.detail({
    ...actor, roleCode:'sales'
  }, '13');

  assert.equal(denied.code, 'FORBIDDEN');

  const invalid = await service.detail(
    actor, 'invalid'
  );

  assert.equal(invalid.code, 'VALIDATION_ERROR');
  assert.equal(connections, 0);
});

test('Restricted or missing inquiry stops before reading related records', async () => {
  const calls = [];

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        return {
          async execute(sql, params) {
            calls.push({sql, params});
            return [[]];
          },
          release() {}
        };
      }
    }
  });

  const response = await service.detail(actor, '13');

  assert.equal(response.code, 'NOT_FOUND');
  assert.equal(calls.length, 1);

  assert.match(
    calls[0].sql,
    /i\.status NOT IN \('rejected','archived'\)/
  );

  assert.deepEqual(calls[0].params, ['13']);
});

test('Detail returns only approved operational fields', async () => {
  const calls = [];

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        return {
          async execute(sql, params) {
            calls.push({sql, params});

            if (sql.includes('FROM inquiry i')) {
              return [[{
                id:'13',
                reference:'INQ-013',
                stageCode:'po',
                rejectionReason:'restricted'
              }]];
            }

            if (sql.includes('FROM inquiry_item ii')) {
              return [[{
                id:'1',
                filterName:'Filter',
                quantity:'10',
                internalCost:'restricted'
              }]];
            }

            if (sql.includes('FROM quotation')) {
              return [[{
                id:'2',
                status:'accepted',
                isCurrent:1,
                markup:'restricted'
              }]];
            }

            if (sql.includes('FROM purchase_order p')) {
              return [[{
                id:'3',
                latestDecision:'purchase_order.validated',
                decidedAt:'2026-12-04T01:00:00Z',
                paymentProof:'restricted'
              }]];
            }

            return [[]];
          },
          release() {}
        };
      }
    }
  });

  const response = await service.detail(actor, '13');

  assert.equal(response.success, true);
  assert.equal(response.data.items[0].quantity, 10);
  assert.equal(response.data.quotations[0].isCurrent, true);
  assert.equal(response.data.purchaseOrders[0].status, 'validated');

  assert.doesNotMatch(
    JSON.stringify(response.data),
    /internalCost|markup|paymentProof|rejectionReason|restricted/
  );

  // Five direct reads and one canonical quotation reference CTE.
  assert.equal(calls.length, 6);

  const directReads = calls.filter(call =>
    /^\s*SELECT\b/i.test(call.sql)
  );

  const referenceReads = calls.filter(call =>
    /^\s*WITH\s+family_rows\s+AS\s*\(/i.test(call.sql)
  );

  assert.equal(directReads.length, 5);
  assert.equal(referenceReads.length, 1);

  assert.match(
    referenceReads[0].sql,
    /FROM versions v LEFT JOIN collisions c/i
  );

  assert.match(
    referenceReads[0].sql,
    /FROM quotation q WHERE q\.inquiry_id IN \(\?\)/i
  );

  for (const call of calls) {
    assert.doesNotMatch(
      call.sql,
      /\b(?:INSERT|UPDATE|DELETE|REPLACE|ALTER|DROP|TRUNCATE|CREATE|GRANT|REVOKE)\s/i
    );
    assert.deepEqual(call.params, ['13']);
  }
});

test('Summary denies unauthorized roles before database access', async () => {
  let connections = 0;

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        connections++;
        throw new Error('Unexpected database access');
      }
    }
  });

  const result = await service.summary({
    ...actor, roleCode:'sales'
  });

  assert.equal(result.code, 'FORBIDDEN');
  assert.equal(connections, 0);
});

test('Summary returns global operational counts using one read query', async () => {
  const calls = [];

  const service = createOperationsOrdersService({
    db: {
      async getConnection() {
        return {
          async execute(sql, params) {
            calls.push({sql, params});

            return [[{
              activeInquiries:'3',
              awaitingQuotation:'2',
              quotationSent:'0',
              readyForJobOrder:'1',
              jobOrders:'4',
              internalCost:'restricted'
            }]];
          },
          release() {}
        };
      }
    }
  });

  const result = await service.summary(actor);

  assert.equal(result.success, true);

  assert.deepEqual(result.data, {
    activeInquiries:3,
    awaitingQuotation:2,
    quotationSent:0,
    readyForJobOrder:1,
    jobOrders:4
  });

  assert.equal(calls.length, 1);

  const sql = calls[0].sql;

  assert.match(sql, /^\s*SELECT\b/i);
  assert.match(
    sql,
    /'rejected','archived','cancelled'/
  );
  assert.match(sql, /sq\.status='accepted'/);
  assert.match(sql, /r\.review_status='verified'/);
  assert.match(sql, /readyForJobOrder/);
  assert.doesNotMatch(sql, /\bOFFSET\b/i);
});
