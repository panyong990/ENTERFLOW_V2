import test from 'node:test';
import assert from 'node:assert/strict';

import {
  productionReportingPeriod,
  createOwnerProductionService
} from './owner-analytics-production.js';

const now=new Date('2026-12-05T10:00:00Z');

const names=[
  'Molding','Cutting of Steel Plate',
  'Spotting of Filter Core','Assembling',
  'Inserting of Filter Media','Trimming',
  'Top/Bottom Cap Sealing (Heating)',
  'Gasket / O-Ring Fitting',
  'Quality / Product Inspection'
];

function harness(options={}){
  const calls=[];
  const catalog=names.map((name,i)=>({
    stage_id:String(i+1),
    stage_name:name,
    stage_order:i+1,
    is_active:1
  }));

  const startedAt='2026-12-05T00:00:00.000Z';
  const completedAt='2026-12-05T04:00:00.000Z';

  const data=[
    catalog,
    [{
      id:'39',jobOrderId:'5',stageTypeId:'1',
      reference:'JO-005',jobStatus:'in_production',
      archivedAt:null,status:'completed',
      startedAt,completedAt
    }],
    [
      {
        id:'1',stageId:'39',
        action:'started',occurredAt:startedAt
      },
      {
        id:'2',stageId:'39',action:'held',
        occurredAt:'2026-12-05T01:00:00Z'
      },
      {
        id:'3',stageId:'39',action:'resumed',
        occurredAt:'2026-12-05T02:00:00Z'
      },
      {
        id:'4',stageId:'39',
        action:'completed',occurredAt:completedAt
      }
    ],
    []
  ];

  let cursor=0;

  const db={
    async getConnection(){
      calls.push('connect');

      return {
        async query(sql){calls.push(sql);},
        async execute(sql,params){
          calls.push('select');

          assert.match(sql,/^SELECT /);
          assert.match(sql,/ LIMIT \d+$/);

          if(cursor>0){
            assert.equal(params[0],'2026-11-30 16:00:00.000');
            assert.equal(params[1],'2026-12-31 16:00:00.000');
          }

          if(options.failure) throw new Error('PRIVATE_SQL');

          if(options.overflow && cursor===0){
            return [[...catalog,catalog[0]]];
          }

          return [data[cursor++]];
        },
        async rollback(){calls.push('rollback');},
        release(){calls.push('release');},
        destroy(){calls.push('destroy');}
      };
    }
  };

  return {
    calls,
    service:createOwnerProductionService({db,clock:()=>now})
  };
}

test('reporting boundaries use Philippine midnight',()=>{
  const period=productionReportingPeriod(
    {month:'2026-12'},now
  );

  assert.equal(period.start,'2026-11-30 16:00:00.000');
  assert.equal(period.end,'2026-12-31 16:00:00.000');
});

test('default month uses Philippine time',()=>{
  assert.equal(productionReportingPeriod(
    {},new Date('2026-11-30T16:00:00Z')
  ).month,'2026-12');
});

test('future schedule months remain valid',()=>{
  assert.equal(productionReportingPeriod(
    {month:'2027-01'},now
  ).month,'2027-01');
});

test('invalid filters never access the database',async()=>{
  const h=harness();

  for(const query of [
    {month:'2026-13'},
    {month:['2026-12']},
    {month:'2026-12',unknown:'value'}
  ]){
    assert.equal(
      (await h.service.report(query)).code,
      'VALIDATION_ERROR'
    );
  }

  assert.deepEqual(h.calls,[]);
});

test('service reads one consistent snapshot and calculates actual durations',async()=>{
  const h=harness();
  const result=await h.service.report({month:'2026-12'});

  assert.equal(result.success,true);
  assert.equal(result.data.completedStages,1);
  assert.equal(result.data.jobOrdersCovered,1);
  assert.equal(result.data.totalHoldMs,3600000);
  assert.equal(result.data.stages[0].averageNetMs,10800000);

  assert.deepEqual(h.calls,[
    'connect',
    'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ',
    'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY',
    'select','select','select','select',
    'rollback','release'
  ]);
});

test('database errors and oversized sources fail closed',async()=>{
  for(const options of [{failure:true},{overflow:true}]){
    const h=harness(options);
    const result=await h.service.report();

    assert.equal(result.code,'SERVICE_UNAVAILABLE');
    assert.equal(result.data,undefined);
    assert.equal(h.calls.at(-1),'destroy');
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE_SQL/);
  }
});
