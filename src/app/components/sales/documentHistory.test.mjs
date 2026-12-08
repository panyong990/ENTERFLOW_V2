import * as pricing from '../../../../shared/quotationPricing.mjs';
import * as timestamps from '../../workflowTimestamps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as pipeline from './pipelineModel.mjs';

const require = createRequire(import.meta.url);
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
function compile(source, stubs = {}) {
  const module = new Module('document-history.fixture.cjs');
  module.require = name => Object.hasOwn(stubs, name) ? stubs[name] : require(name);
  module._compile(transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code, 'document-history.fixture.cjs');
  return module.exports;
}
const noWrites = () => { throw Error('No network or writes permitted'); };
const api = compile(read('../../api/salesOrderDocuments.js'), { './client': { api: noWrites } });
const orderApi = compile(read('../../api/salesOrders.js'), { './client': { api: noWrites } });
const previewButton = ({ file, children }) => React.createElement('button', { 'data-source': file.source }, children);
const history = compile(read('../PurchaseOrderHistory.tsx'), { '../workflowTimestamps.mjs': timestamps, './DocumentViewer': { DocumentPreviewButton: previewButton } });
const panel = compile(read('./QuotationHistoryPanel.tsx'));
const buttons = [];
const runtime = require('react/jsx-runtime');
const track = factory => (type, props, key) => {
  if (type === 'button') buttons.push(props);
  return factory(type, props, key);
};
let documents, remote, latestForDecision;
let stockAvailability = { data: null, loading: false, error: '', refresh() {} };
const decisions = [];
const sections = compile(read('./SalesDocumentSections.tsx')+'\nexport { JobOrderSection };', {
  '../PurchaseOrderHistory': history,
  '../DocumentViewer': { DocumentPreviewButton: previewButton },
  './drafts': { templateFields: value => value ?? {} },
  '../../api/salesOrders.js': orderApi,
  '../../api/salesOrderDocuments.js': api,
  '../useSalesOrders': { useSalesOrderDetail: () => remote, useSalesStockAvailability: () => stockAvailability },
  '../useSalesOrderDocuments': { useSalesOrderDocuments: () => documents },
  '../useSalesJobOrders': { useSalesJobOrders: () => ({ jobOrders: [], loading: false, error: '', refresh() {} }) },
  '../useSalesDelivery': { useSalesDelivery: () => ({ data: null, loading: false, error: '', refresh() {} }) },
  './QuotationPreviewModal': { QuotationPreviewModal: noWrites },
  './OriginalSalesForms': { POViewerModal: noWrites },
  './SalesIssuedInvoice': { SalesIssuedInvoice: noWrites },
  './pipelineModel.mjs': pipeline,
});
const actions = compile(read('./LiveSalesActions.tsx'), {
  './drafts': compile(read('./drafts.ts'), {'sonner': {toast:{info:noWrites}}}),
  '../../../../shared/quotationPricing.mjs': pricing,
  'react/jsx-runtime': { ...runtime, jsx: track(runtime.jsx), jsxs: track(runtime.jsxs) },
  '../useSalesOrders': { useSalesOrderDetail: () => remote },
  './useSalesHistorySnapshot': { useSalesHistorySnapshot: () => ({
    data: remote?.data ? { detail: remote.data, quotations: documents.quotations, purchaseOrder: documents.purchaseOrder,
      jobOrders: [], delivery: { orderId: remote.data.id, shipments: [], waybills: [], deliveryReceipts: [] } } : null,
    loading: remote?.loading, error: remote?.error, refresh: remote?.retry,
  }) },
  '../useSalesOrderDocuments': { useSalesOrderDocuments: () => documents },
  '../../api/salesOrders.js': { ...orderApi, getSalesOrder: () => latestForDecision ?? noWrites() },
  '../../api/salesOrderDocuments.js': { ...api, processSalesPurchaseOrder: (...args) => decisions.push(args) },
  '../../api/salesJobOrders.js': { createSalesJobOrders: noWrites },
  '../../api/referenceData': { getReferenceData: noWrites },
  '../../store/productionDeadline': { calculateProductionDeadline: () => undefined },
  './RealQuotationPreparation': { RealQuotationPreparation: noWrites },
  './QuotationModalShell': { ModalShell: ({ children, footer }) => React.createElement('div', {}, children, footer) },
  './pipelineModel.mjs': pipeline,
  './cancellationModel.mjs': { uncertainWrite: () => false },
  './SalesDocumentSections': sections, './QuotationHistoryPanel': panel,
  './SalesRevisionRequests': { SalesRevisionRequests: ({inquiry}) => React.createElement('div', {'data-test-revision-ids': inquiry.revisionRequests?.map(r=>r.id).join(',')}) },
  './SalesIssuedInvoice': { SalesIssuedInvoice: ({ invoiceId }) => React.createElement('div', {}, `Invoice preview for ${invoiceId}`) },
});
function fixture() {
  const original = { id: '15', reference: 'PO-015', businessReference: 'PO-015', status: 'rejected', decisionReason: 'Missing signature',
    files: [{ id: '701', purchaseOrderId: '15', originalFilename: 'original.pdf', mimeType: 'application/pdf' }], decisions: [{ status: 'rejected', reason: 'Missing signature' }] };
  const corrected = api.mapSalesPurchaseOrder({ id: '16', reference: 'PO-016', businessReference: 'PO-015', status: 'received',
    files: [{ id: '702', purchaseOrderId: '16', originalFilename: 'corrected.pdf', mimeType: 'application/pdf' }], submissions: [original,
      { id: '16', reference: 'PO-016', files: [{ id: '702', purchaseOrderId: '16', originalFilename: 'corrected.pdf' }] }] });
  const detail = orderApi.mapSalesOrder({ id: '19', reference: 'INQ-019', stageCode: 'po', companyName: 'Offline client',
    items: [], purchaseOrder: corrected, invoices: [], requests: [], quotations: [], payments: [], jobOrders: [] });
  detail.contactPerson = 'Contact to omit';
  detail.recordState = 'Active';
  detail.submittedAt = '2026-11-28T02:00:00Z';
  detail.paymentTermLabel = '30-day terms';
  detail.requestedDeliveryDate = '2026-12-10';
  detail.deliveryMethodLabel = 'Customer pickup';
  documents = { quotations: [api.mapSalesQuotation({ id: '9', reference: 'QT-009', revisionNumber: 1, status: 'accepted',
      lines: [{ id: '31', lineNumber: 1, quantity: 2, unitLabel: 'pc', description: 'Saved filter', unitPrice: '50.0000' }],
      files: [{ id: '90', quotationId: '9', originalFilename: 'quotation.pdf' }] })], quotationsLoading: false, quotationsError: '', purchaseOrder: corrected,
    purchaseOrderLoading: false, purchaseOrderError: '', refresh() {}, processPurchaseOrder: noWrites, issueInvoice: noWrites };
  remote = { data: detail, loading: false, error: '', retry() {} };
  stockAvailability = { data: null, loading: false, error: '', refresh() {} };
  return detail;
}
const render = (detail, action = 'history', onSaved = noWrites, confirmedInvoice) => renderToStaticMarkup(React.createElement(actions.LiveSalesModal, {
  inquiry: { id: '19', code: 'INQ-019', salesDetail: detail, salesRecord: detail, products: [] }, action,
  confirmedInvoice, onClose() {}, onSaved, renderJO: noWrites,
}));

test('JO confirmation describes existing inventory deduction separately from manufacturing start', () => {
  const html=renderToStaticMarkup(React.createElement(sections.JobOrderSection, {
    jobOrders:[],loading:false,error:'',retry:noWrites,purchaseOrder:{id:'16',status:'validated'},
    invoiceIssued:true,paymentVerified:true,createJobOrders:noWrites,createLoading:false,
    createError:'',defaultDueDate:'2026-12-20',readOnly:false,
  }));
  assert.match(html,/Creation deducts the required raw materials/);
  assert.match(html,/Manufacturing does not start automatically/);
  assert.doesNotMatch(html,/Inventory is not deducted/);
});

test('an issued invoice opens the existing preview and a read failure offers a preview-only retry', () => {
  const detail = fixture();
  const issued = { id: '69', reference: 'INV-original', orderId: '19', quotationId: '9' };
  detail.quotations = [{ id: '9', status: 'accepted' }];
  assert.match(render(detail, 'invoice', noWrites, issued), /Invoice preview for 69/);
  let retries = 0;
  remote = { data: null, loading: false, error: 'Read unavailable', retry() { retries++; } };
  buttons.length = 0;
  const failed = render(detail, 'invoice', noWrites, issued);
  assert.match(failed, /Invoice issued\. Its preview could not be loaded/);
  assert.doesNotMatch(failed, /GENERATE INVOICE|Review invoice issuance/);
  buttons.find(button => button.children === 'Retry preview').onClick();
  assert.equal(retries, 1);
  remote = { data: detail, loading: false, error: '', retry() {} };
  assert.match(render(detail, 'invoice', noWrites, issued), /Invoice preview for 69/);
});

test('history modal renders actual nested Phase 2 PO metadata without treating objects as React children', () => {
  const detail = fixture();
  const html = render(detail);
  assert(html.includes('role="dialog"'));
  assert(html.includes('QT-009')); assert(html.includes('Saved filter')); assert(html.includes('quotation.pdf'));
  assert(html.includes('original.pdf')); assert(html.includes('corrected.pdf')); assert(html.includes('Missing signature'));
  assert(html.includes('purchase-order-files/701?purchaseOrderId=15'));
  assert(html.includes('purchase-order-files/702?purchaseOrderId=16'));
  assert(!html.includes('purchase-order-files/701?purchaseOrderId=16'));
  assert(!html.includes('Validate purchase order')); assert(!html.includes('Reject purchase order'));
});

test('summary keeps order-specific information and omits redundant or unavailable fields', () => {
  const detail = fixture();
  const html = render(detail);
  const summary = html.slice(html.indexOf('class="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-4"'), html.indexOf('Product specifications'));
  assert.match(summary, /Offline client/);
  assert.match(summary, /Order status/);
  assert.match(summary, /Submitted/);
  assert.match(summary, /30-day terms/);
  assert.match(summary, /Requested delivery/);
  assert.match(summary, /Customer pickup/);
  assert.doesNotMatch(summary, /Contact to omit|Record state/);

  detail.requestedDeliveryDate = null;
  detail.deliveryMethodLabel = '';
  const withoutOptional = render(detail);
  const compactSummary = withoutOptional.slice(withoutOptional.indexOf('class="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-4"'), withoutOptional.indexOf('Product specifications'));
  assert.doesNotMatch(compactSummary, /Requested delivery|Delivery method/);
});

test('early inquiry hides downstream history while preserving workflow-relevant quotation history', () => {
  const detail = fixture();
  detail.stageCode = 'inquiry';
  detail.purchaseOrder = null;
  detail.purchaseOrders = [];
  detail.invoices = [];
  detail.payments = [];
  detail.jobOrders = [];
  documents.quotations = [];
  documents.purchaseOrder = null;
  const html = render(detail);
  assert.doesNotMatch(html, /Quotation History|Purchase Order &amp; Submission History|Invoice History|Job Orders &amp; production|Delivery &amp; shipment tracking|Payment history/);
});

test('specification records start collapsed while preserving every field and engineer sketch link', () => {
  const detail = fixture();
  detail.items = [{ id: '71', filterTypeCode: 'HEPA', filterName: 'Saved filter', quantity: 10,
    overallHeight: '123.456789012345600', sketchDocumentId: '81', templateSpecifications: { width: '10.5000' } }];
  const html = render(detail);
  const disclosure = html.match(/<details class="rounded-lg border border-slate-200">\s*<summary([^>]*)>(.*?)<\/summary>(.*?)<\/details>/s);
  assert(disclosure);
  assert.doesNotMatch(disclosure[1], /\bopen(?:=|\s|$)/);
  assert.match(disclosure[2], /Saved filter.*Qty 10/);
  assert.match(disclosure[3], /Overall Height.*123\.4567890123456/);
  assert.match(disclosure[3], /Width.*10\.5/);
  assert.match(disclosure[3], /View engineer sketch/);
});

test('premature missing-BOM warning is suppressed until quotation BOM is expected', () => {
  const detail = fixture();
  detail.stageCode = 'inquiry';
  documents.quotations = [];
  documents.purchaseOrder = null;
  stockAvailability = { data: { requirementsAvailable: false, overallStatus: 'unmapped', checkedAt: null, assessments: [], unmappedItems: [{ itemId: '71', filterName: 'Saved filter', reason: 'No approved BOM' }] }, loading: false, error: '', refresh() {} };
  let html = render(detail);
  assert.match(html, /BOM assessment not yet expected/);
  assert.doesNotMatch(html, /could not be mapped to an approved BOM/);

  documents.quotations = [{ id: '9', status: 'accepted' }];
  html = render(detail);
  assert.match(html, /Some products could not be mapped to an approved BOM/);
});

test('both PO review modals start with only submission history collapsed and retain each submission and decision', () => {
  const detail = fixture();
  detail.purchaseOrderId = '16';
  detail.quotations = [{ id: '9', status: 'accepted', isCurrent: true }];
  const po = documents.purchaseOrder;
  Object.assign(po, { acceptedQuotationId: '9', documentStatus: 'available' });
  const [original, latest] = po.submissions;
  original.decisions[0].decidedAt = '2026-11-28T02:00:00Z';
  original.submittedAt = '2026-11-28T01:00:00Z';
  original.files[0].uploadedAt = '2026-11-28T00:00:00Z';
  latest.status = 'received';

  for (const action of ['approve', 'reject']) {
    const html = render(detail, action);
    const disclosure = html.match(/<details([^>]*)><summary([^>]*)>(.*?)<\/summary>(.*?)<\/details>/s);
    assert(disclosure);
    const [panel, attrs, summaryAttrs, summary, content] = disclosure;
    assert.doesNotMatch(attrs, /\bopen(?:=|\s|$)/);
    assert.match(summaryAttrs, /focus-visible:outline/);
    assert.match(summary, /PO submission history.*2 submissions/);
    assert.match(summary, /group-open:rotate-180/);
    for (const label of ['Rejected', 'Missing signature', 'Pending Sales Review', 'Latest']) assert(content.includes(label));
    for (const value of [original.submittedAt, original.decisions[0].decidedAt, original.files[0].uploadedAt]) {
      assert(content.includes(timestamps.formatWorkflowTimestamp(value)));
    }
    assert.match(content, /purchase-order-files\/701\?purchaseOrderId=15/);
    assert.match(content, /purchase-order-files\/702\?purchaseOrderId=16/);
    assert.doesNotMatch(panel, />View PO<|PO rejection reason|APPROVE PO|REJECT PO/);
    assert.match(html.slice(0, disclosure.index), /View PO|corrected\.pdf/);
    const footer = html.slice(disclosure.index + panel.length);
    assert.match(footer, action === 'approve' ? /APPROVE PO/ : /PO rejection reason.*REJECT PO/s);
  }

  po.submissions = [latest];
  assert.match(render(detail, 'approve'), /PO submission history.*1 submission</);
});

test('the review history disclosure gets a new identity for a different PO', () => {
  fixture();
  const po = documents.purchaseOrder;
  assert.equal(history.PurchaseOrderHistory({ purchaseOrder: po, scope: 'sales', collapsible: true }).key, '16');
  assert.equal(history.PurchaseOrderHistory({ purchaseOrder: { ...po, id: '17' }, scope: 'sales', collapsible: true }).key, '17');
  assert.equal(history.PurchaseOrderHistory({ purchaseOrder: po, scope: 'client' }).type, 'section');
});

test('history renders exact quotation and PO submission aliases with the associated original reference', () => {
  const detail = fixture();
  Object.assign(documents.quotations[0], { reference: 'QT-official-R01', displayReference: 'QT-009', revisionDisplayReference: 'QT-009-R01' });
  Object.assign(documents.purchaseOrder.submissions[0], { acceptedQuotationReference: 'QT-official-R01', acceptedQuotationDisplayReference: 'QT-009-R01' });
  Object.assign(documents.purchaseOrder.submissions[1], { acceptedQuotationReference: 'QT-official-R02', acceptedQuotationDisplayReference: 'QT-009-R02' });
  const html = render(detail);
  assert.match(html, /title="QT-official-R01">Accepted quotation: QT-009-R01/);
  assert.match(html, /title="QT-official-R02">Accepted quotation: QT-009-R02/);
  assert.match(html, /QT-009-R01.*Saved filter/s);
});

test('an approval dialog submits the reviewed PO ID and refuses a newer submission found on refresh', async () => {
  const detail = fixture();
  detail.purchaseOrderId = '16';
  detail.quotations = [{ id: '9', status: 'accepted', isCurrent: true }];
  Object.assign(documents.purchaseOrder, { acceptedQuotationId: '9', documentStatus: 'available' });
  let saved = 0;
  const confirm = () => {
    buttons.length = 0;
    render(detail, 'approve', () => { saved++; });
    return buttons.find(button => React.Children.toArray(button.children).includes('APPROVE PO'));
  };
  const reviewed = confirm();
  assert.equal(reviewed.disabled, false);
  latestForDecision = { ...detail, purchaseOrderId: '17' };
  reviewed.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(decisions, []);
  assert.equal(saved, 0);
  latestForDecision = detail;
  confirm().onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(decisions, [['19', { purchaseOrderId: '16', decision: 'validated' }]]);
  assert.equal(saved, 1);
});

test('clicking the actual outlined button opens the read-only history modal and leaves the yellow panel collapsed', () => {
  const detail = fixture(); let action;
  const quotationStage = { ...detail, stageCode: 'quotation' };
  buttons.length = 0;
  const cardHTML = renderToStaticMarkup(React.createElement(actions.LiveSalesCardActions, {
    inquiry: { id: '19', salesDetail: quotationStage, salesRecord: quotationStage, revisionRequests: [{ id: '5', note: 'Keep revision note', status: 'processed' }] },
    adapter: { details: { errors: {} }, invoiceActions: {} }, onAction: value => { action = value; }, onReject: noWrites, showDocumentHistory: true,
  }));
  const button = buttons.find(props => React.Children.toArray(props.children).filter(child => typeof child === 'string').join('').includes('View Document History'));
  assert(button); button.onClick(); assert.equal(action, 'history');
  const history = render(detail, action);
  assert(history.includes('role="dialog"'));
  assert(history.includes('PO-015'));
  assert(history.includes('PO-015 · Submission 2'));
  assert(cardHTML.includes('data-test-revision-ids="5"'), 'Revision identities are delegated to the dedicated review/history component');
});

test('missing collections and incomplete quotation/file metadata render empty states without mutating history', () => {
  const detail = fixture();
  detail.items = null; detail.payments = undefined;
  detail.invoices = [null, { id: '69', reference: 'INV-069', metadata: { privateStorage: 'MUST_NOT_RENDER' } }];
  detail.requests = [null, { id: '5', details: { legacy: true } }];
  detail.purchaseOrders = [null];
  documents.quotations = [null, { id: '9', reference: 'QT-009', lines: null, files: null }];
  documents.purchaseOrder = { id: '16', reference: 'PO-016', status: 'received' };
  const html = render(detail);
  assert(html.includes('QT-009')); assert(html.includes('No quotation line items are available'));
  assert(html.includes('No product specifications are available'));
  assert(html.includes('No file metadata available')); assert(!html.includes('MUST_NOT_RENDER'));
  assert.equal(documents.quotations[1].lines, null); assert.equal(documents.quotations[1].files, null);
});

test('fallback document reads and unified history failures show errors or empty states', () => {
  const detail = fixture();
  const fallback = () => renderToStaticMarkup(React.createElement(sections.OrderDetail, { detail, loading: false, error: '', retry() {}, onClose() {} }));
  documents.quotations = undefined; documents.purchaseOrder = null;
  let html = fallback();
  assert(html.includes('No quotations are associated')); assert(html.includes('No purchase order is associated'));
  documents.quotationsError = 'Quotation history unavailable'; documents.purchaseOrderError = 'PO history unavailable';
  html = fallback();
  assert(html.includes('Quotation history unavailable')); assert(html.includes('PO history unavailable'));
  remote = { data: null, loading: false, error: 'Order history unavailable', retry() {} };
  assert(render(null).includes('Order history unavailable'));
});

test('missing file IDs never create an undefined secure document route', () => {
  const detail = fixture();
  documents.purchaseOrder.files = [{ purchaseOrderId: '16', originalFilename: 'Legacy document' }];
  documents.purchaseOrder.submissions = undefined;
  const html = render(detail);
  assert(!html.includes('purchase-order-files/undefined'));
  assert(html.includes('Legacy document'));
});

test('PO processing status comes from an explicit status independently of receipt and clearance flags', () => {
  const detail = fixture();
  documents.purchaseOrder = { id: '16', reference: 'PO-016', received: true, cleared: true };
  const html = render(detail);
  assert.match(html, /Processing status<\/div><div[^>]*>Status unavailable<\/div>/);
  assert.doesNotMatch(html, /Pending Sales Review|>Approved</);
});

test('drawer groups unique quotation revisions and reverse-ordered PO submissions under independent controls with the current PO visible', () => {
  const detail = fixture();
  const original = documents.quotations[0];
  const latest = { ...original, id: '10', reference: 'QT-010', revisionNumber: 2, isLatestRevision: true, totalAmount: '1200.5000' };
  documents.quotations = [original, latest, latest];
  const html = render(detail);
  const summaries = [...html.matchAll(/<details([^>]*)>\s*<summary[^>]*>(.*?)<\/summary>/g)].map(([, attributes, contents]) => {
    assert.doesNotMatch(attributes, /(?:^|\s)name=/);
    if (/Purchase Order &amp; Submission History/.test(contents)) assert.match(attributes, /(?:^|\s)open=/);
    else assert.doesNotMatch(attributes, /(?:^|\s)open=/);
    return contents;
  });
  assert.equal(summaries.length, 6);
  assert.match(summaries[0], /Quotation History.*2 revisions/);
  assert.ok(!summaries.some(summary => /Quotation Versions/.test(summary)));
  assert.match(summaries[1], /QT-010.*Revision 2.*Current.*Latest.*1200\.5/);
  assert.match(summaries[2], /QT-009.*Revision 1/);
  assert.ok(!summaries.some(summary => /Quotation Revision Requests/.test(summary)));
  assert.match(summaries[3], /Purchase Order &amp; Submission History.*PO-015.*2 submissions/);
  assert.match(summaries[4], /Submission 2.*Latest/);
  assert.match(summaries[5], /Submission 1.*Rejected/);
  assert.doesNotMatch(summaries[5], /Latest/);
  assert.doesNotMatch(html, /Invoice History|No invoices are available for this order/);
  assert.doesNotMatch(html, /All returned PO records/);
});

test('specification labels and exact decimals survive nested data, incomplete amounts and sketch links', () => {
  const detail = fixture();
  detail.items = [{ id: '71', specificationId: 'HIDDEN', filterTypeId: 'HIDDEN', filterTypeCode: 'HEPA',
    filterName: 'Saved filter', quantity: 10, overallHeight: '123.456789012345600',
    sketchDocumentId: '81', templateSpecifications: { width: '10.5000', filtrationRating: '0.3 µm', oem: '0012.00', notes: { private: 'HIDDEN' } } }];
  documents.quotations[0].costing = [{ id: '1', unitPrice: '25.5000', laborCost: null, markupPercent: null, discountPercent: null }];
  documents.purchaseOrder.acceptedQuotationId = '9';
  documents.purchaseOrder.acceptedQuotationDisplayReference = 'QT-009';
  const html = render(detail);
  assert.match(html, /Filter Type.*HEPA/);
  assert.match(html, /Overall Height.*123\.4567890123456/);
  assert.match(html, /Width.*10\.5/);
  assert.match(html, /Filtration Rating.*0\.3 µm/);
  assert.match(html, /OEM Part Number.*0012\.00/);
  assert.match(html, /\/orders\/19\/items\/71\/sketches\/81/);
  assert.match(html, /Unit price: 25\.5.*Discount: Unavailable/);
  assert.match(html, /Accepted quotation.*QT-009/);
  assert.doesNotMatch(html, /HIDDEN|\[object Object\]|Unavailable%|₱Unavailable/);
});

test('request history retains exact revisions, sorts by requested time, preserves fulfillment flags and separates record types', () => {
  const detail = fixture();
  const original = documents.quotations[0];
  documents.quotations = [original, { ...original, id: '10', reference: 'QT-010', revisionNumber: 2, isLatestRevision: true }];
  const older = { id: '900001', quotationId: '9', reason: 'Original revision reason', status: 'approved',
    requestedAt: '2026-11-28T10:30:00Z', decidedAt: '2026-11-28T10:45:00Z', reviewNote: 'Sales review note', fulfilled: 1 };
  const newer = { id: '900002', quotationId: '8', quotationReference: 'QT-008', revisionNumber: 1,
    reason: 'Newest revision reason', requestedAt: '2026-11-29T05:00:00+08:00', status: 'pending', fulfilled: '0' };
  detail.revisionRequests = [older, newer, { id: '900003', quotationId: '7', fulfilled: null, reason: { unsafe: 'HIDDEN' } }];
  detail.cancellationHistory = [{ id: older.id, quotationId: '9', purchaseOrderId: '15', resolution: 'rejected',
    reason: 'Cancellation reason', response: 'Cancellation review', resolvedAt: '2026-11-28T11:45:00Z' }];
  detail.requests = [{ ...older, kind: 'quotation_revision' }, { ...detail.cancellationHistory[0], kind: 'cancellation' },
    { id: '900004', kind: 'legacy_kind', reason: 'Other legitimate request' }];
  detail.invoices = [{ id: '900005', quotationId: '9', reference: 'INV-333', status: 'partially_paid', amount: '250.50',
    issuedAt: '2026-11-28T10:00:00Z', dueOn: '2026-12-13', metadata: { internal: 'HIDDEN' } }];
  detail.invoices.push(detail.invoices[0]);
  const html = render(detail);
  const revisions = html.slice(html.indexOf('Quotation Revision Requests'), html.indexOf('Purchase Order &amp; Submission History'));
  const invoices = html.slice(html.indexOf('Invoice History'), html.indexOf('Order Requests'));
  assert.match(revisions, /Quotation Revision Requests.*>3</);
  assert(revisions.indexOf('Newest revision reason') < revisions.indexOf('Original revision reason'));
  assert.match(revisions, /QT-009.*Revision 1.*Approved.*Nov 28, 2026, 6:30 PM/);
  assert.match(revisions, /QT-008.*Pending Sales review.*Nov 29, 2026, 5:00 AM/);
  assert.match(revisions, /Reviewed.*6:45 PM.*Fulfilled.*Client reason.*Original revision reason.*Review note.*Sales review note/);
  assert.match(revisions, /No fulfillment recorded/);
  assert.match(revisions, /Quotation reference unavailable.*Date unavailable.*Fulfillment unavailable/);
  assert.equal((html.match(/Original revision reason/g) ?? []).length, 1);
  assert.equal((html.match(/Cancellation reason/g) ?? []).length, 1);
  assert.match(html, /Order Requests.*Cancellation request.*Declined.*PO-015.*Cancellation review/);
  assert.match(html, /Other legitimate request/);
  assert.match(invoices, /Invoice History.*1 invoice.*INV-333.*Partially paid.*₱250\.5.*Dec 13, 2026.*View invoice INV-333/);
  assert.doesNotMatch(invoices, /revision reason|Cancellation/);
  assert.doesNotMatch(html, /90000[1-5]|quotation_revision|legacy_kind|HIDDEN|\[object Object\]/);
});
