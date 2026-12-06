// HTTP -> real controllers/service -> isolated in-memory SQL double. No MySQL.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createPhase2OperationsRouter} from './phase2-operations.routes.js';
import {createClientRouter} from './client.routes.js';
import {createSalesRouter} from './sales.routes.js';
import {createSalesNotificationsService} from '../phase2/notifications.js';
const legacy='JO-642aac8c-cef0-47a5-b59d-b31775ff2eaa';
async function harness(t,role='production',surface='phase2') {
  const calls=[],records=[{id:'9007199254740993',userId:'9',title:role==='client'?'Delivery update':role==='sales'?'Stock Request response received':role==='accounting'?'Payment proof submitted':role==='logistics'?'Delivery handed off':'Job order prepared',message:role==='accounting'?'INV-001':role==='logistics'?'Delivery #9007199254740999: Ready for Logistics dispatch.':legacy,type:role==='client'?'delivery':role==='sales'?'stock_request':role==='accounting'?'payment':role==='logistics'?'delivery':'production',deliveryId:role==='logistics'?'9007199254740999':undefined,isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null},
    {id:'92',userId:'10',title:'Other recipient',message:'Private',type:'system',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null}];
  if(role==='warehouse')records.push({id:'93',userId:'9',title:'Unrelated payment',message:'Private',type:'payments',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null});
  if(role==='production')records.push({id:'94',userId:'9',title:'Unrelated payment',message:'Private',type:'payments',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null});
  if(role==='logistics')records.push({id:'95',userId:'9',title:'Unrelated payment',message:'Private',type:'payments',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null},{id:'96',userId:'9',title:'Production stage update',message:'Private',type:'production',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null});
  const visible=(sql,r)=>r.userId==='9'
    &&(!sql.includes("notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','stock_request','warehouse','inventory','production','delivery','logistics','waybill')")||['inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','stock_request','warehouse','inventory','production','delivery','logistics','waybill'].includes(r.type))
    &&(!sql.includes("notification_type IN ('payment','payments','receipt','invoice','delivery','logistics')")||['payment','payments','receipt','invoice','delivery','logistics'].includes(r.type))
    &&(!sql.includes("notification_type IN ('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production')")||['sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production'].includes(r.type))
    &&(!sql.includes("notification_type IN ('production','warehouse')")||['production','warehouse'].includes(r.type))
    &&(!sql.includes("notification_type IN ('delivery','logistics','waybill','warehouse')")||['delivery','logistics','waybill','warehouse'].includes(r.type))
    &&(!sql.includes("notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','delivery','logistics','waybill')")||['inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','delivery','logistics','waybill'].includes(r.type))
    &&(!sql.includes("notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','stock_request','warehouse','inventory')")||['inquiry','quotation','purchase_order','cancellation','sales','payment','payments','stock_request','warehouse','inventory'].includes(r.type));
  const db={async getConnection(){return {release(){},async execute(sql,p){
    calls.push({sql,p});
    if(sql.startsWith('SELECT COUNT(*)')){const selected=records.filter(r=>r.userId===p[0]&&visible(sql,r));return [[{total:selected.length,unread:selected.filter(r=>!r.isRead).length}]];}
    if(sql.startsWith('SELECT CAST(n.notification_id'))return [records.filter(r=>r.userId===p[0]&&visible(sql,r)).map(r=>({...r}))];
    if(sql.includes('FROM job_order WHERE jo_no IN'))return [[{id:'1',referenceYear:2026,legacyReference:legacy}]];
    if(sql.startsWith('UPDATE notification')){
      const all=sql.includes('WHERE user_id=? AND is_read=0'),user=all?p[0]:p[1];
      const selected=records.filter(r=>r.userId===user&&(!all?r.id===p[0]:!r.isRead)&&visible(sql,r));
      for(const r of selected){r.isRead=1;r.readAt??='2026-11-30T00:00:00Z';}
      return [{affectedRows:selected.length}];
    }
    throw new Error('Unhandled isolated notification SQL');
  }};}};
  if(role==='owner'||role==='operations')records.push({id:'97',userId:'9',title:'Internal system notice',message:'Not a management notification',type:'system',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null});
  const options={db,notificationsService:createSalesNotificationsService({db}),appOrigin:'http://localhost:3107',
    validateSessionService:async token=>token==='a'.repeat(64)?{userId:'9',sessionId:'19',roleCode:role,accountType:role==='client'?'client':'employee',clientId:role==='client'?'29':null,active:1,mustChangePassword:0}:null,
    updateSessionActivityService:async()=>true};
  const app=express();app.use('/api/'+surface,surface==='client'?createClientRouter(options):surface==='sales'?createSalesRouter(options):createPhase2OperationsRouter(options));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {calls,records,async request(path='',{method='GET',auth=true,origin='http://localhost:3107'}={}){
    return fetch(`http://127.0.0.1:${server.address().port}/api/${surface}/notifications${path}`,{method,headers:{...(auth?{Cookie:'enterflow_session='+'a'.repeat(64)}:{}),Origin:origin,'Content-Type':'application/json'}});
  }};
}
for(const role of ['owner','operations','sales','production','warehouse','logistics','accounting','admin','client'])test(`${role} notification endpoints preserve actual RBAC and recipient scope`,async t=>{
  const h=await harness(t,role);const read=['owner','operations','sales','production','warehouse','logistics','accounting','client'].includes(role);
  const response=await h.request();assert.equal(response.status,read?200:403);
  if(read){const {data}=await response.json();assert.equal(data.unreadCount,1);assert.equal(data.items.length,1);assert.equal(data.items[0].message,role==='accounting'?'INV-001':role==='logistics'?'Delivery #9007199254740999: Ready for Logistics dispatch.':'JO-2026-0001');assert.equal(data.items[0].id,'9007199254740993');}
  const update=read;assert.equal((await h.request('/9007199254740993/read',{method:'PATCH'})).status,update?200:403);
  if(update){assert.equal((await (await h.request()).json()).data.unreadCount,0);const at=h.records[0].readAt;await h.request('/9007199254740993/read',{method:'PATCH'});assert.equal(h.records[0].readAt,at);assert.equal((await h.request('/92/read',{method:'PATCH'})).status,404);assert.equal(h.records[1].isRead,0);}
  if(role==='warehouse'){assert.match(h.calls[0].sql,/notification_type IN \('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production'\)/);assert.equal((await h.request('/93/read',{method:'PATCH'})).status,404);assert.equal(h.records[2].isRead,0);}
  if(role==='production'){assert.match(h.calls[0].sql,/notification_type IN \('production','warehouse'\)/);assert.equal((await h.request('/94/read',{method:'PATCH'})).status,404);assert.equal(h.records[2].isRead,0);}
  if(role==='logistics'){assert.match(h.calls[0].sql,/notification_type IN \('delivery','logistics','waybill','warehouse'\)/);assert.equal((await h.request('/95/read',{method:'PATCH'})).status,404);assert.equal((await h.request('/96/read',{method:'PATCH'})).status,404);assert.equal(h.records[2].isRead,0);assert.equal(h.records[3].isRead,0);}
  if(role==='owner'||role==='operations'){assert.match(h.calls[0].sql,/notification_type IN \('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','stock_request','warehouse','inventory','production','delivery','logistics','waybill'\)/);assert.equal((await h.request('/97/read',{method:'PATCH'})).status,404);assert.equal(h.records.at(-1).isRead,0);}
  assert.ok(!h.calls.some(c=>/^INSERT INTO notification/.test(c.sql)));
});
test('Sales mark-all endpoint persists all relevant unread rows for that user only',async t=>{
  const h=await harness(t,'sales');
  const response=await h.request('/read-all',{method:'PATCH'});
  assert.equal(response.status,200);assert.equal(h.records[0].isRead,1);assert.equal(h.records[1].isRead,0);
  assert.match(h.calls.at(-1).sql,/user_id=\? AND is_read=0/);
  assert.match(h.calls.at(-1).sql,/stock_request/);
});
test('Logistics mark-all endpoint persists only its own relevant delivery notifications',async t=>{
  const h=await harness(t,'logistics');
  const response=await h.request('/read-all',{method:'PATCH'});
  assert.equal(response.status,200);assert.equal(h.records[0].isRead,1);assert.equal(h.records[1].isRead,0);
  assert.equal(h.records[2].isRead,0);assert.equal(h.records[3].isRead,0);
  assert.match(h.calls.at(-1).sql,/user_id=\? AND is_read=0.*notification_type IN \('delivery','logistics','waybill','warehouse'\)/);
});
for(const role of ['owner','operations'])test(`${role} mark-all changes only authenticated management event rows`,async t=>{
  const h=await harness(t,role);
  const response=await h.request('/read-all',{method:'PATCH'});
  assert.equal(response.status,200);assert.equal(h.records[0].isRead,1);
  assert.equal(h.records[1].isRead,0);assert.equal(h.records.at(-1).isRead,0);
  assert.match(h.calls.at(-1).sql,/user_id=\? AND is_read=0.*notification_type IN \('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','stock_request','warehouse','inventory','production','delivery','logistics','waybill'\)/);
});
for(const surface of ['sales','client'])test(`${surface} dropdown/page endpoint uses centralized JO presentation`,async t=>{
  const h=await harness(t,surface,surface);
  assert.equal((await h.request('',{auth:false})).status,401);
  const response=await h.request('?q=JO-2026-0001&status=all&sort=created-desc&page=1&pageSize=25');
  assert.equal(response.status,200);const {data}=await response.json();assert.equal(data.items[0].message,'JO-2026-0001');
  assert.ok(data.items[0].searchText.includes(legacy));
  assert.equal((await h.request('?userId=10')).status,400);
});
test('untrusted origins cannot update notification state',async t=>{
  const h=await harness(t);assert.equal((await h.request('/9007199254740993/read',{method:'PATCH',origin:'https://untrusted.invalid'})).status,403);assert.equal(h.records[0].isRead,0);
});
