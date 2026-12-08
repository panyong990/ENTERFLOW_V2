import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import { parse } from '@babel/parser';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createPhase2Reads } from '../../../../backend/src/phase2/reads.js';
import { fixture, result } from '../../../../backend/test/phase2-service-fixture.mjs';

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function compile(source, stubs = {}) {
  const module = new Module('invoice-release.fixture.cjs');
  module.require = name => Object.hasOwn(stubs, name) ? stubs[name] : require(name);
  module._compile(transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code, 'invoice-release.fixture.cjs');
  return module.exports;
}
const model = compile(read('./model.ts'));
const adapters = compile(read('./adapters.ts'));
const companyDocumentIdentity = compile(read('../CompanyDocumentIdentity.tsx'));
const preview = compile(read('./InvoicePreviewModal.tsx'), { './adapters': adapters, './model': model,
  '../CompanyDocumentIdentity': companyDocumentIdentity,
  './data': { useSettings: () => ({ settings: { paymentMethods: [], bankDetails: { bankName: 'Unavailable', accountName: 'Unavailable', accountNumber: 'Unavailable' } } }) } });
const salesPreview = compile(read('../sales/SalesIssuedInvoice.tsx'), {
  '../client/adapters': adapters, '../client/InvoicePreviewModal': preview,
});
const portal = read('../ClientPortal.tsx');
const accounting = parse(portal, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body
  .find(node => node.type === 'FunctionDeclaration' && node.id.name === 'ClientAccountingTab');
const filter = accounting.body.body.find(node => node.type === 'VariableDeclaration' && node.declarations[0].id.name === 'myInvoiced');
assert(filter);
const { availableRows } = compile(`import {invoiceAvailable} from 'model';
  export function availableRows(rows){const clientName='Fixture';const byClient=()=>rows;
  ${portal.slice(filter.start, filter.end)} return myInvoiced;}`, { model });

const quotation = { id: '9', reference: 'QT-009', status: 'accepted', downpaymentPercent: 20, totalAmount: '100.00',
  paymentTermLabel: '15-Day Terms', placeOfDelivery: 'Historical quotation destination', lines: [{ id: '31', lineNumber: 1, quantity: 2, description: 'Original filter', unitLabel: 'pc', unitPrice: '50.0000' }] };
const baseBundle = invoice => ({ order: { id: '19', reference: 'INQ-019', companyName: 'Fixture', contactPerson: 'Client contact', stageLabel: 'Purchase Order', items: [] },
  quotations: [quotation, { ...quotation, id: '10', reference: 'QT-010', status: 'sent', placeOfDelivery: 'Later quotation destination', lines: [{ ...quotation.lines[0], description: 'Unrelated latest revision', unitPrice: '999.0000' }] }],
  purchaseOrder: { id: '16', reference: 'PO-016', businessReference: 'PO-015', status: 'validated', files: [] },
  invoices: [invoice], payments: [], jobOrders: [], shipments: [], errors: [] });

async function issuedInvoice() {
  const h = fixture({ handler(sql, params) {
    if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '19', reference: 'legacy' }];
    if (sql.includes('FROM sales_invoice v JOIN purchase_order')) return [{ id: '69', orderId: '19', purchaseOrderId: '16', quotationId: '9', quotationReference:'QT-009', quotationDisplayReference:'QT-009', reference: 'INV-069',
      status: 'issued', issuedOn: '2026-11-28', issuedAt: '2026-11-28T04:00:00Z', amount: '100.00', paymentTermCode: 'NET15',
      requiredDownpayment: '20.00', verifiedDownpaymentAmount: '0.00', verifiedAmount: '0.00', outstandingAmount: '100.00' }];
    if (sql.includes('COUNT(t.official_receipt_document_id) linkedCount')) {
      assert.match(sql, /FROM payment_transaction t\s+WHERE t.invoice_id=\?\s+AND t.approval_status='approved'/);
      assert.deepEqual(params, ['69']);
      return [{ paymentCount: 0, linkedCount: 0, documentCount: 0, documentId: null }];
    }
  }});
  return result(await createPhase2Reads({ ...h, clientId: '29' }).invoices('19'))[0];
}

test('the actual Client invoices filter includes an issued invoice without a sending field or action', async () => {
  const invoice = await issuedInvoice();
  const [view] = adapters.project(baseBundle(invoice), { companyName: 'Fixture', contactPerson: 'Client contact' }, 'invoices');
  assert.equal(view.invoiceSentAt, undefined); assert.equal(view.invoiceIssuedAt, invoice.issuedAt);
  assert.equal(availableRows([view]).length, 1);
  assert.equal(model.paymentState(view).totalVerifiedPayments, 0);
  assert.equal(model.paymentState(view).downpaymentStatus, 'REQUIRED');
  for (const status of ['draft', 'cancelled', 'unknown']) assert.equal(availableRows([{ ...view, invoiceStatus: status }]).length, 0);
});

test('Client and Sales use the same existing invoice format and the linked historical quotation', async () => {
  const invoice = await issuedInvoice(); invoice.purchaseOrderReference='PO-015'; const bundle = baseBundle(invoice);
  const [view] = adapters.project(bundle, { companyName: 'Fixture', contactPerson: 'Client contact', companyAddress: 'Updated company address' }, 'invoices');
  const html = renderToStaticMarkup(React.createElement(preview.InvoicePreviewModal, { inquiry: view, onClose() {}, canSend: true, onSend() { throw Error('No send action'); } }));
  for (const text of ['INVOICE', 'Product', 'Qty', 'Unit price', 'Amount', 'Payment summary', 'Payment instructions', 'Original filter', 'PO-015', 'Print / Save PDF']) assert(html.includes(text), text);
  assert(!html.includes('SEND INVOICE TO CLIENT')); assert(!html.includes('Draft — Sales review')); assert(!html.includes('Unrelated latest revision'));
  assert.match(html, /Quotation<\/b> QT-009/);
  assert.match(html, /Place of Delivery<\/b> Historical quotation destination/);
  assert.doesNotMatch(html, /Later quotation destination|Updated company address/);
  assert.doesNotMatch(html, /QT-010/);
  assert.match(html, /Nov 28, 2026/);
  assert(html.includes('max-w-[820px]')); assert(html.includes('invoice-paper'));
  const detail = { ...bundle.order, quotations: bundle.quotations, purchaseOrders: [bundle.purchaseOrder], invoices: bundle.invoices, payments: [], jobOrders: [] };
  const salesHTML = renderToStaticMarkup(React.createElement(salesPreview.SalesIssuedInvoice, { detail, onClose() {} }));
  assert.equal(salesHTML, html);
});

test('invoice payment state uses approved invoice aggregates, not issuance or another invoice proof', async () => {
  const invoice = await issuedInvoice(); invoice.purchaseOrderReference='PO-015'; const bundle = baseBundle(invoice);
  bundle.payments = [{ id: '7', invoiceId: '70', verificationStatus: 'verified', submittedAmount: '100.00', verifiedAmount: '100.00' }];
  let [view] = adapters.project(bundle, { companyName: 'Fixture' }, 'invoices');
  assert.equal(model.paymentState(view).totalVerifiedPayments, 0);
  invoice.verifiedAmount = invoice.verifiedDownpaymentAmount = '20.00';
  [view] = adapters.project(bundle, { companyName: 'Fixture' }, 'invoices');
  assert.equal(model.paymentState(view).downpaymentStatus, 'COMPLETE');
  assert.equal(model.paymentState(view).remainingInvoiceBalance, 80);
  assert.notEqual(model.paymentState(view).state, 'FULLY_PAID');
});

test('Sales history preview selects the requested invoice and its exact quotation', async () => {
  const invoice = await issuedInvoice();
  const bundle = baseBundle(invoice);
  const detail = { ...bundle.order, quotations: bundle.quotations, purchaseOrders: [bundle.purchaseOrder],
    invoices: [invoice, { ...invoice, id: '70', reference: 'INV-070', quotationId: '10', quotationReference: 'QT-010', quotationDisplayReference: 'QT-010' }], payments: [], jobOrders: [] };
  const html = renderToStaticMarkup(React.createElement(salesPreview.SalesIssuedInvoice, { detail, invoiceId: '70', onClose() {} }));
  assert.match(html, /INV-070/);
  assert.match(html, /QT-010/);
  assert.doesNotMatch(html, /INV-069|QT-009/);
  const missing = renderToStaticMarkup(React.createElement(salesPreview.SalesIssuedInvoice, { detail, invoiceId: '999', onClose() {} }));
  assert.match(missing, /Invoice details unavailable/);
  assert.doesNotMatch(missing, /INV-069|INV-070/);
});

test('the confirmed generation response renders the main invoice layout even before list reconciliation', async () => {
  const invoice = await issuedInvoice();
  const bundle = baseBundle(invoice);
  const detail = { ...bundle.order, quotations: bundle.quotations, purchaseOrders: [bundle.purchaseOrder],
    invoices: [], payments: [], jobOrders: [] };
  const html = renderToStaticMarkup(React.createElement(salesPreview.SalesIssuedInvoice, {
    detail, invoiceId: invoice.id, confirmedInvoice: invoice, onClose() {}
  }));
  for (const label of ['INV-069', 'Client contact', 'Original filter', '15-Day Terms', 'Nov 28, 2026', '₱50.00', '₱100.00', 'Print / Save PDF']) assert(html.includes(label), label);
  assert.match(html, /<td[^>]*>2<\/td>/);
  assert.doesNotMatch(html, /Unrelated latest revision|SEND INVOICE/);
});

test('the existing printable invoice shows stored line money and separates projected from outstanding balance', async () => {
  const invoice = await issuedInvoice();
  const bundle = baseBundle(invoice);
  bundle.quotations[0] = { ...quotation, lines: [{ ...quotation.lines[0], quantity: 10, unitPrice: '15.4831',
    lineTotal: '154.83', subDescription: 'Media: Synthetic filter media' }] };
  const [view] = adapters.project(bundle, { companyName: 'Fixture' }, 'invoices');
  const html = renderToStaticMarkup(React.createElement(preview.InvoicePreviewModal, { inquiry: view, onClose() {} }));
  assert.match(html, /Synthetic filter media.*₱15\.4831.*₱154\.83/s);
  assert.match(html, /Outstanding balance<\/dt><dd[^>]*>₱100\.00/);
  assert.match(html, /Projected balance after downpayment verification<\/dt><dd>₱80\.00/);
  assert.match(html, /Balance due date<\/dt><dd>Pending signed delivery receipt/);
  const source = read('./InvoicePreviewModal.tsx');
  assert.equal((source.match(/window\.print\(\)/g) ?? []).length, 1);
});

test('both invoice previews show the exact linked quotation revision without unrelated reference fallback', async () => {
  const invoice = await issuedInvoice();
  invoice.quotationDisplayReference = 'QT-001-R02';
  const bundle = baseBundle(invoice);
  bundle.quotations[0] = { ...bundle.quotations[0], reference: 'QT-original-stored', displayReference: 'QT-001', revisionDisplayReference: 'QT-001-R02' };
  const [view] = adapters.project(bundle, { companyName: 'Fixture', contactPerson: 'Client contact' }, 'invoices');
  const html = renderToStaticMarkup(React.createElement(preview.InvoicePreviewModal, { inquiry: view, onClose() {} }));
  assert.match(html, /Quotation<\/b> QT-001-R02/);
  assert.doesNotMatch(html, /QT-009|QT-010|Unrelated latest revision/);
  const detail = { ...bundle.order, quotations: bundle.quotations, purchaseOrders: [bundle.purchaseOrder],
    invoices: [invoice], payments: [], jobOrders: [] };
  assert.equal(renderToStaticMarkup(React.createElement(salesPreview.SalesIssuedInvoice, { detail, onClose() {} })), html);
});

test('unknown quotation association cannot borrow the latest line items; mismatched order is excluded', async () => {
  const invoice = await issuedInvoice(); invoice.quotationId = '999';
  const bundle = baseBundle(invoice);
  const [view] = adapters.project(bundle, { companyName: 'Fixture' }, 'invoices');
  assert.equal(view.quotationDoc, undefined);
  const html = renderToStaticMarkup(React.createElement(preview.InvoicePreviewModal, { inquiry: view, onClose() {} }));
  assert(html.includes('Invoice line allocation is unavailable')); assert(!html.includes('Unrelated latest revision'));
  invoice.orderId = '20';
  assert.equal(adapters.project(bundle, { companyName: 'Fixture' }, 'invoices').length, 0);
});
