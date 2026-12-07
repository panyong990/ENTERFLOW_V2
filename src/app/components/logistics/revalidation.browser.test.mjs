import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';

let server, browser, base;

before(async () => {
  const bundle = await build({
    stdin: {
      contents: `import React from 'react';import{createRoot}from'react-dom/client';import{enableRealRequests}from'./src/app/api/client.ts';import{useLogisticsDashboard}from'./src/app/components/logistics/useLogisticsDashboard.ts';import{RealLogisticsActiveJobs}from'./src/app/components/logistics/RealLogisticsActiveJobs.tsx';enableRealRequests(true);function DashboardProbe(){const state=useLogisticsDashboard(true);return <section><span>Dashboard count {state.data?.metrics.activeDeliveries??'Loading'}</span>{state.error&&<span role="alert">Dashboard read unavailable.</span>}<button onClick={state.refresh}>Retry dashboard</button></section>}createRoot(document.getElementById('root')).render(<><DashboardProbe/><RealLogisticsActiveJobs onBack={()=>{}}/></>);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true,
    write: false,
    format: 'iife',
    platform: 'browser',
    jsx: 'automatic',
    define: { 'import.meta.env.DEV': 'true' },
    plugins: [{
      name: 'logistics-session-fixture',
      setup(buildContext) {
        buildContext.onResolve({ filter: /\/store\/session$/ }, args => ({
          path: args.path,
          namespace: 'fixture',
        }));
        buildContext.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({
          loader: 'js',
          contents: `export const useSession=()=>({mode:'real',role:'logistics',userId:'9'});`,
        }));
      },
    }],
  });
  server = createServer((request, response) => {
    response.setHeader('Content-Type', 'text/html');
    response.end('<div id="root"></div><script>' + bundle.outputFiles[0].text + '</script>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  await browser?.close();
  await new Promise(resolve => server?.close(resolve));
});

const jobs = Array.from({ length: 21 }, (_, index) => ({
  id: String(index + 1),
  reference: `JO-${String(index + 1).padStart(2, '0')}`,
  client: `Customer ${index + 1}`,
  itemSummary: `Recorded item ${index + 1}`,
  currentStage: 'Warehouse',
  dueOn: null,
}));

function dashboardData() {
  return {
    metrics: { activeDeliveries: '15', inTransit: '5', delivered: '8', activeJobs: '21' },
    activeDeliveries: Array.from({length:10},(_,i)=>({id:String(i+1),jobReference:'JO-'+(i+1),client:'Synthetic client',itemSummary:null,quantity:null,method:'Company Vehicle',status:i<5?'in_transit':'pending'})),
    deliveryMethods: [{id:'1',label:'Company Vehicle',count:'23'}],
    activeJobs: jobs.slice(0, 20),
    previews: { deliveryLimit: 10, jobsLimit: 20 },
    asOf: '2026-12-06T00:00:00.000Z',
  };
}

async function open(t, { clock = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(7000);
  if (clock) await page.clock.install();
  t.after(() => page.close());
  const calls = [];
  let failDashboard = false;
  let failJobs = false;
  await page.route('**/api/logistics/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    calls.push({ path: url.pathname, query: Object.fromEntries(url.searchParams), method: request.method() });
    const fail = url.pathname.endsWith('/dashboard') ? failDashboard : failJobs;
    if (fail) {
      await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, message: 'Unavailable' }) });
      return;
    }
    if (url.pathname.endsWith('/dashboard')) {
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: dashboardData() }) });
      return;
    }
    const query = url.searchParams.get('q')?.toLocaleLowerCase() ?? '';
    const filtered = jobs.filter(job => !query || [job.reference, job.client, job.itemSummary].some(value => value.toLocaleLowerCase().includes(query)));
    const pageNumber = Number(url.searchParams.get('page') ?? '1');
    const pageSize = Number(url.searchParams.get('pageSize') ?? '20');
    const items = filtered.slice((pageNumber - 1) * pageSize, pageNumber * pageSize);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ success: true, data: { items, total: String(filtered.length), page: pageNumber, pageSize } }),
    });
  });
  await page.goto(base);
  return {
    page,
    calls,
    failDashboard: value => { failDashboard = value; },
    failJobs: value => { failJobs = value; },
  };
}

test('Logistics dashboard and active jobs coalesce focus refresh and maintain 60-second polling only while visible', async t => {
  const { page, calls } = await open(t, { clock: true });
  await page.clock.fastForward(200);
  await page.getByText('Dashboard count 15', { exact: true }).waitFor();
  await page.getByText('JO-01', { exact: true }).waitFor();
  const initialDashboard = calls.filter(call => call.path.endsWith('/dashboard')).length;
  const initialJobs = calls.filter(call => call.path.endsWith('/active-jobs')).length;
  assert.equal(initialDashboard, 1);
  assert.equal(initialJobs, 1);

  const focusedDashboard = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/dashboard'));
  const focusedJobs = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/active-jobs'));
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('enterflow:logistics-changed'));
  });
  await Promise.all([focusedDashboard, focusedJobs]);
  assert.equal(calls.filter(call => call.path.endsWith('/dashboard')).length, initialDashboard + 1);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).length, initialJobs + 1);

  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  const hiddenDashboard = calls.filter(call => call.path.endsWith('/dashboard')).length;
  const hiddenJobs = calls.filter(call => call.path.endsWith('/active-jobs')).length;
  await page.clock.fastForward(60_000);
  assert.equal(calls.filter(call => call.path.endsWith('/dashboard')).length, hiddenDashboard);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).length, hiddenJobs);

  const resumedDashboard = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/dashboard'));
  const resumedJobs = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/active-jobs'));
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await Promise.all([resumedDashboard, resumedJobs]);
  assert.equal(calls.filter(call => call.path.endsWith('/dashboard')).length, hiddenDashboard + 1);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).length, hiddenJobs + 1);

  const intervalDashboard = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/dashboard'));
  const intervalJobs = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/active-jobs'));
  await page.clock.fastForward(60_000);
  await Promise.all([intervalDashboard, intervalJobs]);
  assert.equal(calls.filter(call => call.path.endsWith('/dashboard')).length, hiddenDashboard + 2);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).length, hiddenJobs + 2);
});

test('dashboard and active-job failures retain snapshots and preserve search and pagination for recovery', async t => {
  const { page, calls, failDashboard, failJobs } = await open(t);
  await page.getByText('Dashboard count 15', { exact: true }).waitFor();
  await page.getByText('JO-01', { exact: true }).waitFor();
  await page.getByLabel('Search upcoming fulfillment').fill('Customer 21');
  await page.getByText('JO-21', { exact: true }).waitFor();
  await page.getByLabel('Search upcoming fulfillment').fill('');
  await page.getByText(/21 upcoming job orders · Page 1/).waitFor();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByText('JO-21', { exact: true }).waitFor();

  failDashboard(true);
  failJobs(true);
  const priorDashboardCalls = calls.filter(call => call.path.endsWith('/dashboard')).length;
  const priorJobCalls = calls.filter(call => call.path.endsWith('/active-jobs')).length;
  await page.evaluate(() => window.dispatchEvent(new Event('enterflow:logistics-changed')));
  await page.getByText('Dashboard read unavailable.').waitFor();
  await page.getByText('Upcoming fulfillment records are unavailable.').waitFor();
  assert.equal(await page.getByText('Dashboard count 15', { exact: true }).count(), 1);
  assert.equal(await page.getByText('JO-21', { exact: true }).count(), 1);
  assert.equal(await page.getByText(/21 upcoming job orders · Page 2/).count(), 1);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).at(-1).query.page, '2');

  failDashboard(false);
  failJobs(false);
  await page.getByRole('button', { name: 'Retry dashboard' }).click();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('Dashboard count 15', { exact: true }).waitFor();
  await page.getByText('JO-21', { exact: true }).waitFor();
  assert.equal(calls.filter(call => call.path.endsWith('/dashboard')).length, priorDashboardCalls + 2);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).length, priorJobCalls + 2);
  assert.equal(calls.filter(call => call.path.endsWith('/active-jobs')).at(-1).query.page, '2');
});
