import { test, expect } from '@playwright/test';

const order = {
  id: '101', reference: 'INQ-101', stageLabel: 'Quotation Sent', paymentTermLabel: '30-Day Terms',
  submittedAt: '2026-12-01T01:00:00Z', itemCount: 1
};
const history = { ...order, id: '102', reference: 'INQ-102', stageLabel: 'In Production' };
const quote = {
  id: '301', reference: 'internal-301', displayReference: 'QT-101', revisionDisplayReference: 'QT-101-R01',
  revisionNumber: 1, status: 'sent', isLatestRevision: true, sentAt: '2026-12-01T01:00:00Z',
  issuedOn: '2026-12-01T00:00:00.000Z', validUntil: '2026-12-06T00:00:00.000Z',
  timeOfDelivery: '1–2 weeks', paymentTermLabel: '30-Day Terms', downpaymentPercent: '20',
  downpaymentAmount: '84920.61', totalAmount: '424603.04', deliveryMethodLabel: 'Lalamove',
  lines: [{ id: '401', lineNumber: 1, description: 'Fixture filter', quantity: 10, unitPrice: '42457.3040', lineTotal: '424573.04', unitLabel: 'pc' }],
  addons: [{ kind: 'shipping', label: 'Lalamove', quantity: 1, unitPrice: '30.0000', includeInUnitPrice: false }],
};
const emptyCollections = { purchaseOrder: null, jobOrders: [], deliveries: [], invoices: [], payments: [] };

async function expandInquiry(page, reference) {
  const article = page.getByText(reference, { exact: true }).first().locator('xpath=ancestor::article[1]');
  const toggle = article.getByRole('button').first();
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click();
}

for (const width of [1440, 390]) {
  test(`quotation review, targeted revision refresh and recoverable order reads at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.clock.setFixedTime(new Date('2026-12-04T00:00:00Z'));
    let revisionStatus, revised = false, partial = false;
    const reads = [], writes = [];
    await page.route(url => url.pathname.startsWith('/api/'), async route => {
      const path = new URL(route.request().url()).pathname;
      const ok = data => route.fulfill({ json: { success: true, data } });
      if (route.request().method() === 'POST') {
        writes.push(path);
        if (path === '/api/client/orders/101/quotation-revision') {
          revisionStatus = 'pending';
          return ok({ id: '990', quotationId: quote.id, status: revisionStatus });
        }
      }
      reads.push(path);
      if (path === '/api/auth/me') return ok({ userId: '1', roleCode: 'client', accountType: 'client', displayName: 'Fixture Client' });
      if (path === '/api/client/profile') return ok({ id: '1', active: true, companyName: 'Fixture Client' });
      if (path === '/api/client/orders') return ok({ items: [order, history], total: 2, page: 1, pageSize: 100 });
      if (path === '/api/client/notifications') return ok({ items: [], total: 0, page: 1, pageSize: 100 });
      if (path === '/api/client/orders/101') {
        return ok({ ...order, items: [], ...emptyCollections, quotations: revised
          ? [{ ...quote, status: 'superseded', isLatestRevision: false }, { ...quote, id: '302', revisionNumber: 2, revisionDisplayReference: 'QT-101-R02', validUntil: '2026-12-08' }]
          : [quote], revisionRequests: revisionStatus ? [{ id: '990', quotationId: quote.id, reason: 'Please review delivery terms', status: revisionStatus, fulfilled: revised }] : [] });
      }
      if (path === '/api/client/orders/102') {
        return ok({ ...history, items: [], ...emptyCollections, quotations: [],
          purchaseOrder: { id: '501', reference: 'PO-102', status: 'validated' },
          jobOrders: [{ id: '601', reference: 'JO-102', purchaseOrderId: '501', statusCode: 'in_production' }],
          ...(partial ? { payments: undefined, unavailableSections: ['payments'] } : {}) });
      }
      return route.fulfill({ status: 404, json: { success: false, message: 'Unexpected fixture request' } });
    });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Refresh My Orders' })).toHaveCount(0);
    const targetOrder = page.getByText('INQ-101', { exact: true }).first().locator('xpath=ancestor::article[1]');
    await targetOrder.getByRole('button').first().click();
    await expect(page.getByText('Expiring Soon · Valid until Dec 6, 2026')).toBeVisible();
    await expect(page.getByText('₱42,457.3040', { exact: true })).toBeVisible();
    await expect(page.getByText('₱424,573.04', { exact: true })).toBeVisible();
    await expect(page.getByText('Freight · Lalamove')).toBeVisible();
    await expect(page.getByText('IN PRODUCTION', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Quotation rejection reason' })).toHaveCount(0);
    await page.getByRole('button', { name: 'REJECT QUOTATION', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Quotation rejection reason' })).toBeVisible();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'REQUEST QUOTATION REVISION', exact: true }).click();
    await expect(page.getByText('Lead time: 1–2 weeks', { exact: true })).toBeVisible();
    await page.getByPlaceholder(/e.g. Reduce unit price/).fill('Please review delivery terms');
    await page.getByRole('button', { name: 'Request revision', exact: true }).click();
    await expect(page.getByText('Revision requested · Awaiting Sales')).toBeVisible();
    await expect(page.getByRole('button', { name: 'ACCEPT QUOTATION', exact: true })).toHaveCount(0);
    expect(writes).toEqual(['/api/client/orders/101/quotation-revision']);
    expect(reads.filter(path => path === '/api/client/orders/102')).toHaveLength(1);
    expect(reads.filter(path => path === '/api/client/orders/101')).toHaveLength(2);
    expect(reads.filter(path => /^\/api\/client\/orders\/\d+\//.test(path))).toEqual([]);

    async function returnToTab(at) {
      await page.clock.setFixedTime(new Date(at));
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    }
    revisionStatus = 'approved';
    partial = true;
    await returnToTab('2026-12-04T00:01:00Z');
    await expect(page.getByText('PREPARING REVISED QUOTATION', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Some order details could not be updated' })).toBeVisible();
    await expect(page.getByText('INQ-102', { exact: true }).first()).toBeVisible();
    revised = true;
    partial = false;
    await returnToTab('2026-12-04T00:02:00Z');
    await expect(page.getByRole('button', { name: 'ACCEPT QUOTATION', exact: true })).toBeVisible();
    await expect(page.getByRole('alert').filter({ hasText: 'Some order details could not be updated' })).toHaveCount(0);
    await page.getByLabel('Filter My Orders by status').selectOption('inProduction');
    await expect(page.getByText('INQ-101', { exact: true })).toHaveCount(0);
    await expect(page.getByText('INQ-102', { exact: true }).first()).toBeVisible();
    await page.getByLabel('Filter My Orders by status').selectOption('all');
    await returnToTab('2026-12-08T16:00:00Z');
    await expect(page.getByText('QUOTATION EXPIRED', { exact: true }).first()).toBeVisible();
    await expandInquiry(page, 'INQ-101');
    await expect(page.getByRole('button', { name: 'ACCEPT QUOTATION', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'REQUEST QUOTATION REVISION', exact: true })).toBeVisible();
  });
}
