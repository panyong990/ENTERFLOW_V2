import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../app.js';
import {createOwnerEmployeeDirectoryRouter} from './owner-employee-directory.routes.js';
import {hasPermission} from '../config/permissions.js';
import {productionReportingPeriod} from '../phase2/owner-analytics-production.js';

const endpoint='/api/owner/analytics/production/stage-performance';

const roles=[
  'owner','admin','sales','operations',
  'accounting','production','warehouse',
  'logistics','client','owner-client'
];

const tokens=new Map(roles.map((role,i)=>[
  (i+1).toString(16).repeat(64),role
]));

async function harness(t,denied=null){
  const calls=[];

  const router=createOwnerEmployeeDirectoryRouter({
    analyticsProductionService:{
      async report(query){
        calls.push(query);

        const period=productionReportingPeriod(query);

        if(!period)
          return {success:false,code:'VALIDATION_ERROR'};

        return {
          success:true,
          data:{month:period.month}
        };
      }
    },
    validateSessionService:async token=>{
      const role=tokens.get(token);
      if(!role) return null;

      return {
        userId:'7',
        sessionId:'1',
        active:1,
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

  async function request(role='owner',query='?month=2026-12',method='GET'){
    const token=[...tokens].find(([,r])=>r===role)?.[0];

    return fetch(
      'http://127.0.0.1:'+server.address().port+endpoint+query,
      {
        method,
        headers:token?{Cookie:'enterflow_session='+token}:{}
      }
    );
  }

  return {calls,request};
}

test('CEO can read selected reporting month',async t=>{
  const h=await harness(t);
  const r=await h.request();

  assert.equal(r.status,200);
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.equal((await r.json()).data.month,'2026-12');
  assert.equal(h.calls.length,1);
});

test('Unauthenticated requests are rejected',async t=>{
  const h=await harness(t);
  assert.equal((await h.request('anonymous')).status,401);
  assert.equal(h.calls.length,0);
});

test('Other roles cannot access CEO stage analytics',async t=>{
  const h=await harness(t);

  for(const role of roles.filter(r=>r!=='owner')){
    assert.equal((await h.request(role)).status,403,role);
  }

  assert.equal(h.calls.length,0);
});

for(const permission of ['reports','orders','production']){
  test('Requires '+permission+' read permission',async t=>{
    const h=await harness(t,permission);
    assert.equal((await h.request()).status,403);
    assert.equal(h.calls.length,0);
  });
}

test('Invalid reporting month is rejected',async t=>{
  const h=await harness(t);

  assert.equal(
    (await h.request('owner','?month=2026-13')).status,400
  );
});

test('Endpoint does not support business mutations',async t=>{
  const h=await harness(t);

  for(const method of ['POST','PUT','PATCH','DELETE']){
    assert.equal(
      (await h.request('owner','',method)).status,404
    );
  }

  assert.equal(h.calls.length,0);
});
