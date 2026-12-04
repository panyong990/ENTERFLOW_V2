import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import { parse } from '@babel/parser';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require=createRequire(import.meta.url);
function compile(source,loader='ts',stubs={}){
  const module=new Module('tracker.fixture.cjs');
  module.require=name=>stubs[name]??require(name);
  module._compile(transformSync(source,{loader,format:'cjs',jsx:'automatic'}).code,'tracker.fixture.cjs');
  return module.exports;
}
const tracker=compile(readFileSync(new URL('./statusTracker.ts',import.meta.url),'utf8'));
const clientModel=compile(readFileSync(new URL('./model.ts',import.meta.url),'utf8'));
const {project,normalizeClientStage}=compile(readFileSync(new URL('./adapters.ts',import.meta.url),'utf8'));
const portal=readFileSync(new URL('../ClientPortal.tsx',import.meta.url),'utf8');
const portalFunctions=parse(portal,{sourceType:'module',plugins:['typescript','jsx']}).program.body;
const portalFunction=name=>portalFunctions.find(node=>node.type==='FunctionDeclaration'&&node.id.name===name);
const card=portalFunction('CollapsibleStatusCard');
const heading=portalFunction('OrderReferenceHeading');
const {CollapsibleStatusCard}=compile(`import {trackerProgress,trackerTone} from 'tracker';\n${portal.slice(heading.start,heading.end)}\n${portal.slice(card.start,card.end)}\nexport {CollapsibleStatusCard};`,'tsx',{tracker});
const projectionNode=parse(portal,{sourceType:'module',plugins:['typescript','jsx']}).program.body
  .find(node=>node.type==='FunctionDeclaration'&&node.id.name==='inquiryToActiveOrder');
const {inquiryToActiveOrder}=compile(`
  import {liveTrackerProjection} from 'tracker';
  import {primaryOrderReference,currentOrderDocumentReference,invoiceAvailable,orderDocumentReferences,orderProductSummary} from 'model';
  const paymentState=()=>({invoiceTotal:0,state:'UNAVAILABLE',requiredDownpaymentAmount:0});
  const poNumberForDisplay=i=>i.poNumber;
  const stageBadgeForClient=()=>({label:'PO Validation',bg:'#FEE2E2',fg:'#B00E28'});
  ${portal.slice(portalFunction('trimDimension').start,portalFunction('trimDimension').end)}
  ${portal.slice(projectionNode.start,projectionNode.end)}
  export {inquiryToActiveOrder};`,'tsx',{tracker,model:clientModel});

function snapshot(level) {
  return {order:{id:'19',reference:'INQ-019',stageLabel:level>=10?'Delivered':level>=6?'Job Order':level>=2?'Purchase Order':level>=1?'Quotation':'Inquiry',items:[]},
    quotations:level>=1?[{id:'301',reference:'QT-301',status:level>=2?'accepted':'sent',sentAt:'2026-11-28T01:00:00Z',lines:[]}]:[],
    purchaseOrder:level>=2?{id:'16',reference:'PO-016',status:level>=3?'validated':'received',files:[]}:null,
    invoices:level>=4?[{id:'69',orderId:'19',purchaseOrderId:'16',reference:'INV-69',status:'issued',requiredDownpayment:'20.00',verifiedDownpaymentAmount:level>=5?'20.00':'0.00'}]:[],
    jobOrders:level>=6?[{id:'89',purchaseOrderId:'16',reference:'JO-89',statusCode:level>=10?'delivered':level>=8?'ready_for_dispatch':level>=7?'in_production':'prepared',
      productionStageLabel:level>=7?'Quality inspection':null,completed:level>=8,completedAt:level>=8?'2026-11-28T02:00:00Z':null}]:[],
    shipments:level>=9?[{id:'99',jobOrderId:'89',statusCode:level>=10?'delivered':'in_transit'}]:[],payments:[]};
}
function activeOrder(source) {
  return inquiryToActiveOrder(project(source,{companyName:'Offline client'},'status')[0]);
}

test('actual tracker projection displays the inquiry headline and labeled PO while retaining the routing ID',()=>{
  const [view]=project({order:{id:'15',reference:'INQ-015',stageLabel:'Purchase Order',items:[]},quotations:[],
    purchaseOrder:{id:'16',reference:'PO-016',status:'received',files:[{id:'701'}]},jobOrders:[],shipments:[],invoices:[],payments:[]},{companyName:'Client'},'status');
  const order=inquiryToActiveOrder(view);
  assert.equal(order.id,'15');assert.equal(order.reference,'INQ-015');
  const html=renderToStaticMarkup(React.createElement(CollapsibleStatusCard,{order,expanded:true,onToggle(){},onViewJO(){},hasJO:false}));
  assert(html.includes('PO-016'));assert(html.includes('INQ-015'));
});

test('authoritative PO submission stage completes inquiry/quotation without advancing downstream',()=>{
  const bundle=snapshot(2);
  const [view]=project(bundle,{companyName:'Client'},'status');
  assert.equal(view.stage,'po');
  const states=tracker.liveTrackerProjection(view).steps.map(step=>step.state);
  assert.deepEqual(states,['done','done','current',...Array(7).fill('pending')]);
  assert.deepEqual(tracker.trackerProgress(states.map(state=>({state}))),{completed:2,total:10,percent:20});
  const unknown=project({...snapshot(0),order:{...bundle.order,stageLabel:'Unknown backend status'}},{companyName:'Client'},'status')[0];
  assert(tracker.liveTrackerProjection(unknown).steps.every(step=>step.state==='pending'));
});

test('tracker shows the sent revision and keeps the PO milestone tied to its accepted revision', () => {
  const sent = snapshot(1);
  sent.quotations[0].revisionDisplayReference = 'QT-301-R08';
  assert.match(activeOrder(sent).steps[1].detail, /QT-301-R08 received/);
  const submitted = snapshot(2);
  submitted.quotations = sent.quotations;
  submitted.purchaseOrder.acceptedQuotationDisplayReference = 'QT-301-R07';
  assert.match(activeOrder(submitted).steps[1].detail, /QT-301-R07 accepted/);
  delete submitted.purchaseOrder.acceptedQuotationDisplayReference;
  submitted.purchaseOrder.acceptedQuotationReference = 'QT-original';
  assert.match(activeOrder(submitted).steps[1].detail, /QT-original accepted/);
});

test('active PO card renders blue marker, label, connector and background while future steps remain gray',()=>{
  const states=activeOrder(snapshot(2)).steps.map(step=>step.state);
  const labels=['Inquiry Submitted','Quotation Received','PO Validation','Invoiced','Payment Cleared','Job Order Created','In Production','Quality Inspection','Ready for Dispatch','Delivered'];
  const order={id:'19',reference:'INQ-019',documentReferences:['PO: PO-19'],product:'Filter',qty:1,badge:{label:'PO Validation',bg:'#EFF6FF',fg:'#1E40AF'},
    steps:states.map((state,index)=>({state,label:labels[index],date:state==='current'?'now':'—',detail:state==='current'?'PO submitted. Awaiting Sales validation.':''}))};
  const html=renderToStaticMarkup(React.createElement(CollapsibleStatusCard,{order,expanded:true,onToggle(){},onViewJO(){},hasJO:false}));
  assert.match(html,/2 of 10 stages complete/);
  assert.match(html,/width:20%/);
  assert.match(html,/background-color:#2563EB/);
  assert.match(html,/color:#1E40AF[^>]*>PO Validation/);
  assert.match(html,/background-color:#EFF6FF/);
  assert.match(html,/color:#64748B[^>]*>Invoiced/);
  assert.match(html,/color:#166534[^>]*>Inquiry Submitted/);
  assert.doesNotMatch(html,/View Job Order/);
});

test('known stages retain their mapping and unknown statuses stay unavailable',()=>{
  const cases=[['Inquiry','inquiry',0],['Quotation Sent','quotation',1],[' po  validation ','po',2],
    ['Job Order','jo',5],['In Production','in_production',6],['Quality Inspection','quality_inspection',7],
    ['Ready for Dispatch','ready_for_dispatch',8],['Dispatched','dispatched',8],['Delivered','delivered',9]];
  for(const [label,stage,index] of cases){
    assert.equal(normalizeClientStage(label),stage);
  }
  assert.equal(normalizeClientStage(null),'unavailable');
  assert.equal(normalizeClientStage('arbitrary'),'unavailable');
  assert.deepEqual(tracker.trackerProgress([]),{completed:0,total:0,percent:0});
  const paidLabel=snapshot(2);paidLabel.order.stageLabel='Paid';
  assert.equal(tracker.trackerProgress(activeOrder(paidLabel).steps).completed,2);
});

for (const [level,name,current,description] of [
  [0,'inquiry only','Inquiry Submitted',/Awaiting a quotation/],
  [1,'quotation received','Quotation Received',/Review and accept/],
  [2,'PO awaiting validation','PO Validation',/Awaiting Sales validation/],
  [3,'PO approved','Invoiced',/Awaiting invoice issuance/],
  [4,'invoice issued','Payment Cleared',/Awaiting Downpayment.*Submit the required downpayment proof/s],
  [5,'required payment cleared','Job Order Created',/Awaiting Job Order creation/],
  [6,'Job Order created','In Production',/Awaiting the start of production/],
  [7,'quality inspection','Quality Inspection',/Awaiting inspection completion/],
  [8,'ready for dispatch','Ready for Dispatch',/awaiting dispatch/],
  [9,'dispatched','Delivered',/Awaiting confirmation/],
  [10,'delivered',null,/Delivery confirmed/]
]) test(`${name}: actual card, current stage, completion count and progress agree`,()=>{
  const source=snapshot(level),before=JSON.stringify(source),order=activeOrder(source);
  assert.equal(order.steps.find(step=>step.state==='current')?.label??null,current);
  assert.deepEqual(tracker.trackerProgress(order.steps),{completed:level,total:10,percent:level*10});
  assert(order.steps.slice(level+1).every(step=>step.state==='pending'));
  const html=renderToStaticMarkup(React.createElement(CollapsibleStatusCard,{order,expanded:true,onToggle(){},onViewJO(){},hasJO:level>=6}));
  assert(html.includes(`${level} of 10 stages complete`));assert(html.includes(`width:${level*10}%`));
  assert.match(html,description);assert(html.includes('aria-label="Current order status"'));
  assert.doesNotMatch(html,/PO submission history|purchase-order-files/);
  assert.equal((html.match(/>(?:In progress|Pending)<\/div>/gi)??[]).length,current?1:0);
  assert.equal((html.match(/: completed"/g)??[]).length,level);
  if(current)assert(html.includes(`aria-label="${current}: current"`));
  assert.equal(JSON.stringify(source),before);
});

test('current payment badges distinguish missing, pending and rejected proof while clearance stays incomplete', () => {
  const source = snapshot(4);
  assert.equal(activeOrder(source).reference, 'INQ-019');
  assert(activeOrder(source).documentReferences.includes('Invoice: INV-69'));
  assert.equal(activeOrder(source).badge.label, 'Awaiting Downpayment');
  source.payments = [{ invoiceId: '69', verificationStatus: 'pending' }];
  assert.equal(activeOrder(source).badge.label, 'Awaiting Payment Verification');
  source.payments = [{ invoiceId: '69', verificationStatus: 'rejected', rejectionReason: 'Amount did not match' }];
  const rejected = activeOrder(source);
  assert.equal(rejected.badge.label, 'Payment Rejected');
  assert.equal(rejected.steps[4].state, 'current');
  assert.match(rejected.steps[4].detail, /Amount did not match/);
});

test('production in progress displays the actual backend production label',()=>{
  const source=snapshot(6);Object.assign(source.jobOrders[0],{statusCode:'in_production',productionStageLabel:'Assembly'});
  const order=activeOrder(source);assert.equal(order.steps[6].state,'current');assert.match(order.steps[6].detail,/Production in progress.*Assembly/);
});

test('a pending proof, partial downpayment or balance payment cannot clear required payment',()=>{
  for(const verified of ['0.00','19.99',undefined]){
    const source=snapshot(4);Object.assign(source.invoices[0],{verifiedDownpaymentAmount:verified,verifiedAmount:'100.00'});
    source.payments=[{invoiceId:'69',verificationStatus:'pending',submittedAmount:'100.00'}];
    const order=activeOrder(source);assert.equal(order.steps[4].state,'current');assert.equal(tracker.trackerProgress(order.steps).completed,4);
    assert.match(order.steps[4].detail,/Payment proof submitted/);
  }
});

test('downpayment comparison is decimal-safe and uses the server required amount for either 20% or 50%',()=>{
  for(const [required,verified,cleared]of [['20.00','20.00',true],['50.00','49.99',false],['50.00','50.00',true],['9007199254740993.25','9007199254740993.24',false],['9007199254740993.25','9007199254740993.25',true]]){
    const source=snapshot(4);Object.assign(source.invoices[0],{requiredDownpayment:required,verifiedDownpaymentAmount:verified});
    assert.equal(activeOrder(source).steps[4].state,cleared?'done':'current');
  }
});

test('missing/mismatched records and broad labels never fabricate downstream completion',()=>{
  const noPO=snapshot(1);noPO.order.stageLabel='Purchase Order';assert.equal(activeOrder(noPO).steps[1].state,'current');
  const wrongInvoice=snapshot(5);wrongInvoice.invoices[0].purchaseOrderId='999';assert.equal(activeOrder(wrongInvoice).steps[3].state,'current');
  const missingJob=snapshot(5);missingJob.order.stageLabel='Delivered';assert.equal(activeOrder(missingJob).steps[5].state,'current');
  const noShipment=snapshot(8);noShipment.order.stageLabel='Delivered';assert.equal(activeOrder(noShipment).steps[8].state,'current');
  const accepted=snapshot(1);accepted.quotations[0].status='accepted';assert.equal(activeOrder(accepted).steps[1].state,'current');
  const superseded=snapshot(1);superseded.quotations[0].status='superseded';assert.match(activeOrder(superseded).steps[1].detail,/Awaiting the revised quotation/);
});

test('rejected PO remains in validation and multiple deliveries require complete confirmation',()=>{
  const rejected=snapshot(2);Object.assign(rejected.purchaseOrder,{status:'rejected',decisionReason:'Please upload the corrected document.'});
  const review=activeOrder(rejected);assert.equal(review.steps[2].state,'current');assert.match(review.steps[2].detail,/PO rejected.*corrected document/);
  const html=renderToStaticMarkup(React.createElement(CollapsibleStatusCard,{order:review,expanded:true}));
  assert.match(html,/PO rejected.*Please upload the corrected document/);
  assert.doesNotMatch(html,/PO submission history|purchase-order-files/);
  delete rejected.purchaseOrder.decisionReason;
  assert.match(activeOrder(rejected).steps[2].detail,/Submit a corrected PO document for Sales review/);
  const partial=snapshot(10);partial.shipments.push({id:'100',jobOrderId:'89',statusCode:'in_transit'});
  assert.equal(tracker.trackerProgress(activeOrder(partial).steps).completed,9);
});
