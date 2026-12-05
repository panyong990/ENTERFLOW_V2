import test from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../app.js';

import {
  createOwnerEmployeeDirectoryRouter
} from './owner-employee-directory.routes.js';

import {
  createOwnerSalesService
} from '../phase2/owner-analytics-sales.js';

import { hasPermission } from '../config/permissions.js';

const roles = [
  'owner',
  'admin',
  'sales',
  'operations',
  'accounting',
  'production',
  'warehouse',
  'logistics',
  'client',
  'owner-client'
];

const tokens = new Map(
  roles.map((role,index)=>[
    (index+1).toString(16).repeat(64),role
  ])
);

const endpoints = [
  '/analytics/sales',
  '/analytics/sales/records'
];

const permissions = [
  'reports',
  'inquiries',
  'quotations',
  'orders',
  'clients'
];

async function harness(t, options={}) {

  const calls=[];
  const sqlCalls=[];

  // No real database access is allowed by this harness.
  const db={
    async getConnection() {
      sqlCalls.push('getConnection');
      throw new Error('PRIVATE_SQL_DATABASE_ERROR');
    }
  };

  const realService=createOwnerSalesService({
    db,
    clock:()=>new Date('2026-12-05T04:00:00Z')
  });

  const analyticsSalesService={

    async report(query) {
      calls.push({method:'report',query:{...query}});

      if (options.realService) {
        return realService.report(query);
      }

      return {
        success:true,
        data:{contract:'report'}
      };
    },

    async records(query) {
      calls.push({method:'records',query:{...query}});

      if (options.realService) {
        return realService.records(query);
      }

      return {
        success:true,
        data:{contract:'records'}
      };
    }
  };

  const router=createOwnerEmployeeDirectoryRouter({

    analyticsSalesService,

    validateSessionService:async token=>{
      const role=tokens.get(token);

      if (!role) return null;

      return {
        userId:'7',
        sessionId:'1',
        active:1,
        roleCode:role==='owner-client'?'owner':role,
        accountType:[
          'client','owner-client'
        ].includes(role)?'client':'employee'
      };
    },

    updateSessionActivityService:async()=>true,

    permissionChecker:(role,resource,action)=>
      resource!==options.deniedPermission &&
      hasPermission(role,resource,action)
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

  async function request(path,role='owner',method='GET') {

    const token=[...tokens].find(
      ([,name])=>name===role
    )?.[0];

    const response=await fetch(
      `http://127.0.0.1:${server.address().port}/api/owner${path}`,
      {
        method,
        headers:token
          ? {Cookie:`enterflow_session=${token}`}
          : {}
      }
    );

    const body=await response.text();

    let json=null;
    try { json=JSON.parse(body); } catch {}

    return {
      status:response.status,
      cache:response.headers.get('Cache-Control'),
      json,
      body
    };
  }

  return {calls,sqlCalls,request};
}

test('Owner Sales summary forwards reporting filters',async t=>{

  const h=await harness(t);

  const r=await h.request(
    endpoints[0]+'?month=2026-11&months=3'
  );

  assert.equal(r.status,200);
  assert.equal(r.cache,'no-store');
  assert.equal(r.json.success,true);
  assert.equal(r.json.data.contract,'report');

  assert.deepEqual(h.calls,[{
    method:'report',
    query:{month:'2026-11',months:'3'}
  }]);
});

test('Owner Sales Records forwards all supported filters',async t=>{

  const h=await harness(t);

  const r=await h.request(
    endpoints[1]+
    '?month=2026-12&months=6&section=quotations'+
    '&search=QT-001&page=2&pageSize=15'
  );

  assert.equal(r.status,200);
  assert.equal(r.cache,'no-store');
  assert.equal(r.json.success,true);
  assert.equal(r.json.data.contract,'records');

  assert.deepEqual(h.calls,[{
    method:'records',
    query:{
      month:'2026-12',
      months:'6',
      section:'quotations',
      search:'QT-001',
      page:'2',
      pageSize:'15'
    }
  }]);
});

for (const endpoint of endpoints) {

  test(`${endpoint} requires authentication`,async t=>{

    const h=await harness(t);
    const r=await h.request(endpoint,'unauthenticated');

    assert.equal(r.status,401);
    assert.equal(h.calls.length,0);
    assert.equal(h.sqlCalls.length,0);
  });

  for (const role of roles.filter(role=>role!=='owner')) {

    test(`${endpoint} denies ${role}`,async t=>{

      const h=await harness(t);
      const r=await h.request(endpoint,role);

      assert.equal(r.status,403);
      assert.equal(h.calls.length,0);
      assert.equal(h.sqlCalls.length,0);
    });
  }

  for (const permission of permissions) {

    test(`${endpoint} requires ${permission} read`,async t=>{

      const h=await harness(t,{
        deniedPermission:permission
      });

      const r=await h.request(endpoint);

      assert.equal(r.status,403);
      assert.equal(h.calls.length,0);
    });
  }

  test(`${endpoint} has no mutation routes`,async t=>{

    const h=await harness(t);

    for (const method of [
      'POST','PUT','PATCH','DELETE'
    ]) {

      const r=await h.request(endpoint,'owner',method);

      assert.equal(r.status,404,method);
    }

    assert.equal(h.calls.length,0);
    assert.equal(h.sqlCalls.length,0);
  });

  test(`${endpoint} rejects invalid reporting filters`,async t=>{

    const h=await harness(t,{realService:true});

    for (const query of [
      '?month=2027-01',
      '?month=invalid',
      '?month=2026-11&month=2026-12',
      '?months=5',
      '?months=6&months=12',
      '?unexpected=1'
    ]) {

      const r=await h.request(endpoint+query);

      assert.equal(r.status,400,query);
      assert.equal(r.json.code,'VALIDATION_ERROR');
    }

    assert.equal(h.sqlCalls.length,0);
  });

  test(`${endpoint} sanitizes database failure`,async t=>{

    const h=await harness(t,{realService:true});

    const r=await h.request(endpoint);

    assert.equal(r.status,503);
    assert.equal(r.json.code,'SERVICE_UNAVAILABLE');
    assert.equal(r.json.data,undefined);
    assert.equal(h.sqlCalls.length,1);

    assert.doesNotMatch(
      r.body,
      /PRIVATE_SQL|DATABASE_ERROR|SELECT|password/i
    );
  });
}

test('Sales Records rejects invalid record filters before SQL',async t=>{

  const h=await harness(t,{realService:true});

  for (const query of [
    '?section=unknown',
    '?section=inquiries&section=quotations',
    '?page=0',
    '?pageSize=101',
    '?pageSize=1&pageSize=2',
    '?search=%20%20',
    '?search='+'a'.repeat(101)
  ]) {

    const r=await h.request(endpoints[1]+query);

    assert.equal(r.status,400,query);
    assert.equal(r.json.code,'VALIDATION_ERROR');
  }

  assert.equal(h.sqlCalls.length,0);
});

test('Sales summary rejects Records-only filters',async t=>{

  const h=await harness(t,{realService:true});

  for (const query of [
    '?section=inquiries',
    '?page=1',
    '?pageSize=15',
    '?search=client'
  ]) {

    const r=await h.request(endpoints[0]+query);

    assert.equal(r.status,400,query);
    assert.equal(r.json.code,'VALIDATION_ERROR');
  }

  assert.equal(h.sqlCalls.length,0);
});