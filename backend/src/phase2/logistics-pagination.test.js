import test from 'node:test';
import assert from 'node:assert/strict';
import {createLogisticsService} from '../services/logistics.service.js';
import {createDeliveryOperations} from './logistics.js';
import {fixture,actor} from '../../test/phase2-service-fixture.mjs';

const employee=actor('logistics');
function harness() {
  const calls=[];
  const records=Array.from({length:260},(_,n)=>({id:String(n+1),status:n<130?(n%2?'pending':'in_transit'):(n%2?'delivered':'picked_up'),handed:true,printed:true,receipt:true,cancelled:false,companyName:n===124?'Outside first hundred':'Customer',recent:n%3===0}));
  records.push({id:'901',status:'pending',handed:false},{id:'902',status:'pending',handed:true,printed:false},{id:'903',status:'pending',handed:true,printed:true,receipt:false},{id:'904',status:'cancelled',handed:true,printed:true,receipt:true});
  const db={async getConnection(){return {release(){},destroy(){},async query(){},async rollback(){},async execute(sql,p){
    calls.push({sql,p});
    assert.equal((sql.match(/\?/g)??[]).length,p.length);
    assert.match(sql,/delivery\.handed_off/);assert.match(sql,/hw.printed_at IS NOT NULL/);assert.match(sql,/hd.storage_status='available'/);
    let found=records.filter(r=>r.handed&&r.printed&&r.receipt&&(sql.includes("d.status IN ('pending','in_transit')")?['pending','in_transit']:['delivered','picked_up']).includes(r.status));
    let index=0;
    if(sql.includes('d.status=?')){const status=p[index++];found=found.filter(r=>r.status===status);}
    if(sql.includes('LOCATE(')){const q=p[index];index+=5;found=found.filter(r=>r.companyName.toLowerCase().includes(q.toLowerCase()));}
    if(sql.includes('UTC_TIMESTAMP()')){assert.ok([0,6,29].includes(p[index]));found=found.filter(r=>r.recent);}
    if(sql.startsWith('SELECT COUNT')){assert.match(sql,/COUNT\(DISTINCT d.delivery_id\)/);return [[{total:String(found.length)}]];}
    assert.match(sql,/ORDER BY .* DESC,d.delivery_id DESC LIMIT \? OFFSET \?/s);
    found.sort((a,b)=>Number(b.id)-Number(a.id));
    return [found.slice(Number(p.at(-1)),Number(p.at(-1))+Number(p.at(-2)))];
  }};}};
  return {service:createLogisticsService({db}),calls};
}
for(const view of ['active','history'])test(`${view}: complete dataset over 100, 10 per page, unique IDs, accurate total and out-of-range clamp`,async()=>{
  const h=harness(),ids=[];
  for(let page=1;page<=13;page++){
    const r=await h.service.listShipments(employee,{view,page:String(page),pageSize:'10'});
    assert.equal(r.success,true);assert.equal(r.data.total,130);assert.equal(r.data.page,page);assert.equal(r.data.items.length,10);ids.push(...r.data.items.map(r=>r.id));
  }
  assert.equal(new Set(ids).size,130);
  const last=await h.service.listShipments(employee,{view,page:'99',pageSize:'10'});assert.equal(last.data.page,13);assert.equal(last.data.items.length,10);
});
test('search outside first 100 and status/date filters precede both count and page selection',async()=>{
  const h=harness();
  const r=await h.service.listShipments(employee,{view:'active',q:'outside first hundred'});assert.equal(r.data.total,1);assert.equal(r.data.items[0].id,'125');
  for(const period of ['today','7days','30days']){
    const r=await h.service.listShipments(employee,{view:'active',status:'pending',dateFilter:period});assert.equal(r.success,true);assert.equal(r.data.total,22);assert.ok(r.data.items.every(r=>r.status==='pending'&&r.recent));
  }
  const empty=await h.service.listShipments(employee,{view:'history',q:'no match'});assert.equal(empty.data.total,0);assert.deepEqual(empty.data.items,[]);assert.equal(empty.data.page,1);
});
test('invalid pagination, unknown filters and unauthorized users fail closed',async()=>{
  for(const query of [{view:'bad'},{view:'active',page:'0'},{view:'active',page:'1.5'},{view:'active',pageSize:'101'},{view:'active',page:'1e2'},{view:'active',status:'cancelled'},{view:'active',dateFilter:'year'},{view:'active',userId:'10'},{view:'active',q:['x']},{view:'active',q:'x'.repeat(255)}]){
    const h=harness();assert.equal((await h.service.listShipments(employee,query)).code,'VALIDATION_ERROR');assert.equal(h.calls.length,0);
  }
  const h=harness();assert.equal((await h.service.listShipments(actor('operations'),{view:'active'})).code,'FORBIDDEN');assert.equal(h.calls.length,0);
});
test('history sorts and filters by recorded completion, never created/updated timestamps',async()=>{
  const h=harness();await h.service.listShipments(employee,{view:'history',dateFilter:'today'});
  const sql=h.calls.at(-1).sql;
  assert.match(sql,/done.action='delivery.status_changed'/);assert.match(sql,/d.delivered_date/);assert.doesNotMatch(sql.slice(sql.lastIndexOf('ORDER BY')),/created_at|updated_at/);
});
for(const role of ['operations','owner','warehouse','accounting','admin'])test(`${role} cannot execute Logistics writes`,async()=>{
  const db={getConnection(){throw Error('Must not acquire');}},s=createDeliveryOperations({db});
  for(const result of [await s.update(actor(role),'41',{status:'delivered',receivedBy:'Recipient'}),await s.sendToClient(actor(role),'41',{confirmed:true}),await s.signedReceipt(actor(role),'41',{documentId:'51'})])assert.equal(result.code,'FORBIDDEN');
});
test('authorized dispatch/completion/tracking retain transactional audit, handoff and payment boundary',async()=>{
  const eta=new Date(Date.now()+28800000+86400000).toISOString().slice(0,10);
  const trackingLink='https://carrier.com/track/new-delivery';
  for(const [previous,body,method='Lalamove'] of [['pending',{status:'in_transit',estimatedDeliveryDate:eta},'Company Vehicle'],['pending',{status:'in_transit'}],['in_transit',{status:'delivered',receivedBy:'Recipient'}],['in_transit',{status:'picked_up',receivedBy:'Recipient'}],['pending',{trackingLink}]]){
    const h=fixture({role:'logistics',handler(sql,p){
      if(sql.includes('SELECT d.* FROM delivery d')){assert.match(sql,/delivery.handed_off/);return [{status:previous,jo_id:'31',tracking_link:null}];}
      if(sql.includes('SELECT CAST(q.inquiry_id AS CHAR) id FROM delivery'))return [{id:'19'}];
      if(sql.includes('SELECT dm.method_name method')){
        assert.deepEqual(p,['41']);
        return [{method,estimatedDate:null}];
      }
      if(sql.includes('SELECT COUNT(*) n FROM job_order_item'))return [{n:1}];
      if(sql.startsWith('UPDATE delivery')){
        if(body.status==='in_transit'){
          assert.match(sql,/estimated_delivery_date=COALESCE/);
          assert.equal(p[1],body.estimatedDeliveryDate??null);
        }
        return {affectedRows:1,warningStatus:0};
      }
    }});
    const r=await createDeliveryOperations({db:h.db}).update(employee,'41',body);assert.equal(r.success,true,JSON.stringify(r));
    if(body.trackingLink){
      const saved=h.calls.find(call=>call.sql==='UPDATE delivery SET tracking_link=? WHERE delivery_id=?');
      assert.deepEqual(saved.params,[trackingLink,'41']);
      assert.equal(r.data.trackingLink,trackingLink);
    }
    if(body.status==='in_transit'){
      assert.equal(r.data.estimatedDeliveryDate,body.estimatedDeliveryDate??null);
    }
    assert.ok(h.calls.some(c=>c.sql.startsWith('INSERT INTO audit_event')));
    assert.ok(!h.calls.some(c=>c.sql.startsWith('UPDATE sales_invoice')));
  }
});
test('new Warehouse delivery can persist a real courier tracking URL on its generated delivery ID',async()=>{
  const trackingLink='https://carrier.com/track/new-jo-73';
  const h=fixture({role:'warehouse',handler(sql,p){
    if(sql.includes('SELECT CAST(q.inquiry_id AS CHAR) id FROM job_order'))return [{id:'19'}];
    if(sql.startsWith('SELECT * FROM job_order'))return [{status:'ready_for_dispatch'}];
    if(sql.includes('FROM delivery_method WHERE'))return [{delivery_method_id:'82'}];
    if(sql.startsWith('INSERT INTO delivery('))return {insertId:'9007199254741201',affectedRows:1,warningStatus:0};
    if(sql.startsWith('SELECT quantity FROM job_order_item'))return [{quantity:'5'}];
    if(sql.startsWith('SELECT COALESCE(SUM(di.quantity)'))return [{quantity:'0'}];
    if(sql.startsWith('INSERT INTO delivery_item'))return {insertId:'1',affectedRows:1,warningStatus:0};
  }});
  const result=await createDeliveryOperations({db:h.db}).create(actor('warehouse'),{
    jobOrderId:'31',deliveryMethodId:'82',items:[{jobOrderItemId:'71',quantity:2}],trackingLink
  });
  assert.equal(result.success,true,JSON.stringify({result,calls:h.calls}));
  assert.equal(result.data.id,'9007199254741201');
  const saved=h.calls.find(call=>call.sql.startsWith('INSERT INTO delivery('));
  assert.match(saved.sql,/tracking_link\)/);
  assert.equal(saved.params.at(-1),trackingLink);
});
test('invalid transitions and missing recipients roll back without writes',async()=>{
  for(const [previous,body] of [['delivered',{status:'in_transit'}],['pending',{status:'delivered',receivedBy:'Recipient'}],['in_transit',{status:'picked_up',receivedBy:''}]]){
    const h=fixture({role:'logistics',handler(sql){if(sql.includes('SELECT d.* FROM delivery d'))return [{status:previous,jo_id:'31'}];if(sql.includes('SELECT CAST(q.inquiry_id AS CHAR) id FROM delivery'))return [{id:'19'}];}});
    const r=await createDeliveryOperations({db:h.db}).update(employee,'41',body);assert.equal(r.success,false);h.assertRolledBack();assert.equal(h.state.writes.length,0);
  }
});

function signedHarness({own=true,sent=true,partial=false,existing=null}={}) {
  let submitted=existing;
  const h=fixture({role:'logistics',handler(sql,p,state){
    if(sql.includes('SELECT CAST(q.inquiry_id AS CHAR) id FROM delivery'))return [{id:'19'}];
    if(sql.startsWith('SELECT r.delivery_receipt_id'))return [{delivery_receipt_id:'61',officialDocumentId:'51',jobOrderId:'31',deliveryStatus:'in_transit'}];
    if(sql.startsWith('SELECT audit_event_id'))return sent?[{audit_event_id:'91'}]:[];
    if(sql.startsWith('SELECT document_id FROM document')){assert.deepEqual(p,['71','9','41']);assert.match(sql,/uploaded_by_user_id=\?/);assert.match(sql,/delivery.document_uploaded/);return own?[{document_id:'71'}]:[];}
    if(sql.includes('FROM signed_delivery_receipt')&&sql.includes('ORDER BY signed_dr_id'))return submitted?[submitted]:[];
    if(sql.startsWith('INSERT INTO signed_delivery_receipt')){submitted={id:'81',documentId:p[1],receivedAt:'2026-12-05T08:00:00Z'};state.writes.push({sql,params:p});return {affectedRows:1,warningStatus:0,insertId:'81'};}
    if(sql.startsWith('SELECT received_at receivedAt'))return [{receivedAt:submitted.receivedAt}];
    if(sql.startsWith('SELECT COUNT(*) n'))return [{n:sql.includes('AND ji.quantity>')?(partial?1:0):2}];
    if(sql.startsWith('UPDATE delivery')||sql.startsWith('UPDATE job_order')||sql.startsWith('UPDATE sales_invoice')){state.writes.push({sql,params:p});return {affectedRows:1,warningStatus:0};}
  }});
  return {...h,submit:()=>createDeliveryOperations({db:h.db}).signedReceipt(employee,'41',{documentId:'71'})};
}
test('signed receipt confirms delivery, audits employee, and begins terms only with complete signed quantity coverage',async()=>{
  for(const partial of [false,true]){
    const h=signedHarness({partial}),r=await h.submit();assert.equal(r.success,true,JSON.stringify(r));assert.equal(r.data.fulfillmentCompleted,!partial);assert.equal(r.data.documentId,'71');
    assert.equal(h.wrote('sales_invoice').length,partial?0:1);
    assert.ok(h.calls.some(c=>c.sql.includes("confirmationSource")||c.params?.some(p=>typeof p==='string'&&p.includes('signed_delivery_receipt'))));
    for(const write of h.wrote('audit_event'))assert.equal(write.params[0],'9');
  }
});
test('signed receipt ownership/handoff/client-send boundaries reject invalid uploads without writes',async()=>{
  for(const options of [{own:false},{sent:false}]){const h=signedHarness(options),r=await h.submit();assert.equal(r.code,'NOT_FOUND');h.assertRolledBack();}
});
test('signed receipt retries reuse original identity and different documents conflict',async()=>{
  const h=signedHarness(),first=await h.submit(),second=await h.submit();assert.equal(first.success,true);assert.equal(second.data.alreadySubmitted,true);assert.equal(second.data.id,first.data.id);assert.equal(h.wrote('signed_delivery_receipt').length,1);
  const conflict=signedHarness({existing:{id:'81',documentId:'72',receivedAt:'2026-12-05T08:00:00Z'}});assert.equal((await conflict.submit()).code,'CONFLICT');conflict.assertRolledBack();
});
