import * as timestamps from '../../workflowTimestamps.mjs';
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
const poHistory = compile(read('../PurchaseOrderHistory.tsx'), { '../workflowTimestamps.mjs': timestamps });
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
// Render the actual primary label JSX from Orders, not a reimplemented label.
const header = walk(declaration('ClientOrderCard'), node => node.type === 'JSXElement'
  && node.openingElement.name.name === 'span'
  && node.openingElement.attributes.some(attribute => attribute.name?.name === 'className' && attribute.value?.value === 'font-mono-jb'))[0];
assert(header);
const activeOrder = declaration('inquiryToActiveOrder');
const card = declaration('CollapsibleStatusCard');
const { OrdersLabel, inquiryToActiveOrder, CollapsibleStatusCard } = compile(`
  import {primaryOrderReference,invoiceAvailable} from 'model';
  import {PurchaseOrderHistory} from 'po-history';
  import {liveTrackerProjection,trackerProgress,trackerTone} from 'tracker';
  const paymentState=()=>({invoiceTotal:0,state:'UNAVAILABLE',requiredDownpaymentAmount:0});
  const stageBadgeForClient=()=>({label:'PO Validation',bg:'#FEE2E2',fg:'#B00E28'});
  const poNumberForDisplay=i=>i.poNumber;
  function OrdersLabel({inquiry}){return ${portal.slice(header.start, header.end)};}
  ${portal.slice(activeOrder.start, activeOrder.end)}
  ${portal.slice(card.start, card.end)}
  export {OrdersLabel,inquiryToActiveOrder,CollapsibleStatusCard};
`, { model, tracker, 'po-history':poHistory });

const legacyInquiry = 'INQ-c84fd8f6-9789-48a8-b735-876094446799';
const legacyPO = 'PO-b0effe61-c2b5-4402-8b91-b88fa2bab855';
function bundle(po) {
  return { order: { id: '16', reference: 'INQ-016', legacyReference: legacyInquiry, stageLabel: po ? 'Purchase Order' : 'Inquiry', items: [] },
    purchaseOrder: po, quotations: [], jobOrders: [], shipments: [], invoices: [], payments: [], errors: [] };
}
for (const [name, po, expected] of [
  ['without a PO', null, 'INQ-016'],
  ['with a submitted PO', { id: '1', reference: 'PO-001', legacyReference: legacyPO, status: 'received', files: [] }, 'PO-001'],
  ['with a rejected PO', { id: '1', reference: 'PO-001', legacyReference: legacyPO, status: 'rejected', files: [] }, 'PO-001'],
  ['with a corrected PO', { id: '2', reference: 'PO-002', businessReference:'PO-001', legacyReference: 'PO-corrected-legacy', status: 'received', files: [] }, 'PO-001']
]) test(`Orders and collapsed/expanded Status primary labels agree ${name}`, () => {
  const source = bundle(po);
  const before = JSON.stringify(source);
  const [orders] = project(source, { companyName: 'Offline client' }, 'orders');
  const [status] = project(source, { companyName: 'Offline client' }, 'status');
  assert.equal(model.primaryOrderReference(orders), expected);
  const ordersHtml = renderToStaticMarkup(React.createElement(OrdersLabel, { inquiry: orders }));
  assert.equal(ordersHtml.replace(/<[^>]+>/g, ''), expected);
  const order = inquiryToActiveOrder(status);
  assert.equal(order.po, expected); assert.equal(order.id, '16');
  for (const expanded of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(CollapsibleStatusCard, { order, expanded, onToggle() {}, onViewJO() {}, hasJO: false }));
    assert(html.includes(`>${expected}</span>`));
    if (po) assert(!html.includes('INQ-016'));
  }
  assert.equal(orders.code, 'INQ-016'); assert.equal(status.code, 'INQ-016');
  assert.equal(orders.legacyReference, legacyInquiry);
  assert.equal(orders.poLegacyReference, po?.legacyReference);
  assert.equal(JSON.stringify(source), before);
});

test('filename and stale display values cannot fabricate an authoritative PO submission', () => {
  const [view] = project(bundle(null), { companyName: 'Offline client' }, 'orders');
  assert.equal(model.primaryOrderReference({ ...view, poNumber: 'PO-999', poFileName: 'PO-999.pdf', poUploaded: true }), 'INQ-016');
});

test('Orders and Status search retain inquiry, PO and legacy references', () => {
  const orders = declaration('OrdersTab');
  const status = declaration('StatusTab');
  for (const node of [orders, status]) {
    const source = portal.slice(node.start, node.end);
    for (const field of ['inquiry.code', 'inquiry.legacyReference', 'inquiry.poNumber', 'inquiry.poLegacyReference']) assert(source.includes(field));
  }
});
