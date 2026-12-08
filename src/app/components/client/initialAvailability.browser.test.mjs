import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
let browser,bundle;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{RealClientPortal}from'./src/app/components/RealClientPortal.tsx';
 import{SessionProvider}from'./src/app/store/session.tsx';
 import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);
 const root=createRoot(document.getElementById('root'));
 window.mount=id=>root.render(<SessionProvider key={id} role='client' mode='real' userId={id} name='Fixture'><RealClientPortal/></SessionProvider>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'unused-pdf-worker',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'asset'}));b.onLoad({filter:/.*/,namespace:'asset'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));}}]})).outputFiles[0].text;
 browser=await chromium.launch({headless:true});
});
after(async()=>browser?.close());
async function fixture(t,{failList=false,overlap=false,jobs=false}={}){
 const page=await browser.newPage();page.setDefaultTimeout(6000);t.after(()=>page.close());
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));await page.goto('http://initial-availability.test');
 await page.evaluate(({failList,overlap,jobs})=>{
  window.jobs=jobs;window.version='a';window.emptySpecs=false;window.partialSpecs=false;window.missingJobs=false;window.specChange=false;
  const originalNow=Date.now;window.clockOffset=0;Date.now=()=>originalNow()+window.clockOffset;
  window.overlap=overlap;
  window.owner='1';window.calls=[];window.releases=[];window.hold=true;window.failList=failList;window.failDetails=false;window.active=0;window.maxActive=0;window.firstReferenceAt=null;window.startedAt=performance.now();
  new MutationObserver(()=>{if(window.firstReferenceAt===null&&document.body.innerText.includes('INQ-031'))window.firstReferenceAt=performance.now()-window.startedAt;}).observe(document.body,{subtree:true,childList:true,characterData:true});
  window.rows=()=>Array.from({length:6},(_,i)=>({id:String((window.owner==='1'?31:101)+i),reference:'INQ-'+String((window.owner==='1'?31:101)+i).padStart(3,'0'),itemCount:2,stageLabel:'Inquiry',submittedAt:'2026-12-'+String(i+1).padStart(2,'0')+'T00:00:00Z',updatedAt:'stable',contactPerson:'Historical contact',paymentTermLabel:'30-Day Terms'}));
  window.fetch=async(target,options={})=>{
   const url=new URL(target,location.origin),p=url.pathname;window.calls.push({path:p+url.search,method:options.method??'GET',owner:window.owner});
   const ok=data=>Response.json({success:true,data});
   if(p==='/api/client/profile')return ok({id:window.owner,companyName:window.owner==='1'?'First Company':'Second Company',industry:'Manufacturing'});
   if(p==='/api/client/orders'){
    if(window.failList)return Response.json({success:false,message:'List unavailable'},{status:503});
    const rows=window.rows();if(window.overlap)rows[5]=rows[4];
    return ok({items:rows,total:rows.length,page:1,pageSize:100});
   }
   if(p==='/api/client/orders/versions')return ok({contract:'client-order-graph-v1',items:url.searchParams.get('ids').split(',').map(id=>({id,version:window.version.repeat(64)}))});
   if(/^\/api\/client\/orders\/\d+$/.test(p)){
    const row=window.rows().find(x=>x.id===p.split('/').at(-1));
    window.active++;window.maxActive=Math.max(window.maxActive,window.active);
    if(window.hold)await new Promise(resolve=>window.releases.push(resolve));
    window.active--;
    if(window.failDetails)return Response.json({success:false,message:'Detail unavailable'},{status:503});
    const items=[{id:row.id+'1',lineNumber:1,quantity:'1',filterName:window.specChange?'Changed filter':'Filter '+row.id,filterTypeCode:window.jobs?'AIRFIL':'Air Filter'},{id:row.id+'2',lineNumber:2,quantity:'1',filterName:'Second filter',filterTypeCode:window.jobs?'AIRFIL':'Air Filter'}];
    return ok({...row,items:window.emptySpecs?[]:window.partialSpecs?items.slice(0,1):items,quotations:[],purchaseOrder:null,
     ...(window.missingJobs?{unavailableSections:['jobOrders']}:{jobOrders:window.jobs?[{id:row.id+'0',reference:'JO-'+row.id,quantity:2,status:'Scheduled',completed:false}]:[]}),deliveries:[],invoices:[],payments:[]});
   }
   if(p==='/api/client/notifications')return ok({items:[],total:0,page:1,pageSize:100});
   if(p==='/api/phase2/reference-data')return ok({paymentMethods:[],paymentTerms:[]});
   throw Error('Unexpected fixture request '+p);
  };
 },{failList,overlap,jobs});
 await page.addScriptTag({content:bundle});await page.evaluate(()=>window.mount('1'));
 return {page,errors};
}
const release=page=>page.evaluate(()=>{window.hold=false;window.releases.splice(0).forEach(resolve=>resolve());});
const complete=page=>page.getByText('INQ-031',{exact:true}).waitFor();

test('initial availability: complete authoritative order overview is usable while detail graphs are held',async t=>{
 const{page,errors}=await fixture(t);await page.waitForFunction(()=>window.active===3);
 const early={references:await page.getByText('INQ-031',{exact:true}).count(),search:await page.getByLabel('Search My Orders').count()};
 await page.waitForTimeout(1200);
 const releasedAt=await page.evaluate(()=>performance.now()-window.startedAt);await release(page);await complete(page);
 await page.waitForFunction(()=>window.calls.filter(c=>/^\/api\/client\/orders\/\d+$/.test(c.path)).length===6&&window.active===0);
 const metrics=await page.evaluate(()=>({firstReferenceMs:Math.round(window.firstReferenceAt),maxConcurrentDetails:window.maxActive,detailReads:window.calls.filter(c=>/^\/api\/client\/orders\/\d+$/.test(c.path)).length,listReads:window.calls.filter(c=>c.path.startsWith('/api/client/orders?')).length}));
 console.log('INITIAL_AVAILABILITY '+JSON.stringify({...early,...metrics,releaseMs:Math.round(releasedAt)}));
 assert.equal(early.references,1);assert.equal(early.search,1);assert.equal(metrics.maxConcurrentDetails,3);assert.equal(metrics.detailReads,6);assert.equal(metrics.listReads,1);
 assert.deepEqual(errors,[]);
});

test('held graph overview supports reference search/sort without invented payment or complete-history claims',async t=>{
 const{page,errors}=await fixture(t);await page.waitForFunction(()=>window.active===3);
 await page.getByLabel('Search My Orders').fill('INQ-031');
 await page.getByText('INQ-031',{exact:true}).waitFor();
 assert.equal(await page.getByText('INQ-032',{exact:true}).count(),0);
 assert.match(await page.locator('body').innerText(),/Loading order details/);
 assert.equal(await page.getByLabel('Filter My Orders by status').isDisabled(),true);
 assert.equal(await page.getByRole('button',{name:'View Transaction History',exact:true}).isDisabled(),true);
 await page.getByLabel('Search My Orders').fill('');await page.getByLabel('Sort My Orders by submission date').selectOption('oldest');
 const overview=page.getByRole('article',{name:/Order overview/});assert.equal(await overview.count(),6);
 assert.match(await overview.first().innerText(),/INQ-031/);assert.match(await overview.first().innerText(),/2 products/);
 await page.getByRole('button',{name:'Accounting',exact:true}).click();
 assert.equal(await page.getByText('Total Invoices',{exact:true}).count(),0);
 assert.match(await page.locator('body').innerText(),/Loading orders/);
 await release(page);
 await page.getByText('Total Invoices',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Orders',exact:true}).click();await complete(page);
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),0);
 assert.equal(await page.getByLabel('Filter My Orders by status').isDisabled(),false);
 assert.equal(await page.getByRole('button',{name:'View Transaction History',exact:true}).isDisabled(),false);
 for(let id=31;id<=36;id++)assert.equal(await page.getByText('INQ-'+String(id).padStart(3,'0'),{exact:true}).count(),1);
 await page.getByRole('button',{name:/INQ-031/}).click();
 await page.getByText('Engineer sketch · Filter 31',{exact:true}).waitFor();
 await page.getByText('Engineer sketch · Second filter',{exact:true}).waitFor();
 assert.deepEqual(errors,[]);
});

test('failed graph keeps authoritative overview with explicit error; Retry completes every detail',async t=>{
 const{page,errors}=await fixture(t);await page.waitForFunction(()=>window.active===3);await page.evaluate(()=>window.failDetails=true);await release(page);
 await page.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),6);
 assert.equal(await page.getByText('INQ-031',{exact:true}).count(),1);
 assert.match(await page.locator('body').innerText(),/Order details unavailable/);
 await page.evaluate(()=>window.failDetails=false);await page.getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByRole('button',{name:'Retry',exact:true}).waitFor({state:'hidden'});
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),0);
 assert.deepEqual(errors,[]);
});

test('overlapping list never publishes an incomplete overview; Retry restores the complete list',async t=>{
 const{page,errors}=await fixture(t,{overlap:true});await page.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),0);
 assert.equal(await page.evaluate(()=>window.calls.some(c=>/\/versions|\/orders\/\d/.test(c.path))),false);
 await page.evaluate(()=>window.overlap=false);await page.getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByText('INQ-031',{exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),6);
 await release(page);assert.deepEqual(errors,[]);
});

test('list failure publishes no overview or detail success and Retry recovers',async t=>{
 const{page,errors}=await fixture(t,{failList:true});await page.getByRole('button',{name:'Retry',exact:true}).waitFor();
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),0);
 assert.equal(await page.evaluate(()=>window.calls.some(c=>/\/versions|\/orders\/\d/.test(c.path))),false);
 await page.evaluate(()=>window.failList=false);await page.getByRole('button',{name:'Retry',exact:true}).click();
 await page.getByText('INQ-031',{exact:true}).waitFor();await release(page);await complete(page);assert.deepEqual(errors,[]);
});

test('replacement session clears old overview and ignores old held detail responses',async t=>{
 const{page,errors}=await fixture(t);await page.waitForFunction(()=>window.active===3);
 await page.getByText('INQ-031',{exact:true}).waitFor();
 await page.evaluate(()=>{window.owner='2';window.mount('2');});
 await page.getByText('INQ-101',{exact:true}).waitFor();
 assert.equal(await page.getByText('INQ-031',{exact:true}).count(),0);
 assert.match(await page.locator('body').innerText(),/Second Company/);
 await release(page);await page.waitForFunction(()=>window.active===0);
 assert.equal(await page.getByText('INQ-031',{exact:true}).count(),0);assert.deepEqual(errors,[]);
});

const openHistory=async page=>{
 await page.getByRole('button',{name:'Create Order',exact:true}).click();
 await page.getByRole('button',{name:/Choose a previous Job Order/}).click();
 await page.getByRole('heading',{name:'Select a Job Order to Reorder',exact:true}).waitFor();
};
const settled=page=>page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent.includes('View Transaction History')&&!button.disabled));
const revalidate=page=>page.evaluate(()=>{window.version=window.version==='a'?'b':'a';window.clockOffset+=16000;window.dispatchEvent(new Event('focus'));});

test('Reorder waits for every held historical graph while authoritative summaries remain available',async t=>{
 const{page,errors}=await fixture(t,{jobs:true});await page.waitForFunction(()=>window.active===3);
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),6);
 await openHistory(page);
 await page.getByText(/Loading complete Job Order history/).waitFor();
 assert.equal(await page.getByText('No job orders yet.',{exact:true}).count(),0);
 await page.evaluate(()=>window.releases.shift()());
 await page.waitForFunction(()=>window.calls.filter(c=>/^\/api\/client\/orders\/\d+$/.test(c.path)).length===4);
 assert.equal(await page.getByRole('button',{name:'Reorder',exact:true}).count(),0);
 await release(page);
 await page.getByRole('button',{name:'Reorder',exact:true}).first().waitFor();
 assert.equal(await page.getByRole('button',{name:'Reorder',exact:true}).count(),6);
 for(let id=31;id<=36;id++)assert.equal(await page.getByRole('cell',{name:'JO-'+id,exact:true}).count(),1);
 assert.deepEqual(errors,[]);
});

test('New Order opens independently while historical order details are held',async t=>{
 const{page,errors}=await fixture(t);await page.waitForFunction(()=>window.active===3);
 await page.getByRole('button',{name:'Create Order',exact:true}).click();
 await page.getByRole('button',{name:/Start a new inquiry/}).click();
 await page.getByRole('heading',{name:'New Order Inquiry',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.active),3);
 assert.equal(await page.getByRole('article',{name:/Order overview/}).count(),6);
 assert.deepEqual(errors,[]);
});

test('unavailable Job Order section has Retry rather than false empty history; successful empty history is distinct',async t=>{
 const{page,errors}=await fixture(t,{jobs:true});await page.waitForFunction(()=>window.active===3);await openHistory(page);
 await page.evaluate(()=>window.missingJobs=true);await release(page);
 await page.getByRole('button',{name:'Retry Job Orders',exact:true}).waitFor();
 assert.equal(await page.getByText('No job orders yet.',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'Reorder',exact:true}).count(),0);
 await page.evaluate(()=>window.missingJobs=false);await page.getByRole('button',{name:'Retry Job Orders',exact:true}).click();
 await page.getByRole('button',{name:'Reorder',exact:true}).first().waitFor();
 assert.equal(await page.getByRole('button',{name:'Reorder',exact:true}).count(),6);
 await page.evaluate(()=>window.jobs=false);await revalidate(page);
 await page.getByText('No job orders yet.',{exact:true}).waitFor();assert.deepEqual(errors,[]);
});

test('active Reorder quantities survive held automatic revalidation and failed read/Retry without permitting unavailable confirmation',async t=>{
 const{page,errors}=await fixture(t,{jobs:true});await release(page);await settled(page);await openHistory(page);
 await page.getByRole('row').filter({has:page.getByRole('cell',{name:'JO-31',exact:true})}).getByRole('button',{name:'Reorder',exact:true}).click();
 const quantity=page.getByLabel('Quantity for Filter 31');await quantity.fill('25');await page.getByLabel('Quantity for Second filter').fill('30');
 const confirm=page.getByRole('button',{name:'Confirm Reorder',exact:true});assert.equal(await confirm.isEnabled(),true);
 await page.evaluate(()=>window.hold=true);await revalidate(page);await page.waitForFunction(()=>window.active===3);
 assert.equal(await quantity.inputValue(),'25');assert.equal(await confirm.isEnabled(),true);
 await page.evaluate(()=>window.failDetails=true);await release(page);
 await page.getByRole('button',{name:'Retry selected Job Order',exact:true}).waitFor();
 assert.equal(await confirm.isDisabled(),true);assert.equal(await quantity.inputValue(),'25');
 await page.evaluate(()=>window.failDetails=false);await page.getByRole('button',{name:'Retry selected Job Order',exact:true}).click();
 await page.getByRole('button',{name:'Retry selected Job Order',exact:true}).waitFor({state:'hidden'});
 assert.equal(await quantity.inputValue(),'25');assert.equal(await page.getByLabel('Quantity for Second filter').inputValue(),'30');assert.equal(await confirm.isEnabled(),true);
 await quantity.fill('9');assert.equal(await confirm.isDisabled(),true);await quantity.fill('10.5');assert.equal(await confirm.isDisabled(),true);
 assert.equal(await page.evaluate(()=>window.calls.some(c=>c.method!=='GET')),false);assert.deepEqual(errors,[]);
});

for(const partial of [false,true])test(`Reorder rejects unavailable product specifications (partial=${partial})`,async t=>{
 const{page,errors}=await fixture(t,{jobs:true});await page.evaluate(partial=>{window.emptySpecs=!partial;window.partialSpecs=partial;},partial);await release(page);await settled(page);await openHistory(page);
 const actions=page.getByRole('button',{name:'Reorder',exact:true});assert.equal(await actions.count(),6);
 for(const action of await actions.all())assert.equal(await action.isDisabled(),true);
 await page.evaluate(()=>{window.emptySpecs=false;window.partialSpecs=false;});
 const row=page.getByRole('row').filter({has:page.getByRole('cell',{name:'JO-31',exact:true})});
 await row.getByRole('button',{name:'Retry product specifications',exact:true}).click();
 await page.waitForFunction(()=>Array.from(document.querySelectorAll('tr')).find(row=>row.textContent.includes('JO-31'))?.querySelector('button')?.disabled===false);
 assert.equal(await page.getByRole('heading',{name:'Confirm Reorder Quantities',exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>window.calls.some(c=>c.method!=='GET')),false);assert.deepEqual(errors,[]);
});

test('changed selected specifications block Reorder without clearing its quantity draft',async t=>{
 const{page,errors}=await fixture(t,{jobs:true});await release(page);await settled(page);await openHistory(page);
 await page.getByRole('row').filter({has:page.getByRole('cell',{name:'JO-31',exact:true})}).getByRole('button',{name:'Reorder',exact:true}).click();
 await page.getByLabel('Quantity for Filter 31').fill('25');await page.getByLabel('Quantity for Second filter').fill('30');
 await page.evaluate(()=>window.specChange=true);await revalidate(page);
 await page.getByText('The selected Job Order or its product specifications changed or are unavailable. Close and select the Job Order again.',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Quantity for Filter 31').inputValue(),'25');
 assert.equal(await page.getByRole('button',{name:'Confirm Reorder',exact:true}).isDisabled(),true);assert.deepEqual(errors,[]);
});
