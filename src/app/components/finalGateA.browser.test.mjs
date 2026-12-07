import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';

let browser, bundle;
before(async () => {
  bundle = (await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React from 'react';import{createRoot}from'react-dom/client';
      import{enableRealRequests}from'./src/app/api/client';enableRealRequests(true);
      import{RealOwnerStagePerformance}from'./src/app/components/RealOwnerStagePerformance';
      import{RealPaymentProofQueue}from'./src/app/components/RealPaymentProofQueue';
      import{DocumentViewer}from'./src/app/components/DocumentViewer';
      function Preview({path,label}) { return <DocumentViewer file={{source:path,title:label}} onClose={()=>{}}/>; }
      import{OperationsDetailDrawer,InquiryCard,OriginalSalesOrders}from'./src/app/components/SalesOrders';
      import{SessionProvider}from'./src/app/store/session';
      import{SettingsProvider}from'./src/app/store/settings';
      import{OrdersProvider}from'./src/app/store/orders';
      import{NotificationsProvider}from'./src/app/store/notifications';
      import DemoClientDataProvider from'./src/app/components/client/demoData';
      import{useSettings as useWorkspaceSettings}from'./src/app/components/client/workspace';
      import{NewOrderWizardModal,ClientOrderCard}from'./src/app/components/ClientPortal';
      import{QuotationDetailModal}from'./src/app/components/sales/OriginalSalesForms';
      const root=createRoot(document.getElementById('root'));
      const SettingsProbe=()=>{const{settings}=useWorkspaceSettings();return <pre id="methods">{JSON.stringify(settings.paymentMethods)}</pre>};
      window.mount=(kind,props={})=>{
        if(kind==='settings'){root.render(<SettingsProvider mode="demo"><OrdersProvider mode="demo"><NotificationsProvider mode="demo"><DemoClientDataProvider><SettingsProbe/></DemoClientDataProvider></NotificationsProvider></OrdersProvider></SettingsProvider>);return;}
        if(kind==='history'){root.render(<SessionProvider mode="demo" role="sales" name="Synthetic"><SettingsProvider mode="demo"><OrdersProvider mode="demo"><NotificationsProvider mode="demo"><OriginalSalesOrders targetInquiryId="19" demo={{orders:{inquiries:[props.inquiry],archivedInquiries:[],completedJOs:[],isNewClient:()=>false},materials:{},stockRequests:[],pushNotif:()=>{}}}/></NotificationsProvider></OrdersProvider></SettingsProvider></SessionProvider>);return;}
        const views={stages:RealOwnerStagePerformance,queue:RealPaymentProofQueue,preview:Preview,operations:OperationsDetailDrawer,wizard:NewOrderWizardModal,clientCard:ClientOrderCard,cost:QuotationDetailModal,salesCard:InquiryCard};
        const Component=views[kind];root.render(<Component {...props}/>);
      };
    ` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.env.DEV': 'false' }, loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
    plugins: [{ name: 'offline-gatea-fixture', setup(b) {
      b.onLoad({ filter: /[\\/]SalesOrders\.tsx$/ }, async a => ({ contents: (await readFile(a.path, 'utf8')) + '\nexport { OperationsDetailDrawer, InquiryCard };', loader: 'tsx', resolveDir: a.path.replace(/[\\/][^\\/]+$/, '') }));
      b.onLoad({ filter: /[\\/]ClientPortal\.tsx$/ }, async a => ({ contents: (await readFile(a.path, 'utf8')) + '\nexport { NewOrderWizardModal, ClientOrderCard };', loader: 'tsx', resolveDir: a.path.replace(/[\\/][^\\/]+$/, '') }));
      b.onLoad({ filter: /[\\/]OriginalSalesForms\.tsx$/ }, async a => ({ contents: (await readFile(a.path, 'utf8')) + '\nexport { QuotationDetailModal };', loader: 'tsx', resolveDir: a.path.replace(/[\\/][^\\/]+$/, '') }));
      b.onResolve({ filter: /\?url$/ }, a => ({ path: a.path, namespace: 'url' }));
      b.onLoad({ filter: /.*/, namespace: 'url' }, () => ({ contents: "export default '/unused-worker.mjs';", loader: 'js' }));
      b.onResolve({ filter: /^\.\/client\/workspace$/ }, a => ({ path: a.path, namespace: 'client' }));
      b.onLoad({ filter: /.*/, namespace: 'client' }, () => ({ contents: `
        export const useClientData=()=>({realMode:false});
        export const useOrders=()=>({real:{},demo:{},byClient:()=>[],updateInquiry:()=>{}});
        export const useNotifications=()=>({push:()=>{}});
        export const useSettings=()=>({settings:{paymentMethods:[],bankDetails:{}}});
        export const useProductSketchLoader=()=>async()=>({fileName:'saved-sketch.png',dataUrl:'data:image/png;base64,aGVsbG8='});
        export const NotificationBell=()=>null,NotificationsCenter=()=>null,InvoicePreviewModal=()=>null;
      `, loader: 'js' }));
    } }],
  })).outputFiles[0].text;
  browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());

async function fixture(t) {
  const page = await browser.newPage();t.after(() => page.close());page.setDefaultTimeout(5000);
  const errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route=>{
    const request=route.request(),path=new URL(request.url()).pathname;calls.push({path,method:request.method()});
    if(path==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
    if(path==='/api/owner/analytics/production/stage-performance')return route.fulfill({json:{success:true,data:{
      month:'2026-12',generatedAt:'2026-12-06T00:00:00Z',jobOrdersCovered:1,completedStages:1,measuredStages:1,unavailableStages:0,unassignedCompletionDates:0,totalHoldMs:0,longestAverageStages:[],
      stages:Array.from({length:9},(_,i)=>({stageTypeId:String(i+1),stageName:'Stage '+(i+1),stageOrder:i,completedStages:i===0?1:0,measuredStages:i===0?1:0,unavailableStages:0,averageNetMs:i===0?1000:null,
        records:i===0?[{stageId:'31',jobOrderId:'9007199254740993',reference:'JO-TEST',startedAt:'2026-12-01T00:00:00Z',completedAt:'2026-12-01T00:00:01Z',eligible:true,elapsedMs:1000,holdMs:0,netMs:1000,reason:null}]:[]}))
    }}});
    if(path==='/api/documents/accounting/payment-proof-queue')return route.fulfill({json:{success:true,data:[{id:'9007199254740993',orderId:'9007199254740994',invoiceId:'9007199254740995',submittedAmount:'20.00',verificationStatus:'verified',rejectionReason:null,submittedAt:'2026-12-01T00:00:00Z',requiredDownpayment:'20.00',fileId:null}]}});
    return route.abort();
  });
  await page.goto('http://gatea.invalid/');await page.addScriptTag({content:bundle});return {page,errors,calls};
}
const inquiry={id:'19',code:'INQ-TEST',clientName:'Synthetic client',contactPerson:'Synthetic contact',paymentTerms:'15-Day Terms',stage:'quotation',submittedDate:'2026-12-01',products:[{id:'1',type:'AIRFLT',qty:2}],quotation:{sentDate:'2026-12-01',leadTimeDays:10,lines:[{productId:'1',materialCost:25,labor:0,markupPct:0}]}};

test('nonempty Owner stage records open and close without losing the report or issuing writes',async t=>{
  const h=await fixture(t);await h.page.evaluate(()=>window.mount('stages',{month:'2026-12'}));
  await h.page.getByRole('button').filter({hasText:'Stage 1'}).first().click().catch(async error=>{console.log('STAGE FIXTURE',await h.page.locator('body').innerText(),h.errors,h.calls);throw error;});
  await h.page.getByRole('heading',{name:'Stage 1 - Stage Records'}).waitFor();
  await h.page.getByRole('button',{name:'Close stage records',exact:true}).click();
  assert.equal(await h.page.getByRole('heading',{name:'Stage 1 - Stage Records'}).count(),0);
  assert.equal(await h.page.getByText('JO-TEST',{exact:true}).count(),0);
  assert.deepEqual(h.errors,[]);assert.ok(h.calls.every(c=>c.method==='GET'));
});
test('Operations original detail renders without accessing Sales history state',async t=>{
  const h=await fixture(t);await h.page.evaluate(inquiry=>window.mount('operations',{inquiry,completedJOs:[],onClose:()=>{}}),inquiry);
  await h.page.getByText('INQ-TEST',{exact:false}).first().waitFor();assert.deepEqual(h.errors,[]);
});
test('existing cost detail calculates its stored lines without an undeclared live flag',async t=>{
  const h=await fixture(t);await h.page.evaluate(inquiry=>window.mount('cost',{inquiry,onClose:()=>{}}),inquiry);
  await h.page.getByText('Internal Cost Breakdown',{exact:false}).waitFor();
  assert.ok((await h.page.locator('body').innerText()).includes('50'));assert.deepEqual(h.errors,[]);
});
test('reorder wizard restores a stored sketch with the native File constructor and exact bytes',async t=>{
  const h=await fixture(t);await h.page.evaluate(inquiry=>{
    const NativeFile=window.File;window.File=class extends NativeFile{constructor(...args){super(...args);window.restoredFile=this;}};
    window.mount('wizard',{clientName:inquiry.clientName,reorderSource:inquiry,onClose:()=>{},onSubmitted:()=>{}});
  },inquiry);
  await h.page.waitForFunction(()=>window.restoredFile?.name==='saved-sketch.png');
  assert.deepEqual(await h.page.evaluate(async()=>({name:window.restoredFile.name,type:window.restoredFile.type,body:await window.restoredFile.text()})),{name:'saved-sketch.png',type:'image/png',body:'hello'});
  assert.deepEqual(h.errors,[]);
});
test('Client invoice payment action passes no DOM event as an invoice identifier',async t=>{
  const h=await fixture(t);await h.page.evaluate(inquiry=>window.mount('clientCard',{autoExpand:true,inquiry:{...inquiry,invoiceNo:'INV-TEST',invoiceSentAt:'2026-12-01',quotedTotal:100,stage:'po'},onUploadPO:()=>{},onCancel:async()=>{},onPayInvoice:(...args)=>window.paymentArguments=args}),inquiry);
  await h.page.getByRole('button',{name:/VIEW IN ACCOUNTING|MAKE PAYMENT/}).first().click();
  assert.deepEqual(await h.page.evaluate(()=>window.paymentArguments),[]);assert.deepEqual(h.errors,[]);
});
test('payment queue uses returned decimal-string identities and withholds a missing file link',async t=>{
  const h=await fixture(t);await h.page.evaluate(()=>window.mount('queue'));
  await h.page.getByText('9007199254740995',{exact:true}).waitFor();
  assert.equal(await h.page.getByText('9007199254740994',{exact:true}).count(),1);
  assert.equal(await h.page.getByRole('button',{name:'View payment proof'}).count(),0);
  await h.page.getByText('Receipt file unavailable.',{exact:true}).waitFor();assert.deepEqual(h.errors,[]);
});
test('an unavailable document path shows an error without requesting the current page',async t=>{
  const h=await fixture(t);const before=h.calls.length;await h.page.evaluate(()=>window.mount('preview',{path:'',label:'Unavailable upload'}));
  await h.page.getByRole('alert').filter({hasText:'This document is unavailable.'}).waitFor();assert.equal(h.calls.length,before);assert.deepEqual(h.errors,[]);
});
test('collapsed Sales card uses native inert behavior to protect hidden actions',async t=>{
  const h=await fixture(t);await h.page.evaluate(inquiry=>window.mount('salesCard',{inquiry,collapsible:true,expanded:false,isNew:false,isReadyForJobOrder:false,onToggle:()=>{},onReview:()=>{},onViewQuote:()=>{},onViewHistoricalQuote:()=>{},onViewPO:()=>{},onApprovePO:()=>{},onRejectPO:()=>{},onGenerateJO:()=>{},onGenerateInvoice:()=>{},onViewInvoice:()=>{},onReject:()=>{},onAcceptCancel:()=>{},onDeclineCancel:()=>{}}),inquiry);
  await h.page.locator('[inert]').waitFor({state:'attached'});assert.equal(await h.page.locator('[inert]').evaluate(e=>e.inert),true);assert.deepEqual(h.errors,[]);
});
test('Sales previous-quotation action opens and dismisses its own exact historical document',async t=>{
  const h=await fixture(t);await h.page.evaluate(inquiry=>{
    const doc={quotationNo:'QT-OLD',date:'2026-12-01',validUntil:'2026-12-31',lineItems:[{no:1,qty:2,unit:'pcs',description:'Historical product',unitPrice:25}],total:50,note:'',noteHighlighted:false,termsOfPayment:'15-Day Terms',timeOfDelivery:'10 working days',placeOfDelivery:'Recorded address',preparedBy:'Synthetic'};
    window.mount('history',{inquiry:{...inquiry,quotationDoc:{...doc,quotationNo:'QT-NEW'},quotationHistory:[doc]}});
  },inquiry);
  await h.page.getByRole('button',{name:'Quotation Revision & Document History'}).click().catch(async error=>{console.log('HISTORY FIXTURE',await h.page.locator('body').innerText(),h.errors);throw error;});
  await h.page.getByRole('button',{name:/View QT-OLD.*Version 1/}).click();
  await h.page.getByRole('button',{name:'Print'}).waitFor();
  await h.page.locator('.quotation-preview-print-root').getByText('Historical product',{exact:true}).waitFor();
  assert.ok(!(await h.page.locator('.quotation-preview-print-root').innerText()).includes('QT-NEW'));
  await h.page.locator('.quotation-preview-print-root').getByRole('button',{name:'Close',exact:true}).click();
  await h.page.locator('.quotation-preview-print-root').waitFor({state:'detached'});
  assert.equal(await h.page.getByRole('button',{name:'Print',exact:true}).count(),0);
  assert.deepEqual(h.errors,[]);
});
test('existing Demo Client workspace exposes actual payment-method settings',async t=>{
  const h=await fixture(t);await h.page.evaluate(()=>window.mount('settings'));
  await h.page.waitForFunction(()=>document.getElementById('methods')?.textContent?.startsWith('['));
  assert.ok((await h.page.locator('#methods').innerText()).includes('label'));assert.deepEqual(h.errors,[]);
});
