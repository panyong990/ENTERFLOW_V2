import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateOwnerRevenueQuery,
  buildOwnerRevenueReport,
  createOwnerRevenueService
} from './owner-analytics-revenue.js';

const now=new Date('2026-12-04T12:00:00Z');

const invoices=[
  {
    id:'1',
    poId:'1',
    clientId:'1',
    clientName:'Alpha Industries',
    amount:'100.00',
    status:'paid',
    issuedAt:'2026-11-01T02:00:00Z'
  },
  {
    id:'2',
    poId:'2',
    clientId:'2',
    clientName:'Beta Manufacturing',
    amount:'300.00',
    status:'issued',
    issuedAt:'2026-11-29T02:00:00Z'
  },
  {
    id:'3',
    poId:'3',
    clientId:'1',
    clientName:'Alpha Industries',
    amount:'500.00',
    status:'partially_paid',
    issuedAt:'2026-11-30T16:00:00Z'
  },
  {
    id:'4',
    poId:'4',
    clientId:'2',
    clientName:'Beta Manufacturing',
    amount:'200.00',
    status:'issued',
    issuedAt:'2026-12-04T02:00:00Z'
  }
];

const payments=[
  {
    id:'1',
    invoiceId:'1',
    status:'approved',
    amount:'100.00',
    approvedAt:'2026-12-02T02:00:00Z'
  },
  {
    id:'2',
    invoiceId:'3',
    status:'approved',
    amount:'100.00',
    approvedAt:'2026-12-03T02:00:00Z'
  }
];

function report(filters={},source={}) {
  const query=validateOwnerRevenueQuery({
    month:'2026-12',
    ...filters
  },now);

  assert.ok(query);

  return buildOwnerRevenueReport({
    query,
    now,
    invoices,
    payments,
    ...source
  });
}

test('Monthly and YTD invoiced sales reconcile',()=>{
  const result=report();

  assert.equal(result.summary.invoicedSales,'700.00');
  assert.equal(result.summary.yearToDateInvoicedSales,'1100.00');
  assert.equal(result.summary.invoiceCount,2);
  assert.equal(result.summary.averageInvoiceValue,'350.00');
  assert.equal(result.summary.approvedCollections,'200.00');
});

test('Philippine midnight assigns invoice to December',()=>{
  const result=report();

  assert.equal(result.records.total,2);

  assert.ok(result.records.items.some(row=>
    row.invoiceId==='3' &&
    row.issuedDatePHT==='2026-12-01'
  ));
});

test('Historical month excludes subsequent invoices and payments',()=>{
  const result=report({month:'2026-11'});

  assert.equal(result.summary.invoicedSales,'400.00');
  assert.equal(result.summary.yearToDateInvoicedSales,'400.00');
  assert.equal(result.summary.approvedCollections,'0.00');
  assert.equal(result.summary.invoiceCount,2);

  const invoice=result.records.items.find(row=>
    row.invoiceId==='1'
  );

  assert.equal(invoice.paymentStatus,'unpaid');
});

test('Current-month growth uses comparable elapsed time',()=>{
  const result=report();

  assert.equal(
    result.comparison.basis,
    'equivalent_elapsed_period'
  );

  assert.equal(
    result.comparison.previous.invoicedSales,
    '100.00'
  );

  assert.equal(
    result.comparison.invoicedSalesGrowth,
    600
  );

  assert.equal(
    result.comparison.collectionsGrowth,
    null
  );
});

test('Historical comparisons use complete calendar months',()=>{
  const result=report({month:'2026-11'});

  assert.equal(
    result.comparison.basis,
    'full_calendar_month'
  );

  assert.equal(
    result.comparison.previous.invoicedSales,
    '0.00'
  );

  assert.equal(
    result.comparison.invoicedSalesGrowth,
    null
  );
});

test('Client contributions use monthly invoices only',()=>{
  const result=report();

  assert.equal(result.clientContribution.length,2);
  assert.equal(result.clientContribution[0].clientId,'1');
  assert.equal(result.clientContribution[0].invoicedSales,'500.00');
  assert.equal(result.clientContribution[0].contributionPercentage,71.4);
  assert.equal(result.clientContribution[1].contributionPercentage,28.6);
});

test('Search and pagination preserve company-wide metrics',()=>{
  const result=report({
    search:'alpha',
    pageSize:'1'
  });

  assert.equal(result.records.total,1);
  assert.equal(result.records.items[0].invoiceId,'3');
  assert.equal(result.summary.invoicedSales,'700.00');
  assert.equal(result.clientContribution.length,2);

  const second=report({page:'2',pageSize:'1'});

  assert.equal(second.records.total,2);
  assert.equal(second.records.items[0].invoiceId,'3');
});

test('Historical trend ranges are valid and reconcile',()=>{
  for (const months of ['3','6','12']) {
    const result=report({months});

    assert.equal(result.series.length,Number(months));
    assert.equal(result.series.at(-1).month,'2026-12');
    assert.equal(result.series.at(-1).invoicedSales,'700.00');
    assert.equal(result.series.at(-2).invoicedSales,'400.00');
  }
});

test('Empty period returns valid zeros and undefined averages',()=>{
  const result=report({month:'2026-10'});

  assert.equal(result.summary.invoicedSales,'0.00');
  assert.equal(result.summary.averageInvoiceValue,null);
  assert.equal(result.comparison.invoicedSalesGrowth,null);
  assert.equal(result.records.total,0);
  assert.deepEqual(result.clientContribution,[]);
});

test('Unsupported financial history is rejected',()=>{
  assert.throws(()=>report({},{
    invoices:[
      ...invoices,
      {...invoices[0]}
    ]
  }),/Duplicate invoice/);
});

test('Invalid queries never access the database',async()=>{
  const service=createOwnerRevenueService({
    db:{
      getConnection() {
        throw new Error('Unexpected database access');
      }
    },
    clock:()=>now
  });

  for (const query of [
    {months:'5'},
    {months:['6']},
    {month:'2027-01'},
    {page:'0'},
    {search:'   '},
    {section:'payments'},
    {unknown:'value'}
  ]) {
    assert.deepEqual(await service.report(query),{
      success:false,
      code:'VALIDATION_ERROR'
    });
  }
});


// CEO_DAILY_REVENUE_TESTS

test('Daily Revenue reconciles with the monthly KPI', () => {
  const result = report();

  assert.deepEqual(
    result.dailySeries.map(row => row.date),
    [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04'
    ]
  );

  assert.deepEqual(
    result.dailySeries.map(row => row.invoicedSales),
    ['500.00', '0.00', '0.00', '200.00']
  );

  assert.deepEqual(
    result.dailySeries.map(row => row.invoiceCount),
    [1, 0, 0, 1]
  );

  assert.equal(result.summary.invoicedSales, '700.00');
  assert.equal(result.dailySeries.at(-1).partial, true);
});

test('Historical months contain every calendar day', () => {
  const result = report({month:'2026-11'});

  assert.equal(result.dailySeries.length, 30);

  assert.equal(
    result.dailySeries[0].invoicedSales,
    '100.00'
  );

  assert.equal(
    result.dailySeries[28].invoicedSales,
    '300.00'
  );

  // Philippine midnight belongs to December.
  assert.equal(
    result.dailySeries[29].invoicedSales,
    '0.00'
  );

  assert.ok(
    result.dailySeries.every(row => !row.partial)
  );

  assert.equal(result.summary.invoicedSales, '400.00');
});

test('Empty months and leap years have valid daily buckets', () => {
  for (const [month, days] of [
    ['2024-02',29],
    ['2025-02',28],
    ['2026-04',30],
    ['2026-01',31]
  ]) {
    const result = report({month}, {
      invoices:[],
      payments:[]
    });

    assert.equal(result.dailySeries.length, days);

    assert.ok(result.dailySeries.every(row =>
      row.invoicedSales === '0.00' &&
      row.invoiceCount === 0
    ));
  }
});

test('Record filters do not change daily company totals', () => {
  const baseline = report();

  const filtered = report({
    search:'alpha',
    pageSize:'1'
  });

  assert.deepEqual(
    filtered.dailySeries,
    baseline.dailySeries
  );
});

test('Daily aggregation preserves exact centavo amounts', () => {
  const result = report({}, {
    invoices:[
      ...invoices,
      {
        ...invoices[3],
        id:'5',
        poId:'5',
        amount:'0.01'
      },
      {
        ...invoices[3],
        id:'6',
        poId:'6',
        amount:'0.02'
      }
    ]
  });

  assert.equal(
    result.dailySeries.at(-1).invoicedSales,
    '200.03'
  );

  assert.equal(
    result.dailySeries.at(-1).invoiceCount,
    3
  );

  assert.equal(
    result.summary.invoicedSales,
    '700.03'
  );
});
