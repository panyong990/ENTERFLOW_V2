import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Isolated real React/browser interactions; API responses are intercepted.
// No application server, authentication database or shared database is opened.
let server, browser, base, css = '';
before(async () => {
  const result = await build({
    stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
      import {enableRealRequests} from './src/app/api/client.ts';
      import {FinishedGoodsOrderActivity} from './src/app/components/sales/FinishedGoodsOrderActivity.tsx';
      import {TopClientsTable} from './src/app/components/sales/TopClientsTable.tsx';
      enableRealRequests(true);
      createRoot(document.getElementById('root')).render(location.pathname === '/clients' ? <TopClientsTable/> : <FinishedGoodsOrderActivity/>);`,
      resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    plugins: [{ name: 'isolated-stores', setup(b) {
      b.onResolve({ filter: /\/store\/(session|orders|materials)$/ }, args => ({ path: args.path, namespace: 'fixture' }));
      b.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents:
        args.path.endsWith('/session') ? `export const useSession=()=>({mode:'real',role:'sales'});` :
        args.path.endsWith('/orders') ? `export const useOrders=()=>({inquiries:[],completedJOs:[]});` :
        `export const useMaterials=()=>({finishedGoods:[]});`, loader: 'js' }));
    } }]
  });
  css = await offlineBrowserCss();
  server = createServer((req, res) => {
    if (req.url === '/bundle.js') { res.setHeader('Content-Type', 'text/javascript'); res.end(result.outputFiles[0].text); }
    else if (req.url === '/style.css') { res.setHeader('Content-Type', 'text/css'); res.end(css); }
    else { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><link rel="stylesheet" href="/style.css"><div id="root" style="width:min(100%,650px)"></div><script src="/bundle.js"></script>'); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ headless: true });
});
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)); });
const fg = { items: [{ item: { id: '9007199254740993', source: 'completed-job', itemCode: null, enterFilPN: 'PN-123', itemName: 'Manufactured filter with a longer descriptive name', client: 'nvindustry', clientId: '10', filterTypeId: '2', filterTypeLabel: 'Air' }, recurringOrders: 2, filterTypeLabel: 'Air', rank: 1, highlighted: true }], total: 1, filterOptions: { years: ['2026'], filterTypes: [{ id: '2', name: 'Air', templateGroup: 'cylindrical', isActive: 1 }] } };
const clients = { period: { startDate: '2025-12-05', endExclusive: '2026-12-05', timeZone: 'Asia/Manila' }, total: 1,
  items: [{ clientId: '10', client: 'nvindustry', totalOrders: 2, revenue: '9007199254740993.11', lastOrder: '2026-12-04', status: 'active', rank: 1 }] };
async function pageFor(t, path, respond) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  t.after(() => page.close());
  await page.route('**/api/sales/**', respond);
  await page.goto(`${base}${path}`);
  return page;
}
const fulfill = (route, data, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(status === 200 ? { success: true, data } : { success: false, message: 'Unavailable' }) });
const text = (page, selector) => page.locator(selector).textContent();

test('Finished Goods background recovery retains rows and unapplied filter drafts', async t => {
  let fail=false;
  const page=await pageFor(t,'/goods',route=>fulfill(route,fail?null:fg,fail?503:200));
  await page.getByText('nvindustry',{exact:true}).waitFor();
  await page.getByRole('button',{name:/Filter/}).first().click();
  await page.getByLabel('Filter by year',{exact:true}).selectOption('2026');
  await page.getByLabel('Sort finished goods order activity').selectOption('orders-asc');
  fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));
  await page.getByRole('alert').waitFor();
  assert.match(await text(page,'tbody'),/nvindustry/);
  assert.equal(await page.getByLabel('Filter by year',{exact:true}).inputValue(),'2026');
  assert.equal(await page.getByLabel('Sort finished goods order activity').inputValue(),'orders-asc');
  fail=false;await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));
  await page.getByRole('alert').waitFor({state:'hidden'});
  assert.equal(await page.getByLabel('Filter by year',{exact:true}).inputValue(),'2026');
});

test('Top Clients retains recorded decimal revenue during background failure and Retry',async t=>{
  let fail=false;const page=await pageFor(t,'/clients',route=>fulfill(route,fail?null:clients,fail?503:200));
  await page.getByText('nvindustry',{exact:true}).waitFor();
  fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));
  await page.getByRole('alert').waitFor();assert.match(await text(page,'tbody'),/9,007,199,254,740,993\.11/);
  fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByRole('alert').waitFor({state:'hidden'});
});

test('Top Clients renders six MAIN columns, exact cents, stored status and Manila date', async t => {
  const page = await pageFor(t, '/clients', route => fulfill(route, clients));
  await page.getByText('nvindustry', { exact: true }).waitFor();
  assert.deepEqual(await page.locator('th').allTextContents(), ['Rank','Client','Total Orders','Collections','Last Order','Status']);
  assert.match(await text(page, 'tbody'), /9,007,199,254,740,993\.11/);
  assert.equal(await page.locator('tbody td').nth(3).textContent(), '\u20B19,007,199,254,740,993.11');
  assert.match(await text(page, 'tbody'), /Dec 4, 2026/);
  assert.match(await text(page, 'tbody'), /active/);
});
test('Top Clients loading, unavailable and retry states execute real effects', async t => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  let requests = 0;
  const page = await pageFor(t, '/clients', async route => { requests++; if (requests === 1) { await gate; await fulfill(route, null, 503); } else await fulfill(route, clients); });
  assert.equal(await text(page, '[role=status]'), 'Loading client ranking...');
  release();
  await page.getByRole('alert').waitFor();
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.getByText('nvindustry', { exact: true }).waitFor();
  assert.equal(requests, 2);
});
test('Top Clients empty response is distinct from malformed response', async t => {
  const page = await pageFor(t, '/clients', route => fulfill(route, { ...clients, items: [], total: 0 }));
  await page.getByText('No purchase orders received in the last 12 months.').waitFor();
  await page.unroute('**/api/sales/**');
  await page.route('**/api/sales/**', route => fulfill(route, { ...clients, items: [{ ...clients.items[0], revenue: 10 }] }));
  await page.reload();
  await page.getByRole('alert').waitFor();
  assert.equal(await text(page, '[role=alert]'), 'Client ranking is unavailable.');
});
test('Finished Goods preserves current Sales columns, neutral rows and missing code without overflow', async t => {
  const page = await pageFor(t, '/goods', route => fulfill(route, fg));
  await page.getByText('nvindustry', { exact: true }).waitFor();
  assert.deepEqual(await page.locator('th').allTextContents(), ['Rank','Item Code','Enter-Fil PN','Item Name','Client','Recurring Orders']);
  assert.equal(await page.locator('tbody td').nth(1).textContent(), '\u2014');
  // Current HEAD deliberately renders neutral rows/rank badges; preserve that UI.
  assert.equal(await page.locator('tbody tr').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await page.locator('tbody td').first().locator('span').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(241, 245, 249)');
  assert.ok(await page.locator('table').evaluate(el => el.parentElement.scrollWidth <= el.parentElement.clientWidth));
  await page.setViewportSize({ width: 390, height: 900 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Small screen overflow stays inside table wrapper');
});
test('Finished Goods search, filters and sorting send the selected API parameters', async t => {
  const urls = [];
  const page = await pageFor(t, '/goods', route => { urls.push(new URL(route.request().url())); return fulfill(route, fg); });
  await page.getByText('nvindustry', { exact: true }).waitFor();
  await page.getByPlaceholder('Search item code, PN, name, client, order code...').fill('nvindustry');
  await page.waitForResponse(response => new URL(response.url()).searchParams.get('q') === 'nvindustry');
  await page.getByRole('button', { name: /Filter/ }).first().click();
  await page.getByLabel('Filter by month', { exact: true }).selectOption('12');
  await page.getByLabel('Filter by year', { exact: true }).selectOption('2026');
  await page.getByLabel('Filter by filter type', { exact: true }).selectOption('2');
  await page.getByLabel('Sort finished goods order activity').selectOption('orders-asc');
  await page.getByRole('button', { name: 'Apply Filters', exact: true }).click();
  await page.waitForResponse(response => new URL(response.url()).searchParams.get('sort') === 'orders-asc');
  assert.deepEqual(Object.fromEntries(urls.at(-1).searchParams), { q: 'nvindustry', filterType: '2', month: '12', year: '2026', sort: 'orders-asc' });
});
test('Finished Goods unavailable and retry do not claim an empty result', async t => {
  let requests = 0;
  const page = await pageFor(t, '/goods', route => ++requests === 1 ? fulfill(route, null, 503) : fulfill(route, fg));
  await page.getByRole('alert').waitFor();
  assert.equal(await text(page, '[role=alert]'), 'Finished goods order activity is unavailable.');
  await page.getByRole('button', { name: 'Retry' }).click();
  await page.getByText('nvindustry', { exact: true }).waitFor();
  assert.equal(requests, 2);
});
test('Finished Goods genuine empty response keeps all six column headings', async t => {
  const page = await pageFor(t, '/goods', route => fulfill(route, { ...fg, items: [], total: 0 }));
  await page.getByText('No finished goods match the selected search and filters.').waitFor();
  assert.equal(await page.locator('th').count(), 6);
});
