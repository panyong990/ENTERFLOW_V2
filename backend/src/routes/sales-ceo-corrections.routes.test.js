import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import {createSalesRouter} from './sales.routes.js';
import {createOwnerEmployeeDirectoryRouter} from './owner-employee-directory.routes.js';
import {hasPermission} from '../config/permissions.js';
const ownerPaths=['/analytics/sales/workflow-records','/analytics/sales/inquiries/9007199254740993/summary'];
async function harness(t,{role='owner',accountType='employee',denied='',failure=false}={}){
 const calls=[]; const service={};
 for(const method of ['workflowRecords','inquirySummary','dashboard']) service[method]=async(...args)=>{calls.push({method,args});return failure?{success:false,code:'SERVICE_UNAVAILABLE'}:{success:true,data:{method}};};
 const opts={validateSessionService:async token=>token==='a'.repeat(64)?{userId:'1',sessionId:'1',active:1,roleCode:role,accountType}:null,updateSessionActivityService:async()=>true,permissionChecker:(r,resource,action)=>resource!==denied&&hasPermission(r,resource,action)};
 const app=express();
 app.use('/owner',createOwnerEmployeeDirectoryRouter({...opts,analyticsSalesService:service}));
 app.use('/sales',createSalesRouter({...opts,dashboardService:service}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
 t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 return {calls,request:(path,auth=true)=>fetch(`http://127.0.0.1:${server.address().port}${path}`,{headers:auth?{Cookie:'enterflow_session='+'a'.repeat(64)}:{}})};
}
for(const path of ownerPaths) {
 test('CEO new endpoint requires authenticated owner employee: '+path,async t=>{
  for(const role of ['admin','sales','operations','accounting','production','warehouse','logistics','client']){
   const h=await harness(t,{role}); assert.equal((await h.request('/owner'+path)).status,403);assert.equal(h.calls.length,0);
  }
  const h=await harness(t);assert.equal((await h.request('/owner'+path,false)).status,401);
  const client=await harness(t,{accountType:'client'});assert.equal((await client.request('/owner'+path)).status,403);
 });
 for(const denied of ['reports','inquiries','quotations','orders','clients','payments','production','deliveries']) test('CEO '+path+' enforces '+denied,async t=>{
  const h=await harness(t,{denied});assert.equal((await h.request('/owner'+path)).status,403);assert.equal(h.calls.length,0);
 });
 test('CEO endpoint forwards scope, uses no-store, and sanitizes unavailable data: '+path,async t=>{
  const h=await harness(t);const r=await h.request('/owner'+path+'?month=2026-12'); assert.equal(r.status,200); assert.equal(r.headers.get('cache-control'),'no-store');
  assert.equal(h.calls.length,1);
  if (path.includes('/inquiries/')) assert.deepEqual(h.calls[0].args,['9007199254740993']);
  else assert.deepEqual({...h.calls[0].args[0]},{month:'2026-12'});
  const failed=await harness(t,{failure:true});const response=await failed.request('/owner'+path); assert.equal(response.status,503); assert.equal((await response.json()).data,undefined);
 });
}
test('Sales dashboard preserves authentication, every role restriction and original read permissions',async t=>{
 for(const role of ['owner','admin','operations','accounting','production','warehouse','logistics','client']) {
  const h=await harness(t,{role});assert.equal((await h.request('/sales/dashboard')).status,403);assert.equal(h.calls.length,0);
 }
 const h=await harness(t,{role:'sales'});assert.equal((await h.request('/sales/dashboard',false)).status,401);assert.equal((await h.request('/sales/dashboard')).status,200);
 const client=await harness(t,{role:'sales',accountType:'client'});assert.equal((await client.request('/sales/dashboard')).status,403);
 for(const denied of ['inquiries','quotations','orders','clients']){const blocked=await harness(t,{role:'sales',denied});assert.equal((await blocked.request('/sales/dashboard')).status,403);assert.equal(blocked.calls.length,0);}
});
