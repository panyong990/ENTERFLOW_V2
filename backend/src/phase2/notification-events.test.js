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
  ['payment.proof_verified',['owner','operations','sales','accounting']],
  ['delivery.created',['owner','operations','accounting']],
  ['delivery_receipt.signed',['owner','operations','accounting']],
])test(`${action} dispatches MAIN recipients once per subject with parameterized SQL`,async()=>{
  const calls=[],notifications=new Map();
  const c={async execute(sql,p){
    calls.push({sql,p});
    if(sql.includes('FROM user_account u JOIN role r')){assert.deepEqual(p,roles);assert.match(sql,/u.status='active'/);return [[{id:'71'},{id:'71'}]];}
    if(sql.startsWith('SELECT quotation_no'))return [[{reference:'QT-legacy'}]];
    if(sql.startsWith('SELECT YEAR(jo_date)'))return [[{referenceYear:2026}]];
    if(sql.includes('FROM delivery d JOIN job_order'))return [[{jobId:'1',referenceYear:2026,deliveryMethod:'Courier',itemLines:2}]];
    if(sql.includes('FROM signed_delivery_receipt sr JOIN delivery_receipt'))return [[{jobId:'9007199254740993',referenceYear:2026}]];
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
test('Warehouse handover creates one Accounting logistics notification with JO, delivery and handover details',async()=>{
  const calls=[];
  const c={async execute(sql,p){
    calls.push({sql,p});
    if(sql.includes('FROM user_account u JOIN role r')){assert.deepEqual(p,['owner','operations','accounting']);return [[{id:'71'},{id:'71'}]];}
    if(sql.includes('FROM delivery d JOIN job_order'))return [[{jobId:'1',referenceYear:2026,deliveryMethod:'Courier',itemLines:2}]];
    assert.match(sql,/^INSERT INTO notification.*WHERE NOT EXISTS/);
    assert.equal(p[0],'71');assert.equal(p[1],'Delivery Receipt ready for issuance');assert.equal(p[3],'delivery');
    assert.match(p[2],/Delivery #9007199254740994: JO-2026-0001/);
    assert.match(p[2],/Production handed over to Warehouse; 2 item lines via Courier/);
    return [{affectedRows:1}];
  }};
  const event={action:'delivery.created',subject:'9007199254740994',after:{inquiryId:'19',warehouseHandover:true},actorRole:'production'};
  await dispatchNotificationEvent(c,event);await dispatchNotificationEvent(c,event);
  const inserts=calls.filter(call=>call.sql.startsWith('INSERT INTO notification'));
  assert.equal(inserts.length,2);
  assert.ok(inserts.every(call=>call.sql.includes('WHERE NOT EXISTS')));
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
