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
  createOwnerRevenueService
} from '../phase2/owner-analytics-revenue.js';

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

const endpoint = '/analytics/revenue';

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

  const revenueService = createOwnerRevenueService({
    db,
    clock:()=>now
  });

  const router = createOwnerEmployeeDirectoryRouter({
    analyticsRevenueService:revenueService,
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


test('Owner receives November Revenue report',async t=>{
  const h=await harness(t);

  const r=await h.request(
    endpoint+'?month=2026-11'
  );

  assert.equal(r.status,200);
  assert.equal(r.cache,'no-store');
  assert.equal(r.json.success,true);

  const report=r.json.data;

  assert.equal(
    report.summary.invoicedSales,'100000.00'
  );

  assert.equal(
    report.summary.yearToDateInvoicedSales,'100000.00'
  );

  assert.equal(
    report.summary.approvedCollections,'50000.00'
  );

  assert.equal(report.summary.invoiceCount,1);

  assert.equal(
    report.summary.averageInvoiceValue,'100000.00'
  );

  assert.equal(report.records.total,1);

  assert.equal(
    report.records.items[0].paymentStatus,
    'partially_paid'
  );

  assert.equal(h.calls.length,1);
});

test('December Revenue separates new invoices and earlier collections',async t=>{
  const h=await harness(t);

  const r=await h.request(
    endpoint+'?month=2026-12&months=3'
  );

  assert.equal(r.status,200);

  const report=r.json.data;

  assert.equal(
    report.summary.invoicedSales,'80000.00'
  );

  assert.equal(
    report.summary.yearToDateInvoicedSales,'180000.00'
  );

  assert.equal(
    report.summary.approvedCollections,'50000.00'
  );

  assert.equal(report.summary.invoiceCount,1);
  assert.equal(report.summary.clientCount,1);

  assert.equal(report.series.length,3);
  assert.equal(report.series.at(-1).month,'2026-12');

  assert.equal(
    report.series.at(-1).invoicedSales,'80000.00'
  );

  assert.equal(
    report.comparison.basis,
    'equivalent_elapsed_period'
  );

  assert.equal(
    report.comparison.invoicedSalesGrowth,null
  );

  assert.equal(report.records.total,1);
  assert.equal(report.records.items[0].invoiceId,'2');

  assert.equal(
    report.clientContribution[0].contributionPercentage,
    100
  );

  assert.equal(h.calls.length,1);
});

test('Revenue search and client filters preserve company totals',async t=>{
  const h=await harness(t);

  const base=await h.request(
    endpoint+'?month=2026-12'
  );

  for (const query of [
    '&clientId=2',
    '&search=INV-002',
    '&search=synthetic%20client%20b',
    '&pageSize=1&page=1'
  ]) {
    const r=await h.request(
      endpoint+'?month=2026-12'+query
    );

    assert.equal(r.status,200);

    assert.deepEqual(
      r.json.data.summary,
      base.json.data.summary
    );

    assert.deepEqual(
      r.json.data.clientContribution,
      base.json.data.clientContribution
    );

    assert.equal(r.json.data.records.total,1);

    assert.equal(
      r.json.data.records.items[0].invoiceId,'2'
    );
  }

  for (const query of [
    '&clientId=1',
    '&search=INV-001',
    '&search=nonexistent'
  ]) {
    const r=await h.request(
      endpoint+'?month=2026-12'+query
    );

    assert.equal(r.status,200);
    assert.equal(r.json.data.records.total,0);

    assert.deepEqual(
      r.json.data.summary,
      base.json.data.summary
    );
  }

  const secondPage=await h.request(
    endpoint+'?month=2026-12&pageSize=1&page=2'
  );

  assert.equal(secondPage.status,200);
  assert.equal(secondPage.json.data.records.total,1);
  assert.deepEqual(secondPage.json.data.records.items,[]);
});

test('Revenue and Payments reconcile through authenticated APIs',async t=>{
  const h=await harness(t);

  for (const month of ['2026-11','2026-12']) {
    const revenue=await h.request(
      endpoint+'?month='+month
    );

    const payments=await h.request(
      '/analytics/payments?month='+month
    );

    assert.equal(revenue.status,200);
    assert.equal(payments.status,200);

    const r=revenue.json.data.summary;
    const p=payments.json.data.monthlySummary;

    assert.equal(r.invoicedSales,p.newInvoices);
    assert.equal(r.approvedCollections,p.paymentsApplied);
    assert.equal(r.invoiceCount,p.newInvoiceCount);
  }

  assert.equal(h.calls.length,4);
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
  test(`${role} cannot access Owner Revenue`, async t => {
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
  test(`Revenue requires ${permission} read permission`, async t => {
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

    '?clientId=invalid',
    '?months=5',
    '?months=6&months=12',
    '?search=%20%20',
    '?search=' + 'a'.repeat(101),
    '?receivableStatus=overdue',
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

test('Revenue API exposes no mutation endpoints', async t => {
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


// CEO_CUSTOM_COMPARISON_HTTP_TESTS

const comparisonQuery =
  '&compareBase=2026-11' +
  '&compareTarget=2026-12';

const comparisonEndpoint =
  endpoint +
  '?month=2026-12' +
  comparisonQuery +
  '&comparisonMode=recorded_totals';

test('Custom recorded totals work through authenticated Revenue API',async t=>{
  const h=await harness(t);

  const r=await h.request(comparisonEndpoint);

  assert.equal(r.status,200);
  assert.equal(r.cache,'no-store');
  assert.equal(r.json.success,true);

  const c=r.json.data.customComparison;

  assert.equal(c.mode,'recorded_totals');
  assert.equal(c.base.month,'2026-11');
  assert.equal(c.target.month,'2026-12');

  assert.equal(
    c.base.invoicedSales,'100000.00'
  );

  assert.equal(
    c.target.invoicedSales,'80000.00'
  );

  assert.equal(c.base.invoiceCount,1);
  assert.equal(c.target.invoiceCount,1);

  assert.equal(
    c.salesDifference,'-20000.00'
  );

  assert.equal(c.percentageChange,-20);
  assert.equal(c.equalDuration,false);

  assert.equal(c.base.partial,false);
  assert.equal(c.target.partial,true);

  assert.equal(h.calls.length,1);
});

test('Same elapsed comparison uses equivalent durations',async t=>{
  const h=await harness(t);

  const r=await h.request(
    endpoint+
    '?month=2026-12'+
    comparisonQuery+
    '&comparisonMode=same_elapsed_period'
  );

  assert.equal(r.status,200);

  const c=r.json.data.customComparison;

  assert.equal(c.mode,'same_elapsed_period');
  assert.equal(c.base.invoicedSales,'0.00');
  assert.equal(c.target.invoicedSales,'80000.00');

  assert.equal(c.salesDifference,'80000.00');
  assert.equal(c.percentageChange,null);
  assert.equal(c.equalDuration,true);
  assert.equal(c.base.partial,true);

  assert.equal(
    Date.parse(c.base.endExclusiveAt)-
      Date.parse(c.base.startAt),
    Date.parse(c.target.endExclusiveAt)-
      Date.parse(c.target.startAt)
  );

  assert.equal(h.calls.length,1);
});

test('Custom comparison is independent of global reporting month',async t=>{
  const h=await harness(t);

  const r=await h.request(
    endpoint+
    '?month=2026-11'+
    comparisonQuery+
    '&comparisonMode=recorded_totals'
  );

  assert.equal(r.status,200);

  const report=r.json.data;

  assert.equal(report.period.month,'2026-11');

  assert.equal(
    report.summary.invoicedSales,'100000.00'
  );

  assert.equal(
    report.summary.yearToDateInvoicedSales,
    '100000.00'
  );

  assert.equal(
    report.customComparison.target.invoicedSales,
    '80000.00'
  );

  assert.equal(
    report.records.items[0].invoiceId,'1'
  );

  assert.equal(
    report.series.at(-1).month,'2026-11'
  );

  assert.equal(h.calls.length,1);
});

test('Custom comparison does not alter other dashboard data',async t=>{
  const h=await harness(t);

  const original=await h.request(
    endpoint+'?month=2026-12'
  );

  const compared=await h.request(
    comparisonEndpoint
  );

  assert.equal(original.status,200);
  assert.equal(compared.status,200);

  const {
    customComparison:a,
    ...originalDashboard
  }=original.json.data;

  const {
    customComparison:b,
    ...comparedDashboard
  }=compared.json.data;

  assert.equal(a,null);
  assert.ok(b);

  assert.deepEqual(
    originalDashboard,
    comparedDashboard
  );

  assert.equal(h.calls.length,2);
});

test('Comparison supports independent historical years',async t=>{
  const h=await harness(t);

  const r=await h.request(
    endpoint+
    '?month=2026-12'+
    '&compareBase=2025-12'+
    '&compareTarget=2026-12'+
    '&comparisonMode=recorded_totals'
  );

  assert.equal(r.status,200);

  const c=r.json.data.customComparison;

  assert.equal(c.base.month,'2025-12');
  assert.equal(c.target.month,'2026-12');
  assert.equal(c.base.invoicedSales,'0.00');
  assert.equal(c.target.invoicedSales,'80000.00');
  assert.equal(c.percentageChange,null);
});

test('Reversed comparison periods preserve signed monetary changes',async t=>{
  const h=await harness(t);

  const r=await h.request(
    endpoint+
    '?month=2026-12'+
    '&compareBase=2026-12'+
    '&compareTarget=2026-11'+
    '&comparisonMode=recorded_totals'
  );

  assert.equal(r.status,200);

  const c=r.json.data.customComparison;

  assert.equal(c.salesDifference,'20000.00');
  assert.equal(c.percentageChange,25);
});

test('Invoice filters do not affect custom comparison',async t=>{
  const h=await harness(t);

  const base=await h.request(
    comparisonEndpoint
  );

  const filtered=await h.request(
    comparisonEndpoint+
    '&clientId=1&search=INV-001'
  );

  assert.equal(base.status,200);
  assert.equal(filtered.status,200);

  assert.equal(
    filtered.json.data.records.total,0
  );

  assert.deepEqual(
    filtered.json.data.customComparison,
    base.json.data.customComparison
  );

  assert.deepEqual(
    filtered.json.data.summary,
    base.json.data.summary
  );
});

test('Malformed comparison queries are rejected before SQL',async t=>{
  const h=await harness(t);

  for (const query of [
    '&compareBase=2026-11',

    '&compareTarget=2026-12',

    '&comparisonMode=recorded_totals',

    '&compareBase=2026-11&compareTarget=2026-12',

    comparisonQuery+'&comparisonMode=invalid',

    comparisonQuery+'&comparisonMode=recorded_totals&comparisonMode=same_elapsed_period',

    comparisonQuery+'&compareBase=2026-10&comparisonMode=recorded_totals',

    '&compareBase=2027-01&compareTarget=2026-12&comparisonMode=recorded_totals',

    '&compareBase=2026-11&compareTarget=2027-01&comparisonMode=recorded_totals',

    '&compareBase=2026-13&compareTarget=2026-12&comparisonMode=recorded_totals',

    '&compareBase=invalid&compareTarget=2026-12&comparisonMode=recorded_totals'
  ]) {
    const r=await h.request(
      endpoint+'?month=2026-12'+query
    );

    assert.equal(r.status,400,query);

    assert.equal(
      r.json.code,'VALIDATION_ERROR'
    );
  }

  assert.equal(h.calls.length,0);
});

test('Custom comparison requires authentication',async t=>{
  const h=await harness(t);

  const r=await h.request(
    comparisonEndpoint,
    'unauthenticated'
  );

  assert.equal(r.status,401);
  assert.equal(h.calls.length,0);
});

for (const role of roles.filter(r=>r!=='owner')) {
  test(
    role+' cannot access custom Revenue comparison',
    async t=>{
      const h=await harness(t);

      const r=await h.request(
        comparisonEndpoint,role
      );

      assert.equal(r.status,403);
      assert.equal(h.calls.length,0);
    }
  );
}

for (const permission of [
  'reports','orders','clients','payments'
]) {
  test(
    'Custom comparison requires '+permission+' read permission',
    async t=>{
      const h=await harness(t,{
        deniedPermission:permission
      });

      const r=await h.request(
        comparisonEndpoint
      );

      assert.equal(r.status,403);
      assert.equal(h.calls.length,0);
    }
  );
}

test('Custom comparison fails closed on invalid financial history',async t=>{
  const h=await harness(t,{
    invalidHistory:true
  });

  const r=await h.request(
    comparisonEndpoint
  );

  assert.equal(r.status,503);

  assert.equal(
    r.json.code,'SERVICE_UNAVAILABLE'
  );

  assert.equal(r.json.data,undefined);
});

test('Custom comparison sanitizes database failures',async t=>{
  const h=await harness(t,{
    sqlFailure:true
  });

  const r=await h.request(
    comparisonEndpoint
  );

  assert.equal(r.status,503);

  assert.equal(
    r.json.code,'SERVICE_UNAVAILABLE'
  );

  assert.doesNotMatch(
    r.body,
    /PRIVATE_SQL|DATABASE_ERROR|SELECT|password/i
  );
});

test('Custom comparison remains read only',async t=>{
  const h=await harness(t);

  for (const method of [
    'POST','PUT','PATCH','DELETE'
  ]) {
    const r=await h.request(
      comparisonEndpoint,'owner',method
    );

    assert.equal(r.status,404);
  }

  assert.equal(h.calls.length,0);
});


// CEO_DAILY_REVENUE_HTTP_TESTS

test('Authenticated Revenue API returns verified daily totals', async t => {
  const h = await harness(t);

  const result = await h.request(
    endpoint + '?month=2026-12'
  );

  assert.equal(result.status, 200);

  const data = result.json.data;

  assert.equal(data.dailySeries.length, 4);

  assert.deepEqual(
    data.dailySeries.map(row => row.invoicedSales),
    ['0.00','80000.00','0.00','0.00']
  );

  assert.equal(data.summary.invoicedSales, '80000.00');
  assert.equal(h.calls.length, 1);

  const filtered = await h.request(
    endpoint + '?month=2026-12&search=nonexistent'
  );

  assert.equal(filtered.status, 200);

  assert.deepEqual(
    filtered.json.data.dailySeries,
    data.dailySeries
  );

  assert.equal(filtered.json.data.records.total, 0);
  assert.equal(h.calls.length, 2);
});
