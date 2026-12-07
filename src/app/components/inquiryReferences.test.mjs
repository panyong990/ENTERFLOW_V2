import * as timestamps from '../workflowTimestamps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import {transformSync} from 'esbuild';
const require=createRequire(import.meta.url);
function compile(file,stubs={}){
  const module=new Module('inquiry-reference-view.fixture.cjs');
  module.require=name=>name==='../../workflowTimestamps.mjs'?timestamps:Object.hasOwn(stubs,name)?stubs[name]:createRequire(new URL(file,import.meta.url))(name);
  module._compile(transformSync(readFileSync(new URL(file,import.meta.url),'utf8'),{loader:'tsx',format:'cjs'}).code,'inquiry-reference-view.fixture.cjs');
  return module.exports;
}
const client=compile('./client/adapters.ts');
const drafts=compile('./sales/drafts.ts',{'sonner':{toast:{info(){}}}});
const sales=compile('./sales/useOriginalSalesAdapter.ts',{'../../api/salesOrders.js':{},'./drafts':drafts,'./usePipelineDetails':{},'./useSalesReadResource':{},'./cancellationModel.mjs':{},'./useSalesInvoiceGeneration':{}});

test('Sales archive classification honors explicit state, keeps the reason, and preserves pipeline handoff', () => {
  const row = { id: '19', reference: 'INQ-019', companyName: 'Client', stageCode: 'po', archivedAt: null };
  for (const status of ['cancelled', 'rejected', 'archived']) {
    const record = sales.originalSalesInquiry({ ...row, status, archived: true });
    assert.equal(sales.salesHistoryBucket(record), 'archive');
    assert.equal(record.archiveReason, status === 'archived' ? undefined : status);
    assert.equal(record.archiveDate, undefined);
  }
  const legacy = sales.originalSalesInquiry({ ...row, archivedAt: '2026-11-28', archiveReason: 'rejected' });
  assert.equal(sales.salesHistoryBucket(legacy), 'archive');
  assert.equal(legacy.archiveDate, '2026-11-28');
  const issued = { ...row, invoiceReference: 'INV-example', archived: false, archivedAt: '2026-11-28' };
  assert.equal(sales.salesHistoryBucket(sales.originalSalesInquiry(issued)), 'pipeline');
  assert.equal(sales.salesHistoryBucket(sales.originalSalesInquiry({ ...issued, stageCode: 'jo' })), 'completed');
  assert.equal(sales.salesHistoryBucket(sales.originalSalesInquiry({ ...issued, fulfillmentCompletedAt: '2026-11-29' })), 'completed');
});

test('Client, Sales list and quotation preparation retain one display reference and original routing IDs',()=>{
  const reference='INQ-019',legacyReference='INQ-c84fd8f6-9789-48a8-b735-876094446799';
  const order={id:'19',reference,legacyReference,items:[],companyName:'Client',stageCode:'inquiry',stageLabel:'Inquiry',paymentTermCode:'NET15',paymentTermLabel:'15-Day Terms'};
  const bundle={order,quotations:[],purchaseOrder:null,jobOrders:[],shipments:[],invoices:[],payments:[]};
  const views=[client.project(bundle,{companyName:'Client'},'orders')[0],
    client.project(bundle,{companyName:'Client'},'status')[0],sales.originalSalesInquiry(order),drafts.inquiryDraft(order)];
  for(const view of views){
    assert.equal(view.code,reference);assert.equal(view.id,'19');assert.equal(view.legacyReference,legacyReference);
    assert([view.code,view.legacyReference].some(value=>value.includes('INQ-019')));
    assert([view.code,view.legacyReference].some(value=>value.includes('c84fd8f6-9789')));
  }
});

test('Client tracker and Sales searches include both reference forms without changing links',()=>{
  for(const file of ['./ClientPortal.tsx','./SalesOrders.tsx']){
    const source=readFileSync(new URL(file,import.meta.url),'utf8');
    assert.match(source,/inquiry\.legacyReference/);
  }
  const preparation=readFileSync(new URL('./sales/RealQuotationPreparation.tsx',import.meta.url),'utf8');
  assert.match(preparation,/detail\.reference/);
  assert.match(preparation,/persist\(orderId/);
});

test('Client, Sales list and Sales detail show the PO identity independently of inquiry and client references',()=>{
  const legacy='PO-b0effe61-c2b5-4402-8b91-b88fa2bab855';
  const po={id:'16',reference:'PO-016',legacyReference:legacy,clientReference:'CLIENT-EXTERNAL',files:[{id:'701'}],status:'received'};
  const order={id:'15',reference:'INQ-015',purchaseOrderReference:po.reference,legacyPurchaseOrderReference:legacy,
    items:[],companyName:'Client',stageCode:'po',stageLabel:'Purchase Order',paymentTermCode:'NET15',paymentTermLabel:'15-Day Terms'};
  const detail={...order,purchaseOrders:[po]};
  const bundle={order,quotations:[],purchaseOrder:po,jobOrders:[],shipments:[],invoices:[],payments:[]};
  for(const view of [client.project(bundle,{companyName:'Client'},'orders')[0],client.project(bundle,{companyName:'Client'},'status')[0],
    sales.originalSalesInquiry(order),sales.originalSalesInquiry(order,detail),drafts.inquiryDraft(detail)]){
    assert.equal(view.id,'15');assert.equal(view.code,'INQ-015');
    assert.equal(view.poNumber,'PO-016');assert.equal(view.poLegacyReference,legacy);
  }
  for(const file of ['./ClientPortal.tsx','./SalesOrders.tsx']){
    const source=readFileSync(new URL(file,import.meta.url),'utf8');
    assert.match(source,/inquiry\.poLegacyReference/);
    assert.match(source,/\{submission\.poNumber\}/);
  }
  const source=readFileSync(new URL('./ClientPortal.tsx',import.meta.url),'utf8');
  assert.match(source,/inquiry\.poFileId && inquiry\.source\?\.purchaseOrder\?\.id/);
  assert.match(source,/purchaseOrderId=\$\{encodeURIComponent\(inquiry\.source\.purchaseOrder\.id\)/);
});
