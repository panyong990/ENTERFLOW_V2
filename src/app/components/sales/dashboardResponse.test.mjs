import test from 'node:test';
import assert from 'node:assert/strict';
import {validateSalesDashboard} from './dashboardResponse.mjs';
export const fixture=()=>({pendingInquiries:1,quotationsSent:0,purchaseOrdersReceived:6,activePurchaseOrders:1,verifiedRevenue:'1234955.68',currentMonthVerifiedRevenue:'1234955.68',monthlyVerifiedRevenue:['07','08','09','10','11','12'].map(m=>({month:'2026-'+m,amount:m==='12'?'1234955.68':'0.00'})),weeklyOrders:[{date:'2026-11-30',orders:2},{date:'2026-12-04',orders:4}],productionStages:[],generatedAt:'2026-12-06T06:00:00.000Z',timezone:'Asia/Manila',reportingMonth:'2026-12',weekStart:'2026-11-30',asOfDate:'2026-12-06'});
test('Valid counts, legitimate zeros, historical series and exact strings survive validation',()=>{
 const r=fixture(); assert.equal(validateSalesDashboard(r),r); assert.equal(r.quotationsSent,0);
});
for(const key of Object.keys(fixture())) test('Missing required field rejected: '+key,()=>{
 const r=fixture(); delete r[key]; assert.throws(()=>validateSalesDashboard(r));
});
for(const value of [-1,NaN,Infinity,1.5,'0',null,undefined]) test('Invalid counts rejected: '+String(value),()=>{
 assert.throws(()=>validateSalesDashboard({...fixture(),pendingInquiries:value}));
});
for(const value of ['', ' ', 'NaN','Infinity','-1.00','1e4','1.001',0,null]) test('Invalid monetary values rejected: '+String(value),()=>{
 assert.throws(()=>validateSalesDashboard({...fixture(),currentMonthVerifiedRevenue:value}));
});
for(const mutate of [r=>r.monthlyVerifiedRevenue.pop(),r=>r.monthlyVerifiedRevenue[0].month='2026-12',r=>r.monthlyVerifiedRevenue[0].amount='',r=>r.verifiedRevenue='0.00',r=>r.currentMonthVerifiedRevenue='0.00',r=>r.weeklyOrders.push(r.weeklyOrders[0]),r=>r.weeklyOrders[0].date='2026-11-29',r=>r.weeklyOrders[0].orders=-1,r=>r.weeklyOrders[0].orders=7,r=>r.productionStages=[{status:'unknown',total:0}],r=>r.productionStages=[{status:'prepared',total:0},{status:'prepared',total:0}],r=>r.generatedAt='2026-02-30T06:00:00.000Z',r=>r.weekStart='2026-11-29']) test('Contradictory or malformed series rejected: '+String(mutate),()=>{
 const r=fixture(); mutate(r); assert.throws(()=>validateSalesDashboard(r));
});
