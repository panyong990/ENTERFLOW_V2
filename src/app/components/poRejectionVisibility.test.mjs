import * as timestamps from '../workflowTimestamps.mjs';
import * as workflowStatus from '../../../shared/orderWorkflowStatus.mjs';
import * as quotationValidity from '../../../shared/quotationValidity.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import { parse } from '@babel/parser';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createPhase2Reads } from '../../../backend/src/phase2/reads.js';
import { fixture, result } from '../../../backend/test/phase2-service-fixture.mjs';

const require = createRequire(import.meta.url);
const sourceFiles=new Map();
const read = name => {const url=new URL(name,import.meta.url),source=readFileSync(url,'utf8');sourceFiles.set(source,url);return source;};
function compile(source, stubs = {}) {
  const module = new Module('po-reason.fixture.cjs');
  module.require = name => Object.hasOwn(stubs, name) ? stubs[name] : createRequire(sourceFiles.get(source)??import.meta.url)(name);
  module._compile(transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code, 'po-reason.fixture.cjs');
  return module.exports;
}
function find(node, predicate) {
  if (!node || typeof node !== 'object') return [];
  const values = predicate(node) ? [node] : [];
  for (const value of Object.values(node)) {
    if (Array.isArray(value)) for (const child of value) values.push(...find(child, predicate));
    else if (value && typeof value === 'object') values.push(...find(value, predicate));
  }
  return values;
}
function historyCall(source, functionName) {
  const ast = parse(source, { sourceType: 'module', plugins: ['typescript','jsx'] });
  const fn = find(ast.program, node => node.type === 'FunctionDeclaration' && node.id.name === functionName)[0];
  const call = find(fn, node => node.type === 'JSXElement' && node.openingElement.name.name === 'PurchaseOrderHistory')[0];
  assert(call, `${functionName} must expose the shared PO decision history`);
  return source.slice(call.start, call.end);
}
const history = compile(read('./PurchaseOrderHistory.tsx'), {
  './DocumentViewer': {
    DocumentPreviewButton: ({ file, children }) => React.createElement('button', { 'data-source': file.source }, children),
  },
  '../workflowTimestamps.mjs': timestamps,
});
const model = compile(read('./client/model.ts'));
const { project } = compile(read('./client/adapters.ts'), {
  '../../workflowTimestamps.mjs': timestamps,
  '../../../../shared/orderWorkflowStatus.mjs': workflowStatus,
  '../../../../shared/quotationValidity.mjs': quotationValidity,
});
const tracker = compile(read('./client/statusTracker.ts'), { '../../../../shared/quotationValidity.mjs': quotationValidity });
const { inquiryDraft } = compile(read('./sales/drafts.ts'), { sonner: { toast: {} } });
const { originalSalesInquiry } = compile(read('./sales/useOriginalSalesAdapter.ts'), {
  '../../api/salesOrders.js':{}, './drafts':{inquiryDraft}, './usePipelineDetails':{}, './useSalesReadResource':{}, './cancellationModel.mjs':{}, './useSalesInvoiceGeneration':{}
});
const { mapSalesPurchaseOrder } = compile(read('../api/salesOrderDocuments.js'), { './client': { api() { throw Error('No requests permitted'); } } });
const portal = read('./ClientPortal.tsx'), sales = read('./sales/SalesDocumentSections.tsx');
const { ClientDetails, SalesDetails } = compile(`
  import {PurchaseOrderHistory} from 'history';
  export function ClientDetails({inquiry,isInvoiceSent=false}){return ${historyCall(portal,'ClientOrderCard')};}
  export function SalesDetails({purchaseOrder}){const compact=false, collapseHistory=false; const setHistoryPreview=()=>{};return ${historyCall(sales,'PurchaseOrderSection')};}
`, { history });

function row(id, reason, status = 'rejected') {
  return { id, reference: `PO-legacy-${id}`, fileId: `70${id}`, documentStatus: 'available', originalFilename: `submission-${id}.pdf`,
    submittedAt: '2026-11-28T01:30:00Z', uploadedAt: '2026-11-28T01:00:00Z', decisionEvents: status === 'received' ? []
      : [{ sequence: id, action: `purchase_order.${status}`, reason, decidedAt: '2026-11-28T02:00:00Z' }] };
}
async function response(records) {
  const h = fixture({ handler(sql) {
    if (sql.includes('FROM inquiry i JOIN client')) return [{ id:'19', reference:'INQ-legacy' }];
    if (sql.includes('FROM purchase_order p JOIN quotation')) return records;
  }});
  return result(await createPhase2Reads({ ...h, clientId:'29' }).purchaseOrder('19'));
}
function bundle(po) {
  return { order: {id:'19',reference:'INQ-019',stageLabel:'Purchase Order',items:[]}, purchaseOrder:po,
    quotations:[], jobOrders:[], shipments:[], invoices:[], payments:[] };
}

test('Client Orders, Client Status and Sales details show the actual rejected reason safely', async () => {
  const reason = 'Missing signature. <img src=x onerror=alert(1)>';
  const po = await response([row('15',reason)]);
  const view = project(bundle(po),{companyName:'Offline client'},'orders')[0];
  assert.equal(view.poRejectionReason,reason);assert.equal(view.poStatus,'Rejected');
  assert(tracker.liveTrackerProjection(view).steps[2].detail.includes(reason));
  for(const [Component,props]of [[ClientDetails,{inquiry:view}],[SalesDetails,{purchaseOrder:mapSalesPurchaseOrder(po)}]]){
    const html=renderToStaticMarkup(React.createElement(Component,props));
    assert(html.includes('Rejected'));assert(html.includes('Rejection reason:'));assert(html.includes('Missing signature.'));
    assert(html.includes('&lt;img'));assert(!html.includes('<img src=x'));
    assert(!html.includes('audit_event'));assert(!html.includes('sequence'));
  }
});

test('issued Client Orders retain earlier links through compact access and hide the full history', async () => {
  const po = await response([row('17',null,'validated'),row('15','Earlier reason')]);
  const data = bundle(po);
  data.invoices = [{ id:'44', orderId:'19', purchaseOrderId:'17', reference:'INV-original', status:'issued' }];
  const inquiry = project(data,{companyName:'Offline client'},'orders')[0];
  assert.equal(model.primaryOrderReference(inquiry), 'INQ-019');
  assert(model.orderDocumentReferences(inquiry).includes('Invoice: INV-original'));
  const html = renderToStaticMarkup(React.createElement(ClientDetails,{inquiry,isInvoiceSent:true}));
  assert.match(html,/View earlier PO submissions.*1 submission/);
  assert.match(html,/PO-015 · Submission 1/);
  assert.match(html,/purchase-order-files\/7015\?purchaseOrderId=15/);
  assert.doesNotMatch(html,/PO submission history|purchase-order-files\/7017/);
});

test('legacy rejection without a reason has an explicit fallback in both portals', async () => {
  const po=await response([row('15',null)]);
  for(const scope of ['client','sales']){
    const html=renderToStaticMarkup(React.createElement(history.PurchaseOrderHistory,{purchaseOrder:po,scope}));
    assert(html.includes('Rejection reason was not recorded for this earlier submission.'));
    assert(!html.includes('undefined'));
  }
});

test('two corrections and approval retain the inquiry headline, business PO and exact file links', async () => {
  const first=row('15','Incorrect total.'),second=row('16','Missing signature.');
  const third=row('17',null,'received');
  for(const records of [[first],[second,first],[third,second,first],[row('17',null,'validated'),second,first]]){
    const po=await response(records), mapped=mapSalesPurchaseOrder(po);
    for(const surface of ['orders','status']){
      const view=project(bundle(po),{companyName:'Offline client'},surface)[0];
      assert.equal(model.primaryOrderReference(view),'INQ-019');assert.equal(view.poNumber,'PO-015');
      assert.deepEqual(model.orderDocumentReferences(view), ['PO: PO-015']);
      assert.equal(view.poSubmissionReference,po.reference);
    }
    assert.equal(inquiryDraft({id:'19',reference:'INQ-019',companyName:'Offline client',items:[],purchaseOrders:[mapped]}).poNumber,'PO-015');
    const orderView=project(bundle(po),{companyName:'Offline client'},'orders')[0];
    for(const [Component,scope,props]of [[ClientDetails,'client',{inquiry:orderView}],[SalesDetails,'sales',{purchaseOrder:mapped}]]){
      const html=renderToStaticMarkup(React.createElement(Component,props));
      assert(html.includes('PO submission history'));assert(html.includes('PO-015'));
      assert(!html.includes('PO-016'));assert(!html.includes('PO-017'));
      assert(html.includes('Incorrect total.'));
      if(records.length>=2)assert(html.includes('Missing signature.'));
      for(const submission of mapped.submissions){
        assert(html.includes(`/api/documents/${scope}/purchase-order-files/${submission.files[0].id}?purchaseOrderId=${submission.id}`));
      }
      assert(!html.includes(`/purchase-order-files/7015?purchaseOrderId=17`));
      if(scope==='client') {
        assert.match(html, new RegExp(`^<details[^>]*><summary[^>]*>.*${records.length} submission`));
        assert.doesNotMatch(html, /^<details[^>]*\bopen(?:=|\s|>)/);
        assert.match(html, /group-open:rotate-180/);
        assert(html.includes(timestamps.formatWorkflowTimestamp('2026-11-28T01:00:00Z')));
        assert(html.includes(timestamps.formatWorkflowTimestamp('2026-11-28T01:30:00Z')));
        assert(html.includes(timestamps.formatWorkflowTimestamp('2026-11-28T02:00:00Z')));
      }
    }
    if(po.status!=='rejected')assert.equal(po.decisionReason,null);
  }
});

test('each order owns a separate closed PO submission history with its exact file and count', async () => {
  const purchases = await Promise.all([response([row('15','First reason')]), response([row('16',null,'validated'),row('17',null,'received')])]);
  const views = purchases.map(po => project(bundle(po),{companyName:'Offline client'},'orders')[0]);
  const html = renderToStaticMarkup(React.createElement('main',null,...views.map(view =>
    React.createElement(ClientDetails,{key:view.source.purchaseOrder.id,inquiry:view}))));
  const panels = [...html.matchAll(/<details([^>]*)><summary([^>]*)>(.*?)<\/summary>(.*?)<\/details>/gs)];
  assert.equal(panels.length,2);
  for (const [,attrs,summaryAttrs] of panels) {
    assert.doesNotMatch(attrs,/\b(?:name|open)(?:=|\s|$)/);
    assert.match(summaryAttrs,/focus-visible:outline/);
  }
  assert.match(panels[0][3], /1 submission/);
  assert.match(panels[1][3], /2 submissions/);
  assert.match(panels[0][4], /PO-015 · Submission 1/);
  assert.match(panels[1][4], /PO-016 · Submission 1/);
  assert.match(panels[0][4], /purchase-order-files\/7015\?purchaseOrderId=15/);
  assert.doesNotMatch(panels[1][4], /First reason|purchaseOrderId=15/);
  assert.match(panels[1][4], /Approved.*Latest/s);
});

test('history refuses file metadata belonging to a different submission',()=>{
  const html=renderToStaticMarkup(React.createElement(history.PurchaseOrderHistory,{scope:'sales',purchaseOrder:{id:'15',reference:'PO-015',status:'rejected',
    files:[{id:'7017',purchaseOrderId:'17',originalFilename:'other.pdf'}]}}));
  assert(!html.includes('/purchase-order-files/'));assert(html.includes('Rejection reason was not recorded'));
});

test('Sales list and its PO label use the stable business reference before detail loading',()=>{
  const inquiry=originalSalesInquiry({id:'19',reference:'INQ-019',companyName:'Offline client',purchaseOrderReference:'PO-017',businessPurchaseOrderReference:'PO-015'});
  assert.equal(inquiry.poNumber,'PO-015');assert.equal(inquiry.poSubmissionReference,'PO-017');assert.equal(inquiry.id,'19');
  const source=read('../store/orders.tsx');
  const fn=find(parse(source,{sourceType:'module',plugins:['typescript','jsx']}),node=>node.type==='FunctionDeclaration'&&node.id.name==='poNumberForDisplay')[0];
  const {poNumberForDisplay}=compile(`${source.slice(fn.start,fn.end)}\nexport {poNumberForDisplay};`);
  assert.equal(poNumberForDisplay(inquiry),'PO-015');
});