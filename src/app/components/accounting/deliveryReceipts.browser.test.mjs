import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {installAccountingClock} from './revalidationClock.mjs';
let browser,bundle,base='http://gitc-delivery.test';
before(async()=>{
  bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{DeliveryReceipts}from'./src/app/components/DeliveryReceipts.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<DeliveryReceipts targetDeliveryId={new URLSearchParams(location.search).get('target')??undefined}/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},define:{'import.meta.env.DEV':'true'},plugins:[{name:'isolated-contexts',setup(b){
    b.onResolve({filter:/\/store\/(session|orders)$/},a=>({path:a.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:process.cwd(),loader:'js',contents:a.path.endsWith('/session')?`import{useState,useEffect}from'react';export function useSession(){const[userId,setUserId]=useState('9');useEffect(()=>{const f=()=>setUserId('10');window.addEventListener('test-session',f);return()=>window.removeEventListener('test-session',f);},[]);return {mode:location.search==='?demo'?'demo':'real',role:'accounting',userId};}`:`export const useOrders=()=>({inquiriesByStage:()=>[{id:'demo',code:'DEMO-JO',clientName:'Demo Client',stage:'ready_for_dispatch',products:[{type:'Demo filter',qty:2}],waybillPrintedAt:'2026-12-01'}],generateDeliveryReceipt:()=> 'DEMO-DR',sendDeliveryReceiptToLogistics:()=>true});export const hasValidSignedDeliveryReceipt=()=>false;export const paymentState=()=>({state:'UNPAID',remainingInvoiceBalance:0});`}));
    b.onResolve({filter:/\/NotificationBell$/},()=>({path:'bell',namespace:'bell'}));b.onLoad({filter:/.*/,namespace:'bell'},()=>({contents:'export const NotificationBell=()=>null;'}));
  }}]});
  browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();});
const row=n=>({id:String(n),orderId:'1',jobOrderId:'1',orderReference:'INQ-'+n,jobOrderReference:'JO-'+n,purchaseOrderReference:'PO-'+n,companyName:'Client '+n,deliveryMethodLabel:'AP Cargo',status:n%2?'delivered':'picked_up',dispatchedAt:'2026-12-01',waybills:[{id:String(n),reference:'WB-'+n,printedAt:'2026-12-01'}],deliveryReceipts:n%3?[{id:String(n),reference:'DR-'+n,generatedAt:'2026-12-02'}]:[],receiptDocumentId:'1001',signedReceiptDocumentId:n%3?'2001':null,signedReceiptReceivedAt:n%3?'2026-12-03':null,waybillItems:[{name:n===125?'Beyond first hundred':'Filter '+n,quantity:'2',unitPrice:'10.00',lineAmount:'20.00'}]});
const summary={ready:44,generated:88,signed:88,fulfilled:88};
const send=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data}:{success:false,message:'Delivery unavailable'})});
async function open(t,{custom,demo=false,controlled=false,target}={}){
  const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(6000);page.on('pageerror',error=>console.error('DR fixture page error:',error.message));t.after(()=>page.close());const calls=[],records=Array.from({length:132},(_,i)=>row(i+1));
  if(controlled)await installAccountingClock(page);
  await page.route('**/*',route=>new URL(route.request().url()).pathname==='/bundle.js'?route.fulfill({contentType:'application/javascript',body:bundle.outputFiles[0].text}):route.fulfill({contentType:'text/html',body:'<div id="root"></div><script src="/bundle.js"></script>'}));
  await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url());if(url.pathname==='/api/accounting/dashboard')return send(route,{period:{today:'2026-12-06',monthStart:'2026-12-01',monthEndExclusive:'2027-01-01',timeZone:'Asia/Manila'},totalInvoices:0,totalBilled:'0.00',pendingCollection:'0.00',paidAndClosed:'0.00',pendingInvoiceCount:0,fulfillmentCompletedCount:77,totalReceivables:'0.00',collectedThisMonth:'0.00',overdueAmount:'0.00',partialPaymentsCount:0,overdueCount:0,collectedPaymentCount:0,upcomingDueDates:[],partialPayments:[]});const call={path:url.pathname,query:Object.fromEntries(url.searchParams),method:req.method()};calls.push(call);
    if(custom&&await custom(route,{records,calls,call}))return;
    if(call.path.endsWith('/delivery-receipts')){
      const q=call.query;assert.equal(q.view,'page');assert.equal(q.pageSize,'6');let items=records.filter(r=>q.filter==='ready'?!r.deliveryReceipts.length:q.filter==='generated'?r.deliveryReceipts.length:q.filter==='signed'?r.signedReceiptDocumentId:true);
      if(q.deliveryId)items=items.filter(r=>r.id===q.deliveryId);
      if(q.q)items=items.filter(r=>JSON.stringify(r).toLowerCase().includes(q.q.toLowerCase()));if(q.sort==='oldest')items=[...items].reverse();const total=items.length,pageNumber=Math.min(Number(q.page),Math.max(1,Math.ceil(total/6)));return send(route,{items:items.slice((pageNumber-1)*6,pageNumber*6),total,page:pageNumber,pageSize:6,summary});
    }
    const match=/delivery-receipts\/(\d+)$/.exec(call.path);if(match)return send(route,records.find(r=>r.id===match[1]));
    if(call.path.endsWith('/generate-receipt')){const id=call.path.split('/').at(-2),r=records.find(r=>r.id===id);r.deliveryReceipts=[{id,reference:'DR-'+id,generatedAt:'2026-12-02'}];return send(route,{id});}
    if(call.path.endsWith('/handoff-receipt')){const id=call.path.split('/').at(-2);records.find(r=>r.id===id).deliveryReceiptSentToLogisticsAt='2026-12-04';return send(route,{id});}
    if(call.path.includes('/files/'))return route.fulfill({contentType:'application/pdf',body:Buffer.from('%PDF-1.4\n%%EOF')});
    return send(route,null,404);
  });await page.goto(base+(demo?'?demo':target?'?target='+target:''));return {page,calls,records};
}
const cards=p=>p.locator('article');
const ready=p=>p.getByText('Showing 1–6 of 132 records.').waitFor();
test('six cards, full totals/range/ellipsis and global KPIs across pages; no eager detail requests or Refresh strip',async t=>{
  const {page,calls}=await open(t);await ready(page);assert.equal(await cards(page).count(),6);assert.equal(calls.length,1);assert.equal(await page.getByRole('button',{name:'REFRESH',exact:true}).count(),0);assert.equal(await page.getByText('Live Accounting Delivery Receipts',{exact:true}).count(),0);
  const metrics=page.getByRole('region',{name:'Delivery Receipt summaries'}),before=await metrics.textContent();await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 7–12 of 132 records.').waitFor();assert.equal(await metrics.textContent(),before);assert.equal(await cards(page).count(),6);assert.equal(await page.getByText('…',{exact:true}).count(),1);assert.equal(calls.length,2);
});
test('search beyond 100 is debounced, resets page and retains global KPIs; filters/sort apply on server',async t=>{
  const {page,calls}=await open(t);await ready(page);await page.getByRole('button',{name:'Page 22'}).click();await page.getByText('Showing 127–132 of 132 records.').waitFor();await page.getByRole('textbox',{name:'Search DR, JO, PO, or client'}).fill('Beyond first hundred');await page.getByText('Showing 1–1 of 1 records.').waitFor();assert.match(await cards(page).textContent(),/Client 125/);assert.equal(calls.at(-1).query.page,'1');
  await page.getByRole('textbox').fill('');await ready(page);await page.getByRole('button',{name:'READY FOR DR',exact:true}).click();await page.getByText('Showing 1–6 of 44 records.').waitFor();await page.getByRole('combobox').selectOption('oldest');await page.waitForFunction(()=>document.querySelector('article')?.textContent.includes('Client 132'));assert.equal(calls.at(-1).query.sort,'oldest');assert.equal(calls.at(-1).query.page,'1');
  await page.getByRole('button',{name:'GENERATED',exact:true}).click();await page.getByText('Showing 1–6 of 88 records.').waitFor();await page.getByRole('button',{name:'SIGNED DR RECEIVED',exact:true}).click();await page.waitForTimeout(350);assert.equal(calls.at(-1).query.filter,'signed');assert.match(await page.getByRole('region',{name:'Delivery Receipt summaries'}).textContent(),/88/);
});
test('details load only on expansion; PO/items and signed document use existing authorized preview',async t=>{
  const {page,calls}=await open(t,{custom:async(route,{records,call})=>{
    if(call.method!=='GET' || !call.path.endsWith('/delivery-receipts/1'))return false;
    await send(route,{...records[0],placeOfDelivery:'Recorded quotation destination',clientAddress:'Updated company address'});
    return true;
  }});await ready(page);await cards(page).first().getByRole('button').first().click();await page.getByText('PO-1',{exact:true}).waitFor();assert.equal(calls.filter(c=>c.path.endsWith('/delivery-receipts/1')).length,1);assert.match(await cards(page).first().textContent(),/2 pcs/);assert.match(await cards(page).first().textContent(),/FULFILLMENT COMPLETED/);
  const signedTrigger=page.getByRole('button',{name:'VIEW SIGNED DR'});
  await signedTrigger.click();
  const signedViewer=page.getByRole('dialog',{name:'Signed Delivery Receipt',exact:true});
  await signedViewer.getByRole('link',{name:'Download',exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/api/phase2/documents/deliveries/1/files/2001'&&c.method==='GET').length,1);
  await signedViewer.getByRole('button',{name:'Close preview'}).click();
  assert.equal(await signedTrigger.evaluate(button=>document.activeElement===button),true);
  await page.getByRole('button',{name:'VIEW / PRINT',exact:true}).click();
  const officialPreview=page.getByRole('dialog',{name:'Delivery Receipt preview',exact:true});
  await officialPreview.waitFor();
  assert.match(await officialPreview.textContent(),/DR-1/);
  await officialPreview.getByText('Delivery Address',{exact:true}).waitFor();
  await officialPreview.getByText('Recorded quotation destination',{exact:true}).waitFor();
  assert.equal(await officialPreview.getByText('Updated company address',{exact:true}).count(),0);
});
test('generation and handoff refresh page, details and global counts with existing confirmation actions',async t=>{
  const {page,calls}=await open(t);await ready(page);await cards(page).nth(2).getByRole('button').first().click();await page.getByRole('button',{name:'GENERATE DELIVERY RECEIPT',exact:true}).click();const dialog=page.getByRole('alertdialog');await dialog.getByRole('button',{name:'GENERATE DELIVERY RECEIPT',exact:true}).click();await page.getByText('DR-3',{exact:true}).waitFor();assert.equal(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/generate-receipt')).length,1);assert.ok(calls.filter(c=>c.path.endsWith('/delivery-receipts/3')).length>=2);
  await page.getByRole('button',{name:'SEND TO LOGISTICS',exact:true}).click();await page.getByRole('alertdialog').getByRole('button',{name:'SEND TO LOGISTICS',exact:true}).click();await page.getByText('SENT TO LOGISTICS',{exact:true}).waitFor();assert.equal(calls.filter(c=>c.method==='POST'&&c.path.endsWith('/handoff-receipt')).length,1);assert.ok(calls.filter(c=>c.path.endsWith('/delivery-receipts')).length>=3);
});
test('focus/visibility events coalesce concurrent requests, retain snapshot and clamp shrinking totals',async t=>{
  let shrink=false;const {page,calls}=await open(t,{custom:async(route,{records,call})=>{if(shrink&&call.path.endsWith('/delivery-receipts')){await new Promise(r=>setTimeout(r,250));await send(route,{items:records.slice(120,126),total:126,page:21,pageSize:6,summary});return true;}return false;}});await ready(page);await page.getByRole('button',{name:'Page 22'}).click();await page.getByText('Showing 127–132 of 132 records.').waitFor();const before=calls.length;shrink=true;await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));});assert.equal(await cards(page).count(),6);await page.getByText('Showing 121–126 of 126 records.').waitFor();assert.equal(calls.length,before+1);assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});
test('superseded search responses and old-session responses cannot replace newer results',async t=>{
  const {page}=await open(t,{custom:async(route,{records,call})=>{if(call.query.q==='Client 131'){await new Promise(r=>setTimeout(r,800));try{await send(route,{items:[records[130]],total:1,page:1,pageSize:6,summary});}catch{}return true;}return false;}});await ready(page);await page.getByRole('textbox').fill('Client 131');await page.waitForTimeout(400);await page.getByRole('textbox').fill('Client 132');await page.getByText('Showing 1–1 of 1 records.').waitFor();await page.waitForTimeout(850);assert.match(await cards(page).textContent(),/Client 132/);assert.doesNotMatch(await cards(page).textContent(),/Client 131/);await page.evaluate(()=>window.dispatchEvent(new Event('test-session')));await ready(page);assert.equal(await page.getByRole('textbox').inputValue(),'');
});
test('initial and background errors show Retry, retain successful snapshot, and distinguish empty records',async t=>{
  let fail=true;const {page}=await open(t,{custom:async(route,{call})=>{if(fail&&call.path.endsWith('/delivery-receipts')){await send(route,null,503);return true;}return false;}});await page.getByRole('alert').filter({hasText:'Delivery unavailable'}).waitFor();assert.match(await page.getByRole('region',{name:'Delivery Receipt summaries'}).textContent(),/-/);fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await ready(page);fail=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByRole('button',{name:'Retry',exact:true}).waitFor();assert.equal(await cards(page).count(),6);assert.match(await page.getByRole('region',{name:'Delivery Receipt summaries'}).textContent(),/88/);fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByRole('textbox').fill('No matches');await page.getByText('Showing 0–0 of 0 records.').waitFor();assert.equal(await cards(page).count(),0);
});
test('Demo retains local delivery cards and has no Real request or server pagination',async t=>{
  const {page,calls}=await open(t,{demo:true});await page.getByText('DEMO-JO',{exact:true}).waitFor();assert.equal(calls.length,0);assert.equal(await page.getByRole('navigation').count(),0);await cards(page).first().getByRole('button').first().click();await page.getByRole('button',{name:'GENERATE DELIVERY RECEIPT',exact:true}).waitFor();
});

test('visible DR maintenance refreshes the current page, reuses fresh expanded details and skips hidden polling',async t=>{
  const {page,calls}=await open(t,{controlled:true});await ready(page);await cards(page).first().getByRole('button').first().click();await page.getByText('PO-1',{exact:true}).waitFor();
  const details=()=>calls.filter(c=>c.path.endsWith('/delivery-receipts/1')).length,lists=()=>calls.filter(c=>c.path.endsWith('/delivery-receipts')).length;
  assert.equal(details(),1);assert.equal(lists(),1);
  await page.evaluate(()=>{window.accountingAdvance(16_000);window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(130);assert.equal(lists(),2);assert.equal(details(),1);await page.getByText('PO-1',{exact:true}).waitFor();
  await page.evaluate(()=>{window.accountingHidden=true;window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(lists(),2);assert.equal(details(),1);
  await page.evaluate(()=>{window.accountingHidden=false;document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(150);assert.equal(lists(),3);assert.equal(details(),2);
  assert.equal(await cards(page).first().getByRole('button').first().getAttribute('aria-expanded'),'true');assert.match(await cards(page).first().textContent(),/FULFILLMENT COMPLETED/);assert.match(await page.getByRole('region',{name:'Delivery Receipt summaries'}).textContent(),/88/);
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(150);assert.equal(lists(),4);assert.equal(details(),3);
});

test('DR confirmation pauses background replacement without losing its dialog and resumes after cancel',async t=>{
  const {page,calls}=await open(t,{controlled:true});await ready(page);await cards(page).nth(2).getByRole('button').first().click();await page.getByRole('button',{name:'GENERATE DELIVERY RECEIPT',exact:true}).click();const dialog=page.getByRole('alertdialog');await dialog.waitFor();const before=calls.length;
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(120);assert.equal(calls.length,before);assert.equal(await dialog.count(),1);assert.equal(calls.filter(c=>c.method==='POST').length,0);
  await dialog.getByRole('button',{name:'CANCEL',exact:true}).click();await page.waitForTimeout(150);assert.equal(calls.filter(c=>c.path.endsWith('/delivery-receipts')).length,2);assert.equal(calls.filter(c=>c.method==='POST').length,0);
});

test('failed periodic detail refresh retains expanded snapshot, blocks stale actions and offers scoped detail Retry',async t=>{
  let fail=false;const {page,calls}=await open(t,{controlled:true,custom:async(route,{call})=>{if(fail&&call.path.endsWith('/delivery-receipts/1')){await send(route,null,503);return true;}return false;}});
  await ready(page);await cards(page).first().getByRole('button').first().click();await page.getByText('PO-1',{exact:true}).waitFor();fail=true;
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.getByRole('button',{name:'Retry details',exact:true}).waitFor();await page.getByText('PO-1',{exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'SEND TO LOGISTICS',exact:true}).isDisabled(),true);assert.equal(await cards(page).count(),6);assert.match(await page.getByRole('region',{name:'Delivery Receipt summaries'}).textContent(),/88/);
  const before=calls.length;fail=false;await page.getByRole('button',{name:'Retry details',exact:true}).click();await page.getByRole('button',{name:'Retry details',exact:true}).waitFor({state:'hidden'});await page.getByText('Loading delivery details...', {exact:true}).waitFor({state:'hidden'});assert.equal(calls.length,before+1);assert.equal(await page.getByRole('button',{name:'SEND TO LOGISTICS',exact:true}).isDisabled(),false);
});

test('incoming notification opens an exact delivery beyond page one and retains global fulfilled-JO count',async t=>{
  const {page,calls}=await open(t,{target:'126'});
  await page.getByText('Showing 1\u20131 of 1 records.').waitFor();
  assert.equal(await cards(page).count(),1);assert.match(await cards(page).textContent(),/Client 126/);
  assert.ok(calls.some(c=>c.query.deliveryId==='126'));
  assert.match(await page.getByRole('region',{name:'Delivery Receipt summaries'}).textContent(),/77/);
  await page.getByRole('button',{name:'Show all Delivery Receipts',exact:true}).click();await ready(page);assert.equal(await cards(page).count(),6);
});
