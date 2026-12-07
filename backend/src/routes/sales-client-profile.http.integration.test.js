import test from 'node:test';import assert from 'node:assert/strict';import express from 'express';
import {createSalesRouter} from './sales.routes.js';import{hasPermission}from'../config/permissions.js';import{validateSalesClientProfileUpdate}from'../validation/sales-client-profile.validation.js';
const token='a'.repeat(64),revision='b'.repeat(64),id='9007199254740993';
async function fixture(t,{role='sales',accountType='employee',allowed=true,code}={}){
 const calls=[];const service={async updateProfile(actor,target,input){calls.push({actor,target,input});const v=validateSalesClientProfileUpdate(input);if(!v.success)return v;return code?{success:false,code}:{success:true,data:{id:target,profileRevision:'c'.repeat(64),...v.data.changes}};}};
 const router=createSalesRouter({service,validateSessionService:async value=>value===token?{userId:'2',sessionId:'3',active:1,roleCode:role,accountType}:null,updateSessionActivityService:async()=>true,permissionChecker:(r,resource,action)=>allowed&&hasPermission(r,resource,action)});
 const app=express();app.use('/api/sales',router);const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
 return {calls,request:(body={revision,changes:{industry:'Updated industry'}},options={})=>fetch(`http://127.0.0.1:${server.address().port}/api/sales/clients/${id}`,{method:'PATCH',headers:{Origin:process.env.APP_ORIGIN,'Content-Type':'application/json',Cookie:`enterflow_session=${token}`,...options.headers},body:typeof body==='string'?body:JSON.stringify(body)})};
}
test('Sales company profile HTTP denies missing session, all other roles, client accounts and missing permission before service access',async t=>{
 for(const role of ['admin','owner','operations','accounting','production','warehouse','logistics','client']){const h=await fixture(t,{role});assert.equal((await h.request()).status,403);assert.equal(h.calls.length,0);}
 for(const options of [{accountType:'client'},{allowed:false}]){const h=await fixture(t,options);assert.equal((await h.request()).status,403);assert.equal(h.calls.length,0);}
 const h=await fixture(t);assert.equal((await h.request(undefined,{headers:{Cookie:''}})).status,401);assert.equal(h.calls.length,0);
});
test('Sales company profile HTTP enforces origin, content type, valid JSON and bounded body',async t=>{
 const h=await fixture(t);for(const [body,headers,status] of [[undefined,{Origin:'http://evil.invalid'},403],[undefined,{'Content-Type':'text/plain'},415],['{',{},400],[{revision,changes:{industry:'x'.repeat(9000)}},{},413]])assert.equal((await h.request(body,{headers})).status,status);assert.equal(h.calls.length,0);
});
test('Sales company profile HTTP accepts only the five authorized fields with exact string identity and actor',async t=>{
 const h=await fixture(t);const changes={industry:'Manufacturing',addressLine1:'Road',addressLine2:null,cityProvince:'Caloocan',postalCode:'1400'};const response=await h.request({revision,changes});assert.equal(response.status,200);const data=await response.json();assert.equal(data.data.id,id);assert.deepEqual(h.calls[0],{actor:{userId:'2',sessionId:'3',roleCode:'sales',accountType:'employee',clientId:null,displayName:undefined,mustChangePassword:false},target:id,input:{revision,changes}});assert.match(response.headers.get('cache-control'),/no-store/);
});
test('Sales company profile HTTP rejects protected identity, contact, account, term and preference changes',async t=>{
 const h=await fixture(t);for(const field of ['companyName','contactPerson','email','phone','password','status','paymentTermCode','preferredDeliveryMethodId']){const r=await h.request({revision,changes:{[field]:'forbidden'}});assert.equal(r.status,400);assert.equal((await r.json()).code,'VALIDATION_ERROR');}
});
test('Sales company profile HTTP preserves stale-write and uncertain-outcome statuses without mutation retry',async t=>{
 for(const [code,status] of [['CONFLICT',409],['WRITE_OUTCOME_UNKNOWN',503],['NOT_FOUND',404],['SERVICE_UNAVAILABLE',503]]){const h=await fixture(t,{code});const r=await h.request();assert.equal(r.status,status);assert.equal((await r.json()).code,code);assert.equal(h.calls.length,1);}
});
