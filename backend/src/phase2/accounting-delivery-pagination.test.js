import test from 'node:test';
import assert from 'node:assert/strict';
import {createShipmentReadService} from './logistics.js';
const actor={accountType:'employee',roleCode:'accounting',userId:'9'};
const records=Array.from({length:137},(_,n)=>({id:String(n+1),jobOrderId:'1',status:['pending','in_transit','delivered','picked_up','cancelled'][n%5],printed:n!==0,receipt:n%3!==0,signed:n%4===0,available:n%8!==0,received:n%12!==0,stamp:Math.floor(n/3),product:n===125?'Beyond first hundred':'Filter',companyName:`Client ${n+1}`}));
const eligible=r=>r.printed&&r.status!=='cancelled';
const signed=r=>r.receipt&&r.signed&&r.available&&r.received;
function fixture(query={}){
  const calls=[],events=[];
  const db={async getConnection(){return {query:async sql=>events.push(sql),rollback:async()=>events.push('rollback'),release:()=>events.push('release'),destroy:()=>events.push('destroy'),async execute(sql,p=[]){
    calls.push({sql,p});
    let all=records.filter(eligible);
    if(sql.startsWith('SELECT COUNT(DISTINCT CASE')){
      assert.match(sql,/COUNT\(DISTINCT CASE/);assert.match(sql,/sd.storage_status='available'/);assert.match(sql,/sr.received_at IS NOT NULL/);assert.match(sql,/d.status IN \('delivered','picked_up'\)/);
      return [[{ready:all.filter(r=>!r.receipt).length,generated:all.filter(r=>r.receipt).length,signed:all.filter(signed).length,fulfilled:all.filter(r=>signed(r)&&['delivered','picked_up'].includes(r.status)).length}]];
    }
    if(sql.includes('FROM waybill WHERE'))return [p.map(id=>({shipmentId:id,id,reference:'WB-'+id,printedAt:'2026-12-01'}))];
    if(sql.includes('FROM delivery_receipt WHERE'))return [all.filter(r=>p.includes(r.id)&&r.receipt).map(r=>({shipmentId:r.id,id:r.id,reference:'DR-'+r.id}))];
    if(sql.includes('FROM delivery_item di JOIN delivery d'))return [p.map(id=>({shipmentId:id,name:'Filter',quantity:'2'}))];
    if(query.deliveryId){assert.match(sql,/d.delivery_id=\?/);assert.ok(p.includes(query.deliveryId));all=all.filter(r=>r.id===query.deliveryId);}
    if(query.filter==='ready'){assert.match(sql,/NOT EXISTS\(SELECT 1 FROM delivery_receipt/);all=all.filter(r=>!r.receipt);}
    if(query.filter==='generated')all=all.filter(r=>r.receipt);
    if(query.filter==='signed')all=all.filter(signed);
    if(query.q){assert.ok(p.includes(query.q));assert.ok(!sql.includes(query.q));assert.match(sql,/LOWER\(ji.item_name\)/);assert.match(sql,/LOWER\(w.waybill_no\)/);all=all.filter(r=>`${r.product} ${r.companyName}`.toLowerCase().includes(query.q.toLowerCase()));}
    if(sql.startsWith('SELECT COUNT(DISTINCT d.delivery_id)'))return [[{total:String(all.length)}]];
    assert.match(sql,/ORDER BY COALESCE\(d.dispatch_date,/);assert.match(sql,/d.delivery_id (ASC|DESC) LIMIT \? OFFSET \?$/);
    const dir=query.sort==='oldest'?1:-1;all.sort((a,b)=>dir*(a.stamp-b.stamp||Number(a.id)-Number(b.id)));
    assert.equal(p.at(-2),'6');return [all.slice(Number(p.at(-1)),Number(p.at(-1))+6).map(r=>({...r}))];
  }};}};
  return {calls,events,service:createShipmentReadService({db,roleCode:'accounting',printedWaybillOnly:true})};
}
test('over 100 eligible rows paginate in stable six-card pages without duplicates; bulk queries stay bounded',async()=>{
  const ids=[];let summary;
  for(let page=1;page<=19;page++){
    const query={view:'page',page:String(page),pageSize:'6'},h=fixture(query),r=await h.service.listShipments(actor,query);
    assert.equal(r.success,true);const d=r.data;assert.equal(d.total,109);assert.equal(d.items.length,page===19?1:6);ids.push(...d.items.map(r=>r.id));
    summary??=d.summary;assert.deepEqual(d.summary,summary);assert.equal(h.calls.length,6);
    assert.deepEqual(h.events,['SET TRANSACTION ISOLATION LEVEL REPEATABLE READ','START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY','rollback','release']);
    assert.ok(!h.calls.some(c=>/delivery.handed_off/.test(c.sql.split(' WHERE ').at(-1))));
  }
  assert.equal(ids.length,new Set(ids).size);assert.equal(ids.length,109);
});
for(const filter of ['all','ready','generated','signed'])test(`accurate ${filter} totals and global KPI independence`,async()=>{
  const q={view:'page',filter},h=fixture(q),r=await h.service.listShipments(actor,q);assert.equal(r.success,true);
  const all=records.filter(eligible),expected=all.filter(r=>filter==='all'||filter==='ready'&&!r.receipt||filter==='generated'&&r.receipt||filter==='signed'&&signed(r));
  assert.equal(r.data.total,expected.length);assert.equal(r.data.summary.ready,all.filter(r=>!r.receipt).length);
  assert.equal(r.data.summary.fulfilled,all.filter(r=>signed(r)&&['delivered','picked_up'].includes(r.status)).length);
  assert.equal(h.calls[0].p.length,0);assert.ok(!h.calls[0].sql.includes('LIMIT'));assert.ok(r.data.items.every(r=>expected.some(e=>e.id===r.id)));
});
test('search beyond first 100, literal parameters, oldest/newest tie ordering, and out-of-range clamp',async()=>{
  const query={view:'page',q:'Beyond first hundred',page:'999'},r=await fixture(query).service.listShipments(actor,query);assert.equal(r.data.total,1);assert.equal(r.data.page,1);assert.equal(r.data.items[0].id,'126');
  const oldest={view:'page',sort:'oldest'},a=await fixture(oldest).service.listShipments(actor,oldest),b=await fixture().service.listShipments(actor,{view:'page'});assert.notEqual(a.data.items[0].id,b.data.items[0].id);
  const empty={view:'page',q:"%'_ SQL literal"},h=fixture(empty),e=await h.service.listShipments(actor,empty);assert.equal(e.data.total,0);assert.equal(e.data.page,1);assert.equal(h.calls.length,2);
});
test('validation and authorization fail before projection SQL',async()=>{
  for(const query of [{view:'bad'},{view:'page',page:'0'},{view:'page',page:'1.5'},{view:'page',page:'100001'},{view:'page',pageSize:'100'},{view:'page',filter:'fulfilled'},{view:'page',sort:'DROP'},{view:'page',q:['bad']},{view:'page',q:'x'.repeat(255)},{view:'page',unexpected:'x'}]){
    const h=fixture(query),r=await h.service.listShipments(actor,query);assert.equal(r.success,false);assert.equal(r.code,'VALIDATION_ERROR');assert.equal(h.calls.length,0);
  }
  for(const a of [{...actor,roleCode:'operations'},{...actor,roleCode:'logistics'},{...actor,accountType:'client'},{...actor,userId:9}]){const h=fixture(),r=await h.service.listShipments(a,{view:'page'});assert.equal(r.code,'FORBIDDEN');assert.equal(h.calls.length,0);}
});
test('KPI projection avoids item/receipt join fanout and treats deliveries sharing one JO independently',async()=>{
  const h=fixture(),r=await h.service.listShipments(actor,{view:'page'});assert.ok(r.data.summary.fulfilled>1);
  const sql=h.calls[0].sql;assert.equal((sql.match(/COUNT\(DISTINCT CASE/g)||[]).length,4);assert.match(sql,/THEN d\.delivery_id END\) AS `fulfilled`/);assert.ok(!sql.includes('SUM(di.quantity)'));assert.match(sql,/d.status<>'cancelled'/);
});

test('notification selects an exact eligible delivery beyond page one using bound SQL and global summary',async()=>{
  const query={view:'page',deliveryId:'126'},h=fixture(query),r=await h.service.listShipments(actor,query);
  assert.equal(r.success,true);assert.equal(r.data.total,1);assert.equal(r.data.items[0].id,'126');assert.deepEqual(h.calls[0].p,[]);
  for(const deliveryId of ['0','1 OR 1=1','18446744073709551616']){
    const bad=fixture(),result=await bad.service.listShipments(actor,{view:'page',deliveryId});
    assert.equal(result.code,'VALIDATION_ERROR');assert.equal(bad.calls.length,0);
  }
});
