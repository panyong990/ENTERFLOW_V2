import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createOwnerSalesService,
  validateOwnerSalesRecordsQuery
} from './owner-analytics-sales.js';

const now=new Date('2026-12-05T03:00:00Z');

function fixture() {

  return [
    {
      kind:'inquiry',
      payload:{
        id:'1',
        clientId:'1',
        clientName:'Alpha Industries',
        status:'po',
        createdAt:'2026-12-02 01:00:00.000'
      }
    },
    {
      kind:'quotation',
      payload:{
        id:'10',
        inquiryId:'1',
        revisionNumber:1,
        storedReference:'STORED-Q10',
        status:'accepted',
        amount:'200.75',
        sentAt:'2026-12-02 02:00:00.000'
      }
    },
    {
      kind:'purchase_order',
      payload:{
        id:'1',
        quotationId:'10'
      }
    },
    {
      kind:'event',
      payload:{
        id:'1',
        subjectType:'quotation',
        subjectId:'10',
        action:'quotation.sent',
        occurredAt:'2026-12-02 02:00:01.000',
        inquiryId:'1',
        amount:'200.75'
      }
    },
    {
      kind:'event',
      payload:{
        id:'2',
        subjectType:'quotation',
        subjectId:'10',
        action:'quotation.accepted',
        occurredAt:'2026-12-02 03:00:00.000'
      }
    },
    {
      kind:'event',
      payload:{
        id:'3',
        subjectType:'purchase_order',
        subjectId:'1',
        action:'purchase_order.received',
        occurredAt:'2026-12-02 04:00:00.000',
        inquiryId:'1',
        quotationId:'10'
      }
    },
    {
      kind:'event',
      payload:{
        id:'4',
        subjectType:'purchase_order',
        subjectId:'1',
        action:'purchase_order.validated',
        occurredAt:'2026-12-02 05:00:00.000',
        inquiryId:'1',
        quotationId:'10'
      }
    }
  ];
}

function harness({
  records=fixture(),
  failAlias=false,
  failRollback=false,
  failStart=false,
  failRead=false,
  aliases=[{
    quotationId:'10',
    inquiryId:'1',
    reference:'STORED-Q10',
    status:'accepted',
    displayReference:'QT-010',
    revisionDisplayReference:'QT-010-R01'
  }]
}={}) {

  const calls=[];

  let open=false;
  let connections=0;
  let releases=0;
  let destroys=0;

  const connection={

    async query(sql) {

      calls.push(sql);

      if (
        sql===
          'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ'
      ) {

        assert.equal(open,false);

        return [];
      }

      assert.equal(
        sql,
        'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'
      );

      if (failStart) {
        throw new Error('PRIVATE_START_ERROR');
      }

      open=true;

      return [];
    },

    async execute(sql,params) {

      calls.push(sql);

      assert.match(sql.trim(),/^(SELECT|WITH)\b/i);

      if (sql.trim().startsWith('WITH')) {

        assert.equal(open,true);
        assert.deepEqual(params,['1']);

        if (failAlias) {
          throw new Error('PRIVATE_ALIAS_ERROR');
        }

        return [aliases];
      }

      if (failRead) {
        throw new Error('PRIVATE_READ_ERROR');
      }

      assert.deepEqual(params,[]);

      return [records];
    },

    async rollback() {

      calls.push('ROLLBACK');

      if (failRollback) {
        throw new Error('PRIVATE_ROLLBACK_ERROR');
      }

      open=false;
    },

    release() {

      assert.equal(open,false);
      releases++;
    },

    destroy() {

      open=false;
      destroys++;
    }
  };

  const db={

    async getConnection() {

      connections++;

      return connection;
    }
  };

  return {
    service:createOwnerSalesService({
      db,
      clock:()=>now
    }),
    calls,
    connections:()=>connections,
    releases:()=>releases,
    destroys:()=>destroys
  };
}

test('Default records query uses existing reporting conventions',()=>{

  assert.deepEqual(
    validateOwnerSalesRecordsQuery({},now),
    {
      month:'2026-12',
      months:6,
      section:'inquiries',
      page:1,
      pageSize:15
    }
  );
});

test('Records query rejects malformed and future filters',()=>{

  for (const query of [
    null,
    [],
    {month:'2027-01'},
    {months:'4'},
    {section:'unknown'},
    {page:'0'},
    {pageSize:'101'},
    {search:'   '},
    {search:null},
    {unexpected:'value'}
  ]) {

    assert.equal(
      validateOwnerSalesRecordsQuery(query,now),
      null
    );
  }
});

test('Records query preserves historical month and search',()=>{

  const query=validateOwnerSalesRecordsQuery({
    month:'2026-11',
    months:'3',
    section:'quotations',
    search:' Alpha ',
    page:'2',
    pageSize:'5'
  },now);

  assert.deepEqual(query,{
    month:'2026-11',
    months:3,
    section:'quotations',
    search:'Alpha',
    page:2,
    pageSize:5
  });
});

test('Invalid request does not acquire a connection',async()=>{

  const h=harness();

  const r=await h.service.records({
    page:'0'
  });

  assert.equal(r.success,false);
  assert.equal(r.code,'VALIDATION_ERROR');
  assert.equal(h.connections(),0);
});

test('Inquiry records are read inside a read-only snapshot',async()=>{

  const h=harness();

  const r=await h.service.records();

  assert.equal(r.success,true);
  assert.equal(r.data.records.total,1);

  assert.equal(
    r.data.records.items[0].inquiryReference,
    'INQ-001'
  );

  assert.equal(h.connections(),1);
  assert.equal(h.releases(),1);
  assert.equal(h.destroys(),0);

  assert.equal(
    h.calls[1],
    'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'
  );

  assert.equal(h.calls.at(-1),'ROLLBACK');

  assert.equal(
    h.calls.some(sql=>sql.startsWith('WITH')),
    false
  );
});

test('Quotation aliases are resolved inside the same snapshot',async()=>{

  const h=harness();

  const r=await h.service.records({
    section:'quotations'
  });

  assert.equal(r.success,true);

  assert.equal(
    r.data.records.items[0].quotationReference,
    'QT-010-R01'
  );

  assert.equal(h.connections(),1);
  assert.equal(h.releases(),1);

  assert.equal(
    h.calls.filter(sql=>
      sql.startsWith('WITH')
    ).length,1
  );
});

test('Purchase orders expose verified decision and amount',async()=>{

  const h=harness();

  const r=await h.service.records({
    section:'purchaseOrders'
  });

  assert.equal(r.success,true);

  const row=r.data.records.items[0];

  assert.equal(row.purchaseOrderReference,'PO-001');
  assert.equal(row.decisionStatus,'validated');
  assert.equal(row.amount,'200.75');

  assert.equal(
    row.amount,
    r.data.summary.confirmedOrderValue
  );
});

test('Search filters records without altering reporting totals',async()=>{

  const h=harness();

  const r=await h.service.records({
    section:'purchaseOrders',
    search:'Nonexistent'
  });

  assert.equal(r.success,true);
  assert.equal(r.data.records.total,0);
  assert.deepEqual(r.data.records.items,[]);

  assert.equal(r.data.summary.confirmedOrders,1);

  assert.equal(
    r.data.summary.confirmedOrderValue,
    '200.75'
  );
});

test('Stored reference is retained when no alias is available',async()=>{

  const h=harness({aliases:[]});

  const r=await h.service.records({
    section:'quotations'
  });

  assert.equal(r.success,true);

  assert.equal(
    r.data.records.items[0].quotationReference,
    'STORED-Q10'
  );
});

test('Historical empty results do not query unnecessary aliases',async()=>{

  const h=harness();

  const r=await h.service.records({
    month:'2026-11',
    section:'quotations'
  });

  assert.equal(r.success,true);
  assert.equal(r.data.records.total,0);
  assert.equal(r.data.summary.quotationsSent,0);

  assert.equal(
    h.calls.some(sql=>sql.startsWith('WITH')),
    false
  );
});

test('Alias query failure is sanitized and rolled back',async()=>{

  const h=harness({failAlias:true});

  const r=await h.service.records({
    section:'quotations'
  });

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');

  assert.doesNotMatch(
    JSON.stringify(r),
    /PRIVATE_ALIAS_ERROR/
  );

  assert.equal(h.calls.at(-1),'ROLLBACK');
  assert.equal(h.destroys(),1);
  assert.equal(h.releases(),0);
});

test('Read failure discards the connection',async()=>{

  const h=harness({failRead:true});

  const r=await h.service.records();

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');
  assert.equal(h.destroys(),1);
  assert.equal(h.releases(),0);
});

test('Failed transaction start discards the connection',async()=>{

  const h=harness({failStart:true});

  const r=await h.service.records();

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');
  assert.equal(h.destroys(),1);
  assert.equal(h.releases(),0);
});

test('Failed rollback never returns successful records',async()=>{

  const h=harness({failRollback:true});

  const r=await h.service.records();

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');
  assert.equal(h.destroys(),1);
  assert.equal(h.releases(),0);
});

test('Original summary report remains independently available',async()=>{

  const h=harness();

  const r=await h.service.report();

  assert.equal(r.success,true);
  assert.equal(r.data.summary.confirmedOrders,1);

  assert.equal(
    Object.hasOwn(r.data,'records'),
    false
  );

  assert.equal(
    Object.hasOwn(r.data,'recordCollections'),
    false
  );

  assert.equal(h.calls.length,1);
  assert.equal(h.releases(),1);
});

test('Invalid monetary evidence fails closed for records',async()=>{

  const records=fixture();

  records[1].payload.amount='999.00';

  const h=harness({records});

  const r=await h.service.records();

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');
  assert.equal(r.data,undefined);
});
