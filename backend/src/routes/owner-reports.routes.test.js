import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../app.js';
import {hasPermission} from '../config/permissions.js';
import {createOwnerEmployeeDirectoryRouter} from './owner-employee-directory.routes.js';
import {reportsFixture} from '../../test/owner-reports-fixtures.mjs';

const keys=['revenue','sales','production','inventory','logistics','payments','executive'];
const roles=['owner','admin','sales','operations','accounting','production','warehouse','logistics','client','owner-client'];
const tokens=new Map(roles.map((role,i)=>[(i+1).toString(16).repeat(64),role]));
const permissions={revenue:['reports','orders','clients','payments'],sales:['reports','inquiries','quotations','orders','clients'],
  production:['reports','orders','production','clients'],inventory:['reports','inventory','orders','production'],
  logistics:['reports','orders','deliveries','clients'],payments:['reports','orders','clients','payments'],
  executive:['reports','inquiries','quotations','orders','clients','production','inventory','deliveries','payments']};
async function harness(t,{denied,failure=false,incomplete=false}={}){
  let calls=0;
  const load=(key,query)=>{
    calls++;
    if(failure)return {success:false,code:'SERVICE_UNAVAILABLE'};
    const r=reportsFixture(query.month);
    if(incomplete){r.revenue.records.items=[];r.sales.records.purchaseOrders=[];r.production.schedule.scheduled++;
      r.inventory.movements.totalRecords++;r.logistics.metrics.completed++;r.payments.paymentTransactions=[];}
    return {success:true,data:key==='executive'?r:r[key]};
  };
  const router=createOwnerEmployeeDirectoryRouter({
    reportSource:{async report(key,query){return load(key,query);}},
    logisticsAnalyticsService:{async report(query){return load('logistics',query);}},
    validateSessionService:async token=>{
      const role=tokens.get(token);if(!role)return null;
      return {userId:'8',sessionId:'1',active:1,roleCode:role==='owner-client'?'owner':role,
        accountType:['client','owner-client'].includes(role)?'client':'employee'};
    },updateSessionActivityService:async()=>true,
    permissionChecker:(role,resource,action)=>resource!==denied && hasPermission(role,resource,action)
  });
  const server=await new Promise(resolve=>{const s=createApp({ownerEmployeeDirectory:router}).listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  return {calls:()=>calls,async request(key,role='owner',query='month=2026-12',method='GET'){
    const token=[...tokens].find(([,value])=>value===role)?.[0];
    return fetch('http://127.0.0.1:'+server.address().port+'/api/owner/reports/'+key+'?'+query,
      {method,headers:token?{Cookie:'enterflow_session='+token}:{}});
  }};
}
for(const key of keys){
  test(key+': authorized HTTP route exports one PDF/CSV bundle with safe headers',async t=>{
    const h=await harness(t);const response=await h.request(key);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    const {data}=await response.json();
    assert.equal(h.calls(),1);
    assert.equal(data.pdf.filename,'EnterFlow_'+key[0].toUpperCase()+key.slice(1)+'_2026-12.pdf');
    assert.ok(Buffer.from(data.pdf.base64,'base64').subarray(0,5).equals(Buffer.from('%PDF-')));
    assert.equal(Buffer.from(data.csv.base64,'base64').toString('utf8').charCodeAt(0),0xFEFF);
  });
  test(key+': HTTP authentication, all other roles and owner client accounts are denied',async t=>{
    const h=await harness(t);
    assert.equal((await h.request(key,'anonymous')).status,401);
    for(const role of roles.filter(r=>r!=='owner'))assert.equal((await h.request(key,role)).status,403,role);
    assert.equal(h.calls(),0);
  });
  for(const permission of permissions[key]){
    test(key+': missing '+permission+' read permission is denied before loading data',async t=>{
      const h=await harness(t,{denied:permission});
      assert.equal((await h.request(key)).status,403);assert.equal(h.calls(),0);
    });
  }
  test(key+': strict reporting periods, duplicate and unknown query parameters',async t=>{
    const h=await harness(t);
    for(const query of ['', 'month=2026-13','month=2099-01','month=2026-2','month=2026-12&month=2026-11','month=2026-12&search=x'])
      assert.equal((await h.request(key,'owner',query)).status,400,query);
    assert.equal(h.calls(),0);
    assert.equal((await h.request(key,'owner','month=2000-01')).status,200);
  });
  for(const kind of ['failure','incomplete']){
    test(key+': '+kind+' source returns 503 without records or exports',async t=>{
      const h=await harness(t,{[kind]:true});const res=await h.request(key);
      assert.equal(res.status,503);const body=await res.json();assert.equal(body.data,undefined);
      assert.doesNotMatch(JSON.stringify(body),/Synthetic|base64|infrastructure/);
    });
  }
  test(key+': mutation methods cannot generate reports',async t=>{
    const h=await harness(t);
    for(const method of ['POST','PUT','PATCH','DELETE']){
      const response=await h.request(key,'owner','month=2026-12',method);
      assert.ok([403,404].includes(response.status));
    }
    assert.equal(h.calls(),0);
  });
}
