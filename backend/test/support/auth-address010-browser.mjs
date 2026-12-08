import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { authRequest } from './auth-cross-module-browser.mjs';
import { seedAuthCrossModuleOrder } from './auth-cross-module-fixture.mjs';
import { prepareRealWaybill } from '../../../src/app/api/warehouseWaybillPrint.js';

const labels = {
  province: 'Province', cityMunicipality: 'City / Municipality', barangay: 'Barangay',
  postalCode: 'ZIP / Postal code', addressLine1: 'Building / Unit / Lot / Block / Street',
};
const format = a => `${a.addressLine1}, ${a.barangay}, ${a.cityMunicipality}, ${a.province} ${a.postalCode}`;
const parts = record => Object.fromEntries(Object.keys(labels).map(key => [key, record[key]]));
const pass = name => console.log('ADDRESS_PASS ' + name);

export async function runAddressBrowser({ origin, runId, password, runtime, storageDir }) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.ENTERFLOW_TEST_CHROMIUM || undefined });
  const session = async () => {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.routeWebSocket('**/*', socket => socket.close());
    await page.goto(origin);
    return page;
  };
  async function login(page, username, role) {
    if (role) await page.getByRole('button', { name: /Employee\? Access staff/ }).click();
    await page.getByLabel('Email or username').fill(username);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('button', { name: role === 'owner' ? 'Reports' : role ? 'Dashboard' : 'Settings', exact: true }).first().waitFor();
  }
  async function api(page, url, options, status = 200) {
    const result = await authRequest(page, url, options);
    assert.equal(result.status, status, url);
    return result.data;
  }
  const failures = [];
  async function staff(role, check) {
    const page = await session();
    try { await login(page, role + '_' + runId, role); await check(page); }
    catch (error) { failures.push(role); console.error('ADDRESS_FAIL ' + role, String(error.message).split('\n').slice(0, 8).join(' ')); }
    finally { await page.context().close(); }
  }
  async function verifyFields(group, expected) {
    for (const [key, label] of Object.entries(labels)) await expect(group.getByLabel(label, { exact: true })).toHaveValue(expected[key]);
  }
  async function fillFields(group, value) {
    for (const [key, label] of Object.entries(labels)) await group.getByLabel(label, { exact: true }).fill(value[key]);
  }
  const username = 'address_focus_' + runId;
  const email = username + '@registration-fixture.enterflow-qa.dev';
  const company = 'Address focus ' + runId;
  const initial = { province: 'Metro Manila', cityMunicipality: 'Quezon City', barangay: 'San Isidro',
    postalCode: '0123', addressLine1: 'Unit 4, Lot 2, Peña Road' };
  initial.addressLine1 += '\u{20000}'.repeat(255 - [...format(initial)].length);
  const adminEdit = { province: 'Rizal', cityMunicipality: 'Antipolo', barangay: 'San Roque', postalCode: '0024', addressLine1: '10 Admin Street' };
  const clientEdit = { province: 'Cavite', cityMunicipality: 'Imus', barangay: 'Bayan Luma', postalCode: '0007', addressLine1: '18 Client Street' };
  const salesEdit = { province: 'Laguna', cityMunicipality: 'Biñan', barangay: 'San Antonio', postalCode: '0095', addressLine1: '99 Sales Street' };
  const current = { ...clientEdit };
  try {
    const page = await session();
    const sent = [];
    page.on('request', request => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/auth/register') sent.push(request.postDataJSON());
    });
    await page.getByRole('button', { name: /New client\? Apply/ }).click();
    const group = page.getByRole('group', { name: 'Company address' });
    const submit = page.getByRole('button', { name: 'Submit registration' });
    await submit.click();
    await expect(page.locator('#registration-company')).toBeFocused();
    assert.equal(await group.locator('input[aria-invalid=true]').count(), 5);
    await expect(page.getByText(/companyName:/)).toHaveCount(0);
    const inputs = {
      'registration-company': company, 'registration-industry': 'Manufacturing', 'registration-first-name': 'Address', 'registration-last-name': 'Fixture',
      'registration-username': username, 'login-identifier': email, 'login-password': password, 'confirm-password': password,
      'registration-province': ' ' + initial.province + ' ', 'registration-city': initial.cityMunicipality,
      'registration-barangay': initial.barangay, 'registration-zip': '01234', 'registration-street': initial.addressLine1,
    };
    for (const [id, value] of Object.entries(inputs)) await page.locator('#' + id).fill(value);
    await submit.click();
    await expect(page.locator('#registration-zip')).toBeFocused();
    await expect(group.getByText('ZIP / Postal code must be four digits.', { exact: true })).toBeVisible();
    await page.locator('#registration-zip').fill(initial.postalCode);
    await expect(group.getByText('ZIP / Postal code must be four digits.', { exact: true })).toHaveCount(0);
    await page.locator('#registration-street').fill(initial.addressLine1 + 'X');
    await submit.click();
    await expect(group.getByText(/255 characters or fewer/)).toBeVisible();
    await expect(page.locator('#registration-street')).toHaveValue(initial.addressLine1 + 'X');
    assert.equal(sent.length, 0);
    await page.locator('#registration-street').fill(initial.addressLine1);
    await submit.click();
    await expect(page.getByRole('status').filter({ hasText: 'staff must approve' })).toBeVisible();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].addressComponents, initial);
    assert.equal(sent[0].companyAddress, format(initial));

    const [[application]] = await runtime.execute(`SELECT CAST(application_id AS CHAR) id,company_address address,
      CHAR_LENGTH(company_address) chars,address_components snapshot,application_status status FROM client_applications WHERE username=?`, [username]);
    assert.deepEqual(typeof application.snapshot === 'string' ? JSON.parse(application.snapshot) : application.snapshot, initial);
    assert.equal(application.address, format(initial));
    assert.equal(Number(application.chars), 255);
    assert.equal(application.status, 'pending');
    const overlong = { ...initial, addressLine1: initial.addressLine1 + 'X' };
    await api(page, '/api/auth/register', { method: 'POST', body: { ...sent[0], username: username + '_invalid',
      email: 'bad-' + email, companyAddress: format(overlong), addressComponents: overlong } }, 400);
    await api(page, '/api/auth/register', { method: 'POST', body: { ...sent[0], username: username + '_invalid',
      email: 'bad-' + email, addressComponents: { ...initial, postalCode: 123 } } }, 400);
    await api(page, '/api/auth/register', { method: 'POST', body: { ...sent[0], username: username + '_invalid',
      email: 'bad-' + email, addressComponents: { ...initial, postalCode: '0010' } } }, 400);
    const [[invalid]] = await runtime.execute('SELECT COUNT(*) n FROM client_applications WHERE username=?', [username + '_invalid']);
    assert.equal(Number(invalid.n), 0);
    pass('Browser inline/focus/clearing, five-field payload, 255/256 Unicode boundary, API rejects numeric ZIP, MySQL JSON snapshot');

    const admin = await session();
    await login(admin, 'admin_' + runId, 'admin');
    const review = '/api/client-applications/' + application.id;
    assert.equal((await api(admin, review)).companyAddress, format(initial));
    await admin.getByRole('button', { name: 'Client Management', exact: true }).first().click();
    await admin.getByRole('tab', { name: 'Registration Requests' }).click();
    await admin.getByRole('row').filter({ hasText: company }).getByRole('button', { name: 'Review' }).click();
    await expect(admin.getByRole('dialog').getByText(format(initial), { exact: true })).toBeVisible();
    await admin.getByRole('button', { name: 'Approve', exact: true }).click();
    await admin.getByRole('button', { name: 'Confirm approval' }).click();
    await admin.getByRole('dialog').waitFor({ state: 'hidden' });
    await admin.getByRole('tab', { name: /Client/i }).first().click();
    const readClient = async () => (await runtime.execute(`SELECT CAST(client_id AS CHAR) id,province,city_municipality cityMunicipality,
      barangay,address_line1 addressLine1,zip_code postalCode,address_line2 addressLine2,city_province cityProvince
      FROM client WHERE company_name=?`, [company]))[0][0];
    const approved = await readClient();
    assert.deepEqual(parts(approved), initial);
    assert.deepEqual([approved.addressLine2, approved.cityProvince], [null, null]);
    const adminApi = '/api/admin/clients/' + approved.id;
    const clientApi = '/api/client/profile';
    async function verifyProfile(browserPage, url, expected) {
      const profile = await api(browserPage, url);
      assert.deepEqual(parts(profile), expected);
      assert.equal(profile.companyAddress, format(expected));
      return profile;
    }
    await verifyProfile(admin, adminApi, initial);
    await page.reload();
    await login(page, username);
    await verifyProfile(page, clientApi, initial);
    const order = await seedAuthCrossModuleOrder(runtime, { runId, storageDir, username });
    assert.equal(order.address, initial.addressLine1);
    const openSettings = async () => {
      await page.getByRole('button', { name: 'Settings', exact: true }).click();
      await page.getByRole('heading', { name: 'Company Settings' }).waitFor();
      return page.getByRole('group', { name: 'Company address' });
    };
    await verifyFields(await openSettings(), initial);
    pass('Browser Admin review/approval, all five SQL fields and Admin/Client profile reads, ZIP 0123');

    await admin.getByRole('button', { name: 'Edit ' + company, exact: true }).click();
    const adminForm = admin.getByRole('dialog');
    await verifyFields(adminForm, initial);
    await fillFields(adminForm, adminEdit);
    await adminForm.getByRole('button', { name: 'Save changes' }).click();
    await adminForm.waitFor({ state: 'hidden' });
    assert.deepEqual(parts(await readClient()), adminEdit);
    await verifyProfile(page, clientApi, adminEdit);
    await page.reload();
    const settings = await openSettings();
    await verifyFields(settings, adminEdit);
    const zipInput = settings.getByLabel(labels.postalCode, { exact: true });
    await zipInput.fill('00123');
    await page.getByRole('button', { name: /Save Settings/ }).click();
    await expect(settings.getByRole('alert').filter({ hasText: 'must be four digits' })).toBeVisible();
    await expect(zipInput).toHaveValue('00123');
    await api(page, clientApi, { method: 'PATCH', body: { postalCode: '00123' } }, 400);
    assert.deepEqual(parts(await readClient()), adminEdit);
    await fillFields(settings, clientEdit);
    await page.getByRole('button', { name: /Save Settings/ }).click();
    await expect(page.getByText('Company profile saved.', { exact: true })).toBeVisible();
    assert.deepEqual(parts(await readClient()), clientEdit);
    await verifyProfile(admin, adminApi, clientEdit);
    await admin.reload();
    await admin.getByRole('button', { name: 'Client Management', exact: true }).first().click();
    await admin.getByRole('button', { name: 'Edit ' + company, exact: true }).click();
    await verifyFields(admin.getByRole('dialog'), clientEdit);
    await admin.keyboard.press('Escape');
    assert.equal((await api(admin, review)).companyAddress, format(initial));
    pass('All five fields sync Admin→Client and Client→Admin in browser, API and MySQL; approved snapshot unchanged');

    const legacyUser = 'address_legacy_' + runId;
    const legacyAddress = 'Original free-form street';
    await api(page, '/api/auth/register', { method: 'POST', body: { ...sent[0], companyName: 'Legacy ' + runId, username: legacyUser,
      email: legacyUser + '@registration-fixture.enterflow-qa.dev', companyAddress: legacyAddress, addressComponents: undefined, industry: undefined } }, 201);
    const [[legacyApp]] = await runtime.execute('SELECT CAST(application_id AS CHAR) id FROM client_applications WHERE username=?', [legacyUser]);
    const legacy = await api(admin, '/api/client-applications/' + legacyApp.id + '/approve', { method: 'POST', body: {} });
    await runtime.execute("UPDATE client SET address_line2='Suite 8',city_province='Pasig',zip_code='1600' WHERE client_id=?", [legacy.clientId]);
    const legacyPage = await session();
    await login(legacyPage, legacyUser);
    const legacyProfile = await api(legacyPage, clientApi);
    assert.deepEqual([legacyProfile.addressLine1, legacyProfile.addressLine2, legacyProfile.cityProvince, legacyProfile.postalCode],
      [legacyAddress, 'Suite 8', 'Pasig', '1600']);
    assert.equal(legacyProfile.companyAddress, legacyAddress + ', Suite 8, Pasig, 1600');
    await api(legacyPage, clientApi, { method: 'PATCH', body: { industry: 'Legacy test' } });
    const unchangedLegacy = await api(legacyPage, clientApi);
    assert.deepEqual(parts(unchangedLegacy), parts(legacyProfile));
    assert.equal(unchangedLegacy.companyAddress, legacyProfile.companyAddress);
    await runtime.execute("UPDATE client SET address_line1=CONCAT(address_line1,' 1600') WHERE client_id=?", [legacy.clientId]);
    const legacyZip = await api(legacyPage, clientApi);
    assert.equal(legacyZip.addressLine1, legacyAddress + ' 1600');
    assert.equal(legacyZip.postalCode, '1600');
    assert.equal(legacyZip.companyAddress, legacyAddress + ' 1600, Suite 8, Pasig');
    pass('Legacy approval, columns preserved by unrelated update, and already formatted ZIP displayed once');

    await staff('sales', async sales => {
      const url = '/api/sales/clients/' + approved.id;
      await verifyProfile(sales, url, current);
      const quotes = await api(sales, '/api/sales/orders/' + order.inquiry + '/quotations');
      assert.ok(JSON.stringify(quotes).includes(order.deliveryAddress));
      await sales.getByRole('button', { name: 'Client Info Management', exact: true }).first().click();
      await sales.getByRole('row', { name: 'View ' + company + ' details' }).click();
      await expect(sales.getByText(format(current), { exact: true }).first()).toBeVisible();
      await sales.getByRole('button', { name: 'Edit company profile', exact: true }).click();
      const salesForm = sales.getByRole('group', { name: 'Company address' });
      await verifyFields(salesForm, current);
      await fillFields(salesForm, salesEdit);
      await sales.getByRole('button', { name: 'Save Changes' }).click();
      await expect(sales.getByText('Company profile saved.', { exact: true })).toBeVisible();
      await verifyProfile(sales, url, salesEdit);
      assert.deepEqual(parts(await readClient()), salesEdit);
      Object.assign(current, salesEdit);
      pass('Sales browser editor, current display, API/MySQL five fields; quotation destination unchanged');
    });
    await staff('owner', async owner => {
      await verifyProfile(owner, '/api/owner/clients/' + approved.id, current);
      pass('Owner directory exposes the current five components and formatted address once');
    });
    await staff('accounting', async accounting => {
      const receipt = await api(accounting, '/api/phase2/accounting/delivery-receipts/' + order.delivery);
      assert.equal(receipt.placeOfDelivery, order.deliveryAddress);
      assert.equal(receipt.clientAddress, format(current));
      const invoice = await api(accounting, '/api/accounting/invoices/' + order.invoice);
      assert.equal(invoice.placeOfDelivery, order.deliveryAddress);
      pass('Accounting receipt and issued invoice retain the recorded destination');
    });
    await staff('logistics', async logistics => {
      assert.equal((await api(logistics, '/api/logistics/shipments/' + order.delivery)).deliveryAddress, order.deliveryAddress);
      pass('Logistics shipment destination remains the recorded delivery location');
    });
    const shipTo = async shipment => (await prepareRealWaybill(shipment, { encode: async () => 'data:image/png;base64,AAAA' })).document.clientAddress;
    await staff('operations', async operations => {
      const base = '/api/operations/logistics/' + order.delivery;
      assert.equal((await api(operations, base)).deliveryAddress, order.deliveryAddress);
      for (const url of [base + '/waybill', '/api/operations/waybills/' + order.delivery + '/waybill']) {
        const preview = await api(operations, url);
        assert.equal(preview.clientAddress, format(current));
        assert.equal(await shipTo(preview), order.deliveryAddress);
      }
      pass('Operations logistics/waybill previews keep company address separate from Ship To');
    });
    await staff('warehouse', async warehouse => {
      const shipment = await api(warehouse, '/api/warehouse/shipments/' + order.delivery);
      assert.equal(shipment.clientAddress, format(current));
      assert.equal(await shipTo(shipment), order.deliveryAddress);
      pass('Warehouse shipment shows current company and preserves Waybill Ship To');
    });
    const [[historical]] = await runtime.execute(`SELECT q.place_of_delivery AS destination, a.company_address AS submission,
      a.address_components AS snapshot FROM quotation q JOIN inquiry i USING (inquiry_id)
      JOIN client_applications a ON a.created_client_id=i.client_id WHERE q.quotation_id=?`, [order.quotation]);
    assert.equal(historical.destination, order.deliveryAddress);
    assert.equal(historical.submission, format(initial));
    assert.deepEqual(typeof historical.snapshot === 'string' ? JSON.parse(historical.snapshot) : historical.snapshot, initial);
    pass('Stored application and quotation snapshots unchanged after profile edits');
    assert.deepEqual(failures, []);
  } finally {
    await browser.close();
  }
}
