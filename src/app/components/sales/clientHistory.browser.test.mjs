import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
let browser, bundle;
before(async () => {
  bundle = (await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';import {createRoot} from 'react-dom/client';
    import {SessionProvider} from './src/app/store/session';import {OrdersProvider} from './src/app/store/orders';
    import {NotificationsProvider} from './src/app/store/notifications';import {Clients} from './src/app/components/Clients';
    import {enableRealRequests} from './src/app/api/client';enableRealRequests(true);
    createRoot(document.getElementById('root')).render(<SessionProvider userId="2" role="sales" name="Synthetic Sales" mode="real"><OrdersProvider mode="real"><NotificationsProvider mode="real"><Clients/></NotificationsProvider></OrdersProvider></SessionProvider>);` },
    bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic', define: { 'import.meta.env.DEV': 'false' },
    loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
    plugins: [{ name: 'fixture-assets', setup(b) { b.onResolve({ filter: /\?url$/ }, a => ({ path: a.path, namespace: 'url' })); b.onLoad({ filter: /.*/, namespace: 'url' }, () => ({ contents: "export default '/unused-worker.mjs'", loader: 'js' })); } }],
  })).outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());
const row = id => ({ id, clientId: '21', reference: 'INQ-' + id, companyName: 'Synthetic WaterMax', stageCode: 'inquiry', stageLabel: 'Inquiry', itemCount: 0, createdAt: '2026-12-04T00:30:00Z' });
const quote = (id, ref) => ({ id, reference: ref, revisionNumber: 1, status: 'sent', issuedOn: '2026-12-01', validUntil: '2026-12-15', totalAmount: '100.00', lines: [], addons: [], costing: [], files: [] });
const po = (id, status = 'rejected') => ({ id, reference: 'PO-SAME', acceptedQuotationId: '61', status, fileId: id + '0', documentStatus: 'available', originalFilename: 'synthetic.png', files: [] });
async function fixture(t, { documents = false, outage = false, fileOutage = false, hold = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7000); t.after(() => page.close());
  const state = { outage, hold, held: [], calls: [], errors: [] };
  t.after(() => state.held.splice(0).forEach(release => release()));
  page.on('pageerror', e => state.errors.push(e.message));
  const profile = { id: '21', companyName: 'Synthetic WaterMax', industry: 'Manufacturing', status: 'active', contactPerson: 'Synthetic Contact', email: 'synthetic@example.invalid', totalOrders: 6, activeJobs: 0, createdAt: '2026-12-01' };
  await page.route('**/*', async route => {
    const request = route.request(), u = new URL(request.url());
    if (u.origin !== 'http://localhost') return route.abort();
    if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/fixture.js"></script>' });
    if (u.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    state.calls.push({ path: u.pathname, query: u.search, method: request.method() });
    assert.equal(request.method(), 'GET');
    const send = data => route.fulfill({ json: { success: true, data } });
    if (u.pathname === '/api/sales/clients') return send({ items: [profile], total: 1, page: 1, pageSize: 25, summary: { total: 1, active: 1, inactive: 0, activeJobs: 0 } });
    if (u.pathname === '/api/sales/clients/21') return send(profile);
    if (u.pathname.includes('notifications')) return send({ items: [], total: 0, unreadCount: 0 });
    if (u.pathname === '/api/sales/orders') return send({ items: Array.from({ length: 6 }, (_, i) => row(String(51 + i))), total: 6 });
    const match = u.pathname.match(/^\/api\/sales\/orders\/(\d+)(\/delivery)?$/);
    if (match) {
      if (state.hold) await new Promise(resolve => state.held.push(resolve));
      if (state.outage) return route.fulfill({ status: 503, json: { success: false, message: 'Synthetic document outage' } });
      const id = match[1];
      if (match[2]) return send({ orderId: id, shipments: [], waybills: [], deliveryReceipts: [] });
      const detail = { ...row(id), items: [], payments: [], invoices: [], quotations: [], purchaseOrder: null, jobOrders: [] };
      if (documents && id === '51') {
        detail.quotations = [quote('61', 'QT-061-R01'), quote('62', 'QT-061-R02')];
        detail.purchaseOrder = { ...po('72', 'received'), submissions: [po('71'), po('72', 'received'), po('73', 'received')] };
        detail.purchaseOrder.submissions[2].documentStatus = 'unavailable';
        detail.jobOrders = [{ id: '91', reference: 'JO-SAME', purchaseOrderId: '71', itemNames: 'OWN JOB', quantity: '4', status: 'prepared' }];
        detail.invoices = [{ id: '81', orderId: '51', purchaseOrderId: '71', quotationId: '61', reference: 'INV-081', amount: '100.00', status: 'issued', issuedOn: '2026-12-01', verifiedAmount: '0.00', outstandingAmount: '100.00' }];
      }
      if (documents && id === '52') {
        detail.quotations = [quote('63', 'QT-OTHER')];
        detail.purchaseOrder = { ...po('74'), submissions: [{ ...po('74'), acceptedQuotationId: '63' }] };
        detail.jobOrders = [{ id: '92', reference: 'JO-SAME', purchaseOrderId: '74', itemNames: 'OTHER ORDER JOB', quantity: '1', status: 'prepared' }];
      }
      return send(detail);
    }
    if (u.pathname.startsWith('/api/documents/sales/purchase-order-files/')) return fileOutage
      ? route.fulfill({ status: 503, json: { success: false, message: 'Synthetic file unavailable' } })
      : route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6A1sAAAAASUVORK5CYII=', 'base64') });
    return route.abort();
  });
  await page.goto('http://localhost');
  await page.getByText('Synthetic WaterMax', { exact: true }).click();
  await page.getByRole('button', { name: 'Transactions & Orders', exact: true }).click();
  return { page, state };
}
const expand = (page, id) => page.getByRole('button').filter({ has: page.getByText('INQ-' + id, { exact: true }) }).click();

test('mounted inquiry-only drawer hides linked documents and preserves header, expansion, search and pagination', async t => {
  const { page, state } = await fixture(t);
  await page.getByText('INQ-51', { exact: true }).waitFor();
  await expand(page, '51');
  await expect(page.getByText('Linked Documents', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/PO: INQ-/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Next transaction page' }).click();
  await page.getByText('INQ-56', { exact: true }).waitFor();
  await page.getByLabel('Search transactions or orders', { exact: true }).fill('INQ-51');
  await page.getByText('INQ-51', { exact: true }).waitFor();
  await expect(page.getByText('INQ-56', { exact: true })).toHaveCount(0);
  assert.deepEqual(state.errors, []);
});

test('mounted history preserves revisions and rejected PO submissions, opens authorized previews and isolates coincident references', async t => {
  const { page, state } = await fixture(t, { documents: true });
  await page.getByText('INQ-51', { exact: true }).waitFor(); await expand(page, '51');
  await expect(page.getByText('OWN JOB', { exact: false })).toHaveCount(2);
  const firstTransaction = page.getByRole('button').filter({ has: page.getByText('INQ-51', { exact: true }) }).locator('..');
  await expect(firstTransaction.getByText('OTHER ORDER JOB', { exact: false })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'QT: QT-061-R01', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'QT: QT-061-R02', exact: true }).click();
  await page.getByText('Quotation Preview', { exact: true }).waitFor();
  await expect(page.locator('.quotation-preview-dialog')).toContainText('QT-061-R02');
  await page.locator('.quotation-preview-dialog').getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'INV: INV-081', exact: true }).click();
  await page.getByRole('dialog', { name: /Invoice/ }).waitFor();
  await page.getByRole('dialog', { name: /Invoice/ }).getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'PO: PO-SAME (Rejected)', exact: true }).click();
  await page.getByRole('dialog', { name: 'PO: PO-SAME' }).waitFor();
  await expect.poll(() => state.calls.filter(c => c.path.includes('/purchase-order-files/710')).length).toBe(1);
  assert.ok(state.calls.some(c => c.path.endsWith('/710') && c.query === '?purchaseOrderId=71'));
  await page.getByRole('button', { name: 'Close preview', exact: true }).click();
  // Unavailable PO and unsupported JO have references, with no fake View action.
  assert.equal(await page.getByRole('button', { name: 'PO: PO-SAME', exact: true }).count(), 1);
  await expect(page.getByRole('button', { name: 'JO: JO-SAME', exact: true })).toHaveCount(0);
  await expect(page.getByText('JO: JO-SAME', { exact: true })).toBeVisible();
  await expect(page.getByText(/Viewing /)).toHaveCount(0);
  assert.deepEqual(state.errors, []);
});

test('document history outage remains unavailable with Retry instead of becoming confirmed absence', async t => {
  const { page, state } = await fixture(t, { outage: true });
  await page.getByRole('alert').filter({ hasText: 'Client transactions could not be loaded' }).waitFor();
  await expect(page.getByText('No transactions available.', { exact: true })).toHaveCount(0);
  state.outage = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('INQ-51', { exact: true }).waitFor();
  assert.deepEqual(state.errors, []);
});

test('authorized file retrieval failure stays in the existing viewer with a retry state', async t => {
  const { page } = await fixture(t, { documents: true, fileOutage: true });
  await page.getByText('INQ-51', { exact: true }).waitFor(); await expand(page, '51');
  await page.getByRole('button', { name: 'PO: PO-SAME (Rejected)', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'PO: PO-SAME' });
  await dialog.getByRole('button', { name: /Retry/ }).waitFor();
  await expect(page.getByText(/Viewing /)).toHaveCount(0);
});


test('initial document loading is distinct from a confirmed empty history', async t => {
  const { page, state } = await fixture(t, { hold: true });
  await expect(page.getByRole('status').filter({ hasText: 'Loading client transactions' })).toBeVisible();
  await expect(page.getByText('No transactions available.', { exact: true })).toHaveCount(0);
  await expect.poll(() => state.held.length).toBe(12);
  state.hold = false; state.held.splice(0).forEach(release => release());
  await page.getByText('INQ-51', { exact: true }).waitFor();
});

test('failed refresh retains previously verified documents and exposes retry', async t => {
  const { page, state } = await fixture(t, { documents: true });
  await page.getByText('INQ-51', { exact: true }).waitFor(); await expand(page, '51');
  state.outage = true;
  await page.evaluate(() => window.dispatchEvent(new Event('enterflow:sales-changed')));
  await page.getByRole('alert').filter({ hasText: 'Last verified client history is shown' }).waitFor();
  await expect(page.getByRole('button', { name: 'QT: QT-061-R01', exact: true })).toBeVisible();
  await expect(page.getByText('No transactions available.', { exact: true })).toHaveCount(0);
  state.outage = false;
  await page.getByRole('button', { name: 'Retry client history', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Last verified client history is shown' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'QT: QT-061-R01', exact: true })).toBeVisible();
  assert.deepEqual(state.errors, []);
});
