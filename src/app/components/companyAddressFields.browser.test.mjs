import { before, after, test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';

let browser, bundle;
before(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import {useState} from 'react';
      import {createRoot} from 'react-dom/client';
      import {CompanyAddressFields} from './src/app/components/CompanyAddressFields';
      const initial = {province:'Legacy Province',cityMunicipality:'Legacy City',barangay:'Legacy Barangay',postalCode:'0123',addressLine1:'Old Street'};
      window.changes = [];
      function App() { const [value,setValue] = useState(initial); return <CompanyAddressFields profile={initial} value={value} onChange={next => {window.changes.push(next); setValue(next);}} />; }
      createRoot(document.getElementById('root')).render(<App/>);` },
    bundle: true, write: false, jsx: 'automatic',
  });
  bundle = result.outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

test('legacy address remains editable and region selection preserves values before structured edits', async t => {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  t.after(() => page.close());
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'http://localhost') return route.abort();
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/fixture.js"></script>' });
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    return route.abort();
  });
  await page.goto('http://localhost');
  const province = page.getByLabel('Province', { exact: true });
  const city = page.getByLabel('City / Municipality', { exact: true });
  const barangay = page.getByLabel('Barangay', { exact: true });
  const zip = page.getByLabel('ZIP / Postal code', { exact: true });
  await expect(page.getByText('Company address', { exact: true })).toBeVisible();
  await expect(page.getByText('Existing or manually entered location.', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Choose a PSGC location instead')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Enter existing location manually' })).toHaveCount(0);
  await expect(province).toHaveValue('Legacy Province');
  await expect(city).toHaveValue('Legacy City');
  await expect(barangay).toHaveValue('Legacy Barangay');
  await expect(zip).toHaveValue('0123');
  await barangay.fill('Legacy Barangay Edited');
  await expect(barangay).toHaveValue('Legacy Barangay Edited');
  const changes = await page.evaluate(() => window.changes.length);
  const region = page.getByLabel('Region', { exact: true });
  await expect(region).toBeEnabled();
  await region.fill('Region III (Central Luzon)');
  await expect(province).toHaveValue('Legacy Province');
  await expect(city).toHaveValue('Legacy City');
  await expect(barangay).toHaveValue('Legacy Barangay Edited');
  await expect(zip).toHaveValue('0123');
  expect(await page.evaluate(() => window.changes.length)).toBe(changes);
  await province.fill('Bulacan');
  await city.fill('Marilao');
  await expect(zip).toHaveValue('3019');
  await barangay.fill('Abangan Norte');
  await expect(barangay).toHaveValue('Abangan Norte');
  await expect(page.getByRole('button', { name: 'Enter existing location manually' })).toHaveCount(0);
});
