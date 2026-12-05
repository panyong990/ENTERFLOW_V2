import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildOwnerSalesReport
} from './owner-sales-calculation.js';

import {
  validateSalesRecordsQuery,
  presentOwnerSalesRecords
} from './owner-sales-records.js';

const now=new Date('2026-12-05T03:00:00Z');

function fixture() {

  const inquiries=[
    {
      id:'1',
      clientId:'1',
      clientName:'Alpha Industries',
      status:'po',
      createdAt:'2026-11-28T01:00:00Z'
    },
    {
      id:'2',
      clientId:'2',
      clientName:'Beta Manufacturing',
      status:'po',
      createdAt:'2026-12-02T01:00:00Z'
    }
  ];

  const quotations=[
    {
      id:'10',
      inquiryId:'1',
      revisionNumber:1,
      storedReference:'LEGACY-Q10',
      amount:'100.25',
      status:'accepted',
      sentAt:'2026-11-28T02:00:00Z'
    },
    {
      id:'20',
      inquiryId:'2',
      revisionNumber:1,
      storedReference:'LEGACY-Q20',
      amount:'200.75',
      status:'accepted',
      sentAt:'2026-12-02T02:00:00Z'
    }
  ];

  const purchaseOrders=[
    {
      id:'1',
      quotationId:'10',
      status:'validated'
    },
    {
      id:'2',
      quotationId:'20',
      status:'validated'
    }
  ];

  const events=[];

  function event(
    subjectType,subjectId,
    action,occurredAt,details={}
  ) {
    events.push({
      id:String(events.length+1),
      subjectType,
      subjectId,
      action:subjectType+'.'+action,
      occurredAt,
      ...details
    });
  }

  for (const q of quotations) {

    event(
      'quotation',q.id,'sent',q.sentAt,
      {
        inquiryId:q.inquiryId,
        amount:q.amount
      }
    );

    event(
      'quotation',q.id,'accepted',
      q.sentAt.replace('02:00','03:00')
    );
  }

  event(
    'purchase_order','1','received',
    '2026-11-29T01:00:00Z',
    {inquiryId:'1',quotationId:'10'}
  );

  event(
    'purchase_order','1','validated',
    '2026-12-01T01:00:00Z',
    {inquiryId:'1',quotationId:'10'}
  );

  event(
    'purchase_order','2','received',
    '2026-12-02T04:00:00Z',
    {inquiryId:'2',quotationId:'20'}
  );

  event(
    'purchase_order','2','validated',
    '2026-12-02T05:00:00Z',
    {inquiryId:'2',quotationId:'20'}
  );

  return {
    month:'2026-12',
    now,
    months:6,
    inquiries,
    quotations,
    purchaseOrders,
    events
  };
}

function report(extra={}) {
  return buildOwnerSalesReport({
    ...fixture(),
    includeRecords:true,
    ...extra
  });
}

function aliases() {

  return new Map([
    ['10',{
      reference:'LEGACY-Q10',
      displayReference:'QT-010',
      revisionDisplayReference:'QT-010-R01'
    }],
    ['20',{
      reference:'LEGACY-Q20',
      displayReference:'QT-020',
      revisionDisplayReference:'QT-020-R01'
    }]
  ]);
}

function present(section,extra={}) {

  return presentOwnerSalesRecords(
    report(),
    validateSalesRecordsQuery({
      section,...extra
    }),
    aliases()
  );
}

test('Existing report contract is unchanged by default',()=>{
  const original=buildOwnerSalesReport(fixture());

  const {
    recordCollections,
    ...extended
  }=report();

  assert.deepEqual(extended,original);

  assert.equal(
    Object.hasOwn(original,'recordCollections'),
    false
  );
});

test('Inquiry records match inquiry KPI',()=>{
  const r=report();

  assert.equal(
    r.recordCollections.inquiries.length,
    r.summary.inquiries
  );

  assert.equal(r.summary.inquiries,1);
});

test('Quotation records match sent quotation KPI',()=>{
  const r=report();

  assert.equal(
    r.recordCollections.quotations.length,
    r.summary.quotationsSent
  );

  assert.equal(r.summary.quotationsSent,1);
});

test('Earlier PO receipt is included when validated this month',()=>{
  const r=report();

  assert.equal(
    r.recordCollections.purchaseOrders.length,2
  );

  const older=r.recordCollections
    .purchaseOrders.find(row=>row.id==='1');

  assert.equal(older.receivedInPeriod,false);
  assert.equal(older.validatedInPeriod,true);
});

test('Validated record amounts reconcile with confirmed value',()=>{
  const r=report();

  const confirmed=r.recordCollections
    .purchaseOrders.filter(row=>
      row.validatedInPeriod
    );

  assert.equal(
    confirmed.length,
    r.summary.confirmedOrders
  );

  const cents=confirmed.reduce(
    (sum,row)=>sum+BigInt(
      row.amount.replace('.','')
    ),0n
  );

  assert.equal(
    cents,
    BigInt(
      r.summary.confirmedOrderValue.replace('.','')
    )
  );
});

test('Historical receipt does not count later validation',()=>{
  const r=report({month:'2026-11'});

  assert.equal(r.summary.confirmedOrders,0);
  assert.equal(
    r.recordCollections.purchaseOrders.length,1
  );

  assert.equal(
    r.recordCollections.purchaseOrders[0]
      .validatedInPeriod,
    false
  );
});

test('Official inquiry display reference is used',()=>{
  const r=present('inquiries');

  assert.equal(
    r.records.items[0].inquiryReference,
    'INQ-002'
  );
});

test('Official quotation revision alias is used',()=>{
  const r=present('quotations');

  assert.equal(
    r.records.items[0].quotationReference,
    'QT-020-R01'
  );
});

test('Unmatched alias falls back to stored reference',()=>{
  const r=presentOwnerSalesRecords(
    report(),
    validateSalesRecordsQuery({
      section:'quotations'
    }),
    new Map()
  );

  assert.equal(
    r.records.items[0].quotationReference,
    'LEGACY-Q20'
  );
});

test('Purchase order submission reference is preserved',()=>{
  const r=present('purchaseOrders');

  assert.equal(
    r.records.items[0].purchaseOrderReference,
    'PO-002'
  );

  assert.equal(
    r.records.items[0].quotationReference,
    'QT-020-R01'
  );
});

test('Client search is trimmed and case insensitive',()=>{
  const r=present('purchaseOrders',{
    search:' ALPHA '
  });

  assert.equal(r.records.total,1);
  assert.equal(r.records.items[0].id,'1');
  assert.equal(r.records.search,'ALPHA');
});

test('Quotation base and revision aliases are searchable',()=>{
  for (const search of [
    'QT-010',
    'QT-010-R01'
  ]) {

    const r=present('purchaseOrders',{search});

    assert.equal(r.records.total,1);
    assert.equal(r.records.items[0].id,'1');
  }
});

test('Search leaves summary pipeline and chart unchanged',()=>{
  const a=present('purchaseOrders');

  const b=present('purchaseOrders',{
    search:'Alpha'
  });

  assert.deepEqual(a.summary,b.summary);
  assert.deepEqual(a.pipeline,b.pipeline);
  assert.deepEqual(a.series,b.series);
});

test('Pagination follows deterministic newest-first ordering',()=>{
  const first=present('purchaseOrders',{
    page:'1',pageSize:'1'
  });

  const second=present('purchaseOrders',{
    page:'2',pageSize:'1'
  });

  assert.equal(first.records.total,2);
  assert.equal(second.records.total,2);
  assert.equal(first.records.items[0].id,'2');
  assert.equal(second.records.items[0].id,'1');
});

test('Search occurs before pagination',()=>{
  const r=present('purchaseOrders',{
    search:'Alpha',
    page:'1',
    pageSize:'1'
  });

  assert.equal(r.records.total,1);
  assert.equal(r.records.unfilteredTotal,2);
  assert.equal(r.records.items[0].id,'1');
});

test('Unknown search returns an empty successful page',()=>{
  const r=present('purchaseOrders',{
    search:'nonexistent'
  });

  assert.equal(r.records.total,0);
  assert.deepEqual(r.records.items,[]);
});

test('Out of range page returns no records',()=>{
  const r=present('purchaseOrders',{
    page:'99'
  });

  assert.equal(r.records.total,2);
  assert.deepEqual(r.records.items,[]);
});

test('Invalid filters are rejected',()=>{

  for (const query of [
    null,
    [],
    {section:'unknown'},
    {section:null},
    {page:'0'},
    {page:'1.5'},
    {page:1},
    {pageSize:'101'},
    {search:''},
    {search:null},
    {search:['Alpha']},
    {search:'x'.repeat(101)},
    {unexpected:'value'}
  ]) {

    assert.equal(
      validateSalesRecordsQuery(query),
      null
    );
  }
});

test('Internal record collections are not exposed',()=>{
  const r=present('purchaseOrders');

  assert.equal(
    Object.hasOwn(r,'recordCollections'),
    false
  );

  assert.equal(
    Object.hasOwn(
      r.records.items[0],
      'storedQuotationReference'
    ),
    false
  );
});


// CEO_DAILY_SALES_TESTS

test('Daily Sales activity reconciles with monthly totals', () => {
  const result = report();

  assert.equal(result.dailySeries.length, 5);

  assert.deepEqual(
    result.dailySeries.map(row => row.date),
    [
      '2026-12-01',
      '2026-12-02',
      '2026-12-03',
      '2026-12-04',
      '2026-12-05'
    ]
  );

  assert.equal(
    result.dailySeries[0].confirmedOrders, 1
  );

  assert.equal(
    result.dailySeries[0].purchaseOrdersReceived, 0
  );

  const second = result.dailySeries[1];

  assert.equal(second.inquiries, 1);
  assert.equal(second.quotationsSent, 1);
  assert.equal(second.purchaseOrdersReceived, 1);
  assert.equal(second.confirmedOrders, 1);
  assert.equal(second.confirmedOrderValue, '200.75');

  assert.equal(result.dailySeries.at(-1).partial, true);

  for (const key of [
    'inquiries',
    'quotationsSent',
    'purchaseOrdersReceived',
    'confirmedOrders',
    'purchaseOrdersRejected'
  ]) {
    assert.equal(
      result.dailySeries.reduce(
        (sum, row) => sum + row[key], 0
      ),
      result.summary[key]
    );
  }
});

test('Historical daily activity excludes later events', () => {
  const result = report({month:'2026-11'});

  assert.equal(result.dailySeries.length, 30);

  assert.equal(result.dailySeries[27].inquiries, 1);
  assert.equal(result.dailySeries[27].quotationsSent, 1);
  assert.equal(result.dailySeries[28].purchaseOrdersReceived, 1);

  assert.ok(result.dailySeries.every(row =>
    row.confirmedOrders === 0 && !row.partial
  ));
});

test('Daily Sales follows Philippine midnight', () => {
  const input = fixture();

  input.inquiries[1].createdAt =
    '2026-11-30T16:00:00Z';

  const result = buildOwnerSalesReport(input);

  assert.equal(result.dailySeries[0].inquiries, 1);
  assert.equal(result.dailySeries[1].inquiries, 0);
});

test('Empty daily activity supports different month lengths', () => {
  for (const [month, days] of [
    ['2024-02',29],
    ['2025-02',28],
    ['2026-04',30],
    ['2026-01',31]
  ]) {
    const result = buildOwnerSalesReport({
      ...fixture(),
      month,
      inquiries:[],
      quotations:[],
      purchaseOrders:[],
      events:[]
    });

    assert.equal(result.dailySeries.length, days);

    assert.ok(result.dailySeries.every(row =>
      row.inquiries === 0 &&
      row.quotationsSent === 0 &&
      row.purchaseOrdersReceived === 0 &&
      row.confirmedOrders === 0 &&
      row.confirmedOrderValue === '0.00'
    ));
  }
});

test('Sales Records filters preserve daily chart activity', () => {
  const baseline = present('purchaseOrders');

  const filtered = present('purchaseOrders', {
    search:'Alpha',
    pageSize:'1'
  });

  assert.ok(Array.isArray(baseline.dailySeries));

  assert.deepEqual(
    baseline.dailySeries,
    filtered.dailySeries
  );
});
