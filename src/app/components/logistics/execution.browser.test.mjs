import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
let server,browser,base;
before(async()=>{
  const bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{Logistics}from'./src/app/components/Logistics.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<Logistics/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'true'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'isolated-workspace',setup(b){
    b.onResolve({filter:/\/store\/(session|orders|notifications)$|\/NotificationBell$|\/operations\/RealOperationsLogistics$|\/logistics\/RealLogisticsActiveJobs$/},a=>({path:a.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path.endsWith('/session')?`export const useSession=()=>({mode:location.search==='?demo'?'demo':'real',role:'logistics',userId:'9'});`:a.path.endsWith('/orders')?`export const PRODUCTION_STAGES=[];export const hasValidSignedDeliveryReceipt=()=>false;export const useOrders=()=>({inquiriesByStage:()=>{window.demoReads=(window.demoReads||0)+1;return []},updateInquiry(){throw Error('Demo mutation')},markDeliveryReceiptSent(){},savePendingSignedDeliveryReceipt(){},submitPendingSignedDeliveryReceipt(){}});`:a.path.endsWith('/notifications')?`export const useNotifications=()=>({push(){throw Error('Demo notification')}});`:a.path.endsWith('/NotificationBell')?`export const NotificationBell=()=>null;`:`export const RealOperationsLogistics=()=>null;export const RealLogisticsActiveJobs=()=>null;`}));
  }}]});
  server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>'+bundle.outputFiles[0].text+'</script>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
  browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();await new Promise(resolve=>server?.close(resolve));});
const row=(n,status='pending')=>({id:String(n),jobOrderId:String(n),orderId:String(n),companyName:'Customer '+n,orderReference:'INQ-'+n,jobOrderReference:'JO-'+n,status,deliveryMethodLabel:'Company Vehicle',trackingLink:null,trackingReference:null,dispatchedAt:null,deliveredAt:null,updatedAt:null,estimatedDeliveryDate:null,expectedPickupDate:null,waybillReference:'WB-'+n,waybillPrintedAt:'2026-12-01T08:00:00Z',deliveryReceiptReference:'DR-'+n,deliveryReceiptGeneratedAt:'2026-12-01T08:00:00Z',deliveryReceiptSentToLogisticsAt:'2026-12-01T09:00:00Z',deliveryReceiptSentToClientAt:'2026-12-01T10:00:00Z',receiptDocumentId:'51',signedReceiptDocumentId:null,itemNames:'Recorded item',totalQuantity:'5',invoiceAmount:'123.45',waybills:[],deliveryReceipts:[]});
const send=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify({success:status===200,...(status===200?{data}:{message:'Shipments unavailable'})})});
async function open(t,{custom,demo=false,clock=false}={}){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(7000);t.after(()=>page.close());
  if(clock)await page.clock.install();
  const calls=[],writes=[];let active=Array.from({length:126},(_,n)=>row(n+1,n===0?'in_transit':'pending')),history=Array.from({length:116},(_,n)=>row(n+201,n%2?'delivered':'picked_up'));
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url());calls.push({path:url.pathname,query:Object.fromEntries(url.searchParams),method:request.method()});
    if(custom&&await custom(route,{calls,active,history}))return;
    if(request.method()==='PATCH'){
      const data=request.postDataJSON(),r=active.find(r=>url.pathname.endsWith('/'+r.id));writes.push(data);if(data.status){r.status=data.status;if(['delivered','picked_up'].includes(data.status)){active=active.filter(x=>x!==r);history.unshift(r);}}if(data.trackingLink!==undefined)r.trackingLink=data.trackingLink;
      await new Promise(resolve=>setTimeout(resolve,80));return send(route,{id:r.id,...data});
    }
    if(url.pathname==='/api/logistics/shipments'){
      const q=url.searchParams;let items=[...(q.get('view')==='history'?history:active)];
      if(q.get('q'))items=items.filter(r=>r.companyName.toLowerCase().includes(q.get('q').toLowerCase()));
      if(q.get('status'))items=items.filter(r=>r.status===q.get('status'));
      const total=items.length,pageNumber=Math.min(Number(q.get('page')),Math.max(1,Math.ceil(total/10)));
      return send(route,{items:items.slice((pageNumber-1)*10,pageNumber*10),total,page:pageNumber,pageSize:10});
    }
    const r=[...active,...history].find(r=>url.pathname==='/api/logistics/shipments/'+r.id);
    return r?send(route,r):send(route,null,404);
  });
  await page.goto(base+(demo?'?demo':''));
  return {page,calls,writes};
}
test('server pages, ellipsis, full totals and separate history page state',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  assert.equal(await page.locator('tbody tr').count(),10);assert.equal(await page.getByText('…',{exact:true}).count(),1);
  await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 11–20 of 126 shipments.').waitFor();
  await page.getByRole('button',{name:'DELIVERED HISTORY',exact:true}).click();await page.getByText('Showing 1–10 of 116 shipments.').waitFor();
  await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 11–20 of 116 shipments.').waitFor();
  await page.getByRole('button',{name:'Back to active deliveries'}).click();await page.getByText('Showing 11–20 of 126 shipments.').waitFor();
  assert.ok(calls.filter(r=>r.path==='/api/logistics/shipments').every(r=>r.query.pageSize==='10'));assert.equal(calls.some(r=>/\/shipments\/\d/.test(r.path)),false);
  assert.equal(await page.evaluate(()=>window.demoReads||0),0);assert.doesNotMatch(await page.locator('body').textContent(),/updates remain unavailable|Refresh shipments|100 returned/);
});
test('debounced dataset search and filters reset pages with no frontend-only pagination',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 11–20 of 126 shipments.').waitFor();
  await page.getByLabel('Search delivery records').fill('Customer 126');await page.getByText('Showing 1–1 of 1 shipments.').waitFor();assert.equal(await page.locator('tbody tr').count(),1);
  await page.getByLabel('Search delivery records').fill('');await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  await page.getByLabel('Shipment status').selectOption('in_transit');await page.getByText('Showing 1–1 of 1 shipments.').waitFor();
  await page.locator('select').first().selectOption('7days');await page.waitForTimeout(100);assert.equal(calls.at(-1).query.dateFilter,'7days');assert.equal(calls.at(-1).query.page,'1');
});
test('focus, visibility and mutation events coalesce automatic revalidation',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();await page.waitForTimeout(350);const before=calls.length;
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('enterflow:logistics-changed'));});
  await page.waitForTimeout(350);assert.equal(calls.length,before+1);
});
test('maintenance refresh runs at 60 seconds and never polls a hidden tab',async t=>{
  const {page,calls}=await open(t,{clock:true});await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  const before=calls.length;
  const next=page.waitForResponse(response=>new URL(response.url()).pathname==='/api/logistics/shipments');
  await page.clock.fastForward(60_500);await next;assert.equal(calls.length,before+1);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  const hiddenCount=calls.length;await page.clock.fastForward(60_500);assert.equal(calls.length,hiddenCount);
});
test('background list failures retain confirmed rows and contextual retry recovers',async t=>{
  let fail=false;
  const {page,calls}=await open(t,{custom:async(route)=>{
    if(new URL(route.request().url()).pathname!=='/api/logistics/shipments')return false;
    if(!fail)return false;
    await send(route,null,503);return true;
  }});
  await page.getByText('Showing 1–10 of 126 shipments.').waitFor();const before=calls.length;fail=true;
  await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:logistics-changed')));
  await page.getByText(/Refresh failed\. Showing the last confirmed shipment snapshot/).waitFor();
  assert.equal(await page.locator('tbody tr').count(),10);assert.equal(await page.getByText('Customer 1',{exact:true}).count(),1);
  fail=false;await page.getByRole('button',{name:'Retry shipments'}).click();
  await page.getByText('Showing 1–10 of 126 shipments.').waitFor();assert.equal(calls.length,before+2);
});
test('hidden-tab focus and mutation events defer reads until visibility returns',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();const before=calls.length;
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('enterflow:logistics-changed'));});
  await page.waitForTimeout(100);assert.equal(calls.length,before);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
  await page.waitForTimeout(100);assert.equal(calls.length,before+1);
});
test('loading, failed request retry, genuine empty result and no out-of-order stale overwrite',async t=>{
  let fail=true;
  const {page}=await open(t,{custom:async(route)=>{if(new URL(route.request().url()).pathname!=='/api/logistics/shipments')return false;if(fail){await new Promise(resolve=>setTimeout(resolve,120));await send(route,null,503);return true;}return false;}});
  await page.getByText('Loading Logistics shipments...').waitFor();await page.getByRole('button',{name:'Retry shipments'}).waitFor();assert.equal(await page.getByText('No delivered records yet.').count(),0);
  fail=false;await page.getByRole('button',{name:'Retry shipments'}).click();await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  await page.getByLabel('Search delivery records').fill('not found');await page.getByText('No deliveries match these filters.').waitFor();assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});
test('physical completion calls authorized API once and revalidates without page reload',async t=>{
  const {page,writes,calls}=await open(t,{custom:async(route,{active})=>{
    if(route.request().method()!=='GET' || new URL(route.request().url()).pathname!=='/api/logistics/shipments/1')return false;
    const detail=active.find(shipment=>shipment.id==='1');
    if(!detail)return false;
    await send(route,{...detail,deliveryAddress:'Recorded quotation destination',clientAddress:'Updated company address'});
    return true;
  }});let loads=0;page.on('load',()=>loads++);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  await page.getByRole('button',{name:'OPEN DELIVERY'}).first().click();
  await page.getByText('Recorded quotation destination',{exact:true}).waitFor();
  assert.equal(await page.getByText('Updated company address',{exact:true}).count(),0);
  await page.getByRole('button',{name:'MARK DELIVERED / PICKED UP'}).first().click();
  await page.getByLabel('Received by').fill('Recorded Recipient');await page.getByLabel('Completion status').selectOption('picked_up');
  await page.getByRole('button',{name:'CONFIRM',exact:true}).evaluate(button=>{button.click();button.click();});await page.getByText('Delivery status updated',{exact:true}).waitFor();await page.waitForTimeout(400);
  assert.deepEqual(writes,[{status:'picked_up',receivedBy:'Recorded Recipient'}]);assert.equal(loads,0);
  assert.equal(calls.filter(call=>call.method==='GET'&&call.path==='/api/logistics/shipments').length,2);
  assert.equal(calls.filter(call=>call.method==='GET'&&/^\/api\/logistics\/shipments\/\d+$/.test(call.path)).length,2);
});
test('background refresh preserves delivery confirmation inputs and does not submit',async t=>{
  const {page,calls,writes}=await open(t);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  await page.getByRole('button',{name:'OPEN DELIVERY'}).first().click();await page.getByRole('button',{name:'MARK DELIVERED / PICKED UP'}).first().click();
  await page.getByLabel('Received by').fill('Recorded Recipient');await page.getByLabel('Completion status').selectOption('picked_up');
  const before=calls.length;
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('enterflow:logistics-changed'));});
  await page.getByRole('dialog',{name:'Confirm delivery status'}).waitFor();
  assert.equal(await page.getByLabel('Received by').inputValue(),'Recorded Recipient');
  assert.equal(await page.getByLabel('Completion status').inputValue(),'picked_up');
  await page.waitForTimeout(100);assert.equal(calls.length,before);assert.deepEqual(writes,[]);
});
test('background refresh preserves selected signed receipt files without submitting',async t=>{
  const {page,calls,writes}=await open(t);await page.getByText('Showing 1–10 of 126 shipments.').waitFor();
  await page.getByRole('button',{name:'OPEN DELIVERY'}).first().click();const upload=page.locator('input[type=file]');
  await upload.setInputFiles({name:'signed.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nfixture')});
  await page.getByText('File prepared. Not yet submitted.').waitFor();const before=calls.length;
  await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:logistics-changed')));
  assert.equal(await page.getByText('signed.pdf',{exact:true}).count(),1);
  await page.waitForTimeout(100);assert.equal(calls.length,before);assert.deepEqual(writes,[]);
});
test('Demo mode stays independent and sends no real requests',async t=>{
  const {page,calls}=await open(t,{demo:true});await page.getByText('No deliveries have been handed over from Warehouse.').waitFor();await page.waitForTimeout(350);assert.equal(calls.length,0);assert.ok(await page.evaluate(()=>window.demoReads)>0);
});

test('stale search requests are cancelled and cannot replace the newer page',async t=>{
  let stale;
  const {page}=await open(t,{custom:async(route)=>{
    const q=new URL(route.request().url()).searchParams.get('q');
    if(q==='Customer 125'){stale=route;await new Promise(resolve=>setTimeout(resolve,900));try{await send(route,{items:[row(125)],total:1,page:1,pageSize:10});}catch{}return true;}return false;
  }});
  await page.getByText('Showing 1–10 of 126 shipments.').waitFor();await page.getByLabel('Search delivery records').fill('Customer 125');await page.waitForTimeout(400);assert.ok(stale);
  await page.getByLabel('Search delivery records').fill('Customer 126');await page.getByText('Showing 1–1 of 1 shipments.').waitFor();await page.waitForTimeout(1000);
  assert.equal(await page.getByText('Customer 126',{exact:true}).count(),1);assert.equal(await page.getByText('Customer 125',{exact:true}).count(),0);
});
test('signed receipt validates content, uploads once, submits once and refreshes stored receipt metadata',async t=>{
  let uploads=0,submissions=0;
  const {page,calls}=await open(t,{custom:async(route,{active})=>{
    const request=route.request(),path=new URL(request.url()).pathname;
    if(request.method()==='POST'&&path==='/api/phase2/documents/deliveries/1'){uploads++;await send(route,{id:'71'});return true;}
    if(request.method()==='POST'&&path.endsWith('/signed-receipt')){submissions++;assert.deepEqual(request.postDataJSON(),{documentId:'71'});Object.assign(active[0],{signedReceiptDocumentId:'71',signedReceiptReceivedAt:'2026-12-05T08:00:00Z'});await send(route,{documentId:'71',receivedAt:'2026-12-05T08:00:00Z'});return true;}return false;
  }});
  await page.getByText('Showing 1–10 of 126 shipments.').waitFor();await page.getByRole('button',{name:'OPEN DELIVERY'}).first().click();const upload=page.locator('input[type=file]');
  await upload.setInputFiles({name:'bad.pdf',mimeType:'application/pdf',buffer:Buffer.from('invalid')});await page.getByText('File content does not match its format.').waitFor();assert.equal(uploads,0);
  await upload.setInputFiles({name:'signed.pdf',mimeType:'application/pdf',buffer:Buffer.from('%PDF-1.4\nfixture')});await page.getByRole('button',{name:'SUBMIT SIGNED DR',exact:true}).click();
  await page.getByRole('button',{name:'CONFIRM SUBMISSION'}).evaluate(button=>{button.click();button.click();});await page.getByText('SIGNED DR RECEIVED',{exact:true}).waitFor();await page.getByRole('button',{name:'VIEW SIGNED DR',exact:true}).waitFor();
  assert.equal(uploads,1);assert.equal(submissions,1);assert.ok(calls.filter(c=>c.path==='/api/logistics/shipments/1').length>=2);
});

test('out-of-range pages adjust after records transfer and date/status/search states remain scoped',async t=>{
  let shortened=false;
  const {page}=await open(t,{custom:async(route)=>{
    const url=new URL(route.request().url());if(shortened&&url.pathname==='/api/logistics/shipments'){
      const items=Array.from({length:116},(_,n)=>row(n+1));const pageNumber=Math.min(Number(url.searchParams.get('page')),12);
      await send(route,{items:items.slice((pageNumber-1)*10,pageNumber*10),total:116,page:pageNumber,pageSize:10});return true;
    }return false;
  }});
  await page.getByText('Showing 1–10 of 126 shipments.').waitFor();await page.getByRole('button',{name:'Page 13',exact:true}).click();await page.getByText('Showing 121–126 of 126 shipments.').waitFor();
  shortened=true;await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:logistics-changed')));await page.getByText('Showing 111–116 of 116 shipments.').waitFor();assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});

test('tracking and receipt sending use existing endpoints and confirm server results before feedback',async t=>{
  let sent=0;
  const {page,writes}=await open(t,{custom:async(route,{active})=>{
    if(!sent)active[0].deliveryReceiptSentToClientAt=null;
    if(new URL(route.request().url()).pathname.endsWith('/send-to-client')){sent++;active[0].deliveryReceiptSentToClientAt='2026-12-05T08:00:00Z';await send(route,{id:'1',sent:true,sentAt:active[0].deliveryReceiptSentToClientAt});return true;}return false;
  }});
  await page.getByText('Showing 1–10 of 126 shipments.').waitFor();await page.getByRole('button',{name:'OPEN DELIVERY'}).first().click();
  await page.getByLabel('Tracking link',{exact:true}).fill('https://example.test/tracking');await page.getByRole('button',{name:'SAVE TRACKING LINK'}).click();await page.getByText('Tracking link saved.').waitFor();
  assert.deepEqual(writes,[{trackingLink:'https://example.test/tracking'}]);
  await page.getByRole('button',{name:'SEND DR & TRACKING TO CLIENT'}).click();await page.getByRole('button',{name:'CONFIRM SEND'}).evaluate(button=>{button.click();button.click();});await page.getByText('DR & TRACKING SENT',{exact:true}).waitFor();assert.equal(sent,1);
});
