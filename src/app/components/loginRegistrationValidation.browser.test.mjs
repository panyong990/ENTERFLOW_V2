import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, after, test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { build } from 'esbuild';
import { compile } from 'tailwindcss';
import { validateRegistration } from '../../../backend/src/validation/registration.validation.js';

const origin = 'http://localhost';
let browser, bundle, css;

before(async () => {
  const result = await build({
    stdin: {
      contents: `import {createRoot} from 'react-dom/client';
        import {Login} from './src/app/components/Login.tsx';
        import {ClientManagement} from './src/app/components/ClientManagement.tsx';
        import {SessionProvider} from './src/app/store/session.tsx';
        import {enableRealRequests} from './src/app/api/client.ts';
        enableRealRequests(true);
        createRoot(document.getElementById('root')).render(location.pathname === '/admin'
          ? <SessionProvider role="admin" userId="9" mode="real" name="Synthetic admin"><ClientManagement /></SessionProvider>
          : <Login onLogin={()=>{}} />);`,
      resolveDir: process.cwd(),
      loader: 'tsx',
    },
    bundle: true, write: false, jsx: 'automatic', define: { 'import.meta.env.DEV': 'false' },
  });
  bundle = result.outputFiles[0].text;
  const theme = await readFile(new URL(import.meta.resolve('tailwindcss/theme.css')), 'utf8');
  const stylesheet = await compile(theme + '\n@tailwind utilities;');
  css = stylesheet.build(['border', 'border-red-600', 'border-slate-200', 'aria-invalid:border-red-600', 'py-2.5']);
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function open(t, respond = route => route.abort(), adminClient = null, availability) {
  const page = await browser.newPage({ viewport: { width: 390, height: 480 }, serviceWorkers: 'block' });
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  const requests = [];
  await page.route('**/*', route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/' || url.pathname === '/admin') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div class="border border-red-600" id="red-reference" hidden></div><div id="root"></div><script src="/fixture.js"></script>',
    });
    if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css });
    if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
    if (url.pathname === '/api/auth/register/availability' && availability) return availability(route, request.postDataJSON());
    if (url.pathname === '/api/auth/register' && request.method() === 'POST') {
      requests.push(request.postDataJSON());
      return respond(route, requests.length);
    }
    if (adminClient && url.pathname === '/api/admin/clients') {
      return route.fulfill({ json: { success: true, data: { items: [adminClient], total: 1, page: 1, pageSize: 10 } } });
    }
    if (adminClient && url.pathname === '/api/admin/clients/1' && request.method() === 'PATCH') {
      requests.push(request.postDataJSON());
      return route.fulfill({ json: { success: true, data: adminClient } });
    }
    return route.abort();
  });
  await page.goto(origin + (adminClient ? '/admin' : ''));
  if (adminClient) await page.getByRole('button', { name: `Edit ${adminClient.companyName}`, exact: true }).click();
  else await page.getByRole('button', { name: 'Register here' }).click();
  return { page, requests, submit: page.getByRole('button', { name: adminClient ? 'Save changes' : 'Submit registration' }) };
}

const validFields = {
  'registration-company': 'Synthetic Company',
  'registration-industry': 'Manufacturing',
  'registration-province': 'Metro Manila',
  'registration-city': 'Quezon City',
  'registration-barangay': 'Alicia',
  'registration-zip': '0123',
  'registration-street': 'Unit 2, 100 Synthetic Road',
  'registration-first-name': 'Synthetic',
  'registration-last-name': 'Applicant',
  'registration-phone': '09171234567',
  'registration-username': 'synthetic.applicant',
  'login-identifier': 'synthetic@example.invalid',
  'login-password': 'Skyline-River42-Canvas',
  'confirm-password': 'Skyline-River42-Canvas',
};

async function fill(page, overrides = {}) {
  await page.getByLabel(/^Region(?:\s*\*)?$/u).fill('National Capital Region (NCR)');
  for (const [id, value] of Object.entries({ ...validFields, ...overrides })) {
    await page.locator('#' + id).fill(value);
  }
}

async function paste(page, input, text) {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
  const copied = await page.evaluate(async value => {
    await navigator.clipboard.writeText(value);
    return navigator.clipboard.readText();
  }, text);
  assert.equal(copied,text);
  await input.focus();
  await input.evaluate(element => {
    element.setSelectionRange(0, element.value.length);
    element.addEventListener('paste', event => {
      element.dataset.pastedTestText = event.clipboardData.getData('text/plain');
      element.dataset.pastedTestSelection = String(element.selectionEnd - element.selectionStart);
    }, { once:true });
  });
  const length=(await input.inputValue()).length;
  await page.keyboard.press('Control+V');
  await expect(input).toHaveAttribute('data-pasted-test-text',text);
  await expect(input).toHaveAttribute('data-pasted-test-selection',String(length));
}

test('address fields keep ZIP suggestions and validation without source or multiple ZIP notices', async t => {
  const { page, submit } = await open(t);
  const region = page.getByLabel(/^Region(?:\s*\*)?$/u);
  const province = page.locator('#registration-province');
  const city = page.locator('#registration-city');
  const barangay = page.locator('#registration-barangay');
  const zip = page.locator('#registration-zip');
  await expect(region).toBeEnabled();
  await region.fill('Region III (Central Luzon)');
  await province.fill('Bulacan');
  await city.fill('Marilao');
  await expect(zip).toHaveValue('3019');
  await barangay.fill('Abangan Norte');
  await expect(barangay).toHaveValue('Abangan Norte');
  await region.fill('National Capital Region (NCR)');
  await province.fill('Metro Manila');
  await city.fill('Quezon City');
  await expect(zip).toHaveValue('');
  await zip.click();
  await expect(page.getByRole('option', { name: '1100', exact: true })).toBeVisible();
  await page.getByRole('option', { name: '1100', exact: true }).click();
  await expect(zip).toHaveValue('1100');
  await zip.fill('0123');
  await expect(zip).toHaveValue('0123');
  await expect(page.getByText('Data Sources', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Multiple ZIP codes are available.', { exact: false })).toHaveCount(0);
  await submit.click();
  await expect(page.locator('#registration-company-error')).toBeVisible();
});

test('Registration representative names enforce Unicode typing and paste boundaries in all three fields', async t => {
  const { page } = await open(t);
  const astral = '\u{20BB7}';
  for (const part of ['first','middle','last']) {
    const input = page.locator(`#registration-${part}-name`);
    await input.fill(astral.repeat(34));
    await input.press('End');
    await input.press('A');
    await input.press('B');
    await expect(input).toHaveValue(astral.repeat(34) + 'A');
    await expect(input).toHaveAccessibleDescription('Use 35 characters or fewer.');
    const unicode = 'Jose\u0301 O’Neil‐S.t';
    await paste(page,input,unicode);
    await expect(input).toHaveValue(unicode);
    await input.press('7');
    await input.press('Shift+Digit2');
    await expect(input).toHaveValue(unicode);
    await paste(page,input,astral.repeat(36));
    await expect(input).toHaveAccessibleDescription('Use 35 characters or fewer.');
    await expect(input).toHaveValue(unicode);
  }
});

test('Registration rejects an overlong pasted username and ignores a superseded availability result', async t => {
  let releaseOld, sawOld;
  const oldStarted = new Promise(resolve => { sawOld = resolve; });
  const oldResponse = new Promise(resolve => { releaseOld = resolve; });
  t.after(releaseOld);
  const checked = [];
  const { page, requests, submit } = await open(t, route => route.fulfill({ status: 201, json: { success: true } }), null, async (route, input) => {
    if (input.field === 'username') checked.push(input.value);
    if (input.value === 'previous') {
      sawOld();
      await oldResponse;
      await route.fulfill({ json: { success: true, data: { available: false } } }).catch(() => {});
      return;
    }
    if (input.field === 'email') return route.fulfill({ status: 503, json: { success: false } });
    return route.fulfill({ json: { success: true, data: { available: true } } });
  });
  await fill(page, { 'registration-username': 'ab' });
  const input = page.locator('#registration-username');
  await submit.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription('Username must contain at least 3 characters.');
  await paste(page, input, 'x'.repeat(31));
  await expect(input).toHaveValue('x'.repeat(31));
  await expect(input).toHaveAccessibleDescription('Username must contain 30 characters or fewer.');
  await submit.click();
  assert.equal(requests.length, 0);
  await input.fill('previous');
  await oldStarted;
  await input.fill('x'.repeat(30));
  await expect(input).toHaveAccessibleDescription('Username is available.');
  releaseOld();
  await expect(page.locator('#login-identifier')).toHaveAccessibleDescription('Availability could not be checked. Registration will check again when you submit.');
  assert.deepEqual(checked, ['previous', 'x'.repeat(30)]);
  await submit.click();
  await expect(page.getByRole('status').filter({ hasText: 'staff must approve' })).toBeVisible();
  assert.equal(requests[0].username, 'x'.repeat(30));
});

test('Admin can save a contact edit on an email-only client with legacy email syntax', async t => {
  const profile = { id:'1', accountId:'2', companyName:'Legacy Company', contactPerson:'Prior Contact',
    email:'Legacy@Internal', username:null, active:true, revision:'a'.repeat(64) };
  const { page, requests, submit } = await open(t, undefined, profile);
  await expect(page.getByLabel('Username')).toHaveValue('');
  await page.getByLabel('Contact person').fill('New Contact');
  await submit.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(requests[0].contactPerson, 'New Contact');
  assert.equal(Object.hasOwn(requests[0], 'email'), false);
  assert.equal(Object.hasOwn(requests[0], 'username'), false);
});

test('Registration accepts maximum-length names with an empty optional Middle Name', async t => {
  const { page, requests, submit } = await open(t, route => route.fulfill({ status: 201, json: { success: true, data: { status: 'pending' } } }));
  await fill(page, { 'registration-first-name': '  ', 'registration-last-name': 'É'.repeat(35) });
  const first = page.locator('#registration-first-name');
  const last = page.locator('#registration-last-name');
  await submit.click();
  await expect(first).toBeFocused();
  await expect(first).toHaveAccessibleDescription('First name is required.');
  await first.fill('\u{20BB7}'.repeat(35));
  await expect(last).toHaveValue('É'.repeat(35));
  await submit.click();
  await expect(page.getByRole('status').filter({ hasText: 'staff must approve' })).toBeVisible();
  const validation = validateRegistration(requests[0], { requireStructured: true });
  assert.equal(validation.data.representativeMiddleName,null);
  assert.equal([...validation.data.contactPerson].length,71);
});

test('Admin representative name editor preserves a legacy field and enforces typing, paste and joined boundaries', async t => {
  const legacy = '\u{20BB7}'.repeat(130);
  const profile = { id:'1',accountId:'2',companyName:'Synthetic Company',contactPerson:legacy + ' Prior',email:'client@example.invalid',username:'synthetic',active:true,revision:'a'.repeat(64),
    representativeFirstName:legacy,representativeMiddleName:null,representativeLastName:'Prior' };
  const { page, requests, submit } = await open(t, undefined, profile);
  const first = page.getByLabel('Representative first name');
  const last = page.getByLabel('Representative last name');
  await expect(first).toHaveValue(legacy);
  await paste(page,last,'É'.repeat(30));
  await submit.click();
  await expect(last).toHaveAccessibleDescription('The complete representative name must contain 160 characters or fewer.');
  assert.equal(requests.length, 0);
  await paste(page,last,'O’Neil');
  await expect(last).toHaveValue('O’Neil');
  await last.press('7');
  await expect(last).toHaveValue('O’Neil');
  await paste(page,last,'É'.repeat(36));
  await expect(last).toHaveAccessibleDescription('Use 35 characters or fewer.');
  await expect(last).toHaveValue('O’Neil');
  await submit.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(requests[0].representativeFirstName, legacy);
  assert.equal(requests[0].representativeLastName, 'O’Neil');
});

test('Registration requires a contact number and retains valid Philippine landline input', async t => {
  const { page, requests, submit } = await open(t, route => route.fulfill({ status: 201, json: { success: true, data: { status: 'pending' } } }));
  await fill(page, { 'registration-phone': '   ' });
  const phone = page.getByLabel(/^Contact number(?:\s*\*)?$/u);
  await expect(phone).toHaveAttribute('required', '');
  await expect(phone).toHaveAttribute('placeholder', 'e.g. 09171234567');
  await submit.click();
  await expect(phone).toBeFocused();
  await expect(phone).toHaveAccessibleDescription('Contact number is required.');
  assert.equal(requests.length, 0);
  await phone.fill('(02) 8323-4567 ext. 012');
  await submit.click();
  await expect(page.getByRole('status').filter({ hasText: 'staff must approve' })).toBeVisible();
  assert.equal(validateRegistration(requests[0], { requireStructured: true }).data.phone, '+63283234567 ext. 012');
});

test('Registration retains a Unicode company name and shows its conflict inline', async t => {
  const {page, requests, submit} = await open(t, route => route.fulfill({
    status: 409, contentType: 'application/json',
    body: JSON.stringify({ success: false, errors: { companyName: 'This company name is already registered.' } }),
  }));
  const companyName = '\u{20BB7}'.repeat(200);
  await fill(page, { 'registration-company': companyName });
  await submit.click();
  await expect(page.getByText('This company name is already registered.')).toBeVisible();
  await expect(page.locator('#registration-company')).toBeFocused();
  assert.equal(requests[0].companyName, companyName);
  assert.equal(requests[0].industry, 'Manufacturing');
  assert.deepEqual(requests[0].addressComponents, {
    province: 'Metro Manila', cityMunicipality: 'Quezon City', barangay: 'Alicia',
    postalCode: '0123', addressLine1: 'Unit 2, 100 Synthetic Road',
  });
  assert.equal(validateRegistration(requests[0], { requireStructured: true }).success, true);
});

test('Registration uses inline errors, a red border and focus in form order, and clears individual errors', async t => {
  const { page, requests, submit } = await open(t);
  const company = page.getByLabel('Registered company name');
  const industry = page.locator('#registration-industry');
  const region = page.getByLabel(/^Region(?:\s*\*)?$/u);
  await expect(region).toBeEnabled();
  const red = await page.locator('#red-reference').evaluate(element => getComputedStyle(element).borderTopColor);
  const normal = await company.evaluate(element => getComputedStyle(element).borderTopColor);
  assert.notEqual(red, normal);

  await submit.click();
  await expect(company).toBeFocused();
  await expect(company).toBeInViewport();
  await expect(company).toHaveAccessibleDescription('Company name is required.');
  await expect(page.locator('#registration-company + p')).toHaveText('Company name is required.');
  await expect(region).toHaveAccessibleDescription('Province is required.');
  await expect(company).toHaveCSS('border-top-color', red);
  await expect(page.getByRole('alert')).toHaveCount(0);
  assert.equal(await page.getByText('Company name is required.', { exact: true }).count(), 1);
  assert.equal(requests.length, 0);

  await company.fill('Synthetic Company');
  await expect(company).toHaveAttribute('aria-invalid', 'false');
  await expect(company).toHaveCSS('border-top-color', normal);
  await expect(page.locator('#registration-company-error')).toHaveCount(0);
  await expect(region).toHaveAttribute('aria-invalid', 'true');
  await submit.click();
  await expect(industry).toBeFocused();
  await expect(industry).toHaveAccessibleDescription('Industry is required.');
  await industry.fill('Manufacturing');
  await expect(industry).toHaveAttribute('aria-invalid', 'false');
  await submit.click();
  await expect(region).toBeFocused();
  await expect(region).toBeInViewport();
});

test('Registration rechecks combined address length, ZIP and password confirmation as fields are corrected', async t => {
  const { page, requests, submit } = await open(t);
  await fill(page, { 'registration-zip': '012', 'confirm-password': 'AnotherPass123!' });
  const zip = page.locator('#registration-zip');
  await zip.fill('01234');
  await expect(zip).toHaveValue('012');
  await submit.click();
  const confirmation = page.locator('#confirm-password');
  await expect(zip).toBeFocused();
  await expect(zip).toHaveAccessibleDescription('ZIP / Postal code must be four digits.');
  await zip.fill('0123');
  await expect(zip).toHaveAttribute('aria-invalid', 'false');
  await expect(confirmation).toHaveAttribute('aria-invalid', 'true');
  await page.locator('#login-password').fill('AnotherPass123!');
  await expect(confirmation).toHaveAttribute('aria-invalid', 'false');

  const street = page.locator('#registration-street');
  await street.fill('A'.repeat(250));
  await submit.click();
  const groupError = page.locator('#registration-address-error');
  await expect(groupError).toHaveText('The complete company address must contain 255 characters or fewer.');
  await expect(street).toBeFocused();
  await expect(street).toHaveAttribute('aria-describedby', 'registration-address-error');
  await street.fill('Unit 2, Synthetic Road');
  await expect(groupError).toHaveCount(0);
  await expect(street).toHaveAttribute('aria-invalid', 'false');
  assert.equal(requests.length, 0);
});

test('Registration shows readable server field errors inline and keeps general alerts', async t => {
  const { page, requests, submit } = await open(t, (route, attempt) => {
    if (attempt === 1) return route.fulfill({ status: 400, json: {
      success: false, message: 'Invalid registration details.',
      errors: { representativeFirstName: 'Use 35 characters or fewer.', companyName: 'companyName must contain 1 to 200 characters.' },
    } });
    if (attempt === 2) return route.fulfill({ status: 503, json: { success: false, message: 'Registration service is temporarily unavailable.' } });
    if (attempt === 3) return route.abort();
    return route.fulfill({ status: 201, json: { success: true, data: { status: 'pending' } } });
  });
  await fill(page);
  await submit.click();
  const company = page.locator('#registration-company');
  const firstName = page.locator('#registration-first-name');
  await expect(company).toBeFocused();
  await expect(company).toHaveAccessibleDescription('Company name must contain 1 to 200 characters.');
  await expect(firstName).toHaveAccessibleDescription('Use 35 characters or fewer.');
  await expect(page.getByRole('alert')).toHaveCount(0);
  assert.doesNotMatch(await page.locator('form').innerText(), /companyName|representativeFirstName/);
  await company.fill('Updated Synthetic Company');
  await expect(company).toHaveAttribute('aria-invalid', 'false');
  await expect(firstName).toHaveAttribute('aria-invalid', 'true');
  await firstName.fill('Example');
  await expect(firstName).toHaveAttribute('aria-invalid', 'false');

  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('Registration service is temporarily unavailable.');
  await submit.click();
  await expect(page.getByRole('alert')).toHaveText('The request could not be confirmed. Refresh before retrying any change.');
  await submit.click();
  await expect(page.getByRole('status')).toContainText('staff must approve');
  assert.equal(requests.length, 4);
  assert.equal(requests.at(-1).companyAddress, 'Unit 2, 100 Synthetic Road, Alicia, Quezon City, Metro Manila 0123');
});
