import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { authRequest } from './auth-cross-module-browser.mjs';

export async function runIndustryBrowser({ origin, runId, password, runtime }) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.ENTERFLOW_TEST_CHROMIUM });
  async function session() {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.goto(origin);
    return page;
  }
  async function api(page, path, options, expected = 200) {
    const result = await authRequest(page, path, options);
    assert.equal(result.status, expected, path);
    return result.data;
  }
  async function signIn(page, username, role) {
    if (role) await page.getByRole('button', { name: /Employee\? Access staff/ }).click();
    await page.getByLabel('Email or username').fill(username);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('button', { name: role === 'owner' ? 'Reports' : role ? 'Dashboard' : 'Settings', exact: true }).first().waitFor();
  }
  const industry = 'Manufacturing ' + '\u{20000}'.repeat(106);
  const company = 'Industry fixture ' + runId;
  const username = 'industry_' + runId;
  const address = {
    province: 'Metro Manila', cityMunicipality: 'Quezon City', barangay: 'San Isidro', postalCode: '0123', addressLine1: '12 Industry Street',
  };
  try {
    const page = await session();
    const sent = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/auth/register') sent.push(request.postDataJSON());
    });
    await page.getByRole('button', { name: /New client\? Apply/ }).click();
    const fields = {
      'registration-company': company, 'registration-province': address.province, 'registration-city': address.cityMunicipality,
      'registration-barangay': address.barangay, 'registration-zip': address.postalCode, 'registration-street': address.addressLine1,
      'registration-first-name': 'Industry', 'registration-last-name': 'Fixture', 'registration-username': username,
      'login-identifier': username + '@registration-fixture.enterflow-qa.dev', 'login-password': password, 'confirm-password': password,
    };
    for (const [id, value] of Object.entries(fields)) await page.locator('#' + id).fill(value);
    const input = page.locator('#registration-industry');
    const submit = page.getByRole('button', { name: 'Submit registration' });
    await submit.click();
    await expect(input).toBeFocused();
    await expect(page.getByText('Industry is required.', { exact: true })).toBeVisible();
    await input.fill(industry + 'X');
    await submit.click();
    await expect(page.getByText('Industry must contain 120 characters or fewer.', { exact: true })).toBeVisible();
    assert.equal(sent.length, 0);
    assert.equal([...industry].length, 120);
    await input.fill(' ' + industry + ' ');
    await expect(input).toHaveAttribute('aria-invalid', 'false');
    await submit.click();
    await expect(page.getByRole('status').filter({ hasText: 'staff must approve' })).toBeVisible();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].industry, industry);
    assert.deepEqual(sent[0].addressComponents, address);
    const [[pending]] = await runtime.execute('SELECT CAST(application_id AS CHAR) id,industry,CHAR_LENGTH(industry) chars FROM client_applications WHERE username=?', [username]);
    assert.equal(pending.industry, industry);
    assert.equal(Number(pending.chars), 120);

    const invalid = { ...sent[0], username: username + '_invalid', email: 'invalid-' + sent[0].email };
    await api(page, '/api/auth/register', { method: 'POST', body: { ...invalid, industry: undefined } }, 400);
    await api(page, '/api/auth/register', { method: 'POST', body: { ...invalid, industry: industry + 'X' } }, 400);
    const [[invalidCount]] = await runtime.execute('SELECT COUNT(*) n FROM client_applications WHERE username=?', [invalid.username]);
    assert.equal(Number(invalidCount.n), 0);
    console.log('INDUSTRY_PASS browser and API require Industry for structured registration, retain inline errors, enforce Unicode limits and persist pending Industry');

    const admin = await session();
    await signIn(admin, 'admin_' + runId, 'admin');
    const applicationPath = '/api/client-applications/' + pending.id;
    assert.equal((await api(admin, applicationPath)).industry, industry);
    assert.equal((await api(admin, '/api/client-applications?limit=10')).applications.find(row => row.id === pending.id)?.industry, industry);
    await admin.getByRole('button', { name: 'Client Management', exact: true }).first().click();
    await admin.getByRole('tab', { name: 'Registration Requests' }).click();
    await admin.getByRole('row').filter({ hasText: company }).getByRole('button', { name: 'Review' }).click();
    await expect(admin.getByRole('dialog').getByText(industry, { exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Approve', exact: true }).click();
    await admin.getByRole('button', { name: 'Confirm approval' }).click();
    await admin.getByRole('dialog').waitFor({ state: 'hidden' });
    await admin.getByRole('tab', { name: /Client/i }).first().click();
    await admin.getByRole('button', { name: 'View ' + company, exact: true }).click();
    await expect(admin.getByRole('dialog').getByText(industry, { exact: true })).toBeVisible();
    const [[client]] = await runtime.execute(`SELECT CAST(client_id AS CHAR) id, industry,province,city_municipality cityMunicipality,
      barangay,zip_code postalCode,address_line1 addressLine1 FROM client WHERE company_name=?`, [company]);
    assert.deepEqual(client, { id:client.id, industry, ...address });
    const directoryPath = '/api/admin/clients/' + client.id;
    assert.equal((await api(admin, directoryPath)).industry, industry);
    console.log('INDUSTRY_PASS Admin review, approval and Client Management persist Industry alongside all five unchanged address components');

    await page.reload();
    await signIn(page, username);
    assert.equal((await api(page, '/api/client/profile')).industry, industry);
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(page.locator('label').filter({ hasText: /^Industry$/ }).locator('..').locator('input')).toHaveValue(industry);
    const update = 'Updated current industry';
    await api(page, '/api/client/profile', { method:'PATCH', body:{ industry:update } });
    assert.equal((await api(admin, applicationPath)).industry, industry);
    assert.equal((await api(admin, directoryPath)).industry, update);
    for (const role of ['sales', 'owner']) {
      const staff = await session();
      await signIn(staff, role + '_' + runId, role);
      const profile = await api(staff, '/api/' + role + '/clients/' + client.id);
      assert.equal(profile.industry, update);
      assert.equal(profile.postalCode, address.postalCode);
      await staff.context().close();
    }
    const legacy = { ...sent[0], username: username + '_old', email: 'old-' + sent[0].email, companyName: company + ' old',
      industry: undefined, addressComponents: undefined };
    await api(page, '/api/auth/register', { method:'POST', body:legacy }, 201);
    const [[old]] = await runtime.execute('SELECT CAST(application_id AS CHAR) id,industry FROM client_applications WHERE username=?', [legacy.username]);
    assert.equal(old.industry, null);
    const decision = await api(admin, '/api/client-applications/' + old.id + '/approve', { method:'POST', body:{} });
    const [[oldProfile]] = await runtime.execute('SELECT industry,address_line1 FROM client WHERE client_id=?', [decision.clientId]);
    assert.deepEqual(oldProfile, { industry:null,address_line1:legacy.companyAddress });
    console.log('INDUSTRY_PASS Client Settings, Sales and Owner project current Industry, the submitted value stays immutable, and legacy approvals remain compatible');
  } finally {
    await browser.close();
  }
}
