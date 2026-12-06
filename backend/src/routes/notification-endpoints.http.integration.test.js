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
  const calls=[],records=[{id:'9007199254740993',userId:'9',title:role==='client'?'Delivery update':'Job order prepared',message:legacy,type:role==='client'?'delivery':'production',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null},
    {id:'92',userId:'10',title:'Other recipient',message:'Private',type:'system',isRead:0,createdAt:'2026-11-29T00:00:00Z',readAt:null}];
  const visible=(sql,r)=>r.userId==='9'
    &&(!sql.includes("notification_type IN ('payment','payments','receipt','invoice','delivery','logistics')")||['payment','payments','receipt','invoice','delivery','logistics'].includes(r.type))
    &&(!sql.includes("notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','delivery','logistics','waybill')")||['inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','delivery','logistics','waybill'].includes(r.type));
  const db={async getConnection(){return {release(){},async execute(sql,p){
    calls.push({sql,p});
    if(sql.startsWith('SELECT COUNT(*)')){const selected=records.filter(r=>r.userId===p[0]&&visible(sql,r));return [[{total:selected.length,unread:selected.filter(r=>!r.isRead).length}]];}
    if(sql.startsWith('SELECT CAST(n.notification_id'))return [records.filter(r=>r.userId===p[0]&&visible(sql,r)).map(r=>({...r}))];
    if(sql.includes('FROM job_order WHERE jo_no IN'))return [[{id:'1',referenceYear:2026,legacyReference:legacy}]];
    if(sql.startsWith('UPDATE notification')){const r=records.find(r=>r.id===p[0]&&r.userId===p[1]&&visible(sql,r));if(r){r.isRead=1;r.readAt??='2026-11-30T00:00:00Z';}return [{affectedRows:r?1:0}];}
    throw new Error('Unhandled isolated notification SQL');
  }};}};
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
  const h=await harness(t,role);const read=['owner','operations','sales','production','warehouse','accounting','client'].includes(role);
  const response=await h.request();assert.equal(response.status,read?200:403);
  if(read){const {data}=await response.json();assert.equal(data.unreadCount,role==='accounting'?0:1);assert.equal(data.items.length,role==='accounting'?0:1);if(role!=='accounting'){assert.equal(data.items[0].message,'JO-2026-0001');assert.equal(data.items[0].id,'9007199254740993');}}
  const update=read&&role!=='sales'&&role!=='accounting';assert.equal((await h.request('/9007199254740993/read',{method:'PATCH'})).status,role==='accounting'?404:update?200:403);
  if(update){assert.equal((await (await h.request()).json()).data.unreadCount,0);const at=h.records[0].readAt;await h.request('/9007199254740993/read',{method:'PATCH'});assert.equal(h.records[0].readAt,at);assert.equal((await h.request('/92/read',{method:'PATCH'})).status,404);assert.equal(h.records[1].isRead,0);}
  assert.ok(!h.calls.some(c=>/^INSERT INTO notification/.test(c.sql)));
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
