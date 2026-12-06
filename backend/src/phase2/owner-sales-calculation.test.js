import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildOwnerSalesReport
} from './owner-sales-calculation.js';

const now=new Date(
  '2026-12-04T15:55:00.000Z'
);

function fixture() {

  const inquiries=[
    {
      id:'1',
      clientId:'1',
      clientName:'Synthetic Client',
      createdAt:'2026-11-23T04:00:00Z'
    },
    {
      id:'2',
      clientId:'1',
      clientName:'Synthetic Client',
      createdAt:'2026-11-24T04:00:00Z'
    },
    {
      id:'3',
      clientId:'1',
      clientName:'Synthetic Client',
      createdAt:'2026-12-04T02:00:00Z'
    }
  ];

  const quotations=[
    {
      id:'1',
      inquiryId:'1',
      amount:'100.00',
      status:'sent',
      sentAt:'2026-11-25T04:00:00Z'
    },
    {
      id:'2',
      inquiryId:'1',
      amount:'200.00',
      status:'accepted',
      sentAt:'2026-11-26T04:00:00Z'
    },
    {
      id:'3',
      inquiryId:'3',
      amount:'300.00',
      status:'accepted',
      sentAt:'2026-12-04T03:00:00Z'
    },
    {
      id:'4',
      inquiryId:'2',
      amount:'500.00',
      status:'draft',
      sentAt:null
    }
  ];

  const purchaseOrders=[
    {id:'1',quotationId:'2'},
    {id:'2',quotationId:'2'},
    {id:'3',quotationId:'3'}
  ];

  const events=[];

  function add(
    type,id,action,time,
    details={}
  ) {
    events.push({
      id:String(events.length+1),
      subjectType:type,
      subjectId:id,
      action:type+'.'+action,
      occurredAt:time,
      ...details
    });
  }

  add(
    'quotation','1','sent',
    '2026-11-25T04:00:00Z',
    {inquiryId:'1',amount:'100.00'}
  );

  add(
    'quotation','2','sent',
    '2026-11-26T04:00:00Z',
    {inquiryId:'1',amount:'200.00'}
  );

  add(
    'quotation','2','accepted',
    '2026-11-26T05:00:00Z'
  );

  add(
    'purchase_order','1','received',
    '2026-11-27T04:00:00Z',
    {inquiryId:'1',quotationId:'2'}
  );

  add(
    'purchase_order','1','rejected',
    '2026-11-27T05:00:00Z',
    {inquiryId:'1',quotationId:'2'}
  );

  add(
    'purchase_order','2','received',
    '2026-11-28T04:00:00Z',
    {inquiryId:'1',quotationId:'2'}
  );

  add(
    'purchase_order','2','validated',
    '2026-11-28T05:00:00Z',
    {inquiryId:'1',quotationId:'2'}
  );

  add(
    'quotation','3','sent',
    '2026-12-04T03:00:00Z',
    {inquiryId:'3',amount:'300.00'}
  );

  add(
    'quotation','3','accepted',
    '2026-12-04T04:00:00Z'
  );

  add(
    'purchase_order','3','received',
    '2026-12-04T05:00:00Z',
    {inquiryId:'3',quotationId:'3'}
  );

  add(
    'purchase_order','3','validated',
    '2026-12-04T06:00:00Z',
    {inquiryId:'3',quotationId:'3'}
  );

  return {
    month:'2026-12',
    months:6,
    now,
    inquiries,
    quotations,
    purchaseOrders,
    events
  };
}

test('December activity reconciles',()=>{
  const r=buildOwnerSalesReport(fixture());

  assert.deepEqual(r.summary,{
    inquiries:1,
    quotationsSent:1,
    purchaseOrdersReceived:1,
    confirmedOrders:1,
    purchaseOrdersRejected:0,
    confirmedOrderValue:'300.00'
  });
});

test('November activity counts revisions and resubmissions',()=>{
  const r=buildOwnerSalesReport({
    ...fixture(),month:'2026-11'
  });

  assert.equal(r.summary.inquiries,2);
  assert.equal(r.summary.quotationsSent,2);
  assert.equal(r.summary.purchaseOrdersReceived,2);
  assert.equal(r.summary.purchaseOrdersRejected,1);
  assert.equal(r.summary.confirmedOrders,1);
  assert.equal(r.summary.confirmedOrderValue,'200.00');
});

test('Pipeline counts unique inquiries',()=>{
  const r=buildOwnerSalesReport({
    ...fixture(),month:'2026-11'
  });

  assert.deepEqual(r.pipeline,{
    basis:'inquiry_creation_cohort',
    inquiries:2,
    quoted:1,
    poReceived:1,
    confirmed:1,
    inquiryToQuotation:50,
    quotationToPO:100,
    overallConversion:50
  });
});

test('Draft quotations do not count as sent',()=>{
  const r=buildOwnerSalesReport({
    ...fixture(),month:'2026-11'
  });

  assert.equal(r.summary.quotationsSent,2);
});

test('Inquiry creation works without submission audit event',()=>{
  const r=buildOwnerSalesReport(fixture());

  assert.equal(r.summary.inquiries,1);
});

test('Historical cohort excludes subsequent milestones',()=>{
  const f=fixture();

  const row=f.events.find(e=>
    e.subjectId==='2' &&
    e.action==='purchase_order.validated'
  );

  row.occurredAt='2026-12-02T04:00:00Z';

  const november=buildOwnerSalesReport({
    ...f,month:'2026-11'
  });

  const december=buildOwnerSalesReport(f);

  assert.equal(november.pipeline.confirmed,0);
  assert.equal(november.summary.confirmedOrders,0);

  assert.equal(december.summary.confirmedOrders,2);
  assert.equal(december.pipeline.confirmed,1);
  assert.equal(december.summary.confirmedOrderValue,'500.00');
});

test('Philippine midnight determines the inquiry month',()=>{
  const f=fixture();

  f.inquiries.push({
    id:'4',
    clientId:'1',
    clientName:'Synthetic Client',
    createdAt:'2026-11-30T16:00:00Z'
  });

  assert.equal(
    buildOwnerSalesReport(f).summary.inquiries,2
  );
});

test('Trend totals reconcile with selected month',()=>{
  const r=buildOwnerSalesReport(fixture());

  assert.equal(r.series.length,6);

  for (const key of Object.keys(r.summary)) {
    assert.equal(
      r.series.at(-1)[key],
      r.summary[key]
    );
  }
});

test('Three and twelve month ranges are supported',()=>{
  for (const months of [3,12]) {
    assert.equal(
      buildOwnerSalesReport({
        ...fixture(),months
      }).series.length,
      months
    );
  }
});

test('Empty month returns zero activity and undefined conversions',()=>{
  const r=buildOwnerSalesReport({
    ...fixture(),month:'2026-10'
  });

  assert.equal(r.summary.inquiries,0);
  assert.equal(r.summary.confirmedOrderValue,'0.00');
  assert.equal(r.pipeline.overallConversion,null);
  assert.equal(r.pipeline.quotationToPO,null);
});

test('Duplicate lifecycle evidence is rejected',()=>{
  const f=fixture();

  f.events.push({
    ...f.events[0],
    id:'100'
  });

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /Duplicate sales lifecycle/
  );
});

test('Altered quotation amount is rejected',()=>{
  const f=fixture();

  f.quotations[1].amount='999.00';

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /Unverified quotation amount/
  );
});

test('Orphan purchase order is rejected',()=>{
  const f=fixture();

  f.purchaseOrders[0].quotationId='999';

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /accepted quotation evidence/
  );
});

test('Missing PO receipt evidence is rejected',()=>{
  const f=fixture();

  f.events=f.events.filter(e=>
    !(
      e.subjectId==='3' &&
      e.action==='purchase_order.received'
    )
  );

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /Missing PO receipt/
  );
});

test('Future events are rejected',()=>{
  const f=fixture();

  f.events.at(-1).occurredAt=
    '2026-12-05T12:00:00Z';

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /Future sales event/
  );
});

test('Conflicting PO decisions are rejected',()=>{
  const f=fixture();

  f.events.push({
    ...f.events.at(-1),
    id:'100',
    action:'purchase_order.rejected'
  });

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /Conflicting PO decisions/
  );
});

test('Draft amount evidence supports subsequent sending',()=>{
  const f=fixture();

  delete f.events[0].amount;

  f.events.push({
    id:'100',
    subjectType:'quotation',
    subjectId:'1',
    action:'quotation.drafted',
    inquiryId:'1',
    amount:'100.00',
    occurredAt:'2026-11-24T05:00:00Z'
  });

  assert.equal(
    buildOwnerSalesReport({
      ...f,month:'2026-11'
    }).summary.quotationsSent,
    2
  );
});

test('Duplicate validated POs cannot inflate order value',()=>{
  const f=fixture();

  const rejected=f.events.find(e=>
    e.action==='purchase_order.rejected'
  );

  rejected.action='purchase_order.validated';

  assert.throws(
    ()=>buildOwnerSalesReport(f),
    /Multiple validated POs/
  );
});
