import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';

const source = readFileSync(
  new URL('./productionJobOrders.js',import.meta.url),'utf8'
);

const compiled = transformSync(source,{
  loader:'js',format:'cjs'
});

const mod = {exports:{}};

new Function('require','module','exports',compiled.code)(
  () => ({}),mod,mod.exports
);

const {productionStageAction,productionMutationReady} = mod.exports;

function record(cursor = 0, started = false) {
  return {
    id:'501',
    status:'in_production',
    paused:false,
    manualHold:false,
    stageCoverage:'valid',
    currentStageCursor:cursor,
    allStagesCompleted:cursor === 9,
    stages:Array.from({length:9},(_,position) => ({
      id:String(601+position),
      position,
      active:1,
      status:position < cursor ? 'completed' :
        position === cursor && started ? 'in_progress' : 'pending'
    }))
  };
}

test('Real actions use persisted stage identifiers', () => {
  assert.deepEqual(
    productionStageAction(record(2),2,'advance','production',false),
    {action: 'advance',stageId:'603'}
  );

  assert.deepEqual(
    productionStageAction(record(2,true),2,'advance','production',false),
    {action:'complete',stageId:'603'}
  );

  assert.deepEqual(
    productionStageAction(record(4),1,'revert','production',false),
    {action:'revert',stageId:'602'}
  );
});

test('Complete JO requires completed manufacturing stages', () => {
  assert.equal(
    productionStageAction(record(8),9,'complete_jo','production',false),
    null
  );

  assert.deepEqual(
    productionStageAction(record(9),9,'complete_jo','production',false),
    {action:'complete_jo'}
  );
});

test('Operations, Warehouse and explicitly readonly views cannot mutate', () => {
  for (const role of ['operations','warehouse','sales','owner',undefined]) {
    assert.equal(productionMutationReady(record(),role,false),false);
  }

  assert.equal(
    productionMutationReady(record(),'production',true),false
  );
});

test('Unknown holds and incomplete or inconsistent records disable mutations', () => {
  for (const changes of [
    {paused:null},
    {paused:true},
    {currentStageCursor:null},
    {stageCoverage:'incomplete_or_invalid'},
    {status:'ready_for_dispatch'},
    {allStagesCompleted:true},
    {stages:record().stages.slice(0,8)}
  ]) {
    assert.equal(
      productionMutationReady(
        {...record(),...changes},'production',false
      ),
      false
    );
  }
});

test('Inactive and nonsequential stage records cannot authorize updates', () => {
  const inactive = record();
  inactive.stages[0].active = 0;

  const invalid = record();
  invalid.stages[3].status = 'completed';

  assert.equal(productionMutationReady(inactive,'production',false),false);
  assert.equal(productionMutationReady(invalid,'production',false),false);
});

test('explicit start does not complete a pending stage',()=>{
  assert.deepEqual(
    productionStageAction(record(),0,'start','production',false),
    {action:'start',stageId:'601'}
  );
});

test('only current started stages can be held',()=>{
  assert.equal(
    productionStageAction(record(),0,'hold','production',false),
    null
  );

  assert.deepEqual(
    productionStageAction(record(0,true),0,'hold','production',false),
    {action:'hold',stageId:'601'}
  );
});

test('manual hold blocks ordinary actions and allows resume',()=>{
  const held={
    ...record(0,true),
    manualHold:true,
    manualHoldStageId:'601'
  };

  for(const action of ['advance','start','complete','hold','revert']) {
    assert.equal(
      productionStageAction(held,0,action,'production',false),
      null
    );
  }

  assert.deepEqual(
    productionStageAction(held,0,'resume','production',false),
    {action:'resume',stageId:'601'}
  );

  assert.equal(
    productionStageAction(
      {...held,paused:true},0,'resume','production',false
    ),
    null
  );
});

test('unknown manual hold state blocks mutations',()=>{
  assert.equal(
    productionMutationReady(
      {...record(),manualHold:undefined},'production',false
    ),
    false
  );
});

test('resume is unavailable for a different stage or role',()=>{
  const held={
    ...record(0,true),
    manualHold:true,
    manualHoldStageId:'602'
  };

  assert.equal(
    productionStageAction(held,0,'resume','production',false),
    null
  );

  assert.equal(
    productionStageAction(
      {...held,manualHoldStageId:'601'},
      0,'resume','owner',false
    ),
    null
  );
});
