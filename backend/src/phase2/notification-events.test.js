import test from 'node:test';
import assert from 'node:assert/strict';
import {dispatchNotificationEvent} from './notification-events.js';
import {audit,transaction,ok} from './core.js';
import {fixture,actor} from '../../test/phase2-service-fixture.mjs';

for(const [action,roles] of [
  ['inquiry.submitted',['owner','operations','sales']],
  ['job_order.created',['owner','operations','production']],
  ['quotation.accepted',['sales']],
  ['quotation.rejected',['sales']],
  ['purchase_order.received',['owner','operations','sales']],
  ['payment.proof_submitted',['owner','operations','accounting']],
  ['quotation.sent',['owner','operations']],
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
    if(sql.includes('FROM signed_delivery_receipt sr JOIN delivery_receipt'))return [[{deliveryId:'9007199254740994',jobId:'9007199254740993',referenceYear:2026}]];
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
test('Warehouse stock response notifies only the active Sales requester with an actionable reference',async()=>{
  const calls=[];const c={async execute(sql,p){calls.push({sql,p});
    if(sql.includes('FROM stock_request sr JOIN inquiry'))return [[{userId:'71',inquiryReference:'INQ-008',status:'update_requested'}]];
    assert.match(sql,/^INSERT INTO notification.*WHERE NOT EXISTS/);assert.deepEqual(p.slice(0,4),['71','Stock Request needs review',
      'SR-31: INQ-008. Warehouse reported insufficient or unverified stock; review the latest quantities. 2 material lines reviewed.','stock_request']);
    return [{affectedRows:1}];
  }};
  const event={action:'stock_request.processed',subject:'31',after:{status:'update_requested',observations:[{},{}]},actorRole:'warehouse'};
  await dispatchNotificationEvent(c,event);await dispatchNotificationEvent(c,event);
  assert.equal(calls.filter(call=>call.sql.startsWith('INSERT INTO notification')).length,2);
  assert.ok(calls[0].sql.includes("LOWER(r.role_name)='sales'"));
});
test('Sales stock request notifies active Warehouse users once with exact request identity',async()=>{
  const calls=[];const c={async execute(sql,p){calls.push({sql,p});
    if(sql.includes('FROM stock_request sr JOIN inquiry'))return [[{inquiryReference:'INQ-008'}]];
    if(sql.includes("LOWER(r.role_name)='warehouse'"))return [[{id:'81'},{id:'82'}]];
    assert.match(sql,/^INSERT INTO notification.*WHERE NOT EXISTS/);
    assert.deepEqual(p.slice(1,4),['Sales stock request received','SR-31: INQ-008. Sales submitted a stock request for Warehouse review.','sales']);
    assert.equal(p[0],p[4]);
    return [{affectedRows:1}];
  }};
  await dispatchNotificationEvent(c,{action:'stock_request.created',subject:'31',actorRole:'sales'});
  assert.deepEqual(calls.filter(call=>call.sql.startsWith('INSERT INTO notification')).map(call=>call.p[0]),['81','82']);
  const before=calls.length;
  await dispatchNotificationEvent(c,{action:'stock_request.created',subject:'31',actorRole:'warehouse'});
  assert.equal(calls.length,before,'Warehouse-originated requests must not notify their own role');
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
test('signed receipt notification carries its exact Delivery Receipt target for Accounting navigation',async()=>{
  const calls=[];
  const c={async execute(sql,p){calls.push({sql,p});
    if(sql.includes('FROM user_account u JOIN role r'))return [[{id:'71'}]];
    if(sql.includes('FROM signed_delivery_receipt sr JOIN delivery_receipt'))return [[{deliveryId:'42',jobId:'19',referenceYear:2026}]];
    assert.match(sql,/^INSERT INTO notification.*WHERE NOT EXISTS/);
    assert.match(p[2],/Delivery #42: JO-2026-0019: Signed Delivery Receipt received/);
    return [{affectedRows:1}];
  }};
  await dispatchNotificationEvent(c,{action:'delivery_receipt.signed',subject:'9007199254740994',actorRole:'logistics'});
  assert.equal(calls.filter(call=>call.sql.startsWith('INSERT INTO notification')).length,1);
});
test('unimplemented actions never fabricate notifications or recipients',async()=>{
  await dispatchNotificationEvent({execute(){throw new Error('Unexpected SQL');}},{action:'employee.updated',subject:'1'});
  await dispatchNotificationEvent({execute(){throw new Error('Unexpected SQL');}},{action:'delivery.status_changed',subject:'1'});
  await dispatchNotificationEvent({execute(){throw new Error('Unexpected SQL');}},{action:'waybill.printed',subject:'1'});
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
