import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {buildOwnerSalesReport} from '../../../../backend/src/phase2/owner-sales-calculation.js';
let server,browser,base;
const evidence='.vite/sales-ceo-corrections-2026-12-06';
const summary={pendingInquiries:1,quotationsSent:0,purchaseOrdersReceived:8,activePurchaseOrders:1,verifiedRevenue:'1450184.24',currentMonthVerifiedRevenue:'1234955.68',monthlyVerifiedRevenue:['07','08','09','10','11','12'].map(m=>({month:'2026-'+m,amount:m==='12'?'1234955.68':m==='11'?'215228.56':'0.00'})),weeklyOrders:[{date:'2026-11-30',orders:2},{date:'2026-12-04',orders:4}],productionStages:[{status:'in_production',total:1}],generatedAt:'2026-12-06T07:00:37.439Z',timezone:'Asia/Manila',reportingMonth:'2026-12',weekStart:'2026-11-30',asOfDate:'2026-12-06'};
before(async()=>{
 const result=await build({stdin:{contents:`import React from 'react';import {createRoot} from 'react-dom/client';
 import {Dashboard} from './src/app/components/Dashboard.tsx';
 import {RealOwnerSales} from './src/app/components/RealOwnerSales.tsx';
 import {SessionProvider} from './src/app/store/session.tsx';
 import {OrdersProvider} from './src/app/store/orders.tsx';
 import {MaterialsProvider} from './src/app/store/materials.tsx';
 import {NotificationsProvider} from './src/app/store/notifications.tsx';
 import {StockRequestsProvider} from './src/app/store/stockRequests.tsx';
 import {SettingsProvider} from './src/app/store/settings.tsx';
 import {enableRealRequests} from './src/app/api/client.ts';enableRealRequests(true);
 const owner=location.pathname==='/owner';
 let child=owner?<RealOwnerSales month="2026-12"/>:<Dashboard variant="sales"/>;
 for(const Provider of [StockRequestsProvider,NotificationsProvider,MaterialsProvider,OrdersProvider,SettingsProvider]) child=<Provider mode="real">{child}</Provider>;
 createRoot(document.getElementById('root')).render(<SessionProvider role={owner?'owner':'sales'} name="Synthetic Employee" mode="real">{child}</SessionProvider>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty'}});
 const assets=evidence+'/build/assets';const cssFile=(await readdir(assets)).find(n=>n.endsWith('.css'));const css=await readFile(assets+'/'+cssFile,'utf8');
 server=createServer((req,res)=>{if(req.url==='/bundle.js'){res.setHeader('Content-Type','text/javascript');res.end(result.outputFiles[0].text);}else if(req.url==='/style.css'){res.setHeader('Content-Type','text/css');res.end(css);}else res.end('<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/bundle.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;
 browser=await chromium.launch({headless:true,chromiumSandbox:true});await mkdir(evidence,{recursive:true});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
const fulfill=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data}:{success:false,message:'Service unavailable'})});
async function pageFor(t,path,respond){const page=await browser.newPage({viewport:{width:1440,height:1000}});t.after(()=>page.close());
 await page.route('**/api/**',route=>{assert.equal(route.request().method(),'GET','fixture permits no writes');const url=new URL(route.request().url());
 if(url.pathname==='/api/sales/dashboard'||url.pathname.startsWith('/api/owner/analytics/sales/')) return respond(route,url);
 if(url.pathname.endsWith('/notifications')) return fulfill(route,{items:[],total:0,page:1,pageSize:25});
 return fulfill(route,{items:[],total:0,filterOptions:{years:[],filterTypes:[]},period:{startDate:'2025-12-07',endExclusive:'2026-12-07',timeZone:'Asia/Manila'}});
 });await page.goto(base+path);return page;}
const collection=page=>page.getByLabel('Monthly Collections:',{exact:false});
test('Sales real component renders exact currency, zero quotations, Wallet, accurate captions and server periods',async t=>{
 const page=await pageFor(t,'/sales',route=>fulfill(route,summary));await collection(page).waitFor();
 assert.equal(await collection(page).textContent(),'\u20B11,234,955.68'); assert.equal(await collection(page).getAttribute('title'),'\u20B11,234,955.68');
 await page.getByText('Current quotations with Sent status',{exact:true}).waitFor();
 await page.getByText('Collections - 6 months',{exact:true}).waitFor();
 assert.equal(await collection(page).locator('..').locator('.lucide-wallet').count(),1);
 assert.doesNotMatch(await page.locator('body').textContent(),/NaN|undefined|Monthly Verified Revenue/);
 await page.waitForTimeout(1800); // Let Recharts finish its value animation before visual evidence.
 await page.screenshot({path:evidence+'/sales-fixture-desktop.png',fullPage:true});
});
test('Sales loading, HTTP failure, unavailable money and retry run real request effects without Demo fallback',async t=>{
 let release;const gate=new Promise(r=>release=r);let requests=0;
 const page=await pageFor(t,'/sales',async route=>{if(++requests===1){await gate;return fulfill(route,null,503);}return fulfill(route,summary);});
 await page.getByRole('status').filter({hasText:'Loading dashboard'}).waitFor();
 assert.equal(await collection(page).count(),0); release();await page.getByRole('button',{name:'Retry dashboard'}).click();await collection(page).waitFor();assert.equal(requests,2);
});
test('Malformed successful payload never renders zero/NaN or sample money',async t=>{
 const page=await pageFor(t,'/sales',route=>fulfill(route,{...summary,currentMonthVerifiedRevenue:''}));await page.getByRole('button',{name:'Retry dashboard'}).waitFor();
 assert.equal(await collection(page).count(),0);assert.doesNotMatch(await page.locator('body').textContent(),/NaN|undefined|1,234,955.68/);
});
test('Exact large amounts fit at desktop and phone widths; legitimate empty collections remain zero',async t=>{
 const huge='9007199254740993.11';const payload={...summary,verifiedRevenue:huge,currentMonthVerifiedRevenue:huge,monthlyVerifiedRevenue:summary.monthlyVerifiedRevenue.map(r=>({...r,amount:r.month==='2026-12'?huge:'0.00'}))};
 const page=await pageFor(t,'/sales',route=>fulfill(route,payload));await collection(page).waitFor();assert.equal(await collection(page).textContent(),'\u20B19,007,199,254,740,993.11');
 for(const width of [1440,390]){await page.setViewportSize({width,height:1000});assert.ok(await collection(page).evaluate(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().height < 90),'exact amount stays readable within at most two lines');}
 assert.ok(await page.getByText('Weekly Orders',{exact:true}).locator('../..').evaluate(el=>el.clientWidth>=300),'phone charts retain readable full-width cards');
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'phone layout has no page overflow');
 await page.screenshot({path:evidence+'/sales-fixture-mobile.png',fullPage:true});
 await page.unroute('**/api/**');await page.route('**/api/**',route=>fulfill(route,{...summary,verifiedRevenue:'0.00',currentMonthVerifiedRevenue:'0.00',monthlyVerifiedRevenue:summary.monthlyVerifiedRevenue.map(r=>({...r,amount:'0.00'})),weeklyOrders:[],productionStages:[]}));await page.reload();await collection(page).waitFor();assert.equal(await collection(page).textContent(),'\u20B10.00');
});
const ownerSource={inquiries:[{id:'1',clientId:'1',clientName:'Synthetic Historical',status:'inquiry',createdAt:'2026-11-01T00:00:00.000Z'}],quotations:[],purchaseOrders:[],events:[]};
// Build a valid report with real production calculator, then add the historical activity record for drawer fixture.
function ownerReport(url){const q=url.searchParams;const month=q.get('month')??'2026-12';
 const r=buildOwnerSalesReport({...ownerSource,month,months:Number(q.get('months')??6),now:new Date('2026-12-06T07:00:00.000Z')});
 return {...r,records:{section:'inquiries',statusBasis:'workflow_status',page:Number(q.get('page')??1),pageSize:Number(q.get('pageSize')??15),total:1,unfilteredTotal:1,...(q.get('status')?{status:q.get('status')}:{}),...(q.get('search')?{search:q.get('search')}:{}),items:[{id:'1',clientId:'1',clientName:'Synthetic Historical',inquiryReference:'INQ-001',currentStatus:'inquiry',submittedAt:'2026-11-01T00:00:00.000Z',workflowStatus:{id:'inProduction',label:'IN PRODUCTION'}}]}};
}
const drawer={inquiryId:'1',status:{id:'inProduction',label:'IN PRODUCTION'},value:{label:'Order Value',amount:'100.00'},invoiceUnavailable:false,invoices:[{id:'1',reference:'INV-001',amount:'100.00',verifiedAmount:'20.00',outstandingAmount:'80.00'}],groups:[{label:'Product Summary',items:[{id:'1',name:'Synthetic Filter',quantity:'2'}],total:1,unavailable:false}]};
test('Preserved CEO unified records opens right drawer, shows invoice/payment summaries, filters workflow and closes',async t=>{
 const urls=[];const page=await pageFor(t,'/owner',(route,url)=>{urls.push(url);return fulfill(route,url.pathname.endsWith('/summary')?drawer:ownerReport(url));});
 await page.getByRole('button',{name:'INQ-001',exact:true}).click();await page.getByRole('dialog').getByText('Synthetic Filter',{exact:true}).waitFor();
 const dialog=page.getByRole('dialog');await dialog.getByText('Payment Summary',{exact:true}).waitFor();assert.match(await dialog.textContent(),/20.00/);assert.match(await dialog.textContent(),/80.00/);
 assert.ok(await dialog.evaluate(el=>Math.abs(el.getBoundingClientRect().right-innerWidth)<2),'drawer is right aligned');await page.screenshot({path:evidence+'/ceo-inquiry-drawer-fixture.png',fullPage:true});
 await page.getByRole('button',{name:'Close inquiry details'}).click();assert.equal(await page.getByRole('dialog').count(),0);
 await page.getByLabel('Filter workflow status',{exact:true}).selectOption('inProduction');await page.waitForResponse(r=>r.url().includes('status=inProduction'));await page.getByRole('button',{name:'INQ-001',exact:true}).waitFor();assert.ok(urls.some(url=>url.searchParams.get('status')==='inProduction'));
});
test('CEO drawer unavailable response retains explicit failure without fabricated payment totals',async t=>{
 const page=await pageFor(t,'/owner',(route,url)=>url.pathname.endsWith('/summary')?fulfill(route,null,503):fulfill(route,ownerReport(url)));await page.getByRole('button',{name:'INQ-001',exact:true}).click();await page.getByText('Inquiry details could not be loaded.',{exact:true}).waitFor();assert.equal(await page.getByRole('dialog').getByText('Payment Summary',{exact:true}).count(),0);
});
