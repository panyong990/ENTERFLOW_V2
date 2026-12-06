import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalesDashboardService } from './sales-dashboard.service.js';

const now = new Date('2026-12-06T06:00:00Z');
function harness({fail=false,rollbackFails=false,records=[{kind:'guard',payload:{invalidEvents:'0'}}]}={}) {
  const calls=[];
  const c={
    async query(sql) { calls.push(sql); return [[],[]]; },
    async execute(sql) {
      calls.push(sql);
      if(fail) throw Error('private failure');
      if(sql.includes('pendingInquiries')) return [[{pendingInquiries:'1',quotationsSent:0,purchaseOrdersReceived:0,activePurchaseOrders:0}]];
      if(sql.includes('invoice_events')) return [records];
      if(sql.includes('FROM purchase_order p')) return [[]];
      if(sql.includes('FROM job_order')) return [[{status:'prepared',total:'2'}]];
      throw Error('Unexpected SQL');
    },
    async rollback() {calls.push('ROLLBACK'); if(rollbackFails) throw Error('rollback failed');},
    release(){calls.push('RELEASE');}, destroy(){calls.push('DESTROY');}
  };
  return {calls,db:{getConnection:async()=>c},clock:()=>now};
}
test('Sales returns aggregate-only verified collections, explicit six-month zeros and one Manila cutoff',async()=>{
  const h=harness(); const result=await createSalesDashboardService(h).dashboard();
  assert.equal(result.success,true);
  assert.equal(result.data.pendingInquiries,1);
  assert.equal(result.data.currentMonthVerifiedRevenue,'0.00');
  assert.equal(result.data.verifiedRevenue,'0.00');
  assert.deepEqual(result.data.monthlyVerifiedRevenue.map(r=>r.month),['2026-07','2026-08','2026-09','2026-10','2026-11','2026-12']);
  assert.ok(result.data.monthlyVerifiedRevenue.every(r=>r.amount==='0.00'));
  assert.equal(result.data.generatedAt,now.toISOString());
  assert.equal(result.data.weekStart,'2026-11-30');
  assert.deepEqual(result.data.productionStages,[{status:'prepared',total:2}]);
  assert.equal(result.data.invoices,undefined); assert.equal(result.data.payments,undefined);
  assert.equal(h.calls[0],'SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  assert.equal(h.calls[1],'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
  assert.deepEqual(h.calls.slice(-2),['ROLLBACK','RELEASE']);
  assert.doesNotMatch(h.calls.join(' '),/date_paid|received_date|INSERT |UPDATE |DELETE /);
});
test('Query failure rolls back and fails without disclosing records',async()=>{
  const h=harness({fail:true});
  assert.deepEqual(await createSalesDashboardService(h).dashboard(),{success:false,code:'SERVICE_UNAVAILABLE'});
  assert.deepEqual(h.calls.slice(-2),['ROLLBACK','RELEASE']);
});
test('Financial audit failures never become fabricated zero collections',async()=>{
  const h=harness({records:[{kind:'guard',payload:{invalidEvents:'1'}}]});
  assert.equal((await createSalesDashboardService(h).dashboard()).success,false);
});
test('Rollback failure discards the connection',async()=>{
  const h=harness({rollbackFails:true});
  assert.equal((await createSalesDashboardService(h).dashboard()).success,false);
  assert.ok(h.calls.includes('DESTROY'));
});
