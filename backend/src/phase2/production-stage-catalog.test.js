import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateProductionStageCatalog,
  planProductionTransition
} from './production-stage-policy.js';

function catalog() {
  return [
    'Molding',
    'Cutting of Steel Plate',
    'Spotting of Filter Core',
    'Assembling',
    'Inserting of Filter Media',
    'Trimming',
    'Top/Bottom Cap Sealing (Heating)',
    'Gasket / O-Ring Fitting',
    'Quality / Product Inspection'
  ].map((stage_name,index)=>({
    stage_id:String(index+101),
    stage_order:index+1,
    stage_name,
    is_active:1
  }));
}

test('Sales accepts exactly nine active MAIN manufacturing stages',()=>{
  const records = catalog();

  assert.equal(validateProductionStageCatalog(records),records);
  assert.equal(records.length,9);
});

test('Sales catalog initializes a JO accepted by Production transition policy',()=>{
  const records = validateProductionStageCatalog(catalog());

  const stages = records.map((record,index)=>({
    id:String(index+501),
    label:record.stage_name,
    position:record.stage_order-1,
    status:'pending'
  }));

  const result = planProductionTransition({
    jobStatus:'prepared',
    stages,
    action:'start',
    stageId:stages[0].id,
    blocked:false
  });

  assert.equal(result.stageStatus,'in_progress');
  assert.equal(result.handover,false);
});

test('A tenth active stage is rejected rather than silently discarded',()=>{
  const records = catalog();

  records.push({
    stage_id:'110',
    stage_order:10,
    stage_name:'Complete JO',
    is_active:1
  });

  assert.throws(()=>validateProductionStageCatalog(records));
});

test('Empty and incomplete reference catalogs are rejected',()=>{
  assert.throws(()=>validateProductionStageCatalog([]));
  assert.throws(()=>validateProductionStageCatalog(catalog().slice(0,8)));
});

test('Incorrect stage names and sequence are rejected',()=>{
  const wrongName = catalog();
  wrongName[8].stage_name = 'Dispatch';

  assert.throws(()=>validateProductionStageCatalog(wrongName));

  const wrongSequence = catalog();
  wrongSequence[3].stage_order = 7;

  assert.throws(()=>validateProductionStageCatalog(wrongSequence));
});

test('Inactive stages and duplicate or invalid identifiers are rejected',()=>{
  const inactive = catalog();
  inactive[3].is_active = 0;

  assert.throws(()=>validateProductionStageCatalog(inactive));

  const duplicate = catalog();
  duplicate[1].stage_id = duplicate[0].stage_id;

  assert.throws(()=>validateProductionStageCatalog(duplicate));

  const invalid = catalog();
  invalid[0].stage_id = '0';

  assert.throws(()=>validateProductionStageCatalog(invalid));
});

test('All manufacturing stages completed still requires explicit handover',()=>{
  const records = validateProductionStageCatalog(catalog());

  const stages = records.map((record,index)=>({
    id:String(index+501),
    label:record.stage_name,
    position:record.stage_order-1,
    status:index===8 ? 'in_progress' : 'completed'
  }));

  const finalStage = planProductionTransition({
    jobStatus:'in_production',
    stages,
    action:'complete',
    stageId:stages[8].id,
    blocked:false
  });

  assert.equal(finalStage.allStagesCompleted,true);
  assert.equal(finalStage.handover,false);

  stages[8].status = 'completed';

  const handover = planProductionTransition({
    jobStatus:'in_production',
    stages,
    action:'complete_jo',
    blocked:false
  });

  assert.equal(handover.handover,true);
  assert.equal(handover.jobStatus,'ready_for_dispatch');
});