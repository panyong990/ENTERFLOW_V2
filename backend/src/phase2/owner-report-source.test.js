import test from 'node:test';
import assert from 'node:assert/strict';
import {createOwnerReportSource, reportSnapshotAdapter, OWNER_REPORT_KEYS} from './owner-report-source.js';
import {financialFixture,catalog,now} from '../../test/owner-reports-fixtures.mjs';

function harness({count=0,badPage=false,sourceFailure=false,overflow=false}={}){
  const commands=[]; let releases=0,destroys=0,rollbacks=0;
  const finance=financialFixture();
  const financialRows=[...finance.invoices.map(payload=>({kind:'invoice',payload:{...payload,eventCount:'1',auditAmount:payload.amount}})),
    ...finance.payments.map(payload=>({kind:'payment',payload:{...payload,eventCount:'1',auditAmount:payload.amount}})),{kind:'guard',payload:{invalidEvents:'0'}}];
  const connection={
    async query(sql){commands.push(sql);return [[],[]];},
    async execute(options,params){
      const sql=options.sql;commands.push(sql);
      assert.ok(options.timeout>0 && options.timeout<=15000);
      if(sourceFailure)throw Error('synthetic private infrastructure detail');
      if(sql.includes('WITH invoice_events'))return [overflow?Array(20002).fill(financialRows[0]):financialRows,[]];
      if(sql.includes('SELECT COUNT(*) total FROM job_order'))return [[{total:count}],[]];
      if(sql.includes('j.jo_no legacyReference')){
        const limit=Number(params.at(-2)), offset=Number(params.at(-1));
        const length=badPage?0:Math.min(limit,count-offset);
        return [Array.from({length},(_,i)=>({
          id:String(i+offset+1),reference:'SYN-JO-'+(i+offset+1),status:'delivered',itemCount:1,firstItemName:'Synthetic Item',
          productionDueDate:'2026-12-03',completedAt:new Date('2026-12-03T02:00:00Z'),clientName:'Synthetic Client',
          pendingShortageCount:0,unresolvedShortageCount:0
        })),[]];
      }
      if(sql.includes('FROM production_stage WHERE'))return [catalog,[]];
      return [[],[]];
    },
    async rollback(){rollbacks++;},release(){releases++;},destroy(){destroys++;}
  };
  const service=createOwnerReportSource({db:{async getConnection(){return connection;}},clock:()=>now});
  return {service,commands,state:()=>({releases,destroys,rollbacks})};
}
for(const key of OWNER_REPORT_KEYS){
  test(key+': one read-only snapshot, existing source engines and safe cleanup',async()=>{
    const h=harness();
    const result=await h.service.report(key,{month:'2026-12'},{accountType:'employee',roleCode:'owner',userId:'8'});
    assert.equal(result.success,true);
    assert.equal(result.data.generatedAt,now.toISOString());
    assert.deepEqual(h.commands.slice(0,2),['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ','START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY']);
    assert.equal(h.commands.filter(sql=>sql.startsWith('START TRANSACTION')).length,1);
    assert.deepEqual(h.state(),{releases:1,destroys:0,rollbacks:1});
    assert.ok(h.commands.every(sql=>/^(SET TRANSACTION|START TRANSACTION|\s*SELECT|\s*WITH)/.test(sql)));
  });
  test(key+': invalid and future periods never acquire a connection',async()=>{
    const h=harness();
    for(const month of ['2026-13','2027-01','2026-2','1999-12',null,['2026-12']]){
      assert.equal((await h.service.report(key,{month},{})).success,false);
    }
    assert.equal(h.commands.length,0);
  });
  test(key+': API/source failures never return a partial snapshot',async()=>{
    const h=harness({sourceFailure:true});
    const result=await h.service.report(key,{month:'2026-12'},{accountType:'employee',roleCode:'owner'});
    assert.deepEqual(result,{success:false,code:'SERVICE_UNAVAILABLE'});
    assert.equal(h.state().destroys,1);
    assert.equal(h.state().releases,0);
  });
}
test('Production includes all 135 applicable records across pages in one snapshot',async()=>{
  const h=harness({count:135});
  const result=await h.service.report('production',{month:'2026-12'},{});
  assert.equal(result.success,true);
  assert.equal(result.data.schedule.scheduled,135);
  assert.equal(result.data.schedule.buckets.flatMap(row=>row.jobs).length,135);
  assert.equal(h.commands.filter(sql=>sql.includes('j.jo_no legacyReference')).length,2);
});
test('Production refuses incomplete pages and oversized scopes',async()=>{
  for(const options of [{count:135,badPage:true},{count:20001}]){
    const h=harness(options);
    assert.equal((await h.service.report('production',{month:'2026-12'},{})).success,false);
  }
});
test('Financial reports refuse over-limit sources instead of truncating',async()=>{
  for(const key of ['revenue','payments','executive']){
    const h=harness({overflow:true});
    assert.equal((await h.service.report(key,{month:'2026-12'},{})).success,false);
  }
});
test('Snapshot adapter rejects mutations, unknown boundaries, expired deadlines',async()=>{
  let calls=0;
  const c={async execute(){calls++;return [[],[]];}};
  const scoped=reportSnapshotAdapter(c,Date.now()+1000);
  await assert.rejects(()=>scoped.connection.execute('UPDATE raw_material SET qty_in_stock=0'));
  await assert.rejects(()=>scoped.connection.query('COMMIT'));
  await assert.rejects(()=>reportSnapshotAdapter(c,0).connection.execute('SELECT 1'));
  assert.equal(calls,0);
});
