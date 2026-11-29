import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchNotificationEvent} from './notification-events.js';
import {audit,transaction,ok} from './core.js';
import {fixture,actor} from '../../test/phase2-service-fixture.mjs';

for(const [action,roles] of [
  ['inquiry.submitted',['owner','operations']],
  ['job_order.created',['owner','operations']],
  ['quotation.accepted',['sales']],
  ['quotation.rejected',['sales']],
  ['purchase_order.received',['owner','operations','sales']],
  ['payment.proof_submitted',['owner','operations','accounting']],
  ['quotation.sent',['owner','operations','sales']],
  ['invoice.issued',['owner','operations','accounting']],
  ['payment.proof_verified',['owner','operations','sales']],
])test(`${action} dispatches MAIN recipients once per subject with parameterized SQL`,async()=>{
  const calls=[],notifications=new Map();
  const c={async execute(sql,p){
    calls.push({sql,p});
    if(sql.includes('FROM user_account u JOIN role r')){assert.deepEqual(p,roles);assert.match(sql,/u.status='active'/);return [[{id:'71'},{id:'71'}]];}
    if(sql.startsWith('SELECT quotation_no'))return [[{reference:'QT-legacy'}]];
    if(sql.startsWith('SELECT YEAR(jo_date)'))return [[{referenceYear:2026}]];
    if(sql.includes('FROM proof_of_payment'))return [[{invoiceId:'9007199254740993'}]];
    if(sql.startsWith('SELECT CAST(cu.'))return [[{id:'91'}]];
    assert.match(sql,/^INSERT INTO notification.*WHERE NOT EXISTS/);
    assert.equal((sql.match(/\?/g)??[]).length,p.length);
    const key=JSON.stringify(p.slice(0,4));notifications.set(key,p);
    return [{affectedRows:1}];
  }};
  const event={action,subject:'9007199254740994',after:{inquiryId:'19'},actorRole:'client'};
  await dispatchNotificationEvent(c,event);await dispatchNotificationEvent(c,event);
  assert.equal(notifications.size,action==='purchase_order.received'?2:1);
  assert.ok([...notifications.values()].every(p=>['71','91'].includes(p[0])));
  assert.ok(calls.every(call=>!/^UPDATE|DELETE/.test(call.sql)));
});
test('unimplemented actions never fabricate notifications or recipients',async()=>{
  await dispatchNotificationEvent({execute(){throw new Error('Unexpected SQL');}},{action:'employee.updated',subject:'1'});
});
test('internal quotation rejection does not masquerade as a client decision',async()=>{
  await dispatchNotificationEvent({execute(){throw new Error('Unexpected SQL');}},{action:'quotation.rejected',subject:'31',actorRole:'sales'});
});
test('notification failure propagates so the existing business transaction can roll back',async()=>{
  await assert.rejects(dispatchNotificationEvent({async execute(sql){if(sql.startsWith('SELECT'))return [[{id:'71'}]];throw new Error('insert failed');}},
    {action:'invoice.issued',subject:'21'}),/insert failed/);
});
test('actual audit hook rolls back its transaction when notification persistence fails',async()=>{
  const h=fixture({failAt:/^INSERT INTO notification/,handler(sql){
    if(sql.includes('LOWER(r.role_name) IN'))return [{id:'71'}];
  }});
  const result=await transaction(h.db,actor('sales'),['sales'],async(c,a)=>{
    await audit(c,a,'invoice.issued','sales_invoice','21',null,{purchaseOrderId:'31'});
    return ok({id:'21'});
  });
  assert.equal(result.success,false);assert.equal(result.code,'SERVICE_UNAVAILABLE');h.assertRolledBack();
});
