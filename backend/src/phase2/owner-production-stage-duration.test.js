import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calculateStageDuration,
  mergeHoldIntervals
} from './owner-production-stage-duration.js';

const H=3600000;

function time(hour) {
  return new Date(
    Date.parse('2026-12-05T00:00:00.000Z')+hour*H
  ).toISOString();
}

function stage(extra={}) {
  return {
    id:'39',
    jobOrderId:'5',
    status:'completed',
    startedAt:time(0),
    completedAt:time(10),
    ...extra
  };
}

function events(sequence) {
  return sequence.map(([action,hour],index)=>({
    id:String(index+1),
    stageId:'39',
    action,
    occurredAt:time(hour)
  }));
}

const ordinary=()=>events([
  ['started',0],['completed',10]
]);

function calculate(sequence,shortages=[],extra={}) {
  return calculateStageDuration(
    stage(extra),events(sequence),shortages
  );
}

test('ordinary completed stage uses actual timestamps',()=>{
  const result=calculateStageDuration(stage(),ordinary(),[]);

  assert.equal(result.eligible,true);
  assert.equal(result.elapsedMs,10*H);
  assert.equal(result.holdMs,0);
  assert.equal(result.netMs,10*H);
});

test('multiple manual hold cycles are deducted',()=>{
  const result=calculate([
    ['started',0],
    ['held',2],['resumed',4],
    ['held',6],['resumed',7],
    ['completed',10]
  ]);

  assert.equal(result.holdMs,3*H);
  assert.equal(result.netMs,7*H);
  assert.equal(result.manualHoldCycles,2);
});

test('overlapping manual and shortage holds are merged',()=>{
  const result=calculate([
    ['started',0],
    ['held',2],['resumed',5],
    ['completed',10]
  ],[{
    jobOrderId:'5',
    stageId:'38',
    status:'resolved',
    reportedAt:time(4),
    resolvedAt:time(7)
  }]);

  assert.equal(result.manualHoldMs,3*H);
  assert.equal(result.shortageHoldMs,3*H);
  assert.equal(result.holdMs,5*H);
  assert.equal(result.netMs,5*H);
});

test('overlapping shortage reports count only once',()=>{
  const reports=[
    {
      jobOrderId:'5',
      status:'resolved',
      reportedAt:time(1),
      resolvedAt:time(4)
    },
    {
      jobOrderId:'5',
      status:'resolved',
      reportedAt:time(2),
      resolvedAt:time(5)
    }
  ];

  const result=calculateStageDuration(
    stage(),ordinary(),reports
  );

  assert.equal(result.holdMs,4*H);
  assert.equal(result.netMs,6*H);
});

test('interval union clips to stage boundaries',()=>{
  assert.deepEqual(
    mergeHoldIntervals([[-2,3],[2,5],[8,12]],0,10),
    [[0,5],[8,10]]
  );
});

test('superseded stage attempts are excluded',()=>{
  const result=calculate([
    ['started',-10],
    ['held',-8],['resumed',-6],
    ['completed',-4],
    ['reverted',-2],
    ['started',0],
    ['held',2],['resumed',3],
    ['completed',10]
  ]);

  assert.equal(result.eligible,true);
  assert.equal(result.reworked,true);
  assert.equal(result.holdMs,H);
  assert.equal(result.netMs,9*H);
});

test('in-progress and pending stages are excluded',()=>{
  for(const status of ['pending','in_progress']) {
    assert.equal(calculateStageDuration(
      stage({status}),ordinary(),[]
    ).eligible,false);
  }
});

test('unmatched and duplicate manual events are unavailable',()=>{
  for(const middle of [
    [['held',2]],
    [['resumed',2]],
    [['held',2],['held',3],['resumed',4]]
  ]) {
    assert.equal(calculate([
      ['started',0],...middle,['completed',10]
    ]).eligible,false);
  }
});

test('missing history and invalid timestamps are unavailable',()=>{
  assert.equal(calculateStageDuration(
    stage(),[],[]
  ).eligible,false);

  for(const startedAt of [null,'2026-02-30T00:00:00Z',time(11)]) {
    assert.equal(calculateStageDuration(
      stage({startedAt}),ordinary(),[]
    ).eligible,false);
  }
});

test('unresolved shortage cannot silently become zero hold',()=>{
  const result=calculateStageDuration(
    stage(),ordinary(),[{
      jobOrderId:'5',
      status:'pending',
      reportedAt:time(3),
      resolvedAt:null
    }]
  );

  assert.equal(result.eligible,false);
  assert.equal(result.netMs,null);
});

test('shortage entirely before stage is not deducted',()=>{
  const result=calculateStageDuration(
    stage(),ordinary(),[{
      jobOrderId:'5',
      status:'resolved',
      reportedAt:time(-3),
      resolvedAt:time(-1)
    }]
  );

  assert.equal(result.netMs,10*H);
});

test('event timestamps may follow actual column timestamps',()=>{
  const result=calculateStageDuration(
    stage(),[
      {
        id:'1',stageId:'39',action:'started',
        occurredAt:'2026-12-05T00:00:00.006Z'
      },
      {
        id:'2',stageId:'39',action:'completed',
        occurredAt:'2026-12-05T10:00:00.015Z'
      }
    ],[]
  );

  assert.equal(result.eligible,true);
  assert.equal(result.elapsedMs,10*H);
});

test('same timestamp events retain event-ID ordering',()=>{
  const result=calculate([
    ['started',0],
    ['held',2],['resumed',2],
    ['completed',10]
  ]);

  assert.equal(result.eligible,true);
  assert.equal(result.holdMs,0);
});

test('zero duration remains recorded zero, not missing data',()=>{
  const result=calculate([
    ['started',0],['completed',0]
  ],[],{completedAt:time(0)});

  assert.equal(result.eligible,true);
  assert.equal(result.netMs,0);
});

test('completion month follows Philippine midnight',()=>{
  const row=stage({
    startedAt:'2026-11-30T15:00:00.000Z',
    completedAt:'2026-11-30T16:00:00.000Z'
  });

  const result=calculateStageDuration(row,[
    {
      id:'1',stageId:'39',action:'started',
      occurredAt:row.startedAt
    },
    {
      id:'2',stageId:'39',action:'completed',
      occurredAt:row.completedAt
    }
  ],[]);

  assert.equal(result.completedMonth,'2026-12');
  assert.equal(result.netMs,H);
});
