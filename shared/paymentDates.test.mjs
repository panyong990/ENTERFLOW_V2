import test from 'node:test';import assert from 'node:assert/strict';
import {financialDaysRemaining,paymentCivilDate} from './paymentDates.mjs';
for(const zone of ['UTC','Asia/Manila','America/Los_Angeles','Pacific/Kiritimati'])test('financial calendar days are independent of host zone '+zone,()=>{
 const previous=process.env.TZ;process.env.TZ=zone;
 try{
  for(const due of ['2026-12-06','Dec 6, 2026',new Date('2026-12-06T00:00:00Z')]){
   assert.equal(paymentCivilDate(due),'2026-12-06');
   assert.equal(financialDaysRemaining(due,new Date('2026-12-06T15:59:59.999Z')),0);
   assert.equal(financialDaysRemaining(due,new Date('2026-12-06T16:00:00Z')),-1);
  }
  for(const invalid of ['2026-02-30','Feb 30, 2026','unknown',null])assert.equal(financialDaysRemaining(invalid),undefined);
 }finally{if(previous===undefined)delete process.env.TZ;else process.env.TZ=previous;}
});
