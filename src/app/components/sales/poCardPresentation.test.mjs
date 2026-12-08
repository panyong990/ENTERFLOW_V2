import * as revisionModel from './revisionRequests.mjs';
import * as timestamps from '../../workflowTimestamps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import { parse } from '@babel/parser';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as pricing from '../../../../shared/quotationPricing.mjs';
import * as pipeline from './pipelineModel.mjs';

const require = createRequire(import.meta.url);
function compile(source, stubs = {}) {
  const module = new Module('po-card.fixture.cjs');
  module.require = name => Object.hasOwn(stubs, name) ? stubs[name] : require(name);
  module._compile(transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code, 'po-card.fixture.cjs');
  return module.exports;
}
function extract(file, name, preamble, stubs) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const node = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body
    .map(node => node.type === 'ExportNamedDeclaration' ? node.declaration : node)
    .find(node => node?.type === 'FunctionDeclaration' && node.id.name === name);
  assert(node, `Missing actual ${name} component`);
  return compile(`${preamble}\n${source.slice(node.start, node.end)}\nexport {${name}};`, stubs)[name];
}
const hooks = { ...React, useState: value => [value, () => {}], useRef: value => ({ current: value }), useEffect() {} };
const panelSource = readFileSync(new URL('./QuotationHistoryPanel.tsx', import.meta.url), 'utf8');
const panel = compile(panelSource);
const statusLabels = compile(readFileSync(new URL('./SalesCardStatusLabels.tsx', import.meta.url), 'utf8'), {
  './pipelineModel.mjs': pipeline,
});
const SalesRevisionRequests = extract('./SalesRevisionRequests.tsx', 'SalesRevisionRequests', `
 import {formatWorkflowTimestamp as timestamp} from 'timestamps';import {useState} from 'react';import {reconcileRevisionRequests} from 'revision-model';import {QuotationHistoryPanel} from 'panel';
 const typography='';const button='';
`, {react:hooks,panel,'revision-model':revisionModel,timestamps});
const LiveSalesCardActions = extract('./LiveSalesActions.tsx', 'LiveSalesCardActions', `
  import {useState,useRef} from 'react';
  import {SalesRevisionRequests} from 'revision-ui';
  import {quotationMoney} from 'pricing';
  import {formatWorkflowTimestamp as formatRevisionHistoryTimestamp} from 'timestamps';
  import {FileText,Calculator,ArrowRight,CheckCircle2,X,AlertTriangle} from 'lucide-react';
  import {QuotationHistoryPanel} from 'panel';
  import {currentSalesPurchaseOrder,canDecidePurchaseOrder,canGenerateInvoiceForPurchaseOrder,readyForJobOrder} from 'pipeline';
  const actionClass='action';
  const sumVerifiedPaymentAmounts=()=> '0';
  const reviewSalesQuotationRevision=()=>{throw Error('No writes permitted');};
  const toast={success(){},error(){}};
`, { react: hooks, panel, pipeline, pricing, timestamps, 'revision-ui': {SalesRevisionRequests} });

const request = { id: '5', status: 'processed', requestedAt: '2026-11-28T01:00:00Z', note: 'Revision details retained' };
function liveProps(status = 'received') {
  return { inquiry: { id: '14', revisionRequests: [request],
    salesRecord: { id: '14', stageCode: 'po', purchaseOrderId: '16', businessPurchaseOrderReference: 'PO-015' },
    salesDetail: { id: '14', stageCode: 'po', purchaseOrderId: '16', items: [], invoices: [],
      purchaseOrders: [{ id: '16', status, acceptedQuotationId: '70', documentStatus: 'available', paymentTermCode: 'NET15',
        submissions: [{ id: '15', status: 'rejected' }] }],
      quotations: [{ id: '70', status: 'accepted', isCurrent: true, reference: 'QT-original', displayReference: 'QT-015', totalAmount: '100.00' }],
      revisionRequests: [{ id: '5', quotationReference: 'QT-015', revisionNumber: 2, status: 'approved' }],
    },
  }, adapter: { details: { errors: {} }, invoiceActions: {}, refresh() {}, refreshOrder() {} }, onAction() {}, onReject() {}, showDocumentHistory: true };
}
const html = props => renderToStaticMarkup(LiveSalesCardActions(props));
function nodes(tree) {
  if (!tree || typeof tree !== 'object') return [];
  return [tree, ...React.Children.toArray(tree.props?.children).flatMap(nodes)];
}

test('history starts collapsed, expands and collapses without losing its existing details', () => {
  let expanded = false;
  const { QuotationHistoryPanel } = compile(panelSource, { react: { ...React, useId: () => 'history-content',
    useState: () => [expanded, update => { expanded = update(expanded); }] } });
  const props = liveProps();
  props.inquiry.salesRecord.stageCode = props.inquiry.salesDetail.stageCode = 'quotation';
  const revision = nodes(LiveSalesCardActions(props)).find(node => node.type === SalesRevisionRequests);
  assert(revision);
  const history = nodes(SalesRevisionRequests(revision.props)).find(node => node.type === panel.QuotationHistoryPanel);
  assert(history);
  let tree = QuotationHistoryPanel(history.props);
  const toggle = () => nodes(tree).find(node => node.type === 'button').props.onClick();
  assert.equal(nodes(tree).find(node => node.type === 'button').props['aria-expanded'], false);
  assert.equal(nodes(tree).find(node => node.props.id === 'history-content').props.hidden, true);
  toggle(); tree = QuotationHistoryPanel(history.props);
  assert.equal(nodes(tree).find(node => node.type === 'button').props['aria-expanded'], true);
  assert.equal(nodes(tree).find(node => node.props.id === 'history-content').props.hidden, false);
  const expandedHTML = renderToStaticMarkup(tree);
  for (const text of [timestamps.formatWorkflowTimestamp(request.requestedAt), 'QT-015', 'Preparing Revised Quotation', 'View request', 'rotate-180']) assert(expandedHTML.includes(text));
  assert(!expandedHTML.includes(request.note), 'Full request text belongs in the review dialog');
  toggle(); tree = QuotationHistoryPanel(history.props);
  assert.equal(nodes(tree).find(node => node.props.id === 'history-content').props.hidden, true);
});

test('PO and later Sales cards show the drawer action only in the quotation column', () => {
  const props = liveProps();
  for (const [rowStage, detailStage, inQuotationColumn] of [
    ['po', 'po', true], ['po', 'quotation', true], ['quotation', 'po', true],
    ['po', 'po', false], ['invoiced', 'invoiced', false], ['jo', 'jo', false],
  ]) {
    props.inquiry.salesRecord.stageCode = rowStage;
    props.inquiry.salesDetail.stageCode = detailStage;
    props.showDocumentHistory = inQuotationColumn;
    const rendered = html(props);
    assert.equal(rendered.includes('View Document History'), inQuotationColumn);
    assert.match(rendered, /Quotation QT-015/);
    assert.ok(rendered.includes(pricing.quotationMoney("100.00")));
    assert.doesNotMatch(rendered, /Quotation Revision &amp; Document History|Revision details retained|PO: PO-015|Open the PO to review|A received and validated PO/);
  }
});

for (const status of ['received', 'pending', 'rejected', 'unknown', undefined, null]) {
  test(`invoice generation hidden for unconfirmed PO decision: ${status}`, () => {
    const props = liveProps(); props.inquiry.salesDetail.purchaseOrders[0].status = status;
    assert(!html(props).includes('GENERATE INVOICE'));
  });
}
test('corrected submission awaiting review cannot reuse approval of an older submission', () => {
  const props = liveProps('received');
  assert(!html(props).includes('GENERATE INVOICE'));
  props.inquiry.salesDetail.purchaseOrders.push({ id: '15', status: 'validated' });
  assert(!html(props).includes('GENERATE INVOICE'));
});
test('only the actionable latest submission shows PO decisions, while history stays accessible', () => {
  const props = liveProps();
  const actions = [];
  props.onAction = action => actions.push(action);
  const current = props.inquiry.salesDetail.purchaseOrders[0];
  for (const status of ['received', 'pending', 'rejected', 'validated', 'unknown']) {
    current.status = status;
    const rendered = html(props);
    const reviewable = ['received', 'pending'].includes(status);
    assert.equal(rendered.includes('REVIEW PO'), reviewable, status);
    assert.equal(rendered.includes('Awaiting PO Resubmission'), status === 'rejected', status);
    assert(rendered.includes('View Document History'));
  }
  current.status = 'rejected';
  const corrected = { ...current, id: '17', status: 'received', submissions: [current] };
  props.inquiry.salesRecord.purchaseOrderId = '17';
  assert(!html(props).includes('APPROVE PO'), 'mismatched list and detail cannot review either submission');
  props.inquiry.salesDetail.purchaseOrderId = '17';
  props.inquiry.salesDetail.purchaseOrders = [corrected];
  corrected.documentStatus = 'unavailable';
  assert(!html(props).includes('APPROVE PO'));
  corrected.documentStatus = 'available';
  assert(!html(props).includes('Awaiting PO Resubmission'));
  for (const button of nodes(LiveSalesCardActions(props)).filter(node => node.type === 'button')) button.props.onClick();
  assert.deepEqual(actions, ['history', 'review-po']);
});
test('only matching authoritative current PO approval exposes the invoice action and one click issues it', async () => {
  const props = liveProps('validated'); const actions = []; props.onAction = action => actions.push(action);
  const calls = [];
  const invoice = { id: '28', reference: 'INV-issued' };
  props.adapter.issueInvoice = async (...args) => {
    calls.push(args);
    props.adapter.invoiceActions['14'] = { invoice };
    return invoice;
  };
  assert(html(props).includes('GENERATE INVOICE'));
  const button = nodes(LiveSalesCardActions(props)).find(node => node.type === 'button' && node.props.children === 'GENERATE INVOICE');
  button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [['14', '16', false]]);
  assert.deepEqual(actions, []);
  assert.match(html(props), /VIEW INVOICE/);
  assert.doesNotMatch(html(props), /GENERATE INVOICE/);
  assert.doesNotMatch(html(props), /Quotation QT-015 · ₱100\.00/);
  nodes(LiveSalesCardActions(props)).find(node => node.type === 'button' && node.props.children === 'VIEW INVOICE').props.onClick();
  assert.deepEqual(actions, ['invoice']);
  delete props.adapter.invoiceActions['14'];
  props.inquiry.salesDetail.quotations[0].isCurrent = false;
  assert(!html(props).includes('GENERATE INVOICE'));
  props.inquiry.salesDetail.quotations[0].isCurrent = true;
  props.inquiry.salesDetail.purchaseOrders[0].paymentTermCode = null;
  assert(!html(props).includes('GENERATE INVOICE'));
  props.inquiry.salesDetail.purchaseOrders[0].paymentTermCode = 'NET30';
  props.inquiry.salesRecord.purchaseOrderId = '17';
  assert(!html(props).includes('GENERATE INVOICE'));
});

test('the invoice action shows loading, failure, and recovery states', () => {
  const props = liveProps('validated');
  props.adapter.invoiceActions['14'] = { busy: true };
  assert.match(html(props), /disabled="" aria-busy="true"[^>]*>GENERATING INVOICE…/);
  assert.doesNotMatch(html(props), /VIEW INVOICE/);
  props.adapter.invoiceActions['14'] = { error: 'Review the approved PO and retry.' };
  assert.match(html(props), /GENERATE INVOICE.*role="alert"[^>]*>Review the approved PO and retry/s);
  props.adapter.invoiceActions['14'] = { unconfirmed: true, error: 'Check invoice status before retrying.' };
  assert.match(html(props), /CHECK INVOICE STATUS/);
  assert.doesNotMatch(html(props), /GENERATE INVOICE/);
});
test('missing PO, unavailable detail, or failed detail never exposes Generate Invoice', () => {
  for (const scenario of ['missing', 'unavailable', 'failed', 'missing-parent']) {
    const props = liveProps('validated');
    if (scenario === 'missing') props.inquiry.salesDetail.purchaseOrders = [];
    if (scenario === 'unavailable') delete props.inquiry.salesDetail;
    if (scenario === 'failed') props.adapter.details.errors['14'] = 'Unavailable';
    if (scenario === 'missing-parent') delete props.inquiry.salesDetail.purchaseOrderId;
    assert(!html(props).includes('GENERATE INVOICE'), scenario);
  }
});
test('issued invoice retains view and history while hiding further decisions and duplicate issuance', () => {
  const props = liveProps('validated');
  props.inquiry.salesDetail.invoices = [{ reference: 'INV-015', status: 'issued', purchaseOrderId: '16' }];
  const rendered = html(props);
  assert(!/GENERATE (JOB ORDER|JO)/.test(rendered));
  for (const text of ['APPROVE PO', 'REJECT PO', 'GENERATE INVOICE']) assert(!rendered.includes(text));
  for (const text of ['VIEW INVOICE', 'INV-015', 'View Document History']) assert(rendered.includes(text));
  const actions = []; props.onAction = action => actions.push(action);
  for (const node of nodes(LiveSalesCardActions(props)).filter(node => node.type === 'button')) node.props.onClick();
  assert.deepEqual(actions, ['history', 'invoice']);
});

const InquiryCard = extract('../SalesOrders.tsx', 'InquiryCard', `
  import {useState,useRef,useEffect} from 'react';
  import {FileText,Calculator,ArrowRight,CheckCircle2,X,AlertTriangle,ChevronDown,ChevronUp,Paperclip,Eye} from 'lucide-react';
  import {QuotationHistoryPanel} from 'panel';
  import {SalesCardStatusLabels,LiveSalesCardActions} from 'card-components';
  const quotationTotal=()=>0, paymentState=()=>({requiredDownpaymentAmount:0}),verifiedPayments=()=>[];
  const hasPORecord=i=>Boolean(i.poUploaded),poReviewStatus=i=>i.poStatus;
  const hasPendingRevisionRequest=i=>Boolean(i.revisionRequests?.length),peso=value=>String(value);
  const poNumberForDisplay=i=>i.poNumber;
`, { react: hooks, panel, 'card-components': { ...statusLabels, LiveSalesCardActions } });
test('demo card also collapses its complete history and has no JO generation button', () => {
  const inquiry = { id: '14', code: 'INQ-015', stage: 'quotation', products: [], poUploaded: true, poFileName: 'po.pdf', poReceived: true,
    revisionRequests: [{ ...request, processedAt: '2026-11-28T02:00:00Z', quotationNo: 'QT-015', responseQuotationNo: 'QT-015-R2' }],
    quotationHistory: [{ quotationNo: 'QT-015', lineItems: [] }] };
  const props = { inquiry, isReadyForJobOrder: true };
  let rendered = renderToStaticMarkup(React.createElement(InquiryCard, props));
  assert(!/GENERATE (JOB ORDER|JO)/.test(rendered));
  assert(rendered.includes('aria-expanded="false"'));
  for (const text of ['Processed', 'Response: QT-015-R2', 'Previous Quotation Documents', 'View QT-015']) assert(rendered.includes(text));
  props.isReadyForJobOrder = false;
  inquiry.stage = 'po';
  for (const status of ['Pending Sales Review', 'Rejected', undefined, 'Approved']) {
    inquiry.poStatus = status;
    rendered = renderToStaticMarkup(React.createElement(InquiryCard, props));
    assert.equal(rendered.includes('GENERATE INVOICE'), status === 'Approved');
    assert(!rendered.includes('Quotation Revision &amp; Document History'));
  }
});

test('Demo retains its existing inquiry actions and sent quotation preview', () => {
  const inquiry = {id:'14',code:'INQ-015',stage:'inquiry',products:[]};
  const render = () => renderToStaticMarkup(React.createElement(InquiryCard,{inquiry,showDocumentHistory:inquiry.stage === 'quotation'}));
  const initial = render();
  assert.match(initial,/REVIEW &amp; SEND QUOTATION/);
  assert.match(initial,/REJECT INQUIRY/);
  assert.doesNotMatch(initial,/View Quotation/);
  Object.assign(inquiry,{stage:'quotation',quotationDoc:{quotationNo:'QT-015',lineItems:[]}});
  const sent = render();
  assert.match(sent,/View Quotation<\/button>/);
  assert.doesNotMatch(sent,/REVIEW &amp; SEND QUOTATION|REJECT INQUIRY|View Document History/);
});

test('pipeline headings preserve the original main wording', () => {
  const source = readFileSync(new URL('../SalesOrders.tsx', import.meta.url), 'utf8');
  const declaration = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body
    .find(node => node.type === 'VariableDeclaration' && node.declarations[0].id.name === 'columns');
  const columns = compile(`${source.slice(declaration.start, declaration.end)}\nexport {columns};`).columns;
  assert.deepEqual(columns.map(column => column.title), ['NEW INQUIRY', 'QUOTATION SENT', 'READY FOR JOB ORDER']);
});

function statusProps(stage = 'quotation', status = 'sent') {
  const props = liveProps();
  Object.assign(props.inquiry, { code: 'INQ-015', products: [{ id: '1' }], stage, revisionRequests: [] });
  Object.assign(props.inquiry.salesRecord, { stageCode: stage, purchaseOrderId: undefined, latestQuotationStatus: status });
  Object.assign(props.inquiry.salesDetail, { stageCode: stage, purchaseOrderId: undefined, latestQuotationStatus: status,
    purchaseOrders: [], quotations: [{ id: '9', status, isCurrent: true }], revisionRequests: [], requests: [], jobOrders: [], payments: [] });
  return props;
}
function cardHTML(props, expanded) {
  return renderToStaticMarkup(React.createElement(InquiryCard, { inquiry: props.inquiry,
    live: props.adapter, onLiveAction: props.onAction, onReject: props.onReject,
    showDocumentHistory: props.showDocumentHistory,
    collapsible: true, expanded, isReadyForJobOrder: pipeline.readyForJobOrder(props.inquiry.salesDetail) }));
}
function setCurrentPO(props, status = 'validated') {
  props.inquiry.stage = 'po';
  props.inquiry.salesRecord.stageCode = props.inquiry.salesDetail.stageCode = 'po';
  props.inquiry.salesRecord.purchaseOrderId = props.inquiry.salesDetail.purchaseOrderId = '16';
  props.inquiry.salesDetail.purchaseOrders = [{ id: '16', status, receivedAt: '2026-11-28', clearedAt: '2026-11-28', acceptedQuotationId: '9' }];
}
test('quotation status appears once beneath product count in both collapsed and expanded live cards', () => {
  const props = statusProps();
  for (const expanded of [false, true]) {
    const rendered = cardHTML(props, expanded);
    const text = 'QUOTATION SENT · AWAITING CLIENT DECISION';
    assert(rendered.includes(text));
    assert(rendered.indexOf('1 product') < rendered.indexOf(text));
    assert.equal(rendered.split(text).length - 1, 1);
    assert(!rendered.includes('AWAITING PO SUBMISSION'));
  }
});
test('plain inquiry and saved draft retain main conditional behavior without claiming quotation sent', () => {
  for (const [stage, status] of [['inquiry', undefined], ['quotation', 'draft']]) {
    const props = statusProps(stage, status);
    for (const expanded of [false, true]) {
      const rendered = cardHTML(props, expanded);
      assert(rendered.includes('1 product'));
      assert(!rendered.includes('QUOTATION SENT'));
      assert(!rendered.includes('PAYMENT VERIFIED'));
      assert(!rendered.includes('PO APPROVED'));
    }
  }
});
test('revision request label uses original wording and disappears when processed or fulfilled', () => {
  const props = statusProps();
  props.inquiry.salesDetail.revisionRequests = [{ id: '5', status: 'pending', quotationReference: 'QT-015', revisionNumber: 1 }];
  let rendered = cardHTML(props, false);
  assert(rendered.includes('REVISION REQUESTED'));
  assert(!rendered.includes('QUOTATION SENT · AWAITING CLIENT DECISION'));
  props.inquiry.salesDetail.revisionRequests[0] = { ...props.inquiry.salesDetail.revisionRequests[0], status: 'approved', fulfilled: true };
  rendered = cardHTML(props, false);
  assert(!rendered.includes('REVISION REQUESTED'));
});
test('pending, approved, rejected and corrected current submissions get the matching main label only', () => {
  const props = statusProps();
  for (const [status, expected] of [['received', 'PO PENDING SALES REVIEW'], ['validated', 'PO APPROVED'], ['rejected', 'PO REJECTED']]) {
    setCurrentPO(props, status);
    for (const expanded of [false, true]) {
      const rendered = cardHTML(props, expanded);
      assert(rendered.includes(expected));
      assert(!rendered.includes('QUOTATION SENT · AWAITING CLIENT PO'));
      for (const other of ['PO PENDING SALES REVIEW', 'PO APPROVED', 'PO REJECTED'].filter(text => text !== expected)) assert(!rendered.includes(other));
    }
  }
  setCurrentPO(props, 'received');
  props.inquiry.salesDetail.purchaseOrders[0].submissions = [{ id: '15', status: 'rejected' }];
  assert(cardHTML(props, false).includes('PO PENDING SALES REVIEW'));
  assert(!cardHTML(props, false).includes('PO REJECTED'));
});
test('Ready for Job Order uses existing verified-payment rules and shows its compact main label once', () => {
  const props = statusProps('quotation', 'accepted'); setCurrentPO(props);
  props.showDocumentHistory = false;
  const detail = props.inquiry.salesDetail;
  detail.invoices = [{ id: '1', orderId: '14', purchaseOrderId: '16', status: 'issued', issuedAt: '2026-11-28', amount: '100.00', requiredDownpayment: '20.00', verifiedAmount: '20.00', verifiedDownpaymentAmount: '20.00' }];
  detail.payments = [{ invoiceId: '1', verificationStatus: 'verified', verifiedAmount: '20.00' }];
  assert.equal(pipeline.readyForJobOrder(detail), true);
  for (const expanded of [false, true]) {
    const rendered = cardHTML(props, expanded);
    assert(rendered.indexOf('1 product') < rendered.indexOf('PAYMENT VERIFIED'));
    assert.equal(rendered.split('PAYMENT VERIFIED').length - 1, 1);
    assert(!rendered.includes('REQUIRED DOWNPAYMENT PENDING'));
    assert(/GENERATE (JOB ORDER|JO)/.test(rendered));
    assert.doesNotMatch(rendered,/View Document History/);
  }
  detail.payments[0].verificationStatus = 'pending';
  detail.invoices[0].verifiedAmount = detail.invoices[0].verifiedDownpaymentAmount = '0.00';
  let rendered = cardHTML(props, false);
  assert(!rendered.includes('PAYMENT VERIFIED'));
  assert(rendered.includes('AWAITING PAYMENT VERIFICATION'));
  assert(!rendered.includes('REQUIRED DOWNPAYMENT PENDING'));
  detail.invoices[0].purchaseOrderId = '15';
  rendered = cardHTML(props, false);
  assert(!rendered.includes('INVOICE ISSUED · AWAITING CLIENT PAYMENT'));
});
test('unknown, missing, mismatched and unavailable current PO data never claims an approval', () => {
  for (const scenario of ['unknown', 'missing', 'mismatched', 'unavailable', 'cancellation']) {
    const props = statusProps(); setCurrentPO(props);
    if (scenario === 'unknown') props.inquiry.salesDetail.purchaseOrders[0].status = 'unknown';
    if (scenario === 'missing') props.inquiry.salesDetail.purchaseOrders = [];
    if (scenario === 'mismatched') props.inquiry.salesRecord.purchaseOrderId = '17';
    if (scenario === 'unavailable') props.adapter.details.errors['14'] = 'Unavailable';
    if (scenario === 'cancellation') props.inquiry.pendingCancellation = { reason: 'Pending review' };
    const rendered = cardHTML(props, false);
    assert(!rendered.includes('PO APPROVED'), scenario);
    assert(!rendered.includes('PAYMENT VERIFIED'), scenario);
  }
});

test('paid, cancelled and draft invoices do not display pending-payment labels', () => {
  const props = statusProps('quotation', 'accepted'); setCurrentPO(props);
  for (const status of ['paid', 'cancelled', 'draft']) {
    props.inquiry.salesDetail.invoices = [{ id: '1', purchaseOrderId: '16', status, issuedAt: '2026-11-28', amount: '100.00', requiredDownpayment: '20.00' }];
    const rendered = cardHTML(props, false);
    assert(!rendered.includes('AWAITING CLIENT PAYMENT'), status);
    assert(!rendered.includes('DOWNPAYMENT PENDING'), status);
  }
});

test('submitted inquiries and quotation drafts have distinct factual labels', () => {
  const submitted = statusProps('inquiry', null);
  submitted.inquiry.salesDetail.quotations = [];
  assert(cardHTML(submitted, false).includes('INQUIRY SUBMITTED'));
  const draft = statusProps('inquiry', 'draft');
  const rendered = cardHTML(draft, false);
  assert(rendered.includes('QUOTATION DRAFT · NOT SENT'));
  assert(!rendered.includes('INQUIRY SUBMITTED'));
  assert(!rendered.includes('QUOTATION SENT · AWAITING CLIENT PO'));
});

test('sent quotation labels never claim client acceptance; accepted status remains authoritative', () => {
  const props = statusProps('quotation', 'sent');
  const rendered = renderToStaticMarkup(React.createElement(statusLabels.SalesCardStatusLabels, { inquiry: props.inquiry, unavailable: false }));
  assert(rendered.includes('QUOTATION SENT · AWAITING CLIENT DECISION'));
  assert(!rendered.includes('ACCEPTED'));
  props.inquiry.salesDetail.quotations[0].status = 'draft';
  assert(!cardHTML(props, false).includes('QUOTATION SENT · AWAITING CLIENT PO'));
});

test('PO approval alone never claims invoice issuance or payment clearance', () => {
  const props = statusProps('quotation', 'accepted'); setCurrentPO(props);
  const rendered = cardHTML(props, false);
  assert(rendered.includes('PO APPROVED'));
  assert(!rendered.includes('INVOICE ISSUED'));
  assert(!rendered.includes('INVOICE SENT'));
  assert(!rendered.includes('PAYMENT VERIFIED'));
});

test('invoice issuance does not claim sending or payment clearance', () => {
  const props = statusProps('quotation', 'accepted'); setCurrentPO(props);
  props.inquiry.salesDetail.invoices = [{ id: '1', purchaseOrderId: '16', status: 'issued', amount: '100.00', requiredDownpayment: '20.00', verifiedAmount: '0.00', verifiedDownpaymentAmount: '0.00' }];
  const rendered = cardHTML(props, false);
  assert(rendered.includes('INVOICE ISSUED · AWAITING DOWNPAYMENT'));
  assert(!rendered.includes('INVOICE SENT · AWAITING CLIENT PAYMENT'));
  assert(!rendered.includes('PAYMENT VERIFIED'));
});

test('payment label fails closed for unaccepted quotes, other-invoice funds or unconfirmed downpayment', () => {
  for (const scenario of ['unaccepted', 'other-invoice', 'missing-downpayment', 'balance-only']) {
    const props = statusProps('quotation', 'accepted'); setCurrentPO(props);
    const detail = props.inquiry.salesDetail;
    detail.invoices = [{ id: '1', orderId: '14', purchaseOrderId: '16', status: 'issued', issuedAt: '2026-11-28', amount: '100.00', requiredDownpayment: '20.00', verifiedAmount: '20.00', verifiedDownpaymentAmount: '20.00' }];
    detail.payments = [{ invoiceId: '1', verificationStatus: 'verified', verifiedAmount: '20.00' }];
    if (scenario === 'unaccepted') detail.quotations[0].status = 'sent';
    if (scenario === 'other-invoice') detail.invoices[0].purchaseOrderId = '15';
    if (scenario === 'missing-downpayment') delete detail.invoices[0].verifiedDownpaymentAmount;
    if (scenario === 'balance-only') detail.invoices[0].verifiedDownpaymentAmount = '0.00';
    const rendered = cardHTML(props, false);
    assert(!rendered.includes('PAYMENT VERIFIED'), scenario);
  }
});
