import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';

// Actual exported page, adapter, hook, drawer and document viewers; HTTP fixtures
// replace the authenticated server. No shared database connections or writes.
let server,browser,base;
before(async()=>{
  const result=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{OperationsLogistics}from'./src/app/components/Logistics.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<OperationsLogistics/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'true'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},
    plugins:[{name:'isolated-context',setup(b){
      b.onResolve({filter:/\/store\/(session|orders|notifications)$/},a=>({path:a.path,namespace:'fixture'}));
      b.onResolve({filter:/\/NotificationBell$/},a=>({path:a.path,namespace:'fixture'}));
      b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'asset'}));
      b.onLoad({filter:/.*/,namespace:'asset'},()=>({loader:'js',contents:`export default '/unused-worker.mjs';`}));
      b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path.endsWith('/session')?`export const useSession=()=>({mode:location.search==='?demo'?'demo':'real',role:'operations',userId:'9'});`:a.path.endsWith('/orders')?`export const useOrders=()=>({inquiriesByStage:()=>[]});export const PRODUCTION_STAGES=[];export const hasValidSignedDeliveryReceipt=()=>false;export const poNumberForDisplay=x=>x;`:a.path.endsWith('/notifications')?`export const useNotifications=()=>({push:()=>{}});`:`export const NotificationBell=()=>null;`}));
    }}]});
  const css=await offlineBrowserCss();
  server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(result.outputFiles[0].text);}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css);}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
const item={itemId:'81',name:'Persisted filter',quantity:'3.125',itemCode:'FG-A',enterFilPN:'PN-A'};
const record={id:'1',jobOrderId:'100',jo:'JO-100',waybillId:'5',waybill:'WB-ABC',client:'Persisted Client',methodId:'1',method:'Vehicle',status:'pending',handedOffAt:'2026-12-04T01:00:00.000000Z',dispatchDate:null,completionDate:null,completedAt:null,completedBy:null,itemSummary:'Persisted filter +1 more',quantity:'5.125',items:[item,{...item,itemId:'82',name:'Second filter',quantity:'2'}]};
const data={items:[record],metrics:{activeDeliveries:'32',pendingDelivery:'12',delivered:'3'},methods:[{id:'1',name:'Vehicle'},{id:'2',name:'Historical courier'}],total:'32',page:1,pageSize:25};
const history={...record,status:'picked_up',completedAt:null,completionDate:'2026-12-04',completedBy:'Recorded Employee'};
const detail={...record,po:'PO-100',invoiceReferences:[{reference:'INV-001',legacyReference:'SI-1'}],receivedBy:null,driverName:'Recorded Driver',driverPhone:null,vehiclePlate:'Stored Plate',trackingLink:null,deliveryAddress:'Recorded Address',dispatchedBy:null,events:[{id:'8',action:'delivery.handed_off',occurredAt:record.handedOffAt,employee:'Warehouse Employee',status:'pending'}],documents:[{id:'701',kind:'receipt',reference:'DR-1',filename:'actual-dr.png',mimeType:'image/png',available:true},{id:'702',kind:'signed-receipt',reference:'DR-1',filename:'signed-dr.png',mimeType:'image/png',available:true}]};
const stored={id:'1',jobOrderId:'100',jobOrderReference:'JO-100',companyName:'Persisted Client',purchaseOrderReference:'PO-100',salesInvoiceReference:'INV-001',deliveryMethodLabel:'Vehicle',clientAddress:'Current company address',deliveryAddress:'Recorded Address',dispatchedAt:null,estimatedDeliveryDate:null,waybillItems:[{name:item.name,quantity:'3'}],waybills:[{id:'5',shipmentId:'1',reference:'WB-ABC',qrIdentifier:'QR-STORED',printedAt:'2026-12-04T00:00:00Z'}]};
const send=(route,value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data:value}:{success:false,message:'Unavailable'})});
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=','base64');
async function open(t,handler,query=''){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(6000);t.after(()=>page.close());
  await page.route('**/api/**',handler??(route=>send(route,data)));await page.goto(base+query);return page;
}
async function drawer(page){await page.getByText('WB-ABC',{exact:true}).waitFor();await page.getByLabel('View JO-100 shipment 1',{exact:true}).click();const d=page.getByRole('dialog',{name:'Delivery details',exact:true});await d.getByText('Recorded Driver',{exact:true}).waitFor();return d;}
function normal(route){const p=new URL(route.request().url()).pathname;return send(route,p.endsWith('/waybill')?stored:p.endsWith('/1')?detail:data);}

test('Original summary, tabs and columns render actual shipment quantities with one list request',async t=>{
  const calls=[];const page=await open(t,r=>{calls.push(r.request());return send(r,data);});await page.getByText('WB-ABC',{exact:true}).waitFor();
  assert.deepEqual(await page.locator('th').allTextContents(),['JO / Waybill','Client','Item','Qty','Delivery Method','Current Status','']);
  for(const label of ['Active Deliveries','Pending Delivery','Delivered'])assert.equal(await page.getByLabel('Logistics summary').getByText(label,{exact:true}).count(),1);
  assert.equal(await page.getByTestId('active-count').textContent(),'32');assert.equal(await page.getByTestId('history-count').textContent(),'3');assert.equal(await page.getByText('5.125 pcs',{exact:true}).count(),1);
  assert.equal(calls.length,1);assert.equal(calls[0].method(),'GET');assert.match(calls[0].url(),/\/api\/operations\/logistics\?/);assert.doesNotMatch(await page.locator('body').textContent(),/unavailable|Demo/);
});
test('History preserves Picked Up status and recorded completion date and employee',async t=>{
  const page=await open(t,r=>send(r,new URL(r.request().url()).searchParams.get('tab')==='history'?{...data,items:[history],total:'3'}:data));await page.getByText('WB-ABC',{exact:true}).waitFor();await page.getByRole('tab',{name:/Delivered History/}).click();
  await page.getByText('PICKED UP',{exact:true}).waitFor();assert.match(await page.locator('tbody tr td').first().textContent(),/2026-12-04/);assert.equal(await page.getByText('Recorded Employee',{exact:true}).count(),1);assert.equal(await page.getByTestId('active-count').textContent(),'32');
});
test('Search, date, status and historical method filters are server parameters with pagination reset',async t=>{
  const calls=[];const page=await open(t,r=>{calls.push(new URL(r.request().url()));return send(r,data);});await page.getByText('WB-ABC',{exact:true}).waitFor();
  await page.getByRole('textbox',{name:'Search delivery records'}).fill('INV-001');await page.waitForResponse(r=>new URL(r.url()).searchParams.get('q')==='INV-001');
  await page.getByLabel('Filter delivery records').click();await page.getByLabel('Date range',{exact:true}).selectOption('7days');await page.getByLabel('Delivery method',{exact:true}).selectOption('2');await page.getByLabel('Status',{exact:true}).selectOption('in_transit');
  await page.getByRole('button',{name:'Apply Filters',exact:true}).click();await page.waitForResponse(r=>new URL(r.url()).searchParams.get('method')==='2');const p=calls.at(-1).searchParams;
  assert.equal(p.get('q'),'INV-001');assert.equal(p.get('dateFilter'),'7days');assert.equal(p.get('status'),'in_transit');assert.equal(p.get('page'),'1');assert.equal(await page.getByTestId('active-count').textContent(),'32');
});
test('Pagination uses filtered total without truncating complete tab counters',async t=>{
  const page=await open(t,r=>{const n=Number(new URL(r.request().url()).searchParams.get('page')??1);return send(r,{...data,page:n,items:[{...record,waybill:n===1?'WB-ABC':'WB-NEXT'}]});});await page.getByText('WB-ABC',{exact:true}).waitFor();await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('WB-NEXT',{exact:true}).waitFor();assert.equal(await page.getByTestId('active-count').textContent(),'32');assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});
test('Loading, errors, Retry and genuine empty zero counts are distinct',async t=>{
  let release,calls=0;const gate=new Promise(r=>{release=r;});const page=await open(t,async r=>{if(++calls===1){await gate;return send(r,null,503);}return send(r,{...data,items:[],total:'0',metrics:{activeDeliveries:'0',pendingDelivery:'0',delivered:'0'}});});
  try{await page.getByText('Loading delivery records...',{exact:true}).waitFor();assert.notEqual(await page.getByTestId('active-count').textContent(),'0');assert.equal(await page.getByRole('button',{name:'Retry',exact:true}).count(),0);}finally{release();}
  await page.getByRole('alert').waitFor();assert.notEqual(await page.getByTestId('active-count').textContent(),'0');await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('No active deliveries have been handed over from Warehouse.',{exact:true}).waitFor();assert.equal(await page.getByTestId('active-count').textContent(),'0');assert.equal(await page.getByRole('button',{name:'Retry',exact:true}).count(),0);assert.equal(calls,2);
});
test('Drawer includes operational references, allocated lines and history without execution controls',async t=>{
  const calls=[];const page=await open(t,r=>{calls.push(r.request());return normal(r);});const d=await drawer(page);for(const s of ['Second filter','INV-001','PO-100'])assert.equal(await d.getByText(s,{exact:true}).count(),1);assert.match(await d.locator('ol').textContent(),/Warehouse Employee/);
  assert.equal(await d.getByRole('button',{name:/confirm|pack|print|cancel|hand.?off|view.*JO|sketch/i}).count(),0);assert.doesNotMatch(await d.textContent(),/₱|storage_key|bucket|payment amount/i);assert.ok(calls.every(r=>r.method()==='GET'));await page.keyboard.press('Escape');await d.waitFor({state:'detached'});
});
test('Waybill opens immediately in separate full-size modal and closing preserves drawer',async t=>{
  let release;const gate=new Promise(r=>{release=r;});const page=await open(t,async r=>{if(new URL(r.request().url()).pathname.endsWith('/waybill')){await gate;return send(r,stored);}return normal(r);});const d=await drawer(page);await d.getByRole('button',{name:'View waybill',exact:true}).click();const m=page.getByRole('dialog',{name:'Waybill document',exact:true});
  try{await m.getByText('Loading waybill document...',{exact:true}).waitFor();assert.equal(await d.count(),1);const bounds=await m.boundingBox();assert.ok(bounds);assert.ok(Math.abs(bounds.width-1100)<=2);assert.ok(Math.abs(bounds.height-920)<=2);assert.ok(bounds.x>=16&&bounds.y>=16);}finally{release();}
  await m.locator('#waybill-preview-document').waitFor();assert.match(await m.textContent(),/Recorded Address/);assert.doesNotMatch(await m.textContent(),/Current company address/);await m.getByLabel('Close document modal').click();await m.waitFor({state:'detached'});assert.equal(await d.isVisible(),true);
});
test('DR and signed DR use authenticated single-click previews with one file GET each',async t=>{
  const files=[];const page=await open(t,r=>{if(r.request().url().includes('/files/')){files.push(r.request());return r.fulfill({status:200,contentType:'image/png',body:png});}return normal(r);});const d=await drawer(page);
  for(const [button,title,file] of [['View Delivery Receipt','Delivery Receipt document','actual-dr.png'],['View signed Delivery Receipt','Signed Delivery Receipt document','signed-dr.png']]){await d.getByRole('button',{name:button,exact:true}).click();const m=page.getByRole('dialog',{name:title,exact:true});await m.getByAltText(file).waitFor();assert.equal(await m.getByRole('button',{name:/View /}).count(),0);await page.keyboard.press('Escape');await m.waitFor({state:'detached'});assert.equal(await d.isVisible(),true);}
  assert.equal(files.length,2);assert.ok(files.every(r=>r.method()==='GET'));
});
test('Document failure alone exposes Retry and retries the secure preview',async t=>{
  let calls=0;const page=await open(t,r=>{if(r.request().url().includes('/files/'))return ++calls===1?send(r,null,503):r.fulfill({status:200,contentType:'image/png',body:png});return normal(r);});const d=await drawer(page);await d.getByRole('button',{name:'View Delivery Receipt',exact:true}).click();const m=page.getByRole('dialog',{name:'Delivery Receipt document',exact:true});await m.getByRole('button',{name:'Retry document',exact:true}).click();await m.getByAltText('actual-dr.png').waitFor();assert.equal(calls,2);assert.equal(await m.getByRole('button',{name:'Retry document',exact:true}).count(),0);
});
test('Missing persisted receipt documents show unavailable without file actions',async t=>{
  const page=await open(t,r=>send(r,new URL(r.request().url()).pathname.endsWith('/1')?{...detail,documents:[]}:data));const d=await drawer(page);assert.equal(await d.getByText('Delivery Receipt unavailable.',{exact:true}).count(),1);assert.equal(await d.getByText('signed Delivery Receipt unavailable.',{exact:true}).count(),1);assert.equal(await d.getByRole('button',{name:'View Delivery Receipt',exact:true}).count(),0);
});
test('Browser focus and visibility revalidate once without polling or a permanent Refresh action',async t=>{
  let calls=0;const page=await open(t,r=>{calls++;return send(r,data);});await page.getByText('WB-ABC',{exact:true}).waitFor();await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+16000;window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));Date.now=now;});await page.waitForResponse(r=>r.url().includes('/api/operations/logistics?'));await page.getByText('WB-ABC',{exact:true}).waitFor();await page.waitForTimeout(100);assert.equal(calls,2);assert.equal(await page.getByRole('button',{name:/Refresh/}).count(),0);
});
test('Focus refreshes selected metadata while preserving the signed-receipt preview without refetching its bytes',async t=>{
  let listCalls=0,detailCalls=0,fileCalls=0;
  const page=await open(t,r=>{
    const path=new URL(r.request().url()).pathname;
    if(path==='/api/operations/logistics'){listCalls++;return send(r,{...data,metrics:{...data.metrics,activeDeliveries:listCalls===1?'32':'33'}});}
    if(path.endsWith('/files/702')){fileCalls++;return r.fulfill({status:200,contentType:'image/png',body:png});}
    if(path.endsWith('/1')){detailCalls++;return send(r,{...detail,driverName:detailCalls===1?'Recorded Driver':'Refreshed Driver'});}
    return normal(r);
  });
  const d=await drawer(page);await d.getByRole('button',{name:'View signed Delivery Receipt',exact:true}).click();
  const preview=page.getByRole('dialog',{name:'Signed Delivery Receipt document',exact:true});await preview.getByAltText('signed-dr.png').waitFor();
  await page.evaluate(()=>{const now=Date.now;Date.now=()=>now()+16000;window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));Date.now=now;});
  await page.getByTestId('active-count').filter({hasText:'33'}).waitFor();assert.equal(await preview.isVisible(),true);
  const parent=page.locator('[role="dialog"][aria-label="Delivery details"]');
  await parent.getByText('Refreshed Driver',{exact:true}).waitFor();
  await preview.getByRole('button',{name:'Close preview'}).click();
  assert.equal(await d.isVisible(),true);
  assert.equal(listCalls,2);assert.equal(detailCalls,2);assert.equal(fileCalls,1);
});
test('Demo Mode keeps the original page and never requests Real Mode endpoints',async t=>{
  const calls=[];const page=await open(t,r=>{calls.push(r.request().url());return send(r,data);},'?demo');await page.getByRole('heading',{name:'Logistics',exact:true}).waitFor();assert.deepEqual(calls,[]);assert.equal(await page.getByText('WB-ABC',{exact:true}).count(),0);
});
test('Malformed payloads and denied access show unavailable without Demo fallback or false zero',async t=>{
  for(const status of [200,403]){const page=await open(t,r=>send(r,{...data,metrics:{activeDeliveries:0,pendingDelivery:0,delivered:0}},status));await page.getByRole('alert').waitFor();assert.notEqual(await page.getByTestId('active-count').textContent(),'0');assert.equal(await page.getByText('WB-ABC',{exact:true}).count(),0);}
});
