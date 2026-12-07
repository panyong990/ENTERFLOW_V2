import * as timestamps from '../../workflowTimestamps.mjs';
import * as quotationReferences from '../../quotationReferences.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import { parse } from '@babel/parser';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
function compile(source, stubs = {}) {
  const module = new Module('client-primary-reference.fixture.cjs');
  module.require = name => Object.hasOwn(stubs, name) ? stubs[name] : require(name);
  module._compile(transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code, 'client-primary-reference.fixture.cjs');
  return module.exports;
}
const read = name => readFileSync(new URL(name, import.meta.url), 'utf8');
const model = compile(read('./model.ts'));
const poHistory = compile(read('../PurchaseOrderHistory.tsx'), {
  '../workflowTimestamps.mjs': timestamps,
  './DocumentViewer': { DocumentPreviewButton: ({ children }) => React.createElement('button', null, children) },
});
const tracker = compile(read('./statusTracker.ts'));
const { project } = compile(read('./adapters.ts'));
const portal = read('../ClientPortal.tsx');
const program = parse(portal, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body;
const declaration = name => program.find(node => node.type === 'FunctionDeclaration' && node.id.name === name);
function walk(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  const found = predicate(node) ? [node] : [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const child of value) found.push(...walk(child, predicate));
    else if (value && typeof value === 'object') found.push(...walk(value, predicate));
  }
  return found;
}
const header = walk(declaration('ClientOrderCard'), node => node.type === 'JSXElement'
  && node.openingElement.name.name === 'OrderReferenceHeading')[0];
assert(header);
const activeOrder = declaration('inquiryToActiveOrder');
const card = declaration('CollapsibleStatusCard');
const search = declaration('matchesClientOrderSearch');
const { OrdersLabel, inquiryToActiveOrder, CollapsibleStatusCard, matchesClientOrderSearch } = compile(`
  import {primaryOrderReference,currentOrderDocumentReference,invoiceAvailable,orderDocumentReferences,orderProductSummary} from 'model';
  import {PurchaseOrderHistory} from 'po-history';
  import {liveTrackerProjection,trackerProgress,trackerTone} from 'tracker';
  import {isConciseQuotationReference,matchesQuotationReference} from 'quotation-references';
  const paymentState=()=>({invoiceTotal:0,state:'UNAVAILABLE',requiredDownpaymentAmount:0});
  const stageBadgeForClient=()=>({label:'PO Validation',bg:'#FEE2E2',fg:'#B00E28'});
  const poNumberForDisplay=i=>i.poNumber;
  ${portal.slice(declaration('OrderReferenceHeading').start, declaration('OrderReferenceHeading').end)}
  function OrdersLabel({inquiry}){return ${portal.slice(header.start, header.end)};}
  ${portal.slice(activeOrder.start, activeOrder.end)}
  ${portal.slice(card.start, card.end)}
  ${portal.slice(search.start, search.end)}
  export {OrdersLabel,inquiryToActiveOrder,CollapsibleStatusCard,matchesClientOrderSearch};
`, { model, tracker, 'po-history':poHistory, 'quotation-references': quotationReferences });

const legacyInquiry = 'INQ-c84fd8f6-9789-48a8-b735-876094446799';
const legacyPO = 'PO-b0effe61-c2b5-4402-8b91-b88fa2bab855';
function bundle(po) {
  return { order: { id: '16', reference: 'INQ-016', legacyReference: legacyInquiry, stageLabel: po ? 'Purchase Order' : 'Inquiry', items: [] },
    purchaseOrder: po, quotations: [], jobOrders: [], shipments: [], invoices: [], payments: [], errors: [] };
}
for (const [name, po, expected] of [
  ['without a PO', null, 'INQ-016'],
  ['with a submitted PO', { id: '1', reference: 'PO-001', legacyReference: legacyPO, status: 'received', files: [] }, 'INQ-016'],
  ['with a rejected PO', { id: '1', reference: 'PO-001', legacyReference: legacyPO, status: 'rejected', files: [] }, 'INQ-016'],
  ['with a corrected PO', { id: '2', reference: 'PO-002', businessReference:'PO-001', legacyReference: 'PO-corrected-legacy', status: 'received', files: [] }, 'INQ-016']
]) test(`Orders and collapsed/expanded Status primary labels agree ${name}`, () => {
  const source = bundle(po);
  const before = JSON.stringify(source);
  const [orders] = project(source, { companyName: 'Offline client' }, 'orders');
  const [status] = project(source, { companyName: 'Offline client' }, 'status');
  assert.equal(model.primaryOrderReference(orders), expected);
  const ordersHtml = renderToStaticMarkup(React.createElement(OrdersLabel, { inquiry: orders }));
  assert(ordersHtml.includes(`>${expected}</span>`));
  assert.equal(ordersHtml.includes('rounded-full'), Boolean(po));
  if (po) assert(ordersHtml.includes('>PO-001</span>'));
  const order = inquiryToActiveOrder(status);
  assert.equal(order.reference, expected); assert.equal(order.id, '16');
  for (const expanded of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(CollapsibleStatusCard, { order, expanded, onToggle() {}, onViewJO() {}, hasJO: false }));
    assert(html.includes(`>${expected}</span>`));
    if (po) {
      assert(html.includes('>PO-001</span>'));
      // The current PO stays in the always-visible primary heading; expanded content omits that duplicate.
      assert.equal(html.includes('PO: PO-001'), false);
    }
  }
  assert.equal(orders.code, 'INQ-016'); assert.equal(status.code, 'INQ-016');
  assert.equal(orders.legacyReference, legacyInquiry);
  assert.equal(orders.poLegacyReference, po?.legacyReference);
  assert.equal(JSON.stringify(source), before);
});

test('filename and stale display values cannot fabricate an authoritative PO submission', () => {
  const [view] = project(bundle(null), { companyName: 'Offline client' }, 'orders');
  const stale = { ...view, poNumber: 'PO-999', poFileName: 'PO-999.pdf', poUploaded: true };
  assert.equal(model.primaryOrderReference(stale), 'INQ-016');
  assert.deepEqual(model.orderDocumentReferences(stale), []);
  assert.equal(model.currentOrderDocumentReference(stale), undefined);
});

test('Orders and Status show one stage document pill while expanded Status retains prior references', () => {
  const source = bundle(null);
  const profile = { companyName: 'Offline client' };
  const quote = { id: 'q', status: 'sent', reference: 'QT-original', displayReference: 'QT-001', sentAt: '2026-11-28', lines: [] };
  const po = { id: 'p', reference: 'PO-002', businessReference: 'PO-001', status: 'validated' };
  const invoice = { id: 'v', orderId: '16', purchaseOrderId: 'p', reference: 'INV-example', status: 'issued' };
  const job = { id: 'j', purchaseOrderId: 'p', status: 'In production', reference: 'JO-example' };
  const cases = [
    [{ stageLabel: 'Inquiry' }, {}, undefined],
    [{ stageLabel: 'Quotation' }, { quotations: [quote] }, 'QT-001'],
    [{ stageLabel: 'Quotation' }, { quotations: [{ ...quote, revisionDisplayReference: 'QT-001-R07' }] }, 'QT-001-R07'],
    [{ stageLabel: 'Purchase Order' }, { quotations: [quote], purchaseOrder: po }, 'PO-001'],
    [{ stageLabel: 'Purchase Order' }, { quotations: [quote], purchaseOrder: po, invoices: [invoice] }, 'INV-example'],
    [{ stageLabel: 'In Production' }, { quotations: [quote], purchaseOrder: po, invoices: [invoice], jobOrders: [job] }, 'JO-example'],
    [{ stageLabel: 'In Production' }, { quotations: [quote], purchaseOrder: po, invoices: [invoice] }, undefined],
  ];
  for (const [orderFields, children, expected] of cases) {
    const bundle = { ...source, ...children, order: { ...source.order, ...orderFields } };
    const [orders] = project(bundle, profile, 'orders');
    const [status] = project(bundle, profile, 'status');
    const order = inquiryToActiveOrder(status);
    assert.equal(order.documentReference, expected);
    const heading = renderToStaticMarkup(React.createElement(OrdersLabel, { inquiry: orders }));
    const collapsed = renderToStaticMarkup(React.createElement(CollapsibleStatusCard, { order, expanded: false }));
    for (const html of [heading, collapsed]) {
      assert(html.includes('>INQ-016</span>'));
      assert.equal(html.includes('bg-slate-100'), Boolean(expected));
      for (const reference of ['QT-001', 'QT-001-R07', 'PO-001', 'INV-example', 'JO-example']) {
        assert.equal(html.split(`>${reference}</span>`).length - 1, reference === expected ? 1 : 0);
      }
    }
    if (expected === 'JO-example') {
      const expanded = renderToStaticMarkup(React.createElement(CollapsibleStatusCard, { order, expanded: true }));
      assert(expanded.includes('PO: PO-001'));
      assert(expanded.includes('Invoice: INV-example'));
    }
  }
});

test('the pill excludes an unrelated invoice, a superseded quotation and ambiguous orders with multiple jobs', () => {
  const profile = { companyName: 'Offline client' };
  const source = bundle({ id: 'p', reference: 'PO-001', status: 'validated' });
  source.invoices = [
    { orderId: '16', purchaseOrderId: 'other-po', reference: 'INV-stale', status: 'issued' },
    { orderId: 'other-order', purchaseOrderId: 'p', reference: 'INV-unrelated', status: 'issued' },
  ];
  assert.equal(model.currentOrderDocumentReference(project(source, profile, 'orders')[0]), 'PO-001');
  source.order.stageLabel = 'Quotation';
  source.quotations = [{ id: 'q', reference: 'QT-old', status: 'superseded', lines: [] }];
  assert.equal(model.currentOrderDocumentReference(project(source, profile, 'orders')[0]), undefined);
  source.order.stageLabel = 'Job Order';
  source.jobOrders = [
    { id: '1', reference: 'JO-one', status: 'Scheduled' },
    { id: '2', reference: 'JO-two', status: 'Scheduled' },
  ];
  assert.equal(model.currentOrderDocumentReference(project(source, profile, 'orders')[0]), undefined);
  assert.deepEqual(project(source, profile, 'status').map(model.currentOrderDocumentReference), ['JO-one', 'JO-two']);
});

test('Orders and Status search retain inquiry, quotation and related document references', () => {
  const orders = declaration('OrdersTab');
  const status = declaration('StatusTab');
  for (const node of [orders, status]) {
    const source = portal.slice(node.start, node.end);
    for (const field of ['inquiry.code', 'inquiry.legacyReference', 'inquiry.poNumber', 'inquiry.poLegacyReference', 'matchesClientOrderSearch']) {
      assert(source.includes(field));
    }
  }
});

test('product counts distinguish successful empty lists from unavailable specifications', () => {
  const profile = { companyName: 'Offline client' };
  for (const [unavailable, detailItems, listCount, label] of [
    [false, [], 10, '0 products'],
    [false, [{ id: 'one', quantity: 15 }], 10, '1 product'],
    [true, [], 2, '2 products · Specifications unavailable'],
    [true, [], undefined, 'Product count unavailable'],
    [true, [], '2', 'Product count unavailable'],
  ]) {
    const source = bundle(null);
    source.order.items = detailItems;
    source.order.itemCount = listCount;
    source.specificationsUnavailable = unavailable;
    for (const surface of ['orders', 'status']) {
      const [view] = project(source, profile, surface);
      assert.equal(model.orderProductSummary(view), label);
    }
  }
});

test('invoice and job references stay secondary and the invoice retains its exact quotation during specification failure', () => {
  const source = bundle({ id: '2', reference: 'PO-example', status: 'validated', files: [] });
  source.specificationsUnavailable = true;
  source.quotations = [
    { id: 'quote-exact', reference: 'QT-exact', lines: [{ description: 'Exact quoted product' }] },
    { id: 'quote-latest', reference: 'QT-latest', lines: [{ description: 'Different product' }] },
  ];
  source.invoices = [
    { id: 'invoice-exact', orderId: '16', purchaseOrderId: '2', quotationId: 'quote-exact', status: 'issued', reference: 'INV-example' },
    { id: 'unrelated', orderId: '80', purchaseOrderId: '2', status: 'issued', reference: 'INV-unrelated' },
  ];
  source.jobOrders = [{ id: 'job', purchaseOrderId: '2', reference: 'JO-example', quantity: 15 }];
  const profile = { companyName: 'Offline client' };
  for (const surface of ['orders', 'status']) {
    const [view] = project(source, profile, surface);
    assert.equal(model.primaryOrderReference(view), 'INQ-016');
    assert.deepEqual(model.orderDocumentReferences(view), ['PO: PO-example', 'Invoice: INV-example', 'JO: JO-example']);
    assert.equal(model.orderProductSummary(view), 'Product count unavailable');
    for (const reference of ['inq-016', 'po-example', 'inv-example', 'jo-example', 'qt-exact']) {
      assert.equal(matchesClientOrderSearch(view, reference, [view.code]), true);
    }
    assert.equal(matchesClientOrderSearch(view, 'inv-unrelated', [view.code]), false);
  }
  const [invoice] = project(source, profile, 'invoices');
  assert.equal(invoice.invoiceNo, 'INV-example');
  assert.equal(invoice.quotationDoc.quotationNo, 'QT-exact');
  assert.equal(invoice.quotationDoc.lineItems[0].description, 'Exact quoted product');
});
