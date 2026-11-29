import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionJobOrdersService} from './production.js';

const actor = {
  userId:'8',
  roleCode:'production',
  accountType:'employee'
};

const body = {
  jobOrderId:'501',
  materialId:'101',
  quantity:'2.0000',
  description:'Synthetic shortage test'
};

function fixture({
  inquiryStatus='in_production',
  jobStatus='in_production',
  delivery=false,
  jobMaterialIds=['101']
}={}) {
  const calls = [];
  let committed = false;
  let rolledBack = false;

  const connection = {
    async beginTransaction(){},
    async commit(){ committed=true; },
    async rollback(){ rolledBack=true; },
    release(){},
    destroy(){},

    async execute(sql,params) {
      calls.push({sql,params});

      if(sql.includes('mustChangePassword')) {
        return [[{
          userId:'8',
          roleCode:'production',
          status:'active',
          mustChangePassword:0,
          clientId:null
        }]];
      }

      if(sql.includes('FROM job_order j JOIN purchase_order')) {
        return [[{id:'91'}]];
      }

      if(sql.includes('FROM inquiry WHERE inquiry_id=')) {
        return [[{
          id:'91',
          clientId:'4',
          status:inquiryStatus
        }]];
      }

      if(sql.includes('FROM job_order WHERE jo_id=')) {
        return [[{
          status:jobStatus,
          archived_at:null,
          completed_at:null,
          reference:'TEST-JO'
        }]];
      }

      if(sql.includes('FROM delivery')) {
        assert.deepEqual(params,['501']);
        return [delivery ? [{delivery_id:'41'}] : []];
      }

      if(sql.includes('FROM raw_material m') &&
         sql.includes('FROM stock_movement sm')) {

        assert.deepEqual(params,['501','501','501']);

        return [jobMaterialIds.map(id=>({
          id,
          name:'Synthetic raw material',
          itemCode:'TEST-MATERIAL-'+id,
          unit:'pc'
        }))];
      }

      if(sql.includes('FROM raw_material')) {
        return [[{material_id:'101'}]];
      }

      if(sql.includes('INSERT INTO material_shortage_report')) {
        return [{insertId:601,affectedRows:1,warningStatus:0}];
      }

      if(sql.includes('INSERT INTO audit_event')) {
        return [{insertId:602,affectedRows:1,warningStatus:0}];
      }

      if(sql.includes('FROM user_account u JOIN role')) {
        return [[{id:'9'}]];
      }

      if(sql.includes('INSERT INTO notification')) {
        return [{insertId:603,affectedRows:1,warningStatus:0}];
      }

      throw new Error('Unexpected mocked SQL: '+sql);
    }
  };

  return {
    calls,
    db:{async getConnection(){return connection;}},
    committed:()=>committed,
    rolledBack:()=>rolledBack
  };
}

for(const scenario of [
  {inquiryStatus:'cancelled'},
  {inquiryStatus:'jo'},
  {inquiryStatus:'ready_for_dispatch'},
  {jobStatus:'prepared',inquiryStatus:'in_production'},
  {delivery:true}
]) {
  test('Shortage rejects inconsistent state '+JSON.stringify(scenario),async()=>{
    const h=fixture(scenario);

    const result=await createProductionJobOrdersService(h)
      .shortage(actor,body);

    assert.equal(result.success,false);
    assert.equal(result.code,'INVALID_STATE');
    assert.equal(h.committed(),false);
    assert.equal(h.rolledBack(),true);

    assert.equal(h.calls.some(call=>
      /^\s*(INSERT|UPDATE|DELETE)\b/i.test(call.sql)
    ),false);
  });
}

for(const scenario of [
  {jobStatus:'prepared',inquiryStatus:'jo'},
  {jobStatus:'in_production',inquiryStatus:'in_production'}
]) {
  test('Valid shortage preserves notification and audit '+scenario.jobStatus,async()=>{
    const h=fixture(scenario);

    const result=await createProductionJobOrdersService(h)
      .shortage(actor,body);

    assert.equal(result.success,true);
    assert.equal(h.committed(),true);
    assert.equal(h.rolledBack(),false);

    assert.equal(h.calls.filter(call=>
      call.sql.includes('INSERT INTO material_shortage_report')
    ).length,1);

    assert.equal(h.calls.filter(call=>
      call.sql.includes('INSERT INTO audit_event')
    ).length,1);

    assert.equal(h.calls.filter(call=>
      call.sql.includes('INSERT INTO notification')
    ).length,1);

    assert.equal(h.calls.some(call=>
      /UPDATE\s+raw_material/i.test(call.sql)
    ),false);
  });
}

for(const scenario of [
  {name:'unrelated material',jobMaterialIds:['102']},
  {name:'empty JO material list',jobMaterialIds:[]}
]) {
  test('Shortage rejects '+scenario.name,async()=>{
    const h=fixture({
      jobMaterialIds:scenario.jobMaterialIds
    });

    const result=await createProductionJobOrdersService(h)
      .shortage(actor,body);

    assert.equal(result.success,false);
    assert.equal(result.code,'VALIDATION_ERROR');
    assert.equal(h.committed(),false);
    assert.equal(h.rolledBack(),true);

    assert.equal(h.calls.some(call=>
      /^\s*(INSERT|UPDATE|DELETE)\b/i.test(call.sql)
    ),false);
  });
}
