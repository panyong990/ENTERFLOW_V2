import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateOwnerRevenueQuery,
  buildOwnerRevenueReport
} from './owner-analytics-revenue.js';

const now=new Date(
  '2026-12-04T14:28:00.000Z'
);

const dayMs=86400000;

function validate(overrides={},clock=now) {
  return validateOwnerRevenueQuery({
    month:'2026-12',
    compareBase:'2026-11',
    compareTarget:'2026-12',
    comparisonMode:'same_elapsed_period',
    ...overrides
  },clock);
}

function build(
  overrides={},
  invoices=[],
  clock=now
) {
  const query=validate(overrides,clock);

  assert.ok(query);

  return buildOwnerRevenueReport({
    query,
    now:clock,
    invoices,
    payments:[]
  });
}

function invoice(id,issuedAt,amount) {
  return {
    id:String(id),
    poId:String(id),
    clientId:'1',
    clientName:'Synthetic Client',
    status:'issued',
    issuedAt,
    amount,
    dueOn:null,
    cycleStartedOn:null,
    cycleStartedAt:null
  };
}

const invoices=[
  invoice(1,'2026-11-02T02:00:00Z','100.00'),
  invoice(2,'2026-11-04T02:00:00Z','200.00'),
  invoice(3,'2026-11-20T02:00:00Z','300.00'),
  invoice(4,'2026-12-02T02:00:00Z','400.00'),
  invoice(5,'2026-12-04T02:00:00Z','500.00')
];

const calendarCases=[
  ['2026-01','2026-03',31],
  ['2026-01','2026-04',30],
  ['2026-02','2026-03',28],
  ['2024-02','2024-03',29],
  ['2025-02','2024-02',28],
  ['2026-04','2026-11',30],
  ['2026-11','2026-12',4],
  ['2026-12','2026-11',4]
];

for (
  const [base,target,maximum]
  of calendarCases
) {
  test(
    base+' versus '+target+
    ' allows a maximum of '+maximum+' days',
    ()=>{
      const periods={
        compareBase:base,
        compareTarget:target
      };

      const automatic=
        build(periods).customComparison;

      assert.equal(
        automatic.maxCutoffDay,
        maximum
      );

      assert.equal(
        automatic.cutoffType,
        'automatic'
      );

      const custom=build({
        ...periods,
        cutoffDay:String(maximum)
      }).customComparison;

      assert.equal(
        custom.cutoffDay,
        maximum
      );

      assert.equal(
        custom.maxCutoffDay,
        maximum
      );

      assert.equal(
        custom.equalDuration,
        true
      );

      assert.equal(
        validate({
          ...periods,
          cutoffDay:String(maximum+1)
        }),
        null
      );
    }
  );
}

test('Editable cutoff changes the included invoices',()=>{
  const comparison=build({
    cutoffDay:'2'
  },invoices).customComparison;

  assert.equal(comparison.cutoffType,'custom');
  assert.equal(comparison.cutoffDay,2);
  assert.equal(comparison.base.invoicedSales,'100.00');
  assert.equal(comparison.target.invoicedSales,'400.00');
  assert.equal(comparison.salesDifference,'300.00');
  assert.equal(comparison.percentageChange,300);

  assert.equal(
    Date.parse(comparison.base.endExclusiveAt)-
      Date.parse(comparison.base.startAt),
    2*dayMs
  );
});

test('Current cutoff never includes future hours',()=>{
  const comparison=build({
    cutoffDay:'4'
  },invoices).customComparison;

  assert.equal(
    Date.parse(comparison.target.endExclusiveAt),
    now.getTime()+1
  );

  assert.equal(
    Date.parse(comparison.target.endExclusiveAt)-
      Date.parse(comparison.target.startAt),
    Date.parse(comparison.base.endExclusiveAt)-
      Date.parse(comparison.base.startAt)
  );
});

test('Philippine midnight advances the maximum cutoff',()=>{
  const before=new Date(
    '2026-12-04T15:59:59.998Z'
  );

  const after=new Date(
    '2026-12-04T16:00:00.000Z'
  );

  assert.equal(
    build({},[],before)
      .customComparison.maxCutoffDay,
    4
  );

  assert.equal(
    build({},[],after)
      .customComparison.maxCutoffDay,
    5
  );

  assert.equal(
    validate({cutoffDay:'5'},before),
    null
  );

  assert.ok(
    validate({cutoffDay:'5'},after)
  );
});

test('Invalid cutoff values are rejected',()=>{
  for (const value of [
    '0','32','-1','1.5',
    '02','abc','',null,2,['2']
  ]) {
    assert.equal(
      validate({cutoffDay:value}),
      null
    );
  }
});

test('Total Sales does not accept an editable cutoff',()=>{
  assert.equal(
    validate({
      comparisonMode:'recorded_totals',
      cutoffDay:'2'
    }),
    null
  );
});

test('Total Sales still returns complete recorded totals',()=>{
  const comparison=build({
    comparisonMode:'recorded_totals'
  },invoices).customComparison;

  assert.equal(
    comparison.base.invoicedSales,
    '600.00'
  );

  assert.equal(
    comparison.target.invoicedSales,
    '900.00'
  );
});

test('Custom cutoff does not alter global dashboard data',()=>{
  const automatic=build({},invoices);

  const custom=build({
    cutoffDay:'2'
  },invoices);

  const {
    customComparison:a,...dashboardA
  }=automatic;

  const {
    customComparison:b,...dashboardB
  }=custom;

  assert.deepEqual(dashboardA,dashboardB);
  assert.notDeepEqual(a,b);
});
