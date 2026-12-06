import test from 'node:test';
import assert from 'node:assert/strict';
import {presentManualHold} from './production-read.js';

const names = [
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

const job = {status:'in_production'};

function stages(action='held',extra={}) {
  return names.map((label,position)=>({
    id:String(101+position),
    label,
    position,
    status:position===0?'in_progress':'pending',
    latestStageAction:position===0?action:null,
    ...(position===0?{
      latestStageReason:'end_of_workday: Continue tomorrow.',
      latestStageOccurredAt:'2026-12-04T09:00:00Z',
      latestStageActor:'8',
      ...extra
    }:{})
  }));
}

test('persisted hold includes exact stage, timestamp, notes and actor',()=>{
  const result=presentManualHold(job,stages());

  assert.deepEqual(result,{
    manualHold:true,
    manualHoldStageId:'101',
    manualHoldSince:'2026-12-04T09:00:00Z',
    manualHoldReason:'end_of_workday: Continue tomorrow.',
    manualHoldBy:'8'
  });
});

test('resumed and started stages have no active manual hold',()=>{
  for(const action of ['resumed','started',null]) {
    const result=presentManualHold(job,stages(action));

    assert.equal(result.manualHold,false);
    assert.equal(result.manualHoldStageId,null);
    assert.equal(result.manualHoldSince,null);
    assert.equal(result.manualHoldReason,null);
  }
});

test('manual hold is independent of material shortage state',()=>{
  for(const unresolvedShortageCount of [0,1,3]) {
    assert.equal(
      presentManualHold(
        {...job,unresolvedShortageCount},
        stages()
      ).manualHold,
      true
    );
  }
});

test('completed or cancelled job orders have no active hold',()=>{
  for(const status of [
    'cancelled','delivered','ready_for_dispatch'
  ]) {
    assert.equal(
      presentManualHold({status},stages()).manualHold,
      false
    );
  }
});

test('inconsistent or incomplete hold records fail closed',()=>{
  for(const extra of [
    {status:'pending'},
    {latestStageActor:null},
    {latestStageReason:''},
    {latestStageOccurredAt:null}
  ]) {
    assert.throws(()=>presentManualHold(
      job,stages('held',extra)
    ),{code:'SERVICE_UNAVAILABLE'});
  }
});

test('multiple active manual holds are rejected',()=>{
  const records=stages();

  records[1].latestStageAction='held';

  assert.throws(
    ()=>presentManualHold(job,records),
    {code:'SERVICE_UNAVAILABLE'}
  );
});
