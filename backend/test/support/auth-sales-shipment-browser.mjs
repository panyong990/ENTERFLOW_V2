import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { authRequest } from './auth-cross-module-browser.mjs';
import { seedAuthCrossModuleOrder } from './auth-cross-module-fixture.mjs';

export async function runSalesShipmentBrowser({ origin, runId, password, runtime, storageDir }) {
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
  async function signIn(page, username, staff = false) {
    if (staff) await page.getByRole('button', { name: /Employee\? Access staff/ }).click();
    await page.getByLabel('Email or username').fill(username);
    await page.locator('input[type=password]').fill(password);
    await page.getByRole('button', { name: 'Sign In', exact: true }).click();
    await page.getByRole('button', { name: staff ? 'Dashboard' : 'Settings', exact: true }).first().waitFor();
  }
  try {
    const [[metadata]] = await runtime.query("SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='client_applications' AND COLUMN_NAME='address_components'");
    assert.equal(Number(metadata.n), 0, 'The Sales fix must work without Migration 010');

    const username = 'shipment_' + runId;
    const company = 'Synthetic Shipment ' + runId;
    const currentAddress = 'Synthetic current company office 0012';
    const client = await session();
    const request = await authRequest(client, '/api/auth/register', { method: 'POST', body: {
      companyName: company, companyAddress: currentAddress, representativeFirstName: 'Synthetic',
      representativeLastName: 'Shipment', email: username + '@registration-fixture.enterflow-qa.dev', username, password,
    } });
    assert.equal(request.status, 201);
    const [[application]] = await runtime.execute('SELECT CAST(application_id AS CHAR) id FROM client_applications WHERE username=?', [username]);
    const admin = await session();
    await signIn(admin, 'admin_' + runId, true);
    const approval = await authRequest(admin, '/api/client-applications/' + application.id + '/approve', { method: 'POST', body: {} });
    assert.equal(approval.status, 200);
    const order = await seedAuthCrossModuleOrder(runtime, { runId, storageDir, username });

    const sales = await session();
    await signIn(sales, 'sales_' + runId, true);
    const endpoint = '/api/sales/orders/' + order.inquiry + '/delivery';
    const result = await authRequest(sales, endpoint);
    assert.equal(result.status, 200);
    assert.equal(order.address, currentAddress);
    assert.notEqual(order.deliveryAddress, currentAddress);
    assert.equal(result.data.shipments.find(row => row.id === order.delivery)?.deliveryAddress, order.deliveryAddress);
    console.log('SALES_SHIPMENT_PASS Sales API uses the saved quotation destination, distinct from the current company address');

    await sales.getByRole('button', { name: 'Sales & Orders', exact: true }).first().click();
    await sales.getByRole('navigation', { name: 'Sales & Orders sections' }).getByRole('button', { name: /^Completed/ }).click();
    await sales.locator('article').filter({ hasText: company }).getByRole('button', { name: 'View documents & history' }).click();
    const dialog = sales.getByRole('dialog', { name: 'Order details' });
    const card = dialog.locator('article').filter({ has: sales.getByRole('heading', { name: 'Shipment', exact: true }) });
    const field = card.getByText('Delivery address', { exact: true }).locator('..');
    await expect(field.getByText(order.deliveryAddress, { exact: true })).toBeVisible();
    await expect(card.getByText(currentAddress, { exact: true })).toHaveCount(0);
    console.log('SALES_SHIPMENT_PASS unmodified browser response renders the saved destination in the shipment address field');

    await client.reload();
    await signIn(client, username);
    const clientResult = await authRequest(client, '/api/client/orders/' + order.inquiry + '/delivery');
    assert.equal(clientResult.status, 200);
    const clientShipment = clientResult.data.shipments.find(row => row.id === order.delivery);
    assert.ok(clientShipment && !Object.hasOwn(clientShipment, 'deliveryAddress'));
    const [[saved]] = await runtime.execute('SELECT place_of_delivery AS destination FROM quotation WHERE quotation_id=?', [order.quotation]);
    assert.equal(saved.destination, order.deliveryAddress);
    console.log('SALES_SHIPMENT_PASS existing Client response and stored quotation destination remain unchanged');
  } finally {
    await browser.close();
  }
}
