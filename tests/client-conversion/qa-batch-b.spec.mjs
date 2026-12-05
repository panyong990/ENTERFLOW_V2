import { test, expect } from '@playwright/test';

const order = {
  id: '81', reference: 'INQ-081', stageCode: 'po', stageLabel: 'Purchase Order',
  status: 'po', purchaseOrderId: '82', purchaseOrderReference: 'PO-082', businessPurchaseOrderReference: 'PO-081',
  submittedAt: '2026-12-01T02:00:00Z', companyName: 'Fixture Client', contactPerson: 'Fixture Buyer', items: [],
  paymentTermLabel: '30-Day Terms', latestQuotationStatus: 'accepted',
};
const quote = {
  id: '91', reference: 'QT-00000000-0000-4000-8000-000000000000', revisionDisplayReference: 'QT-081-R02',
  status: 'accepted', isCurrent: true, isLatestRevision: true, revisionNumber: 2, sent: true,
  sentAt: '2026-12-01T02:00:00Z', issuedOn: '2026-12-01', validUntil: '2026-12-15',
  totalAmount: '424603.04', subtotal: '424573.04', downpaymentAmount: '84920.61', downpaymentPercent: '20',
  paymentTermCode: 'NET30', paymentTermLabel: '30-Day Terms', timeOfDelivery: '1–2 weeks',
  lines: [{ id: '101', lineNumber: 1, description: 'Accepted fixture filter', quantity: 10, unitLabel: 'pc', unitPrice: '42457.3040', lineTotal: '424573.04' }],
  addons: [{ kind: 'shipping', label: 'Lalamove', amount: '30.00', quantity: '1', unitPrice: '30.00', lineTotal: '30.00' },
    { kind: 'packaging', label: 'Carton', quantity: '1', unitPrice: '18.00', lineTotal: '18.00', includeInUnitPrice: true }],
  pricingSummary: { applyVat: true, vatType: 'Exclusive', vatAmount: '45488.04' },
};
const po = {
  id: '82', reference: 'PO-082', businessReference: 'PO-081', acceptedQuotationId: '91',
  acceptedQuotationDisplayReference: 'QT-081-R02', documentStatus: 'available', paymentTermCode: 'NET30',
  submittedAt: '2026-12-02T02:00:00Z', receivedAt: '2026-12-02', submissionNumber: 2,
  files: [{ id: '183', purchaseOrderId: '82', originalFilename: 'test-approved-purchase-order.pdf', state: 'available', uploadedAt: '2026-12-02T02:00:00Z' }],
};
const first = { ...po, id: '81', reference: 'PO-081', submissionNumber: 1, status: 'rejected', decisionReason: 'Original signature was missing', files: [] };
const invoice = {
  id: '111', orderId: '81', purchaseOrderId: '82', quotationId: '91', quotationReference: quote.reference,
  quotationDisplayReference: 'QT-081-R02', reference: 'INV-111', purchaseOrderReference: 'PO-081',
  status: 'issued', issuedOn: '2026-12-04', issuedAt: '2026-12-04T00:00:00Z', paymentTermLabel: '30-Day Terms',
  amount: '424603.04', requiredDownpayment: '84920.61', outstandingAmount: '424603.04',
  verifiedAmount: '0.00', verifiedDownpaymentAmount: '0.00', paymentCycleStartedAt: null, dueOn: null,
};

async function fixtures(page, role, issuedInitially = false, readyForJO = false) {
  let state = issuedInitially ? 'validated' : role === 'client' ? 'rejected' : 'received', issued = issuedInitially;
  const writes = [];
  const reads = { list: 0, detail: 0, failDetail: false };
  await page.route(url => url.pathname.startsWith('/api/'), async route => {
    const { pathname: path } = new URL(route.request().url());
    const ok = data => route.fulfill({ json: { success: true, data } });
    const pageOf = items => ({ items, total: items.length, page: 1, pageSize: 100 });
    const current = { ...po, status: state, decisionReason: state === 'rejected' ? 'Please attach the signed copy' : null };
    const purchaseOrder = { ...current, submissions: [first, current], ...(readyForJO ? { clearedAt: '2026-12-04T00:00:00Z' } : {}) };
    const accepted = readyForJO ? { ...quote, paymentTermCode: 'NET15', paymentTermLabel: '15-Day Terms', deliveryMethodLabel: 'Lalamove' } : quote;
    const detail = { ...order, requests: [], revisionRequests: [], quotations: [accepted],
      purchaseOrder, jobOrders: [], deliveries: [],
      payments: readyForJO ? [{ id: '3', invoiceId: invoice.id, verificationStatus: 'verified', verifiedAmount: '84920.61', reviewedAt: '2026-12-04T12:00:00Z' }] : [],
      invoices: issued ? [readyForJO ? { ...invoice, status: 'partially_paid', verifiedDownpaymentAmount: '84920.61' } : invoice] : [] };
    if (route.request().method() === 'POST') {
      writes.push(path);
      if (path.endsWith('/purchase-order/process')) {
        state = 'validated';
        return ok({ id: po.id, status: state });
      }
      if (path.endsWith('/invoice')) { issued = true; return ok(invoice); }
    }
    if (path === '/api/auth/me') return ok({ userId: '42', roleCode: role, accountType: role === 'client' ? 'client' : 'employee', displayName: 'Fixture User' });
    if (path === '/api/client/profile') return ok({ id: '42', active: true, companyName: order.companyName });
    if (path === '/api/phase2/reference-data') return ok({ paymentMethods: [{ id: '3', name: 'Bank transfer', instructions: 'Contact Accounting for confirmed transfer instructions.' }], units: [], deliveryMethods: readyForJO ? [{ id: '82', name: 'Lalamove' }, { id: '83', name: 'AP Cargo' }] : [] });
    if (path.endsWith('/dashboard')) return ok({ pendingInquiries: 0, quotationsSent: 0, purchaseOrdersReceived: 1, monthlyVerifiedRevenue: [] });
    if (path.endsWith('/notifications')) return ok(pageOf([]));
    if (path.endsWith('/orders')) { reads.list++; return ok(pageOf([order])); }
    if (path.endsWith('/orders/81')) {
      reads.detail++;
      if (reads.failDetail) return route.fulfill({ status: 503, json: { success: false, message: 'Fixture timeout' } });
      return ok(detail);
    }
    if (path.endsWith('/quotations')) return ok([quote]);
    if (path.endsWith('/purchase-order')) return ok(purchaseOrder);
    if (path.endsWith('/job-orders')) return ok({ jobOrders: [] });
    return route.fulfill({ status: 404, json: { success: false, message: 'Fixture resource unavailable' } });
  });
  await page.goto('/');
  return { writes, reads };
}

test('Generate JO displays accepted payment terms and allows changing the final delivery method', async ({ page }) => {
  const { writes } = await fixtures(page, 'sales', true, true);
  await page.getByRole('button', { name: 'Sales & Orders', exact: true }).click();
  await page.getByRole('button', { name: 'Expand order details' }).click();
  await page.getByRole('button', { name: 'GENERATE JO', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Generate Job Order', exact: true });
  await expect(dialog.locator('output[aria-label="Payment Terms"]')).toHaveText('15-Day Terms · post-delivery');
  await expect(dialog.getByRole('combobox', { name: 'Payment Terms' })).toHaveCount(0);
  const method = dialog.getByRole('combobox', { name: 'Delivery Method' });
  await expect(method).toHaveValue('Lalamove');
  await method.selectOption('AP Cargo');
  await expect(method).toHaveValue('AP Cargo');
  await expect(dialog.locator('output[aria-label="Payment Terms"]')).toHaveText('15-Day Terms · post-delivery');
  expect(writes).toEqual([]);
});

for (const width of [1440, 390]) {
  test(`Batch B Sales reviews the accepted quote and explicitly opens the issued invoice at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { writes } = await fixtures(page, 'sales');
    if (width < 600) await page.getByRole('button', { name: 'Open navigation' }).click();
    await page.getByRole('button', { name: 'Sales & Orders', exact: true }).click();
    await page.getByRole('button', { name: 'Expand order details' }).click();
    await page.getByRole('button', { name: 'REVIEW PO' }).click();
    const review = page.getByRole('dialog', { name: /Review Purchase Order/ });
    await review.getByRole('button', { name: 'View Accepted Quotation' }).click();
    const quotePreview = page.locator('.quotation-preview-dialog');
    await expect(quotePreview.getByText('QT-081-R02', { exact: true })).toBeVisible();
    await quotePreview.getByRole('button', { name: 'Close' }).click();
    await review.getByRole('button', { name: 'REJECT PO' }).click();
    await expect(review.getByRole('button', { name: 'REJECT PO' })).toBeDisabled();
    await review.getByRole('button', { name: 'BACK' }).click();
    await review.getByRole('button', { name: 'APPROVE PO' }).click();
    await page.getByRole('button', { name: 'GENERATE INVOICE' }).click();
    await expect(page.getByRole('button', { name: 'VIEW INVOICE' })).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Invoice INV-111' })).toHaveCount(0);
    await page.getByRole('button', { name: 'VIEW INVOICE' }).click();
    const document = page.getByRole('dialog', { name: 'Invoice INV-111' });
    await expect(document.getByText(/Purchase Order PO-081/)).toBeVisible();
    await expect(document.getByText('₱339,682.43', { exact: true })).toBeVisible();
    await expect(document.getByText('Pending signed delivery receipt')).toBeVisible();
    expect(writes).toEqual(['/api/sales/orders/81/purchase-order/process', '/api/sales/orders/81/invoice']);
  });

  test(`Batch B Client displays the current rejection and preserves submission labels at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const { writes } = await fixtures(page, 'client');
    const targetOrder = page.getByText('INQ-081', { exact: true }).first().locator('xpath=ancestor::article[1]');
    await targetOrder.getByRole('button').first().click();
    await expect(page.getByText('Please attach the signed copy', { exact: false }).first()).toBeVisible();
    await expect(page.getByText('Original signature was missing', { exact: false })).not.toBeVisible();
    await page.getByText('PO submission history', { exact: false }).click();
    await expect(page.getByText('PO-081 · Submission 1', { exact: true })).toBeVisible();
    await expect(page.getByText('PO-081 · Submission 2', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'RESUBMIT PURCHASE ORDER' }).click();
    await expect(page.getByRole('heading', { name: 'Resubmit Purchase Order' })).toBeVisible();
    expect(writes).toEqual([]);
  });
}

test('Batch B Client invoice uses the same totals and confirmed payment instructions', async ({ page }) => {
  const { writes } = await fixtures(page, 'client', true);
  await page.getByRole('button', { name: /INQ-081/ }).first().click();
  await page.getByRole('button', { name: 'VIEW INVOICE', exact: true }).first().click();
  const document = page.getByRole('dialog', { name: 'Invoice INV-111' });
  await expect(document.getByText(/Purchase Order PO-081/)).toBeVisible();
  await expect(document.getByText('₱424,573.04', { exact: true }).first()).toBeVisible();
  await expect(document.getByText('₱30.00', { exact: true })).toBeVisible();
  await expect(document.getByText('₱84,920.61', { exact: true })).toBeVisible();
  await expect(document.getByText('₱339,682.43', { exact: true })).toBeVisible();
  await expect(document.getByText('Contact Accounting for confirmed transfer instructions.')).toBeVisible();
  expect(writes).toEqual([]);
});

test('Batch B Sales preserves the visible pipeline after a partial read failure and retries the affected order', async ({ page }) => {
  const { reads, writes } = await fixtures(page, 'sales');
  await page.getByRole('button', { name: 'Sales & Orders', exact: true }).click();
  await page.getByRole('button', { name: 'Expand order details' }).click();
  await expect(page.getByText('QT-081-R02', { exact: false }).first()).toBeVisible();
  reads.failDetail = true;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const retry = page.getByRole('button', { name: 'Retry affected orders' });
  await expect(retry).toBeVisible();
  await expect(page.getByText('QT-081-R02', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('Product details unavailable', { exact: false })).toHaveCount(0);
  const listReads = reads.list;
  const detailReads = reads.detail;
  reads.failDetail = false;
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(reads.list).toBe(listReads);
  expect(reads.detail).toBe(detailReads + 1);
  expect(writes).toEqual([]);
});
