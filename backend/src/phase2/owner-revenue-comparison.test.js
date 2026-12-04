import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateOwnerRevenueQuery,
  buildOwnerRevenueReport
} from './owner-analytics-revenue.js';

const now=new Date(
  '2026-12-04T12:48:40.565Z'
);

function invoice(
  id,issuedAt,amount
) {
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
  invoice(
    1,
    '2026-11-02T02:00:00.000Z',
    '100000.00'
  ),
  invoice(
    2,
    '2026-11-28T02:00:00.000Z',
    '289693.36'
  ),
  invoice(
    3,
    '2026-12-04T06:29:23.131Z',
    '424603.04'
  ),
  invoice(
    4,
    '2026-12-04T07:53:59.331Z',
    '3075136.96'
  )
];

function build(overrides={}) {
  const query=validateOwnerRevenueQuery({
    month:'2026-12',
    months:'6',
    compareBase:'2026-11',
    compareTarget:'2026-12',
    comparisonMode:'recorded_totals',
    ...overrides
  },now);

  assert.ok(query);

  return buildOwnerRevenueReport({
    query,
    now,
    invoices,
    payments:[]
  });
}

test(
  'Recorded totals compare complete available sales',
  ()=>{
    const r=build().customComparison;

    assert.equal(
      r.base.invoicedSales,'389693.36'
    );

    assert.equal(
      r.target.invoicedSales,'3499740.00'
    );

    assert.equal(
      r.salesDifference,'3110046.64'
    );

    assert.equal(r.percentageChange,798.1);
    assert.equal(r.equalDuration,false);
    assert.equal(r.target.partial,true);
  }
);

test(
  'Same elapsed comparison excludes later invoices',
  ()=>{
    const r=build({
      comparisonMode:'same_elapsed_period'
    }).customComparison;

    assert.equal(
      r.base.invoicedSales,'100000.00'
    );

    assert.equal(
      r.target.invoicedSales,'3499740.00'
    );

    assert.equal(r.equalDuration,true);
    assert.equal(r.base.partial,true);

    assert.equal(
      Date.parse(r.base.endExclusiveAt)-
        Date.parse(r.base.startAt),
      Date.parse(r.target.endExclusiveAt)-
        Date.parse(r.target.startAt)
    );
  }
);

test(
  'Comparison can include months after dashboard month',
  ()=>{
    const report=build({
      month:'2026-11'
    });

    assert.equal(
      report.summary.invoicedSales,
      '389693.36'
    );

    assert.equal(
      report.customComparison.target.invoicedSales,
      '3499740.00'
    );

    assert.equal(
      report.summary.invoiceCount,2
    );

    assert.equal(
      report.records.total,2
    );
  }
);

test(
  'Comparison changes do not alter dashboard data',
  ()=>{
    const first=build();
    const second=build({
      compareBase:'2026-10',
      compareTarget:'2026-11'
    });

    const {
      customComparison:a,...dashboardA
    }=first;

    const {
      customComparison:b,...dashboardB
    }=second;

    assert.deepEqual(
      dashboardA,dashboardB
    );

    assert.notDeepEqual(a,b);
  }
);

test(
  'Reversing periods returns negative difference',
  ()=>{
    const r=build({
      compareBase:'2026-12',
      compareTarget:'2026-11'
    }).customComparison;

    assert.equal(
      r.salesDifference,'-3110046.64'
    );

    assert.equal(r.percentageChange,-88.9);
  }
);

test(
  'Zero base sales returns null percentage change',
  ()=>{
    const r=build({
      compareBase:'2026-10'
    }).customComparison;

    assert.equal(
      r.base.invoicedSales,'0.00'
    );

    assert.equal(
      r.percentageChange,null
    );
  }
);

test(
  'Same nonzero month has zero change',
  ()=>{
    const r=build({
      compareBase:'2026-12',
      compareTarget:'2026-12'
    }).customComparison;

    assert.equal(
      r.salesDifference,'0.00'
    );

    assert.equal(r.percentageChange,0);
  }
);

test(
  'Comparison supports different calendar years',
  ()=>{
    const r=build({
      compareBase:'2025-12',
      compareTarget:'2026-12'
    }).customComparison;

    assert.equal(r.base.month,'2025-12');
    assert.equal(r.target.month,'2026-12');
    assert.equal(r.base.invoicedSales,'0.00');
  }
);

test(
  'Future and malformed comparison periods rejected',
  ()=>{
    for (const value of [
      '2027-01',
      '2026-13',
      '2026-00',
      'invalid',
      ['2026-11'],
      null
    ]) {
      assert.equal(
        validateOwnerRevenueQuery({
          month:'2026-12',
          compareBase:value,
          compareTarget:'2026-12',
          comparisonMode:'recorded_totals'
        },now),
        null
      );
    }
  }
);

test(
  'Incomplete comparison parameters rejected',
  ()=>{
    for (const query of [
      {compareBase:'2026-11'},
      {compareTarget:'2026-12'},
      {comparisonMode:'recorded_totals'},
      {
        compareBase:'2026-11',
        compareTarget:'2026-12',
        comparisonMode:'invalid'
      }
    ]) {
      assert.equal(
        validateOwnerRevenueQuery(query,now),
        null
      );
    }
  }
);

test(
  'Existing Revenue requests remain valid',
  ()=>{
    const query=validateOwnerRevenueQuery({
      month:'2026-12',
      months:'6'
    },now);

    assert.ok(query);

    const report=buildOwnerRevenueReport({
      query,now,invoices,payments:[]
    });

    assert.equal(
      report.customComparison,null
    );

    assert.ok(report.comparison);
  }
);

test(
  'Invoice filters do not change comparison totals',
  ()=>{
    const first=build();

    const filtered=build({
      search:'INV-003'
    });

    assert.deepEqual(
      first.customComparison,
      filtered.customComparison
    );

    assert.equal(filtered.records.total,1);
  }
);
