import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';

let browser, bundle;
before(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import {createRoot} from 'react-dom/client';
      import {SessionProvider} from './src/app/store/session';
      import {RegistrationRequests} from './src/app/components/admin/RegistrationRequests';
      import {enableRealRequests} from './src/app/api/client';
      enableRealRequests(true);
      createRoot(document.getElementById('root')).render(
        <SessionProvider role="admin" userId="9" mode="real" name="Synthetic admin"><RegistrationRequests /></SessionProvider>);` },
    bundle: true, write: false, jsx: 'automatic', define: { 'import.meta.env.DEV': 'false' },
  });
  bundle = result.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

test('review, approve and reject use the selected application IDs without displaying them', async t => {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  const applications = [
    { id: '9007199254740993', companyName: 'Alpha Company', contactPerson: 'Alice', email: 'alpha@example.invalid', username: 'alpha', phone: null, status: 'pending', submittedAt: '2026-12-01 00:00:00' },
    { id: '9007199254740995', companyName: 'Beta Company', contactPerson: 'Bob', email: 'beta@example.invalid', username: 'beta', phone: null, status: 'pending', submittedAt: '2026-12-02 00:00:00' },
  ];
  const requests = [];
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== 'http://localhost') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/fixture.js"></script>' });
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/api/client-applications') return route.fulfill({ json: { success: true, data: { applications: applications.filter(item => item.status === 'pending'), nextCursor: null } } });
    const match = url.pathname.match(/^\/api\/client-applications\/(\d+)(?:\/(approve|reject))?$/);
    if (!match) return route.abort();
    const item = applications.find(application => application.id === match[1]);
    assert.ok(item);
    requests.push({ id: match[1], action: match[2] ?? 'review', body: match[2] ? request.postDataJSON() : undefined });
    if (match[2]) item.status = match[2] === 'approve' ? 'approved' : 'rejected';
    return route.fulfill({ json: { success: true, data: item } });
  });
  await page.goto('http://localhost');
  const table = page.getByRole('table');
  await expect(table.getByText('Alpha Company', { exact: true })).toBeVisible();
  await expect(table.locator('thead th')).toHaveCount(6);
  await expect(table.getByText('Application ID', { exact: true })).toHaveCount(0);
  for (const item of applications) await expect(table.getByText(item.id, { exact: true })).toHaveCount(0);

  await table.getByRole('row', { name: /Beta Company/ }).getByRole('button', { name: 'Review' }).click();
  let dialog = page.getByRole('dialog', { name: 'Application details' });
  await expect(dialog.getByText('Beta Company', { exact: true })).toHaveCount(1);
  await expect(dialog.getByText('Company', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Application ID', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(applications[1].id, { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Approve', exact: true }).click();
  let confirmation = page.getByRole('dialog', { name: 'Approve application?' });
  await expect(confirmation.getByText('Beta Company', { exact: true })).toHaveCount(1);
  await expect(confirmation.getByText('Company', { exact: true })).toBeVisible();
  await expect(confirmation.getByText('Application ID', { exact: true })).toHaveCount(0);
  await expect(confirmation.getByText(applications[1].id, { exact: true })).toHaveCount(0);
  await expect(confirmation.getByText('Approval creates the company and its client login. No client session is created.')).toHaveCount(0);
  await expect(confirmation.getByRole('button', { name: 'Confirm approval' })).toBeVisible();
  await confirmation.getByRole('button', { name: 'Back' }).click();
  assert.deepEqual(requests.map(request => request.action), ['review']);
  await page.getByRole('dialog', { name: 'Application details' }).getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('dialog', { name: 'Approve application?' }).getByRole('button', { name: 'Confirm approval' }).click();
  await expect(table.getByText('Beta Company', { exact: true })).toHaveCount(0);

  await table.getByRole('row', { name: /Alpha Company/ }).getByRole('button', { name: 'Review' }).click();
  dialog = page.getByRole('dialog', { name: 'Application details' });
  await expect(dialog.getByText('Alpha Company', { exact: true })).toHaveCount(1);
  await dialog.getByRole('button', { name: 'Reject', exact: true }).click();
  confirmation = page.getByRole('dialog', { name: 'Reject application?' });
  await expect(confirmation.getByText('Application ID', { exact: true })).toHaveCount(0);
  await expect(confirmation.getByText(applications[0].id, { exact: true })).toHaveCount(0);
  await page.getByLabel('Rejection reason').fill('Please update the details.');
  await page.getByRole('button', { name: 'Confirm rejection' }).click();
  await expect(table.getByText('Alpha Company', { exact: true })).toHaveCount(0);
  assert.deepEqual(requests, [
    { id: applications[1].id, action: 'review', body: undefined },
    { id: applications[1].id, action: 'approve', body: {} },
    { id: applications[0].id, action: 'review', body: undefined },
    { id: applications[0].id, action: 'reject', body: { reason: 'Please update the details.' } },
  ]);
});
