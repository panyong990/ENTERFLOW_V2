import test from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../app.js';

import {
  createOwnerEmployeeDirectoryRouter
} from './owner-employee-directory.routes.js';

import {
  createOwnerPaymentsService
} from '../phase2/owner-analytics-payments.js';

import {
  hasPermission
} from '../config/permissions.js';

const roles = [
  'owner',
  'admin',
  'sales',
  'operations',
  'accounting',
  'production',
  'warehouse',
  'logistics',
  'client',
  'owner-client'
];

const tokens = new Map(
  roles.map((role,index) => [
    (index + 1).toString(16).repeat(64),
    role
  ])
);

const now = new Date(
  '2026-12-04T06:30:00Z'
);

const endpoint = '/analytics/payments';

function fixtures() {
  return [
    {
      kind:'invoice',
      payload:{
        id:'1',
        poId:'1',
        clientId:'1',
        clientName:'Synthetic Client A',
        amount:'100000.00',
        status:'paid',
        issuedAt:'2026-11-28T02:00:00.000Z',
        eventCount:'1',
        auditAmount:'100000.00'
      }
    },
    {
      kind:'invoice',
      payload:{
        id:'2',
        poId:'2',
        clientId:'2',
        clientName:'Synthetic Client B',
        amount:'80000.00',
        status:'issued',
        issuedAt:'2026-12-02T02:00:00.000Z',
        eventCount:'1',
        auditAmount:'80000.00'
      }
    },
    {
      kind:'payment',
      payload:{
        id:'1',
        invoiceId:'1',
        amount:'50000.00',
        status:'approved',
        paymentType:'DOWNPAYMENT',
        approvedAt:'2026-11-29T02:00:00.000Z',
        eventCount:'1',
        auditAmount:'50000.00'
      }
    },
    {
      kind:'payment',
      payload:{
        id:'2',
        invoiceId:'1',
        amount:'50000.00',
        status:'approved',
        paymentType:'BALANCE',
        approvedAt:'2026-11-30T16:15:00.000Z',
        eventCount:'1',
        auditAmount:'50000.00'
      }
    },
    {
      kind:'guard',
      payload:{invalidEvents:'0'}
    }
  ];
}

async function harness(t, options = {}) {
  const calls = [];

  const db = {
    async getConnection() {
      return {
        async execute(sql,params) {
          calls.push({sql,params});

          assert.match(
            sql.trim(),
            /^WITH\b/i
          );

          assert.deepEqual(params,[]);

          if (options.sqlFailure) {
            throw new Error(
              'PRIVATE_SQL_DATABASE_ERROR'
            );
          }

          const records = fixtures();

          if (options.invalidHistory) {
            records[4].payload.invalidEvents = '1';
          }

          return [records];
        },
        release() {}
      };
    }
  };

  const paymentsService = createOwnerPaymentsService({
    db,
    clock:() => now
  });

  const router = createOwnerEmployeeDirectoryRouter({
    analyticsPaymentsService:paymentsService,

    validateSessionService:async token => {
      const role = tokens.get(token);

      if (!role) return null;

      return {
        userId:'7',
        sessionId:'1',
        active:1,
        roleCode:role === 'owner-client'
          ? 'owner'
          : role,
        accountType:[
          'client','owner-client'
        ].includes(role)
          ? 'client'
          : 'employee'
      };
    },

    updateSessionActivityService:async () => true,

    permissionChecker:(role,resource,action) =>
      resource !== options.deniedPermission &&
      hasPermission(role,resource,action)
  });

  const server = await new Promise(resolve => {
    const instance = createApp({
      ownerEmployeeDirectory:router
    }).listen(
      0,'127.0.0.1',
      () => resolve(instance)
    );
  });

  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));

  async function request(
    path = endpoint,
    role = 'owner',
    method = 'GET'
  ) {
    const token = [...tokens].find(
      ([,name]) => name === role
    )?.[0];

    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/owner${path}`,
      {
        method,
        headers:token
          ? {Cookie:`enterflow_session=${token}`}
          : {}
      }
    );

    const body = await response.text();

    let json = null;

    try {
      json = JSON.parse(body);
    } catch {
      // Non-JSON errors are retained for testing.
    }

    return {
      status:response.status,
      cache:response.headers.get('Cache-Control'),
      json,
      body
    };
  }

  return {calls,request};
}

test('Owner receives November financial report', async t => {
  const h = await harness(t);

  const response = await h.request(
    endpoint + '?month=2026-11'
  );

  assert.equal(response.status,200);
  assert.equal(response.cache,'no-store');
  assert.equal(response.json.success,true);

  const report = response.json.data;

  assert.equal(
    report.monthlySummary.newInvoices,
    '100000.00'
  );

  assert.equal(
    report.monthlySummary.paymentsApplied,
    '50000.00'
  );

  assert.equal(
    report.monthlySummary.remainingInvoiceBalance,
    '50000.00'
  );

  assert.equal(h.calls.length,1);
});

test('Owner receives December carryover and collections', async t => {
  const h = await harness(t);

  const response = await h.request(
    endpoint + '?month=2026-12'
  );

  assert.equal(response.status,200);

  const report = response.json.data;

  assert.equal(
    report.monthlySummary.previousUnpaidBalance,
    '50000.00'
  );

  assert.equal(
    report.monthlySummary.newInvoices,
    '80000.00'
  );

  assert.equal(
    report.monthlySummary.paymentsApplied,
    '50000.00'
  );

  assert.equal(
    report.monthlySummary.remainingInvoiceBalance,
    '80000.00'
  );

  assert.equal(
    report.overallPosition.clientCount,
    2
  );
});

test('Client filter preserves company-wide totals', async t => {
  const h = await harness(t);

  const all = await h.request(
    endpoint + '?month=2026-12'
  );

  const filtered = await h.request(
    endpoint +
    '?month=2026-12&section=invoices&clientId=1&page=1&pageSize=1'
  );

  assert.equal(all.status,200);
  assert.equal(filtered.status,200);

  assert.deepEqual(
    filtered.json.data.overallPosition,
    all.json.data.overallPosition
  );

  assert.deepEqual(
    filtered.json.data.monthlySummary,
    all.json.data.monthlySummary
  );

  assert.equal(
    filtered.json.data.records.items.length,
    1
  );

  assert.equal(
    filtered.json.data.records.items[0].clientId,
    '1'
  );
});

test('Missing session is rejected before database access', async t => {
  const h = await harness(t);

  const r = await h.request(
    endpoint,'unauthenticated'
  );

  assert.equal(r.status,401);
  assert.equal(h.calls.length,0);
});

for (const role of roles.filter(r => r !== 'owner')) {
  test(`${role} cannot access Owner Payments`, async t => {
    const h = await harness(t);

    const r = await h.request(
      endpoint,role
    );

    assert.equal(r.status,403);
    assert.equal(h.calls.length,0);
  });
}

for (const permission of [
  'reports',
  'orders',
  'clients',
  'payments'
]) {
  test(`Payments requires ${permission} read permission`, async t => {
    const h = await harness(t,{
      deniedPermission:permission
    });

    const r = await h.request(endpoint);

    assert.equal(r.status,403);
    assert.equal(h.calls.length,0);
  });
}

test('Malformed reporting filters are rejected before SQL', async t => {
  const h = await harness(t);

  for (const query of [
    '?month=2027-01',
    '?month=invalid',
    '?month=2026-11&month=2026-12',
    '?section=unknown',
    '?page=0',
    '?pageSize=101',
    '?clientId=1',
    '?section=invoices&clientId=invalid',
    '?unexpected=1'
  ]) {
    const r = await h.request(
      endpoint + query
    );

    assert.equal(r.status,400,query);
    assert.equal(
      r.json.code,
      'VALIDATION_ERROR'
    );
  }

  assert.equal(h.calls.length,0);
});

test('Payments API exposes no mutation endpoints', async t => {
  const h = await harness(t);

  for (const method of [
    'POST','PUT','PATCH','DELETE'
  ]) {
    const r = await h.request(
      endpoint,'owner',method
    );

    assert.equal(r.status,404,method);
  }

  assert.equal(h.calls.length,0);
});

test('Database failure is sanitized', async t => {
  const h = await harness(t,{
    sqlFailure:true
  });

  const r = await h.request(endpoint);

  assert.equal(r.status,503);

  assert.equal(
    r.json.code,
    'SERVICE_UNAVAILABLE'
  );

  assert.doesNotMatch(
    r.body,
    /PRIVATE_SQL|DATABASE_ERROR|SELECT|password/i
  );
});

test('Unsupported financial history fails closed', async t => {
  const h = await harness(t,{
    invalidHistory:true
  });

  const r = await h.request(endpoint);

  assert.equal(r.status,503);

  assert.equal(
    r.json.code,
    'SERVICE_UNAVAILABLE'
  );

  assert.equal(
    r.json.data,
    undefined
  );
});