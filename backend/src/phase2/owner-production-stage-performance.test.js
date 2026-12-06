import test from 'node:test';
import assert from 'node:assert/strict';
import {buildStagePerformance} from
  './owner-production-stage-performance.js';

const H=3600000;

const names=[
  'Molding',
  'Cutting of Steel Plate',
  'Spotting of Filter Core',
  'Assembling',
  'Inserting of Filter Media',
  'Trimming',
  'Top/Bottom Cap Sealing (Heating)',
  'Gasket / O-Ring Fitting',
  'Quality / Product Inspection'
];

const catalog=names.map((name,i)=>({
  stage_id:String(i+1),
  stage_order:i+1,
  stage_name:name,
  is_active:1
}));

function row(id,job,type,hours,extra={}) {
  return {
    id:String(id),
    jobOrderId:String(job),
    stageTypeId:String(type),
    status:'completed',
    jobStatus:'in_production',
    archivedAt:null,
    startedAt:'2026-12-05T00:00:00.000Z',
    completedAt:new Date(
      Date.parse('2026-12-05T00:00:00Z')+hours*H
    ).toISOString(),
    ...extra
  };
}

function history(stages) {
  return stages.flatMap((stage,i)=>[
    {
      id:String(i*2+1),stageId:stage.id,
      action:'started',occurredAt:stage.startedAt
    },
    {
      id:String(i*2+2),stageId:stage.id,
      action:'completed',occurredAt:stage.completedAt
    }
  ]);
}

function report(stages,extra={}) {
  return buildStagePerformance({
    month:'2026-12',
    catalog,stages,
    events:history(stages),
    shortages:[],
    ...extra
  });
}

test('KPIs count distinct jobs and average identical stages',()=>{
  const result=report([
    row(1,1,1,3),
    row(2,2,1,5),
    row(3,1,2,2)
  ]);

  assert.equal(result.jobOrdersCovered,2);
  assert.equal(result.completedStages,3);
  assert.equal(result.measuredStages,3);
  assert.equal(result.stages.length,9);
  assert.equal(result.stages[0].averageNetMs,4*H);
  assert.equal(result.stages[1].averageNetMs,2*H);
  assert.equal(result.longestAverageStages[0].stageName,'Molding');
  assert.equal(result.totalHoldMs,0);
});

test('empty report preserves nine stages without invented zeros',()=>{
  const result=report([]);

  assert.equal(result.completedStages,0);
  assert.equal(result.totalHoldMs,null);
  assert.equal(result.longestAverageStages.length,0);
  assert.ok(result.stages.every(s=>s.averageNetMs===null));
});

test('missing event history remains visible but excluded from averages',()=>{
  const stages=[row(1,1,1,3),row(2,2,1,5)];
  const result=report(stages,{
    events:history(stages.slice(0,1))
  });

  assert.equal(result.completedStages,2);
  assert.equal(result.measuredStages,1);
  assert.equal(result.unavailableStages,1);
  assert.equal(result.stages[0].averageNetMs,3*H);
  assert.equal(result.stages[0].records[1].netMs,null);
});

test('cancelled archived and unfinished records are excluded',()=>{
  const result=report([
    row(1,1,1,3),
    row(2,2,1,5,{status:'pending'}),
    row(3,3,1,5,{status:'in_progress'}),
    row(4,4,1,5,{jobStatus:'cancelled'}),
    row(5,5,1,5,{archivedAt:'2026-12-05'})
  ]);

  assert.equal(result.completedStages,1);
  assert.equal(result.jobOrdersCovered,1);
});

test('reporting period uses Philippine completion dates',()=>{
  const result=report([
    row(1,1,1,1,{
      startedAt:'2026-11-30T15:00:00Z',
      completedAt:'2026-11-30T16:00:00Z'
    }),
    row(2,2,1,1,{
      startedAt:'2026-12-31T15:00:00Z',
      completedAt:'2026-12-31T16:00:00Z'
    })
  ]);

  assert.equal(result.completedStages,1);
  assert.equal(result.stages[0].averageNetMs,H);
});

test('total hold uses verified merged duration',()=>{
  const stages=[row(1,1,1,10)];

  const result=report(stages,{
    events:[
      ...history(stages),
      {
        id:'3',stageId:'1',action:'held',
        occurredAt:'2026-12-05T02:00:00Z'
      },
      {
        id:'4',stageId:'1',action:'resumed',
        occurredAt:'2026-12-05T05:00:00Z'
      }
    ],
    shortages:[{
      jobOrderId:'1',status:'resolved',
      reportedAt:'2026-12-05T04:00:00Z',
      resolvedAt:'2026-12-05T06:00:00Z'
    }]
  });

  assert.equal(result.totalHoldMs,4*H);
  assert.equal(result.stages[0].averageNetMs,6*H);
});

test('ties for longest average are retained',()=>{
  const result=report([
    row(1,1,1,4),row(2,2,2,4)
  ]);

  assert.equal(result.longestAverageStages.length,2);
});

test('duplicate stage records are rejected',()=>{
  const stage=row(1,1,1,3);

  assert.throws(
    ()=>report([stage,stage]),
    /INVALID_STAGE_IDENTITY/
  );
});

test('unassignable completion dates are explicitly counted',()=>{
  const result=report([
    row(1,1,1,3,{completedAt:null})
  ]);

  assert.equal(result.completedStages,0);
  assert.equal(result.unassignedCompletionDates,1);
});
