import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';

const require = createRequire(import.meta.url);
function adapter() {
  const source = readFileSync(new URL('./productionJobOrders.js', import.meta.url), 'utf8');
  const compiled = transformSync(source, { loader: 'js', format: 'cjs' });
  const module = new Module(new URL('./productionJobOrders.fixture.cjs', import.meta.url).pathname);
  module.paths = require.resolve.paths('react');
  module.require = request => request === './client' ? { api: (path, options) => ({ path, options }), queryString: values => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString() } : require(request);
  module._compile(compiled.code, 'productionJobOrders.fixture.cjs');
  return module.exports;
}

test('Production Job Order adapters use authenticated list/detail endpoints and preserve IDs', () => {
  const { productionJobOrdersPath, listProductionJobOrders, getProductionJobOrder, mapProductionJobOrder } = adapter();
  const signal = new AbortController().signal;
  assert.equal(productionJobOrdersPath({ q: 'JO-1', status: 'jo', page: 2, pageSize: 10 }), '/api/production/job-orders?q=JO-1&status=jo&page=2&pageSize=10');
  assert.equal(listProductionJobOrders({ status: 'jo' }, signal).options.signal, signal);
  assert.equal(getProductionJobOrder('18446744073709551615', signal).path, '/api/production/job-orders/18446744073709551615');
  const result = mapProductionJobOrder({ id: '18446744073709551615', orderId: '9007199254740993', clientId: '7', quantity: '10', currentStageCursor: '0', paused: 0 });
  assert.equal(result.id, '18446744073709551615');
  assert.equal(result.quantity, 10);
});

test('monitoring page validation rejects duplicate IDs and inconsistent page metadata',()=>{
  const {validateProductionMonitoringPage}=adapter();
  const page={items:Array.from({length:6},(_,index)=>({id:String(index+1)})),total:132,page:1,pageSize:6};
  assert.equal(validateProductionMonitoringPage(page,6),page);
  for(const invalid of [{...page,total:-1},{...page,page:0},{...page,pageSize:100},{...page,items:[]},{...page,items:page.items.map(()=>({id:'1'}))},{...page,items:[{id:'18446744073709551616'},...page.items.slice(1)]},{...page,page:23}])assert.throws(()=>validateProductionMonitoringPage(invalid,6),/Invalid production page/);
});


test('Production stage actions use authenticated phase2 mutation paths', () => {
  const {
    updateProductionStage, completeProductionJobOrder
  } = adapter();

  const start = updateProductionStage('501','601','start');
  assert.equal(start.path,'/api/phase2/production/job-orders/501/stages');
  assert.deepEqual(start.options,{
    method:'POST',body:{stageId:'601',action:'start'}
  });

  const revert = updateProductionStage('501','601','revert','Rework');
  assert.equal(revert.options.body.reason,'Rework');

  const complete = completeProductionJobOrder('501');
  assert.equal(complete.path,'/api/phase2/production/job-orders/501/complete');
  assert.deepEqual(complete.options,{method:'POST',body:{}});
});

test('unknown stage progress and hold state remain unknown', () => {
  const {mapProductionJobOrder} = adapter();

  const record = mapProductionJobOrder({
    id:'501',quantity:'10',currentStageCursor:null,paused:null
  });

  assert.equal(record.currentStageCursor,null);
  assert.equal(record.paused,null);
});

test('MySQL numeric-string stage positions authorize valid Production actions', () => {
  const {
    mapProductionJobOrder,
    productionMutationReady,
    productionStageAction
  } = adapter();

  const raw = {
    id: '3',
    quantity: '6',
    status: 'prepared',
    currentStageCursor: '0',
    paused: false,
    manualHold: false,
    stageCoverage: 'valid',
    allStagesCompleted: false,
    stages: Array.from({length:9},(_,index)=>({
      id:String(index+19),
      position:String(index),
      active:1,
      status:'pending'
    }))
  };

  const mapped=mapProductionJobOrder(raw);

  assert.deepEqual(
    mapped.stages.map(stage=>stage.position),
    [0,1,2,3,4,5,6,7,8]
  );

  assert.equal(
    productionMutationReady(mapped,'production',false),
    true
  );

  assert.deepEqual(
    productionStageAction(mapped,0,'advance','production',false),
    {stageId:'19',action: 'advance'}
  );

  assert.equal(
    productionMutationReady(mapped,'operations',false),
    false
  );

  assert.equal(
    productionStageAction(mapped,9,'complete_jo','production',false),
    null
  );


  // Unknown and active hold states must remain fail-closed.
  for(const invalidHold of [undefined,null,true,0,1,'false','true']){
    const candidate=structuredClone(raw);

    if(invalidHold===undefined){
      delete candidate.manualHold;
    }else{
      candidate.manualHold=invalidHold;
    }

    const record=mapProductionJobOrder(candidate);

    assert.equal(
      productionMutationReady(record,'production',false),
      false,
      'Invalid or active hold must block ordinary actions'
    );

    assert.equal(
      productionStageAction(record,0,'advance','production',false),
      null
    );
  }

  // Explicitly held stages may resume only under the valid contract.
  const held=structuredClone(raw);
  held.status='in_production';
  held.manualHold=true;
  held.manualHoldStageId='19';
  held.stages[0].status='in_progress';

  const heldRecord=mapProductionJobOrder(held);

  assert.equal(
    productionMutationReady(heldRecord,'production',false),
    false
  );

  assert.deepEqual(
    productionStageAction(heldRecord,0,'resume','production',false),
    {action:'resume',stageId:'19'}
  );

  assert.equal(
    productionStageAction(
      {...heldRecord,manualHoldStageId:'20'},
      0,'resume','production',false
    ),
    null
  );

  assert.equal(
    productionStageAction(heldRecord,0,'resume','operations',false),
    null
  );

  assert.equal(
    productionStageAction(heldRecord,0,'resume','production',true),
    null
  );

  for(const invalid of [null,'',true,'09','9','-1','0.5']){
    const candidate=structuredClone(raw);
    candidate.stages[0].position=invalid;

    assert.equal(
      productionMutationReady(
        mapProductionJobOrder(candidate),'production',false
      ),
      false
    );
  }
});
