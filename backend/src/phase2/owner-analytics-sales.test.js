import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateOwnerSalesQuery,
  decodeOwnerSalesRows,
  createOwnerSalesService
} from './owner-analytics-sales.js';

const now=new Date(
  '2026-12-04T15:55:00.000Z'
);

function fixture() {

  const records=[
    {
      kind:'inquiry',
      payload:{
        id:'1',
        clientId:'1',
        clientName:'Synthetic Client',
        status:'po',
        createdAt:'2026-12-04 02:00:00.123'
      }
    },
    {
      kind:'quotation',
      payload:{
        id:'1',
        inquiryId:'1',
        revisionNumber:1,
        status:'accepted',
        amount:'100.25',
        sentAt:'2026-12-04 03:00:00.000'
      }
    },
    {
      kind:'purchase_order',
      payload:{
        id:'1',
        quotationId:'1'
      }
    }
  ];

  function event(
    id,type,action,time,details={}
  ) {
    records.push({
      kind:'event',
      payload:{
        id,
        subjectType:type,
        subjectId:'1',
        action:type+'.'+action,
        occurredAt:time,
        ...details
      }
    });
  }

  event(
    '1','quotation','sent',
    '2026-12-04 03:00:01.000',
    {inquiryId:'1',amount:'100.25'}
  );

  event(
    '2','quotation','accepted',
    '2026-12-04 04:00:00.000'
  );

  event(
    '3','purchase_order','received',
    '2026-12-04 05:00:00.000',
    {inquiryId:'1',quotationId:'1'}
  );

  event(
    '4','purchase_order','validated',
    '2026-12-04 06:00:00.000',
    {inquiryId:'1',quotationId:'1'}
  );

  return records;
}

function harness(records=fixture()) {

  const calls=[];

  let releases=0;
  let connections=0;

  const db={
    async getConnection() {

      connections++;

      return {
        async execute(sql,params) {

          assert.match(
            sql.trim(),/^SELECT\b/i
          );

          assert.deepEqual(params,[]);

          calls.push({sql,params});

          return [records];
        },

        release() {
          releases++;
        }
      };
    }
  };

  return {
    service:createOwnerSalesService({
      db,
      clock:()=>now
    }),
    calls,
    connections:()=>connections,
    releases:()=>releases
  };
}

test('Default query uses the Philippine reporting month',()=>{
  assert.deepEqual(
    validateOwnerSalesQuery({},now),
    {month:'2026-12',months:6}
  );
});

test('Reporting month follows Philippine midnight',()=>{
  assert.deepEqual(
    validateOwnerSalesQuery(
      {},
      new Date('2026-11-30T16:00:00Z')
    ),
    {month:'2026-12',months:6}
  );
});

test('Supported historical ranges are accepted',()=>{
  for (const months of ['3','6','12']) {
    assert.deepEqual(
      validateOwnerSalesQuery({
        month:'2026-11',months
      },now),
      {
        month:'2026-11',
        months:Number(months)
      }
    );
  }
});

test('Malformed or future reporting filters are rejected',()=>{
  for (const query of [
    null,
    [],
    {month:'2027-01'},
    {month:'2026-13'},
    {month:'1999-12'},
    {month:['2026-12']},
    {month:null},
    {months:'4'},
    {months:6},
    {months:['6']},
    {unexpected:'value'}
  ]) {
    assert.equal(
      validateOwnerSalesQuery(query,now),
      null
    );
  }
});

test('Database timestamps retain milliseconds',()=>{
  const source=decodeOwnerSalesRows(fixture());

  assert.equal(
    source.inquiries[0].createdAt,
    '2026-12-04T02:00:00.123Z'
  );

  assert.equal(
    source.quotations[0].sentAt,
    '2026-12-04T03:00:00.000Z'
  );
});

test('JSON strings and buffers are decoded',()=>{
  const records=fixture().map((row,index)=>({
    ...row,
    payload:index%2===0
      ? JSON.stringify(row.payload)
      : Buffer.from(JSON.stringify(row.payload))
  }));

  const source=decodeOwnerSalesRows(records);

  assert.equal(source.inquiries.length,1);
  assert.equal(source.quotations.length,1);
  assert.equal(source.purchaseOrders.length,1);
  assert.equal(source.events.length,4);
});

test('Null sent timestamp is preserved for draft quotations',()=>{
  const records=fixture();

  records[1].payload.sentAt=null;

  assert.equal(
    decodeOwnerSalesRows(records)
      .quotations[0].sentAt,
    null
  );
});

test('Invalid calendar timestamps are rejected',()=>{
  const records=fixture();

  records[0].payload.createdAt=
    '2026-02-30 12:00:00.000';

  assert.throws(
    ()=>decodeOwnerSalesRows(records),
    /Invalid database calendar/
  );
});

test('Unknown source record kinds are rejected',()=>{
  assert.throws(
    ()=>decodeOwnerSalesRows([
      {kind:'unknown',payload:{}}
    ]),
    /Unknown sales source/
  );
});

test('Oversized source fails rather than truncating financial totals',()=>{
  assert.throws(
    ()=>decodeOwnerSalesRows(
      Array(50001).fill({})
    ),
    /Sales source exceeds/
  );
});

test('Service retrieves and calculates verified Sales activity',async()=>{
  const h=harness();

  const r=await h.service.report({
    month:'2026-12',
    months:'6'
  });

  assert.equal(r.success,true);

  assert.deepEqual(r.data.summary,{
    inquiries:1,
    quotationsSent:1,
    purchaseOrdersReceived:1,
    confirmedOrders:1,
    purchaseOrdersRejected:0,
    confirmedOrderValue:'100.25'
  });

  assert.equal(
    r.data.pipeline.overallConversion,
    100
  );

  assert.equal(h.calls.length,1);
  assert.equal(h.connections(),1);
  assert.equal(h.releases(),1);
});

test('Historical request excludes later activity',async()=>{
  const h=harness();

  const r=await h.service.report({
    month:'2026-11'
  });

  assert.equal(r.success,true);
  assert.equal(r.data.summary.inquiries,0);
  assert.equal(r.data.summary.confirmedOrders,0);
  assert.equal(r.data.summary.confirmedOrderValue,'0.00');
  assert.equal(r.data.pipeline.overallConversion,null);
});

test('Invalid requests never access the database',async()=>{
  const h=harness();

  const r=await h.service.report({
    month:'2027-01'
  });

  assert.equal(r.success,false);
  assert.equal(r.code,'VALIDATION_ERROR');
  assert.equal(h.connections(),0);
  assert.equal(h.calls.length,0);
});

test('Invalid financial evidence fails closed',async()=>{
  const records=fixture();

  records[1].payload.amount='999.00';

  const h=harness(records);

  const r=await h.service.report({});

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');
  assert.equal(r.data,undefined);
  assert.equal(h.releases(),1);
});

test('Database failure is sanitized',async()=>{
  const service=createOwnerSalesService({
    clock:()=>now,
    db:{
      async getConnection() {
        throw new Error(
          'PRIVATE_DATABASE_DETAILS'
        );
      }
    }
  });

  const r=await service.report({});

  assert.equal(r.success,false);
  assert.equal(r.code,'SERVICE_UNAVAILABLE');

  assert.doesNotMatch(
    JSON.stringify(r),
    /PRIVATE_DATABASE_DETAILS/
  );
});
