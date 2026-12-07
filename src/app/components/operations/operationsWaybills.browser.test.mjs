import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';

let server,browser,base;
before(async()=>{
  const result=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{WaybillMonitoring}from'./src/app/components/WaybillMonitoring.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<WaybillMonitoring/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'true'},
    plugins:[{name:'isolated-context',setup(b){
      b.onResolve({filter:/\/store\/(session|orders)$/},a=>({path:a.path,namespace:'fixture'}));
      b.onResolve({filter:/\/NotificationBell$/},a=>({path:a.path,namespace:'fixture'}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path.endsWith('/session')?`export const useSession=()=>({mode:location.search==='?demo'?'demo':'real',role:'operations',userId:'9'});`:a.path.endsWith('/orders')?`export const useOrders=()=>({inquiriesByStage:()=>[]});export const poNumberForDisplay=x=>x;`:`export const NotificationBell=()=>null;`}));
    }}]});
  const css=await offlineBrowserCss();
  server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(result.outputFiles[0].text);}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css);}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
const item={itemId:'81',name:'Persisted filter',quantity:'3',itemCode:'FG-A',enterFilPN:'PN-A'};
const record={id:'1',jobOrderId:'100',jo:'JO-100',waybillId:'5',waybill:'WB-ABC',client:'Persisted Client',methodId:'1',method:'Vehicle',shipmentStatus:'pending',jobStatus:'ready_for_dispatch',po:'PO-100',contact:'Actual Contact',createdAt:'2026-12-05T00:00:00.000000Z',processedAt:null,processedBy:null,items:[item,{...item,itemId:'82',name:'Second filter',quantity:'2'}]};
const pageData={items:[record],counts:{ready:'32',history:'3'},methods:[{id:'1',name:'Vehicle'},{id:'2',name:'Courier'}],total:'32',page:1,pageSize:25};
const history={...record,processedAt:'2026-12-04T01:02:00.000000Z',processedBy:'Recorded Employee',shipmentStatus:'delivered',jobStatus:'delivered'};
const send=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data}:{success:false,message:'Unavailable'})});
async function open(t,handler,query=''){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});t.after(()=>page.close());
  await page.route('**/api/**',handler??(route=>send(route,pageData)));await page.goto(base+query);return page;
}
const counter=(page,tab)=>page.getByTestId(`${tab}-count`).textContent();
test('Original Ready table, complete counters and shipment quantities render through one list request',async t=>{
  const requests=[];const page=await open(t,route=>{requests.push(route.request());return send(route,pageData);});await page.getByText('WB-ABC',{exact:true}).waitFor();
  assert.deepEqual(await page.locator('th').allTextContents(),['JO No.','Waybill No.','Client','Item','Qty','Delivery Method','Stage']);
  assert.equal(await counter(page,'ready'),'32');assert.equal(await counter(page,'history'),'3');
  assert.equal(await page.getByText('5 pcs',{exact:true}).count(),1);assert.equal(await page.getByText('Persisted filter +1 more',{exact:true}).count(),1);
  assert.equal(requests.length,1);assert.equal(requests[0].method(),'GET');
  assert.doesNotMatch(await page.locator('body').textContent(),/Demo|Real dispatch and waybill records are unavailable/);
});
test('History uses recorded processing dates and employee metadata in the right-side drawer',async t=>{
  const page=await open(t,route=>{const u=new URL(route.request().url());return send(route,u.pathname.endsWith('/1')?history:u.searchParams.get('tab')==='history'?{...pageData,items:[history],total:'3'}:pageData);});
  await page.getByRole('tab',{name:/Waybill History/}).click();await page.waitForResponse(r=>new URL(r.url()).searchParams.get('tab')==='history');
  assert.equal(await page.locator('th').first().textContent(),'Date');await page.getByLabel('View JO-100 details').click();
  const drawer=page.getByRole('dialog',{name:'Waybill details'});await drawer.getByText('Recorded Employee',{exact:true}).waitFor();
  assert.equal(await drawer.getByText('delivered',{exact:true}).count(),2);assert.equal(await drawer.getByText('Second filter',{exact:true}).count(),1);
  await page.keyboard.press('Escape');await drawer.waitFor({state:'detached'});
});
test('Search and delivery/date filters submit server-side parameters and reset pagination',async t=>{
  const requests=[];const page=await open(t,route=>{requests.push(new URL(route.request().url()));return send(route,pageData);});await page.getByText('WB-ABC',{exact:true}).waitFor();
  await page.getByRole('searchbox').fill('FG-A');await page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='FG-A');
  await page.getByRole('button',{name:'Filter dates and delivery method'}).click();await page.getByLabel('Date Range',{exact:true}).selectOption('custom');
  await page.getByLabel('From',{exact:true}).fill('2026-12-01');await page.getByLabel('To',{exact:true}).fill('2026-12-05');await page.getByLabel('Delivery Method',{exact:true}).selectOption('2');
  await page.getByRole('button',{name:'Apply Filters',exact:true}).click();await page.waitForResponse(r=>new URL(r.url()).searchParams.get('method')==='2');
  const params=requests.at(-1).searchParams;assert.equal(params.get('from'),'2026-12-01');assert.equal(params.get('to'),'2026-12-05');assert.equal(params.get('dateFilter'),'custom');assert.equal(params.get('page'),'1');
});
test('Pagination requests the next page while tab counts remain complete',async t=>{
  const page=await open(t,route=>{const n=Number(new URL(route.request().url()).searchParams.get('page')??1);return send(route,{...pageData,page:n,items:[{...record,waybill:n===1?'WB-ABC':'WB-NEXT'}]});});await page.getByText('WB-ABC',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('WB-NEXT',{exact:true}).waitFor();assert.equal(await counter(page,'ready'),'32');
  assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});
test('Loading, failed reads, Retry and genuine empty records remain distinct',async t=>{
  let release;const gate=new Promise(resolve=>{release=resolve;});let calls=0;
  const page=await open(t,async route=>{calls++;if(calls===1){await gate;return send(route,null,503);}return send(route,{...pageData,items:[],counts:{ready:'0',history:'0'},total:'0'});});
  try{await page.getByText('Loading waybill monitoring records...',{exact:true}).waitFor();assert.equal(await counter(page,'ready'),'—');assert.equal(await page.getByRole('button',{name:'Retry',exact:true}).count(),0);}finally{release();}
  await page.getByRole('alert').waitFor();assert.equal(await counter(page,'ready'),'—');await page.getByRole('button',{name:'Retry',exact:true}).click();
  await page.getByText('No dispatch-ready records match your filters.',{exact:true}).waitFor();assert.equal(await counter(page,'ready'),'0');assert.equal(await page.getByRole('button',{name:'Retry',exact:true}).count(),0);assert.equal(calls,2);
});
test('Waybill preview reuses the canonical stored document without operational HTTP actions',async t=>{
  const requests=[];const stored={id:'1',jobOrderId:'100',jobOrderReference:'JO-100',companyName:'Persisted Client',purchaseOrderReference:'PO-100',salesInvoiceReference:'INV-100',deliveryMethodLabel:'Vehicle',clientAddress:'Current company address',deliveryAddress:'Recorded destination',dispatchedAt:null,estimatedDeliveryDate:null,waybillItems:[{name:item.name,quantity:'3'}],waybills:[{id:'5',shipmentId:'1',reference:'WB-ABC',qrIdentifier:'QR-STORED',printedAt:'2026-12-04T00:00:00Z'}]};
  const page=await open(t,route=>{requests.push(route.request());const path=new URL(route.request().url()).pathname;return send(route,path.endsWith('/waybill')?stored:path.endsWith('/1')?record:pageData);});await page.getByText('WB-ABC',{exact:true}).waitFor();await page.getByLabel('View JO-100 details').click();
  const dialog=page.getByRole('dialog');await dialog.getByRole('button',{name:'View waybill',exact:true}).click();await page.locator('#waybill-preview-document').waitFor();
  const preview=await page.locator('#waybill-preview-document').textContent();
  assert.match(preview,/Recorded destination/);assert.doesNotMatch(preview,/Current company address/);
  assert.ok(requests.every(r=>r.method()==='GET'));assert.equal(await dialog.getByRole('button',{name:/confirm|print|pack|cancel|hand.?off/i}).count(),0);
});
test('Operations Waybill drawer does not expose removed JO document actions or request JO files',async t=>{
  const requests=[];
  const page=await open(t,route=>{
    const request=route.request();
    requests.push(request);
    const path=new URL(request.url()).pathname;
    return send(route,path.endsWith('/1')?record:pageData);
  });

  await page.getByText('WB-ABC',{exact:true}).waitFor();
  await page.getByLabel('View JO-100 details').click();

  const drawer=page.getByRole('dialog',{name:'Waybill details'});

  await drawer.getByRole('button',{
    name:'View waybill',
    exact:true
  }).waitFor();

  assert.equal(
    await drawer.getByRole('button',{
      name:/saved JO|view JO|sketch/i
    }).count(),
    0
  );

  assert.ok(requests.every(request=>request.method()==='GET'));

  assert.ok(requests.every(request=>
    !/job-documents|\/files\//.test(
      new URL(request.url()).pathname
    )
  ));
});

test('Returning browser focus refreshes records without polling or a permanent Refresh button',async t=>{
  let calls=0;const page=await open(t,route=>send(route,{...pageData,counts:{...pageData.counts,ready:String(++calls)}}));await page.getByText('WB-ABC',{exact:true}).waitFor();
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+16000;window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));Date.now=now;});await page.waitForResponse(r=>r.url().includes('/api/operations/waybills?'));await page.getByTestId('ready-count').filter({hasText:'2'}).waitFor();
  assert.equal(calls,2);assert.equal(await page.getByRole('button',{name:/Refresh/}).count(),0);
});
test('Hidden-tab focus and visibility events do not issue a request',async t=>{
  let calls=0;const page=await open(t,route=>{calls++;return send(route,pageData);});await page.getByText('WB-ABC',{exact:true}).waitFor();
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});const now=Date.now;Date.now=()=>now()+16000;window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));Date.now=now;});
  await page.waitForTimeout(100);assert.equal(calls,1);assert.equal(await page.getByText('WB-ABC',{exact:true}).count(),1);
});
test('List failure preserves the drawer while selected metadata refreshes; closed-drawer Retry updates only the list',async t=>{
  let listCalls=0,detailCalls=0;
  const page=await open(t,route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/operations/waybills'){
      listCalls++;
      if(listCalls===2)return send(route,null,503);
      return send(route,{...pageData,counts:{...pageData.counts,ready:listCalls===1?'32':'33'}});
    }
    if(path.endsWith('/1')){detailCalls++;return send(route,{...record,processedBy:detailCalls===1?null:'Refreshed processor'});}
    return send(route,pageData);
  });
  await page.getByText('WB-ABC',{exact:true}).waitFor();await page.getByLabel('View JO-100 details').click();
  const drawer=page.getByRole('dialog',{name:'Waybill details'});await drawer.getByRole('button',{name:'View waybill',exact:true}).waitFor();
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+16000;window.dispatchEvent(new Event('focus'));Date.now=now;});
  await page.getByRole('alert').waitFor();assert.equal(await page.locator('tbody tr').filter({hasText:'WB-ABC'}).count(),1);assert.equal(await page.getByTestId('ready-count').textContent(),'32');
  await drawer.getByText('Refreshed processor',{exact:true}).waitFor();
  assert.equal(await drawer.isVisible(),true);assert.equal(detailCalls,2);
  await page.keyboard.press('Escape');await drawer.waitFor({state:'detached'});
  await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByTestId('ready-count').filter({hasText:'33'}).waitFor();
  assert.equal(detailCalls,2);assert.equal(listCalls,3);
});
test('Demo Mode preserves original tabs and does not request Real Mode endpoints',async t=>{
  const requests=[];const page=await open(t,route=>{requests.push(route.request().url());return send(route,pageData);},'?demo');await page.getByRole('tab',{name:/Ready for Packing/}).waitFor();
  assert.deepEqual(requests,[]);assert.equal(await page.getByRole('dialog').count(),0);
});
test('Malformed API responses and authorization failures do not leak Demo data or false zero totals',async t=>{
  for(const status of [200,403]){const page=await open(t,route=>send(route,{...pageData,counts:{ready:0,history:0}},status));await page.getByRole('alert').waitFor();assert.equal(await counter(page,'ready'),'—');assert.equal(await page.getByText('WB-ABC',{exact:true}).count(),0);}
});
