import test from 'node:test';
import assert from 'node:assert/strict';
import {runDeliveryIntegrationAudit} from './delivery-integration-audit.mjs';

function fixture(failTable) {
  const calls=[],events=[];
  const names=['delivery_method','inquiry','quotation','purchase_order','job_order','sales_invoice','payment_transaction','audit_event'];
  const c={connection:{stream:{authorized:true,getProtocol:()=> 'TLSv1.3'}},
    async query(sql){calls.push(sql);return [[]];},
    async execute(sql,params){
      calls.push(sql);
      if(sql.includes('information_schema.TABLES')) {
        assert.ok(params.every(name=>names.includes(name)||name==='quotation_addon'));
        return [names.map(tableName=>({tableName}))];
      }
      if(sql===`SHOW COLUMNS FROM ${failTable}`)throw Object.assign(new Error('SECRET_PASSWORD_MUST_NOT_ESCAPE'),{code:'ER_NO_SUCH_TABLE'});
      if(sql.startsWith('SHOW COLUMNS'))return [[{Field:'after_value',Type:'json',Null:'YES'}]];
      assert.doesNotMatch(sql,/\bFROM quotation_addon\b/);
      assert.match(sql,/^SELECT/);
      return [[]];
    },async rollback(){calls.push('ROLLBACK');},release(){calls.push('RELEASE');}};
  return {calls,events,pool:{getConnection:async()=>c},runtime:{phase2:{shared:true}},log:event=>events.push(event)};
}
test('audit discovers only named business tables and skips absent quotation addon',async()=>{
  const f=fixture();
  assert.equal(await runDeliveryIntegrationAudit(f.pool,f.runtime,{log:f.log}),true);
  assert.ok(f.events.some(e=>e.stage==='discover_business_tables'&&e.missing.includes('quotation_addon')));
  assert.ok(f.events.some(e=>e.table==='quotation_addon'&&e.querySkipped));
  assert.equal(f.events.at(-1).seeding,'not_started');
  assert.ok(f.calls.every(sql=>!/^INSERT|UPDATE|DELETE|CREATE|ALTER|DROP/.test(sql)));
});
test('audit identifies failed stage/table and never reaches seeding after a read failure',async()=>{
  const f=fixture('quotation');
  assert.equal(await runDeliveryIntegrationAudit(f.pool,f.runtime,{seed:true,log:f.log}),false);
  assert.deepEqual(f.events.at(-1),{auditFailed:true,stage:'inspect_columns',table:'quotation',code:'ER_NO_SUCH_TABLE',seeding:'not_started',referenceInsertsAttempted:false,orderAndFinancialWrites:0});
  assert.doesNotMatch(JSON.stringify(f.events),/SECRET_PASSWORD/);
  assert.equal(f.calls.at(-1),'RELEASE');
});
