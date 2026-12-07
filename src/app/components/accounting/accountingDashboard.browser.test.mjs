import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import {installAccountingClock} from './revalidationClock.mjs';

// Real Dashboard, hook, adapter and Finance components; only unrelated stores
// and the notification bell are isolated. HTTP is intercepted; no DB is opened.
let browser, server, base;
before(async () => {
  const compiled = await build({
    stdin: { contents: `import React from 'react';import {createRoot} from 'react-dom/client';
      import {Dashboard} from './src/app/components/Dashboard.tsx';
      import {enableRealRequests} from './src/app/api/client.ts';
      const params=new URLSearchParams(location.search);enableRealRequests(params.get('mode')!=='demo');
      createRoot(document.getElementById('root')).render(<Dashboard variant={params.get('role')||'accounting'}/>);`, resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'import.meta.env.DEV': 'true' },
    loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
    plugins: [{ name: 'isolated-dashboard-stores', setup(b) {
      b.onResolve({ filter: /\/store\/(session|orders|materials)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      b.onResolve({ filter: /\/NotificationBell$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      b.onResolve({ filter: /\?url$/ }, args => ({ path: args.path, namespace: 'asset' }));
      b.onLoad({ filter: /.*/, namespace: 'asset' }, () => ({ contents: `export default '/unused-worker.mjs';`, loader: 'js' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ loader: 'js', contents:
        args.path.endsWith('/session') ? `export const useSession=()=>({mode:new URLSearchParams(location.search).get('mode')==='demo'?'demo':'real',role:new URLSearchParams(location.search).get('role')||'accounting',name:'Fixture User'});` :
        args.path.endsWith('/orders') ? `export const useOrders=()=>({inquiries:[],completedJOs:[]});export const PRODUCTION_STAGES=[];export const stageLabel=v=>v;` :
        args.path.endsWith('/materials') ? `export const useMaterials=()=>({rawMaterials:[],finishedGoods:[]});export const getFinishedGoodStockStatus=()=>({key:'in-stock'});export const getRawMaterialStockStatus=getFinishedGoodStockStatus;` :
        `export const NotificationBell=()=>null;`
      }));
    } }]
  });
  const css = await offlineBrowserCss();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type','text/javascript'); res.end(compiled.outputFiles[0].text); }
    else if (req.url === '/style.css') { res.setHeader('Content-Type','text/css'); res.end(css); }
    else { res.setHeader('Content-Type','text/html'); res.end('<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.ENTERFLOW_BROWSER_EXECUTABLE ? { executablePath: process.env.ENTERFLOW_BROWSER_EXECUTABLE } : {}) });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });

const row = { id:'9007199254740993',reference:'INV-9007199254740993',client:'Persisted Client',amount:'100.00',verifiedAmount:'20.00',outstandingAmount:'80.00',dueOn:'2026-12-05',paymentCycleStartedAt:'2026-11-20',paymentTermCode:'NET15',daysUntilDue:1,isOverdue:false,progressPercent:20 };
const data = { period:{today:'2026-12-04',monthStart:'2026-12-01',monthEndExclusive:'2027-01-01',timeZone:'Asia/Manila'},totalInvoices:3,totalBilled:'250.00',pendingCollection:'130.00',paidAndClosed:'100.00',pendingInvoiceCount:2,fulfillmentCompletedCount:4,totalReceivables:'130.00',collectedThisMonth:'20.00',overdueAmount:'80.00',partialPaymentsCount:1,overdueCount:1,collectedPaymentCount:1,upcomingDueDates:[{...row,id:'2',reference:'INV-002',amount:'50.00',verifiedAmount:'0.00',outstandingAmount:'50.00',progressPercent:0}],partialPayments:[{...row,dueOn:'2026-12-03',paymentCycleStartedAt:'2026-11-18',daysUntilDue:-1,isOverdue:true}] };
const empty = { ...data,totalInvoices:0,totalBilled:'0.00',pendingCollection:'0.00',paidAndClosed:'0.00',pendingInvoiceCount:0,fulfillmentCompletedCount:0,totalReceivables:'0.00',collectedThisMonth:'0.00',overdueAmount:'0.00',partialPaymentsCount:0,overdueCount:0,collectedPaymentCount:0,upcomingDueDates:[],partialPayments:[] };
const fulfill = (route, value, status=200) => route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data:value}:{success:false,message:'Unavailable'})});
async function pageFor(t, respond=route=>fulfill(route,data), query='', controlled=false) {
  const page = await browser.newPage({viewport:{width:1440,height:1100}});
  t.after(()=>page.close());
  if(controlled)await installAccountingClock(page);
  await page.route('**/api/**', respond);
  await page.goto(base+query);
  return page;
}

test('Finance auto refresh coalesces focus/visibility, skips hidden maintenance and retains exact financial snapshots on failure',async t=>{
  let calls=0,fail=false,active=0,maximum=0;
  const page=await pageFor(t,async route=>{assert.equal(route.request().method(),'GET');calls++;active++;maximum=Math.max(maximum,active);await new Promise(r=>setTimeout(r,100));active--;await fulfill(route,fail?null:data,fail?503:200);},'',true);
  await page.getByText('₱130.00',{exact:true}).waitFor();assert.equal(calls,1);
  await page.evaluate(()=>{window.accountingAdvance(16_000);window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForTimeout(180);assert.equal(calls,2);assert.equal(maximum,1);
  await page.evaluate(()=>{window.accountingHidden=true;window.accountingAdvance(60_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(calls,2);
  fail=true;await page.evaluate(()=>{window.accountingHidden=false;document.dispatchEvent(new Event('visibilitychange'));});await page.getByRole('alert').waitFor();assert.equal(calls,3);
  await page.getByText('₱130.00',{exact:true}).waitFor();assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'),'20');assert.match(await page.getByRole('alert').textContent(),/last successful/);
  fail=false;await page.getByRole('button',{name:'Retry Finance dashboard'}).click();await page.getByRole('alert').waitFor({state:'hidden'});assert.equal(calls,4);
});

test('Finance visible maintenance refreshes once per minute without full invoice/detail lists',async t=>{
  const paths=[];const page=await pageFor(t,route=>{paths.push(new URL(route.request().url()).pathname);return fulfill(route,data);},'',true);
  await page.getByText('₱130.00',{exact:true}).waitFor();await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);
  assert.deepEqual(paths,['/api/accounting/dashboard','/api/accounting/dashboard']);
});
test('Full Finance Dashboard connects all six original sections with a single request', async t => {
  const paths = [], errors = [];
  const page = await pageFor(t, route=>{paths.push(new URL(route.request().url()).pathname);return fulfill(route,data);});
  page.on('pageerror',error=>errors.push(error.message));
  await page.getByText('₱130.00',{exact:true}).waitFor();
  for (const title of ['Finance Dashboard','Total Receivables','Collected This Month','Overdue Amount','Partial Payments','Upcoming Due Dates · Next 7 Days','Partial Payments In Progress']) assert.equal(await page.getByText(title,{exact:true}).count(),1,title);
  assert.equal(await page.getByLabel('Philippine peso').count(),2);
  assert.deepEqual(paths,['/api/accounting/dashboard']);
  assert.equal(await page.getByText('Supported records are loaded',{exact:false}).count(),0);
  assert.equal(await page.getByText('₱80.00',{exact:true}).count(),1);
  assert.equal(await page.getByText('Due tomorrow',{exact:true}).count(),1);
  assert.equal(await page.getByText('Dec 5, 2026',{exact:true}).count(),1);
  assert.match(await page.locator('body').textContent(),/Balance: ₱80\.00 · Overdue/);
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'),'20');
  assert.deepEqual(errors,[]);
});
test('Loading cannot show fabricated zeros, empty results or Demo records', async t => {
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  const page = await pageFor(t,async route=>{await gate;await fulfill(route,data);});
  try {
    await page.getByText('Loading Finance dashboard...',{exact:true}).waitFor();
    const body = await page.locator('body').textContent();
    assert.doesNotMatch(body,/₱0\.00|No unsettled invoices|No partial payments|Maynilad|B\.E\. Aerospace/);
    assert.equal(await page.getByText('Loading...',{exact:true}).count(),4);
  } finally { release(); }
  await page.getByText('₱130.00',{exact:true}).waitFor();
});
test('Unavailable state and one retry reload all six sections together', async t => {
  let calls=0;
  const page=await pageFor(t,route=>++calls===1?fulfill(route,null,503):fulfill(route,data));
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText('Unavailable',{exact:true}).count(),4);
  assert.equal(await page.getByText('No partial payments in progress.',{exact:true}).count(),0);
  await page.getByRole('button',{name:'Retry Finance dashboard'}).click();
  await page.getByText('₱130.00',{exact:true}).waitFor();
  assert.equal(calls,2);
  assert.equal(await page.getByRole('alert').count(),0);
});
test('Genuine empty response renders zero metrics and both explicit empty lists', async t => {
  const page=await pageFor(t,route=>fulfill(route,empty));
  await page.getByText('No partial payments in progress.',{exact:true}).waitFor();
  assert.equal(await page.getByText('₱0.00',{exact:true}).count(),3);
  assert.equal(await page.getByText('No unsettled invoices due in the next 7 days.',{exact:true}).count(),1);
  assert.equal(await page.getByRole('alert').count(),0);
});
test('Malformed consolidated responses fail closed for every section', async t => {
  const page=await pageFor(t,route=>fulfill(route,{...data,collectedThisMonth:20}));
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText('₱130.00',{exact:true}).count(),0);
  assert.equal(await page.getByRole('progressbar').count(),0);
});

test('Contradictory financial responses fail closed', async t => {
  const cases = [
    {
      ...data,
      period: {...data.period, today:'2026-12-32'}
    },
    {
      ...data,
      period: {...data.period, monthEndExclusive:'2027-02-01'}
    },
    {
      ...data,
      partialPayments:[{
        ...data.partialPayments[0], outstandingAmount:'79.99'
      }]
    },
    {
      ...data,
      partialPayments:[{
        ...data.partialPayments[0], progressPercent:99
      }]
    },
    {
      ...data,
      upcomingDueDates:[row]
    },
    {
      ...data,
      overdueAmount:'79.99'
    },
    {
      ...data,
      collectedPaymentCount:0
    },
    {
      ...data,
      pendingCollection:'129.99',
      totalReceivables:'129.99'
    },
    {
      ...data,
      upcomingDueDates:[{
        ...data.upcomingDueDates[0], daysUntilDue:2
      }]
    }
  ];

  for (const invalid of cases) {
    const page = await pageFor(t, route => fulfill(route, invalid));
    try {
      await page.getByRole('alert').waitFor({timeout:10000});
      assert.equal(await page.getByText('Unavailable',{exact:true}).count(),4);
      assert.equal(await page.getByRole('progressbar').count(),0);
    } finally {
      await page.close();
    }
  }
});

test('A valid partial invoice can also appear in upcoming due dates', async t => {
  const valid = {
    ...data,
    totalInvoices:1,
    totalBilled:'100.00',
    pendingCollection:'80.00',
    paidAndClosed:'0.00',
    pendingInvoiceCount:1,
    totalReceivables:'80.00',
    overdueAmount:'0.00',
    overdueCount:0,
    upcomingDueDates:[row],
    partialPayments:[row]
  };

  const page = await pageFor(t, route => fulfill(route, valid));
  await page.getByText('Due tomorrow',{exact:true}).waitFor();
  assert.equal(await page.getByRole('progressbar').count(),1);
  assert.equal(await page.getByRole('alert').count(),0);
});

test('Large monetary values retain exact cents in the rendered cards', async t => {
  const page=await pageFor(t,route=>fulfill(route,{...data,totalBilled:'9007199254741113.11',pendingCollection:'9007199254740993.11',totalReceivables:'9007199254740993.11'}));
  await page.getByText('₱9,007,199,254,740,993.11',{exact:true}).waitFor();
});
test('Demo Mode preserves MAIN data/layout and makes no Accounting API requests', async t => {
  const paths=[];
  const page=await pageFor(t,route=>{paths.push(route.request().url());return fulfill(route,data);},'?mode=demo');
  await page.getByText('Partial Payments In Progress',{exact:true}).waitFor();
  assert.ok((await page.locator('body').textContent()).includes('SI-2026-9533'));
  assert.deepEqual(paths,[]);
});
test('Owner Dashboard does not request Accounting data or display Finance sections', async t => {
  const paths=[];
  const page=await pageFor(t,route=>{paths.push(new URL(route.request().url()).pathname);return fulfill(route,{pendingInquiries:0,quotationsSent:0,purchaseOrdersReceived:0,verifiedRevenue:'0.00',monthlyVerifiedRevenue:[]});},'?role=owner');
  await page.getByText('Owner Dashboard',{exact:true}).waitFor();
  assert.ok(!paths.includes('/api/accounting/dashboard'));
  assert.equal(await page.getByText('Total Receivables',{exact:true}).count(),0);
});
