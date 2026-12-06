import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { build } from 'esbuild';
import { chromium } from 'playwright';

let server;
let browser;
let base;

const bundle = await build({
  stdin: {
    resolveDir: process.cwd(),
    loader: 'tsx',
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {enableRealRequests} from './src/app/api/client.ts';
      import {WaybillHistory} from './src/app/components/WaybillHistory.tsx';
      enableRealRequests(true);
      createRoot(document.getElementById('root')).render(<WaybillHistory/>);
    `,
  },
  bundle: true,
  write: false,
  format: 'iife',
  platform: 'browser',
  jsx: 'automatic',
  define: { 'import.meta.env.DEV': 'true' },
  plugins: [{
    name: 'warehouse-history-context-fixtures',
    setup(buildContext) {
      buildContext.onResolve({ filter: /\/store\/orders$/ }, args => ({
        path: args.path,
        namespace: 'warehouse-history-fixture',
      }));
      buildContext.onResolve({ filter: /\/store\/session$/ }, args => ({
        path: args.path,
        namespace: 'warehouse-history-fixture',
      }));
      buildContext.onResolve({ filter: /\/NotificationBell$/ }, args => ({
        path: args.path,
        namespace: 'warehouse-history-fixture',
      }));
      buildContext.onLoad({ filter: /.*/, namespace: 'warehouse-history-fixture' }, args => ({
        loader: 'js',
        contents: args.path.includes('orders')
          ? 'export const useOrders=()=>({inquiriesByStage:()=>[]});export const poNumberForDisplay=()=>null;'
          : args.path.includes('session')
            ? 'export const useSession=()=>({mode:"real"});'
            : 'export const NotificationBell=()=>null;',
      }));
    },
  }],
});

before(async () => {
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

test('Waybill history failures retain the filtered page and expanded record for contextual recovery', { timeout: 30000 }, async t => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(7000);
  t.after(() => page.close());
  const calls = [];
  let failHistory = false;
  const rows = Array.from({ length: 26 }, (_, index) => {
    const number = index + 1;
    return {
      id: String(number),
      deliveryId: String(number),
      waybillNo: `WB-${String(number).padStart(2, '0')}`,
      verifiedAt: '2026-12-01T10:00:00.000Z',
      jo: `JO-${number}`,
      client: `Client ${number}`,
      method: 'Delivery',
      po: `PO-${number}`,
      si: `SI-${number}`,
      contact: `Contact ${number}`,
      processedBy: 'Warehouse employee',
      waybillItems: [{ name: `Item ${number}`, quantity: '2.5000' }],
    };
  });

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/warehouse/waybill-history') {
      const query = Object.fromEntries(url.searchParams);
      calls.push(query);
      if (failHistory) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'History temporarily unavailable.' }),
        });
        return;
      }

      const pageNumber = Number(query.page);
      const start = (pageNumber - 1) * 25;
      const items = rows.slice(start, start + 25);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { items, page: pageNumber, pageSize: 25, hasMore: start + items.length < rows.length },
        }),
      });
      return;
    }

    if (/^\/api\/warehouse\/shipments\/\d+\/sketches$/.test(url.pathname)) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: [] }),
      });
      return;
    }

    await route.abort();
  });

  await page.goto(base);
  await page.getByText('WB-01', { exact: true }).waitFor();
  const search = page.getByLabel('Search by Waybill number, JO number, client, or item');
  await search.fill('Client');
  await page.getByText('WB-01', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const lastRow = page.locator('tr').filter({ hasText: 'WB-26' });
  await lastRow.waitFor();
  await lastRow.click();
  await page.getByText('PO-26', { exact: true }).waitFor();
  assert.equal(calls.at(-1).page, '2');
  assert.equal(calls.at(-1).q, 'Client');

  failHistory = true;
  const failedRead = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/warehouse/waybill-history' &&
    response.status() === 503
  );
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 60_000;
    window.dispatchEvent(new Event('focus'));
  });
  await failedRead;
  await page.getByRole('alert').filter({ hasText: 'Real waybill history is unavailable' }).waitFor();
  assert.equal(await search.inputValue(), 'Client');
  assert.equal(await page.getByText('Page 2', { exact: true }).count(), 1);
  assert.equal(await page.getByText('WB-26', { exact: true }).count(), 1);
  assert.equal(await page.getByText('PO-26', { exact: true }).count(), 1);
  assert.equal(calls.at(-1).page, '2');
  assert.equal(calls.at(-1).q, 'Client');

  failHistory = false;
  const recoveredRead = page.waitForResponse(response =>
    new URL(response.url()).pathname === '/api/warehouse/waybill-history' &&
    response.status() === 200 &&
    new URL(response.url()).searchParams.get('page') === '2'
  );
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await recoveredRead;
  assert.equal(await page.getByText('PO-26', { exact: true }).count(), 1);
  assert.equal(calls.at(-1).page, '2');
  assert.equal(calls.at(-1).q, 'Client');
});
