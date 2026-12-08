import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {chromium} from 'playwright';import path from 'node:path';
let browser,bundle;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import React from'react';import{createRoot}from'react-dom/client';import{SessionProvider}from'./src/app/store/session';import{enableRealRequests}from'./src/app/api/client';import{LiveSalesModal}from'./src/app/components/sales/LiveSalesActions';
  import {SalesOrders} from './src/app/components/SalesOrders';
  import {NotificationsProvider} from './src/app/store/notifications';
  import {OrdersProvider} from './src/app/store/orders';
  import {SettingsProvider} from './src/app/store/settings';
  enableRealRequests(true);const root=createRoot(document.getElementById('root'));
  window.mount=(id='19',userId='2')=>root.render(<SessionProvider mode="real" role="sales" userId={userId} name="Synthetic"><LiveSalesModal inquiry={{id,code:'INQ-'+id,salesRecord:{id},products:[]}} action="history" onClose={()=>root.render(null)} onSaved={()=>{}} renderJO={()=>null}/></SessionProvider>);
  window.mountBoard=()=>root.render(<SessionProvider mode="real" role="sales" userId="2" name="Synthetic">
    <SettingsProvider mode="real"><OrdersProvider mode="real"><NotificationsProvider mode="real">
      <SalesOrders/>
    </NotificationsProvider></OrdersProvider></SettingsProvider>
  </SessionProvider>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'offline-assets',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));b.onResolve({filter:/^figma:asset\//},a=>({path:path.resolve('src/assets',a.path.replace('figma:asset/',''))}));}}]})).outputFiles[0].text;
 browser=await chromium.launch({headless:true});
});after(async()=>browser?.close());
const quote=(id,revision,latest)=>({id,reference:'QT-stored-'+id,displayReference:'QT-019',revisionDisplayReference:`QT-019-R0${revision}`,revisionNumber:revision,isLatestRevision:latest,status:latest?'accepted':'sent',issuedOn:'2026-12-01',validUntil:'2026-12-31',totalAmount:'100.00',subtotal:'100.00',downpaymentPercent:latest?'20.00':'50.00',downpaymentAmount:latest?'20.00':'50.00',lines:[],addons:[],discounts:[],costing:[],files:[]});
const order=(id,updated=false)=>({id,reference:'INQ-'+id,clientId:'1',companyName:updated?'Updated synthetic client':'Synthetic client '+id,contactPerson:'Synthetic',status:'quotation',stageCode:'quotation',stageLabel:'Quotation',items:[],quotations:[quote('19',1,false),quote('20',2,true)],purchaseOrder:null,jobOrders:[],deliveries:[],invoices:[],payments:[],requests:[],revisionRequests:[],cancellationHistory:[]});
async function fixture(t){const page=await browser.newPage();t.after(()=>page.close());const state={mode:'normal',updated:false,held:[],requests:[],errors:[]};
 page.on('pageerror',e=>state.errors.push(e.message));await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());state.requests.push({path:u.pathname,method:req.method()});
  if(u.hostname!=='history.fixture')return route.abort();if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  if(req.method()!=='GET')return route.abort();const match=u.pathname.match(/^\/api\/sales\/orders\/(19|20)(\/(delivery|stock-availability))?$/);if(!match)return route.abort();
  const [,id,,section]=match;let data=section==='delivery'?{orderId:id,shipments:[],waybills:[],deliveryReceipts:[]}:section==='stock-availability'?{orderId:id,materials:[],finishedGoods:[],complete:false}:order(id,state.updated);
  if(!section&&id==='19'&&state.mode==='hold'){await new Promise(resolve=>state.held.push(resolve));data=order(id,state.updated);}
  const failure=!section&&state.mode==='fail';try{await route.fulfill({status:failure?503:200,contentType:'application/json',body:JSON.stringify(failure?{success:false,code:'SERVICE_UNAVAILABLE',message:'Synthetic unavailable'}:{success:true,data})});}catch{}
 });await page.goto('http://history.fixture/');await page.addScriptTag({content:bundle});await page.evaluate(()=>window.mount());await page.getByRole('heading',{name:'INQ-19',exact:true}).waitFor();
 for(const name of [/^Quotation History/,/^Quotation Versions/])await page.locator('summary').filter({hasText:name}).first().click();await page.locator('summary').filter({hasText:'QT-019-R01'}).first().click();await page.getByRole('button',{name:'Preview QT-019-R01',exact:true}).click();return {page,state,preview:page.locator('.quotation-preview-print-root')};}
async function waitHeld(state){for(let i=0;i<100&&!state.held.length;i++)await new Promise(r=>setTimeout(r,10));assert.ok(state.held.length,'background read started');}
test('Actual Sales history keeps selected revision mounted through a held metadata refresh',async t=>{
 const{page,state,preview}=await fixture(t);state.mode='hold';await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await waitHeld(state);assert.equal(await preview.isVisible(),true);
 state.updated=true;state.mode='normal';state.held.splice(0).forEach(release=>release());await page.getByText('Updated synthetic client',{exact:true}).first().waitFor();assert.equal(await preview.isVisible(),true);assert.match(await preview.innerText(),/QT-019-R01/);assert.doesNotMatch(await preview.innerText(),/QT-019-R02/);await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await preview.count(),0);assert.equal(await page.getByRole('heading',{name:'INQ-19',exact:true}).count(),1);assert.deepEqual(state.errors,[]);assert.ok(state.requests.every(r=>r.method==='GET'));
});
test('Failed background history refresh shows a warning and retains preview and last confirmed data',async t=>{
 const{page,state,preview}=await fixture(t);state.mode='fail';await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await page.getByRole('alert').filter({hasText:'Last confirmed order history'}).waitFor();assert.equal(await preview.isVisible(),true);assert.match(await preview.innerText(),/QT-019-R01/);assert.deepEqual(state.errors,[]);
});
test('Identity/order replacement discards a late old history read and its selected preview',async t=>{
 const{page,state,preview}=await fixture(t);state.mode='hold';await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await waitHeld(state);await page.evaluate(()=>window.mount('20','3'));await page.getByRole('heading',{name:'INQ-20',exact:true}).waitFor();state.mode='normal';state.held.splice(0).forEach(release=>release());await page.waitForTimeout(100);assert.equal(await preview.count(),0);assert.equal(await page.getByRole('heading',{name:'INQ-19',exact:true}).count(),0);assert.deepEqual(state.errors,[]);
});

test('the Sales board shows the document history button once the inquiry moves after sending', async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let status;
  await page.route('**/*', async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname !== 'history.fixture' || request.method() !== 'GET') return route.abort();
    if (url.pathname === '/') return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
    const stageCode = status ? 'quotation' : 'inquiry';
    const row = {id:'19',clientId:'1',reference:'INQ-19',companyName:'Synthetic client 19',contactPerson:'Synthetic',
      stageCode,status:stageCode,latestQuotationStatus:status,submittedAt:'2026-12-01',paymentTermCode:'NET15',revision:status || 'new'};
    if (url.pathname === '/api/sales/orders') {
      return route.fulfill({json:{success:true,data:{items:[row],total:1,page:1,pageSize:100}}});
    }
    if (url.pathname === '/api/sales/orders/19') {
      const quotations = status ? [{...quote('19',1,true),status,isCurrent:true}] : [];
      return route.fulfill({json:{success:true,data:{...order('19'),...row,quotations,items:[{id:'1',quantity:2}]}}});
    }
    return route.abort();
  });
  await page.goto('http://history.fixture/');
  await page.addScriptTag({content:bundle});
  await page.evaluate(() => window.mountBoard());

  const newInquiries = page.getByLabel('NEW INQUIRY records', {exact:true});
  const sentQuotations = page.getByLabel('QUOTATION SENT records', {exact:true});
  const historyButton = 'View Document History';
  await newInquiries.getByRole('button',{name:'REJECT INQUIRY',exact:true}).click().catch(async error => {
    t.diagnostic(JSON.stringify({errors,body:await page.locator('body').innerText()}));
    throw error;
  });
  await newInquiries.getByRole('textbox',{name:'Rejection reason'}).waitFor();
  await newInquiries.getByRole('button',{name:'Cancel',exact:true}).click();
  assert.equal(await newInquiries.getByRole('button',{name:'REVIEW & SEND QUOTATION',exact:true}).isEnabled(),true);
  assert.equal(await newInquiries.getByRole('button',{name:historyButton,exact:true}).count(),0);

  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('enterflow:sales-changed')));
  status = 'draft';
  await refresh();
  await newInquiries.getByText('QUOTATION DRAFT · NOT SENT',{exact:true}).waitFor();
  assert.equal(await newInquiries.getByRole('button',{name:historyButton,exact:true}).count(),0);
  assert.equal(await sentQuotations.getByText('INQ-19',{exact:true}).count(),0);

  status = 'sent';
  await refresh();
  await sentQuotations.getByRole('button',{name:'Expand order details'}).click();
  await sentQuotations.getByRole('button',{name:historyButton,exact:true}).waitFor();
  assert.equal(await newInquiries.getByText('INQ-19',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);
});
