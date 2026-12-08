import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';

let browser, bundle;
before(async () => {
  const result = await build({
    stdin: { contents: `import {createRoot} from 'react-dom/client';
      import {Login} from './src/app/components/Login.tsx';
      import {enableRealRequests} from './src/app/api/client.ts';
      enableRealRequests(true); window.realLogins=0; window.demoLogins=0;
      createRoot(document.getElementById('root')).render(<Login
        onLogin={()=>window.demoLogins++} onRealLogin={async()=>{window.realLogins++}} />);`,
      resolveDir: process.cwd(), loader: 'tsx' },
    bundle: true, write: false, jsx: 'automatic', define: { 'import.meta.env.DEV': 'false' },
  });
  bundle = result.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

for (const portal of ['client', 'staff']) test(`mounted ${portal} login sends portal, locks navigation and handles rejection and success`, async t => {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  const calls = [];
  let release;
  let succeed = false;
  const held = new Promise(resolve => { release = resolve; });
  t.after(release);
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.origin !== 'http://localhost') return route.abort();
    if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/fixture.js"></script>' });
    if (u.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (u.pathname !== '/api/auth/login') return route.abort();
    calls.push(route.request().postDataJSON());
    if (!succeed) await held;
    return route.fulfill({ status: succeed ? 200 : 401, json: succeed
      ? { success: true, data: {} } : { success: false, message: 'Invalid login credentials.' } });
  });
  await page.goto('http://localhost');
  if (portal === 'staff') await page.getByRole('button', { name: 'Employee? Access staff sign in' }).click();
  const heading = portal === 'client' ? 'Client Portal Sign In' : 'Staff Sign In';
  await expect(page.getByText(heading, { exact: true })).toBeVisible();
  await expect(page.getByText(portal === 'client' ? 'Access your orders, quotations, and account.' : 'Access your ERP workspace.', { exact: true })).toBeVisible();
  const identifier = page.getByLabel('Email or username');
  const password = page.getByLabel('Password', { exact: true });
  await expect(password).toHaveAttribute('type', 'password');
  await identifier.fill('  synthetic@example.invalid  ');
  await password.fill(' unchanged password ');
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue(' unchanged password ');
  assert.equal(calls.length, 0);
  await page.getByRole('button', { name: 'Hide password' }).click();
  await expect(password).toHaveAttribute('type', 'password');
  if (portal === 'client') {
    await expect(page.getByText("Don't have an account?", { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Register here', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Register here' }).click();
    await expect(page.getByText('Client Registration', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Already have an account? Sign in' }).click();
    await identifier.fill('  synthetic@example.invalid  ');
    await password.fill(' unchanged password ');
  }
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect.poll(() => calls.length).toBe(1);
  assert.deepEqual(calls[0], { identifier: 'synthetic@example.invalid', password: ' unchanged password ', portal });
  const navigation = page.getByRole('button', { name: portal === 'client' ? 'Employee? Access staff sign in' : /Client\? Access your portal/ });
  await expect(navigation).toBeDisabled();
  if (portal === 'client') await expect(page.getByRole('button', { name: 'Register here' })).toBeDisabled();
  await navigation.evaluate(button => button.click());
  await expect(page.getByText(heading, { exact: true })).toBeVisible();
  release();
  await expect(page.getByRole('alert')).toHaveText('Invalid login credentials.');
  await expect(navigation).toBeEnabled();
  assert.deepEqual(await page.evaluate(() => [window.realLogins, window.demoLogins]), [0, 0]);
  await expect(page.getByText(heading, { exact: true })).toBeVisible();
  // Username retry uses the same selected portal and invokes success only once.
  succeed = true;
  await identifier.fill('synthetic-alias');
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.realLogins)).toBe(1);
  assert.equal(calls[1].identifier, 'synthetic-alias');
  assert.equal(calls[1].portal, portal);
  assert.equal(await page.evaluate(() => window.demoLogins), 0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
