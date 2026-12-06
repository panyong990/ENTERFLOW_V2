import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../app.js';
import {hasPermission} from '../config/permissions.js';
import {ok,fail} from '../phase2/core.js';
import {productionReportingPeriod} from '../phase2/owner-analytics-production.js';
import {createOwnerEmployeeDirectoryRouter} from './owner-employee-directory.routes.js';

const roles=[
  'owner','admin','sales','operations','accounting',
  'production','warehouse','logistics','client','owner-client'
];

const tokens=new Map(
  roles.map((role,i)=>[(i+1).toString(16).repeat(64),role])
);

async function harness(t,denied){
  let calls=0;

  const router=createOwnerEmployeeDirectoryRouter({
    logisticsAnalyticsService:{
      async report(query){
        calls++;
        const period=productionReportingPeriod(query);
        return period
          ?ok({month:period.month,metrics:{pending:0,inTransit:0,completed:0}})
          :fail('VALIDATION_ERROR');
      }
    },
    validateSessionService:async token=>{
      const role=tokens.get(token);
      if(!role)return null;

      return {
        userId:'7',sessionId:'1',active:1,
        roleCode:role==='owner-client'?'owner':role,
        accountType:['client','owner-client'].includes(role)
          ?'client':'employee'
      };
    },
    updateSessionActivityService:async()=>true,
    permissionChecker:(role,resource,action)=>
      resource!==denied && hasPermission(role,resource,action)
  });

  const server=await new Promise(resolve=>{
    const instance=createApp({
      ownerEmployeeDirectory:router
    }).listen(0,'127.0.0.1',()=>resolve(instance));
  });

  t.after(()=>new Promise(resolve=>{
    server.close(resolve);
    server.closeAllConnections();
  }));

  async function request(role='owner',method='GET',month='2026-12'){
    const token=[...tokens].find(([,name])=>name===role)?.[0];

    return fetch(
      `http://127.0.0.1:${server.address().port}/api/owner/analytics/logistics?month=${month}`,
      {
        method,
        headers:token?{Cookie:`enterflow_session=${token}`}:{}
      }
    );
  }

  return {request,calls:()=>calls};
}

test('Authorized owner receives logistics report',async t=>{
  const h=await harness(t);
  const response=await h.request();

  assert.equal(response.status,200);
  assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.equal((await response.json()).data.month,'2026-12');
  assert.equal(h.calls(),1);
});

test('Unauthenticated requests are rejected',async t=>{
  const h=await harness(t);
  assert.equal((await h.request('anonymous')).status,401);
  assert.equal(h.calls(),0);
});

test('Other roles and client accounts are rejected',async t=>{
  const h=await harness(t);

  for(const role of roles.filter(r=>r!=='owner')){
    assert.equal((await h.request(role)).status,403,role);
  }

  assert.equal(h.calls(),0);
});

for(const permission of ['reports','deliveries','orders','clients']){
  test('Missing '+permission+' permission is rejected',async t=>{
    const h=await harness(t,permission);
    assert.equal((await h.request()).status,403);
    assert.equal(h.calls(),0);
  });
}

test('Invalid month is rejected',async t=>{
  const h=await harness(t);
  assert.equal((await h.request('owner','GET','2026-13')).status,400);
});

test('Logistics endpoint is read only',async t=>{
  const h=await harness(t);

  for(const method of ['POST','PUT','PATCH','DELETE']){
    assert.equal((await h.request('owner',method)).status,404);
  }

  assert.equal(h.calls(),0);
});
