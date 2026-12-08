import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {installAccountingClock} from './accounting/revalidationClock.mjs';
let browser,bundle;
before(async()=>{
  bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import React from'react';import{createRoot}from'react-dom/client';import{SessionProvider}from'./src/app/store/session.tsx';
    import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);
    import{RealOwnerInventory}from'./src/app/components/RealOwnerInventory.tsx';
    import{RealOwnerInventoryMovements}from'./src/app/components/RealOwnerInventoryMovements.tsx';
    import{RealOwnerInventoryShortages}from'./src/app/components/RealOwnerInventoryShortages.tsx';
    import{RealOwnerProduction}from'./src/app/components/RealOwnerProduction.tsx';
    import{RealOwnerStagePerformance}from'./src/app/components/RealOwnerStagePerformance.tsx';
    import{RealOwnerLogistics}from'./src/app/components/RealOwnerLogistics.tsx';
    import{RealOwnerSales}from'./src/app/components/RealOwnerSales.tsx';
    import{RealOwnerExecutiveOverview}from'./src/app/components/RealOwnerExecutiveOverview.tsx';
    import{RealOwnerReports}from'./src/app/components/RealOwnerReports.tsx';
    import{OperationsWaybillDrawer}from'./src/app/components/operations/OperationsWaybillDrawer.tsx';
    import{OperationsLogisticsDrawer}from'./src/app/components/operations/OperationsLogisticsDrawer.tsx';
    import{RealWarehouseShortages}from'./src/app/components/RealWarehouseShortages.tsx';
    const components={inventory:RealOwnerInventory,movements:RealOwnerInventoryMovements,shortages:RealOwnerInventoryShortages,production:RealOwnerProduction,stages:RealOwnerStagePerformance,logistics:RealOwnerLogistics,sales:RealOwnerSales,executive:RealOwnerExecutiveOverview,reports:RealOwnerReports,waybill:OperationsWaybillDrawer,shipment:OperationsLogisticsDrawer,warehouse:RealWarehouseShortages};
    const root=createRoot(document.getElementById('root'));window.mount=(kind,month='2026-12',identity='9',id='1')=>{const Component=components[kind];root.render(<SessionProvider key={identity+kind} mode='real' role='owner' userId={identity} name='Synthetic'><Component month={month} id={id} onNavigate={()=>{}} onClose={()=>root.render(null)}/></SessionProvider>);};window.unmount=()=>root.unmount();
  `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'offline-assets-and-materials',setup(b){
    b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));
    // Observe the real hook return values without replacing its behavior.
    b.onLoad({filter:/[\\/]useOwnerReadResource\.ts$/},async a=>({contents:(await readFile(a.path,'utf8')).replace('return { data: current, error, loading, refreshing, refresh };','const result={ data: current, error, loading, refreshing, refresh };(globalThis as any).resourceResults??={};(globalThis as any).resourceResults[scope]=result;if(!scope.includes(":annual:"))(globalThis as any).resourceResult={scope,...result};return result;'),loader:'ts'}));
    b.onResolve({filter:/\/store\/materials$/},a=>({path:a.path,namespace:'materials'}));b.onLoad({filter:/.*/,namespace:'materials'},()=>({resolveDir:process.cwd(),contents:"import{getInventory}from'./src/app/api/inventory.js';export const useMaterials=()=>({synchronizeInventory:()=>getInventory()});",loader:'js'}));
  }}]})).outputFiles[0].text;
  browser=await chromium.launch({headless:true});
});
after(async()=>browser?.close());
async function fixture(t,kind){
  const page=await browser.newPage({viewport:{width:1400,height:1000}});page.setDefaultTimeout(5000);t.after(()=>page.close());const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await installAccountingClock(page);await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));await page.goto('http://b2-resources.test');
  await page.evaluate(()=>{
    window.calls=[];window.pending=[];window.fail=false;window.hold=false;window.label='Initial';window.supplied=false;
    const methods=['Company Vehicle','Lalamove','AP Cargo','Fast Cargo','Client Pick-up'];
    window.payload=(url)=>{
      const u=new URL(url,location.origin),p=u.pathname,month=u.searchParams.get('month')??'2026-12';
      const summary={month,inquiries:0,quotationsSent:0,purchaseOrdersReceived:0,purchaseOrdersRejected:0,confirmedOrders:0,confirmedOrderValue:'0.00'};
      if(p==='/api/inventory')return {materials:[{id:'31',name:window.label+' unknown material',category:'metal',quantityStatus:'unknown',qtyInStock:null,thresholdStatus:'verified',threshold:'10'}],finishedGoods:[]};
      if(p==='/api/production/job-orders')return {items:[],total:0,page:1,pageSize:Number(u.searchParams.get('pageSize'))};
      if(p.endsWith('/stage-performance'))return {month,generatedAt:'2026-12-06T00:00:00Z',jobOrdersCovered:0,completedStages:0,measuredStages:0,unavailableStages:0,unassignedCompletionDates:0,totalHoldMs:null,longestAverageStages:[],stages:Array.from({length:9},(_,i)=>({stageTypeId:String(i+1),stageName:'Stage '+i,stageOrder:i,completedStages:0,measuredStages:0,unavailableStages:0,averageNetMs:null,records:[]}))};
      if(p.endsWith('/inventory/shortages'))return {month,generatedAt:'2026-12-06T00:00:00Z',counts:{pending:0,supplied:0,resolved:0},affectedActiveJobOrders:0,averageResolutionMs:null,records:{pending:[],supplied:[],resolved:[]}};
      if(p.endsWith('/movements'))return {month,generatedAt:'2026-12-06T00:00:00Z',totalRecords:0,totals:{stockIn:0,stockOut:0,excluded:0},weeks:Array.from({length:5},(_,i)=>({key:i,label:'Week '+i,start:month+'-01',end:month+'-07',stockIn:0,stockOut:0,excluded:0,records:[]}))};
      if(p==='/api/owner/analytics/logistics')return {month,timezone:'Asia/Manila',generatedAt:month+'-06T00:00:00Z',metrics:{pending:0,inTransit:0,completed:0},records:{pending:[],inTransit:[],completed:[]},deliveryMethods:methods.map(method=>({method,count:0,records:[]})),undatedCompleted:0};
      if(p==='/api/owner/analytics/sales')return {period:{month,timezone:'Asia/Manila'},months:12,series:Array.from({length:Number(month.slice(5))},(_,i)=>({...summary,month:month.slice(0,4)+'-'+String(i+1).padStart(2,'0')}))};
      if(p.includes('/sales'))return {period:{month,timezone:'Asia/Manila',startAt:month+'-01T00:00:00+08:00',endExclusiveAt:month+'-02T00:00:00+08:00'},months:Number(u.searchParams.get('months')??6),summary,pipeline:{basis:'inquiry_creation_cohort',inquiries:0,quoted:0,poReceived:0,confirmed:0,inquiryToQuotation:null,quotationToPO:null,overallConversion:null},dailySeries:[{...summary,date:month+'-01',partial:false}],series:[summary],records:{section:u.searchParams.get('section'),page:Number(u.searchParams.get('page')??1),pageSize:Number(u.searchParams.get('pageSize')??15),statusBasis:'workflow_status',search:u.searchParams.get('search')??'',total:0,unfilteredTotal:0,items:[]}};
      if(p.includes('/revenue'))return {period:{month},months:12,summary:{invoicedSales:'0.00'},series:Array.from({length:Number(month.slice(5))},(_,i)=>({month:month.slice(0,4)+'-'+String(i+1).padStart(2,'0'),invoicedSales:'0.00'}))};
      if(p.includes('/payments'))return {period:{month,asOfDate:month+'-06'},monthlySummary:{paymentsApplied:'0.00'},overallPosition:{remainingBalance:'0.00'}};
      if(p==='/api/phase2/warehouse/shortages')return {reports:[{id:'41',jobOrderId:'51',jobOrderReference:'JO-051',materialName:'Actual material',unit:'pcs',quantityNeeded:'4',availableQuantity:'100',quantityStatus:'verified',description:'Recorded shortage',status:window.supplied?'supplied':'pending',jobStatus:'in_production'}]};
      if(p.includes('/operations/')){
        const id=p.split('/').at(-1);return {id,jobOrderId:'100',jo:'JO-'+id,waybillId:null,waybill:null,client:window.label,methodId:'1',method:'Vehicle',shipmentStatus:'pending',jobStatus:'ready_for_dispatch',po:'PO-100',contact:null,createdAt:'2026-12-06T00:00:00Z',processedAt:null,processedBy:null,items:[],status:'pending',handedOffAt:null,dispatchDate:null,completionDate:null,completedAt:null,completedBy:null,itemSummary:null,quantity:null,invoiceReferences:[],receivedBy:null,driverName:null,driverPhone:null,vehiclePlate:null,trackingLink:null,deliveryAddress:null,dispatchedBy:null,events:[],documents:window.withDocument?[{id:'701',kind:'receipt',reference:'DR-701',filename:'receipt.pdf',mimeType:'application/pdf',available:true}]:[]};
      }
      throw Error('Unhandled synthetic URL '+url);
    };
    window.fetch=async(url,o={})=>{
      window.calls.push({path:String(url),method:o.method??'GET'});
      if(String(url).includes('/files/'))return new Response('%PDF-1.4 synthetic',{headers:{'content-type':'application/pdf'}});
      if(o.method==='POST'){window.supplied=true;return Response.json({success:true,data:{id:'41',status:'supplied'}});}
      const data=window.payload(String(url));const fail=window.fail||window.failPath&&String(url).includes(window.failPath);
      if(window.hold || window.holdInventory&&String(url)==='/api/inventory')await new Promise(resolve=>window.pending.push(resolve));
      return Response.json(fail?{success:false,message:'Synthetic read failure'}:{success:true,data},{status:fail?503:200});
    };
  });
  await page.addScriptTag({content:bundle});await page.evaluate(kind=>window.mount(kind),kind);await page.waitForTimeout(180);return {page,errors};
}
const tick=page=>page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});
for(const kind of ['inventory','movements','shortages','production','stages','logistics','sales','executive'])test(`mounted Owner ${kind}: initial/focus/throttle/hidden/maintenance/coalescing and cleanup`,async t=>{
  const {page,errors}=await fixture(t,kind);const count=()=>page.evaluate(()=>window.calls.length),initial=await count();assert.equal(initial,kind==='executive'?6:1);
  assert.equal(await page.getByRole('alert').count(),0,'valid empty or unknown fixtures must load');assert.deepEqual(errors,[]);
  await page.evaluate(()=>{for(let i=0;i<5;i++)window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(70);assert.equal(await count(),initial);
  await page.evaluate(()=>{window.hold=true;window.accountingAdvance(16_000);for(let i=0;i<5;i++)window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(80);assert.equal(await count(),initial+(kind==='executive'?2:1));
  await page.evaluate(()=>{window.hold=false;window.pending.splice(0).forEach(release=>release());});await page.waitForTimeout(120);
  const settled=await count();assert.equal(settled,initial*2);
  await page.evaluate(()=>{window.accountingHidden=true;window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(70);assert.equal(await count(),settled);
  await page.evaluate(()=>{window.accountingHidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(150);assert.equal(await count(),settled+initial);
  await tick(page);await page.waitForTimeout(150);assert.equal(await count(),settled+initial*2);
  const before=await count();await page.evaluate(()=>window.unmount());await tick(page);await page.waitForTimeout(70);assert.equal(await count(),before);assert.deepEqual(errors,[]);
});
for(const kind of ['waybill','shipment'])test(`Operations ${kind}: selected snapshot survives failure, obsolete id discarded, only metadata refreshes`,async t=>{
  const {page,errors}=await fixture(t,kind);await page.getByText('Initial',{exact:true}).waitFor();
  await page.evaluate(()=>{window.label='Updated';});await tick(page);await page.getByText('Updated',{exact:true}).waitFor();
  await page.evaluate(()=>{window.fail=true;});await tick(page);await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Updated',{exact:true}).count(),1);
  await page.evaluate(()=>{window.fail=false;window.hold=true;window.label='Obsolete';});await page.getByRole('button',{name:'Retry details',exact:true}).click();await page.waitForFunction(()=>window.pending.length>0);
  await page.evaluate(kind=>{window.label='Selected 2';window.hold=false;window.mount(kind,'2026-12','9','2');},kind);await page.getByText('Selected 2',{exact:true}).waitFor();
  await page.evaluate(()=>window.pending.splice(0).forEach(release=>release()));await page.waitForTimeout(100);assert.equal(await page.getByText('Obsolete',{exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.calls.some(c=>c.method!=='GET'||c.path.endsWith('/waybill')||c.path.includes('/files/'))),false);assert.deepEqual(errors,[]);
});

test('Operations selected document and drawer scroll survive metadata refresh without another PDF fetch',async t=>{
  const {page,errors}=await fixture(t,'shipment');await page.setViewportSize({width:1100,height:300});
  await page.evaluate(()=>window.withDocument=true);await tick(page);await page.getByRole('button',{name:'View Delivery Receipt',exact:true}).click();
  const modal=page.getByRole('dialog',{name:'Delivery Receipt document',exact:true});await modal.waitFor();
  await page.waitForFunction(()=>window.calls.some(c=>c.path.includes('/files/')));
  const parent=page.locator('[role="dialog"][aria-label="Delivery details"]');
  await parent.evaluate(el=>el.scrollTop=100);
  const scroll=await parent.evaluate(el=>el.scrollTop);
  await page.evaluate(()=>window.label='Refreshed metadata');await tick(page);await page.getByText('Refreshed metadata',{exact:true}).waitFor();
  assert.equal(await modal.count(),1);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.path.includes('/files/')).length),1);
  assert.equal(await parent.evaluate(el=>el.scrollTop),scroll);assert.deepEqual(errors,[]);
});
test('Owner inventory unknown is not zero/healthy; same-scope failure retains a labelled snapshot and Retry recovers',async t=>{
  const {page,errors}=await fixture(t,'inventory');await page.getByRole('button',{name:'1 materials with unverified stock conditions',exact:true}).click();await page.getByText('Initial unknown material',{exact:true}).waitFor();
  assert.match(await page.locator('body').textContent(),/Not Recorded|Not recorded/);
  await page.evaluate(()=>window.fail=true);await tick(page);await page.getByRole('alert').waitFor();assert.equal(await page.getByText('Initial unknown material',{exact:true}).count(),1);
  await page.evaluate(()=>{window.fail=false;window.label='Recovered';});await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Recovered unknown material',{exact:true}).waitFor();assert.deepEqual(errors,[]);
});

for(const kind of ['movements','shortages','production','stages','logistics','sales','executive'])test(`Owner ${kind}: held old month cannot commit to replacement scope; new account clears snapshot`,async t=>{
  const {page,errors}=await fixture(t,kind);
  await page.waitForFunction(()=>window.resourceResult?.data!=null&&!window.resourceResult.loading&&!window.resourceResult.refreshing);
  assert.ok(await page.evaluate(()=>window.resourceResult.data));
  await page.evaluate(()=>{window.hold=true;window.accountingAdvance(16_000);window.dispatchEvent(new Event('focus'));});await page.waitForFunction(()=>window.pending.length>0);
  await page.evaluate(kind=>window.mount(kind,'2027-01'),kind);await page.waitForTimeout(50);
  assert.equal(await page.evaluate(()=>window.resourceResult.data),null,'prior month must clear while new read is held');
  await page.evaluate(()=>{window.hold=false;window.pending.splice(0).forEach(release=>release());});await page.waitForFunction(()=>window.resourceResult.data!==null);assert.match(await page.evaluate(()=>window.resourceResult.scope),/2027-01/);
  await page.evaluate(kind=>{window.hold=true;window.mount(kind,'2027-01','10');},kind);await page.waitForTimeout(50);assert.equal(await page.evaluate(()=>window.resourceResult.data),null);
  await page.evaluate(()=>{window.hold=false;window.pending.splice(0).forEach(release=>release());});await page.waitForFunction(()=>window.resourceResult.data!==null);assert.deepEqual(errors,[]);
});
test('Owner report export remains on demand across focus, maintenance and month replacement',async t=>{
  const {page,errors}=await fixture(t,'reports');await tick(page);await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));window.mount('reports','2027-01');});await page.waitForTimeout(80);assert.equal(await page.evaluate(()=>window.calls.length),0);assert.deepEqual(errors,[]);
});

test('Owner Sales annual mode is a separate scoped read, retains good data on failure and cancels when disabled',async t=>{
  const {page,errors}=await fixture(t,'sales');await page.getByRole('button',{name:'Year',exact:true}).click();
  await page.waitForFunction(()=>Object.entries(window.resourceResults).some(([key,value])=>key.includes(':annual:')&&value.data));
  const annual=()=>page.evaluate(()=>Object.entries(window.resourceResults).find(([key])=>key.endsWith(':year'))[1]);
  assert.equal((await annual()).data.length,12);
  await page.evaluate(()=>window.failPath='/analytics/sales?');await tick(page);await page.getByRole('button',{name:'Retry annual activity',exact:true}).waitFor();assert.equal((await annual()).data.length,12);
  await page.evaluate(()=>window.failPath=null);await page.getByRole('button',{name:'Retry annual activity',exact:true}).click();await page.getByRole('button',{name:'Retry annual activity',exact:true}).waitFor({state:'hidden'});
  await page.getByRole('button',{name:'Month',exact:true}).click();const before=await page.evaluate(()=>window.calls.filter(c=>c.path.startsWith('/api/owner/analytics/sales?')).length);await tick(page);await page.waitForTimeout(80);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.path.startsWith('/api/owner/analytics/sales?')).length),before);assert.deepEqual(errors,[]);
});

test('Executive partial failures preserve valid departmental values; month replacement never borrows old values',async t=>{
  const {page,errors}=await fixture(t,'executive');await page.waitForFunction(()=>window.resourceResult.data?.data.inventory);
  await page.evaluate(()=>window.failPath='/api/inventory');await tick(page);await page.getByRole('alert').waitFor();
  assert.deepEqual(await page.evaluate(()=>window.resourceResult.data.failures),['inventory']);assert.equal(await page.evaluate(()=>window.resourceResult.data.data.inventory.total),1);assert.ok(await page.evaluate(()=>window.resourceResult.data.data.sales));
  await page.evaluate(()=>window.mount('executive','2027-01'));await page.waitForFunction(()=>window.resourceResult.data?.failures.includes('inventory'));
  assert.equal(await page.evaluate(()=>window.resourceResult.data.data.inventory),undefined);assert.ok(await page.evaluate(()=>window.resourceResult.data.data.sales));assert.deepEqual(errors,[]);
});
for(const failing of [false,true])test(`Warehouse successful supply awaits held inventory; failed reconciliation blocks duplicate supply (failure=${failing})`,async t=>{
  const {page,errors}=await fixture(t,'warehouse');await page.getByText('JO-051',{exact:true}).click();await page.getByRole('button',{name:'SUPPLY MATERIALS',exact:true}).click();
  await page.evaluate(failing=>{window.holdInventory=true;window.failPath=failing?'/api/inventory':null;},failing);
  await page.getByRole('button',{name:'CONFIRM SUPPLY',exact:true}).click();await page.waitForFunction(()=>window.pending.length===1);
  assert.equal(await page.getByRole('button',{name:'SUPPLYING...',exact:true}).isDisabled(),true);assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),1);
  assert.doesNotMatch(await page.locator('body').textContent(),/Inventory refreshed/);
  await page.evaluate(()=>{window.holdInventory=false;window.pending.splice(0).forEach(release=>release());});await page.getByRole('button',{name:'CHECK LATEST',exact:true}).waitFor();
  if(failing)await page.getByRole('alert').waitFor();
  await page.evaluate(()=>window.failPath=null);await page.getByRole('button',{name:'CHECK LATEST',exact:true}).click();await page.getByRole('button',{name:'CHECK LATEST',exact:true}).waitFor({state:'hidden'});
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='POST').length),1);assert.deepEqual(errors,[]);
});
