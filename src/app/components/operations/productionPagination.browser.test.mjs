import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {installAccountingClock} from '../accounting/revalidationClock.mjs';
let server,browser,base;
const names=['Molding','Cutting of Steel Plate','Spotting of Filter Core','Assembling','Inserting of Filter Media','Trimming','Top/Bottom Cap Sealing (Heating)','Gasket / O-Ring Fitting','Quality / Product Inspection'];
before(async()=>{
  const bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{OperationsProductionFloor}from'./src/app/components/OperationsProductionFloor.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<OperationsProductionFloor/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},define:{'import.meta.env.DEV':'true'},plugins:[{name:'isolated-contexts',setup(b){
    b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'fixture-url'}));
    b.onLoad({filter:/.*/,namespace:'fixture-url'},()=>({loader:'js',contents:"export default '/unused-worker.mjs';"}));
    b.onResolve({filter:/\/store\/(session|orders)$/},a=>({path:a.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path.endsWith('/session')?`export const useSession=()=>({mode:location.search==='?demo'?'demo':'real',role:'operations',userId:'9'});`:`export const PRODUCTION_STAGES=${JSON.stringify(names)};export const useOrders=()=>({completedJOs:[{id:'demo',code:'DEMO-JO',joNumber:'DEMO-JO',clientName:'Demo client',stage:'in_production',products:[{type:'Demo product',qty:3}]}]});export const poNumberForDisplay=()=> 'WRONG LEGACY PO';export const stageColor={jo:{bg:'white',fg:'black'},in_production:{bg:'white',fg:'black'}};export const stageLabel={jo:'Active',in_production:'In Production'};`}));
  }}]});
  server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>'+bundle.outputFiles[0].text+'</script>');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();await new Promise(resolve=>server?.close(resolve));});
const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
const job=n=>({id:String(n),reference:`JO-2026-${String(n).padStart(4,'0')}`,orderId:String(n+1000),clientId:'8',clientName:`Client ${n}`,inquiryReference:`INQ-${n+1000}`,purchaseOrderReference:`PO-${n+500}`,quantity:'6',status:n%3===0?'ready_for_dispatch':n%3===1?'prepared':'in_production',createdAt:`2026-12-01T00:00:00Z`,productionDueDate:n%4===0?'2000-01-01':n%4===1?today:'2099-12-31',requestedDeliveryDate:'2026-12-30',deliveryMethodLabel:'AP Cargo',completedAt:n%3===0?'2026-12-01T00:00:00Z':null,currentStageCursor:n%3===0?9:n%9,currentStageLabel:names[n%9],filterName:n===125?'Beyond first hundred':'Recorded product',filterTypeCode:null,paused:false,poDocumentAvailable:false,productionEvents:[],stages:[],items:[{id:String(n+2000),lineNumber:1,itemName:'Recorded product',quantity:'6',od1:'125.0000',itemCode:'CODE-'+n,enterFilPN:'PN-'+n}],trace:{purchaseOrderReference:`PO-${n+500}`}});
const active=r=>['prepared','in_production'].includes(r.status);
const overdue=r=>active(r)&&r.productionDueDate<today;
const send=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data}:{success:false,message:'Production unavailable'})});
async function open(t,{custom,demo=false}={}){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(6500);t.after(()=>page.close());
  await installAccountingClock(page);
  const calls=[],records=Array.from({length:132},(_,index)=>job(index+1));
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url());calls.push({path:url.pathname,query:Object.fromEntries(url.searchParams),method:request.method()});
    assert.equal(request.method(),'GET');
    if(custom&&await custom(route,{records,calls}))return;
    if(url.pathname==='/api/phase2/operations/production/summary')return send(route,{activeJobs:88,inProgress:44,overdue:22,completedJobs:44});
    if(url.pathname==='/api/production/job-orders'){
      const q=url.searchParams;let items=[...records];
      if(q.get('q'))items=items.filter(r=>[r.clientName,r.filterName,r.reference].some(v=>v.toLowerCase().includes(q.get('q').toLowerCase())));
      if(q.get('jobStatus')==='completed')items=items.filter(r=>!!r.completedAt);
      if(q.get('jobStatus')==='overdue')items=items.filter(overdue);
      if(q.get('jobStatus')==='inProgress')items=items.filter(r=>active(r)&&!overdue(r));
      if(q.get('dueDate')==='today')items=items.filter(r=>r.productionDueDate===today);
      if(q.get('dueDate')==='upcoming')items=items.filter(r=>r.productionDueDate>today);
      if(q.get('dueDate')==='overdue')items=items.filter(overdue);
      if(q.get('stage')&&q.get('stage')!=='all')items=items.filter(r=>r.currentStageCursor===Number(q.get('stage'))||r.completedAt&&r.currentStageCursor===9&&q.get('stage')==='8');
      const total=items.length,pageNumber=Math.min(Number(q.get('page')),Math.max(1,Math.ceil(total/6)));
      return send(route,{items:items.slice((pageNumber-1)*6,pageNumber*6),total,page:pageNumber,pageSize:6});
    }
    const match=/\/job-orders\/(\d+)$/.exec(url.pathname);
    if(match){const r=records.find(r=>r.id===match[1]);return send(route,{...r,productionEvents:[{id:'1',stageId:'11',stagePosition:0,stageLabel:names[0],action:'done',performedBy:'45',performedByName:'Recorded Operator',occurredAt:'2026-12-01T08:00:00Z'}]});}
    if(url.pathname.endsWith('/sketches'))return send(route,[]);
    return send(route,null,404);
  });
  await page.goto(base+(demo?'?demo':''));return {page,calls,records};
}
const cards=page=>page.getByRole('region',{name:'Job orders',exact:true}).locator('article');
async function filters(page,{stage='all',status='all',due='all'}={}){
  await page.getByRole('button',{name:'Open production filters'}).click();const dialog=page.getByRole('dialog',{name:'Production filters'});
  const selects=dialog.locator('select');await selects.nth(0).selectOption(stage);await selects.nth(1).selectOption(status);await selects.nth(2).selectOption(due);await dialog.getByRole('button',{name:'Apply Filters'}).click();
}
test('six server records per page, large totals, two-column cards, range/ellipsis and KPI independence',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–6 of 132 job orders.').waitFor();assert.equal(await cards(page).count(),6);assert.match(await page.getByRole('region',{name:'Job orders',exact:true}).getAttribute('class'),/xl:grid-cols-2/);
  const metrics=page.getByRole('region',{name:'Production job order metrics'});assert.match(await metrics.textContent(),/88/);
  await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 7–12 of 132 job orders.').waitFor();assert.equal(await cards(page).count(),6);assert.match(await metrics.textContent(),/88/);assert.equal(await page.getByText('…',{exact:true}).count(),1);
  assert.equal(calls.filter(c=>c.path.endsWith('/summary')).length,1);assert.ok(calls.filter(c=>c.path==='/api/production/job-orders').every(c=>c.query.pageSize==='6'&&c.query.view==='monitoring'));assert.ok(!calls.some(c=>/\/job-orders\/\d/.test(c.path)));
});
test('debounced search reaches records beyond 100 and resets page without changing KPI totals',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–6 of 132 job orders.').waitFor();await page.getByRole('button',{name:'Page 22'}).click();await page.getByText('Showing 127–132 of 132 job orders.').waitFor();
  await page.getByRole('searchbox').fill('Beyond first hundred');await page.getByText('Showing 1–1 of 1 job orders.').waitFor();assert.match(await cards(page).textContent(),/Client 125/);assert.equal(calls.at(-1).query.page,'1');assert.match(await page.getByRole('region',{name:'Production job order metrics'}).textContent(),/88/);
});
test('status, stage and due-date filters go to the server and reset the relevant page',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–6 of 132 job orders.').waitFor();await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 7–12 of 132 job orders.').waitFor();
  await filters(page,{status:'completed',stage:'8'});await page.getByText('Showing 1–6 of 44 job orders.').waitFor();assert.equal(calls.at(-1).query.stage,'8');assert.equal(calls.at(-1).query.jobStatus,'completed');
  await filters(page,{due:'today'});await page.getByText('Showing 1–6 of 33 job orders.').waitFor();assert.equal(calls.at(-1).query.dueDate,'today');assert.equal(calls.at(-1).query.page,'1');
});
test('out-of-range pages clamp when eligible data changes and automatic focus revalidation is preserved',async t=>{
  let shrink=false;
  const {page,calls}=await open(t,{
    custom:async(route,{records})=>{
      const url=new URL(route.request().url());
      if(shrink&&url.pathname==='/api/production/job-orders'){
        const remaining=records.slice(0,126);
        const total=remaining.length;
        const requested=Number(url.searchParams.get('page'));
        const current=Math.min(requested,Math.ceil(total/6));
        await send(route,{
          items:remaining.slice((current-1)*6,current*6),
          total,page:current,pageSize:6
        });
        return true;
      }
      return false;
    }
  });

  const listReads=()=>calls.filter(c=>
    c.path==='/api/production/job-orders'
  ).length;

  const summaryReads=()=>calls.filter(c=>
    c.path.endsWith('/summary')
  ).length;

  await page.getByText('Showing 1\u20136 of 132 job orders.').waitFor();

  await page.getByRole('region',{
    name:'Production job order metrics'
  }).getByText('88',{exact:true}).waitFor();

  await page.getByRole('button',{name:'Page 22'}).click();
  await page.getByText('Showing 127\u2013132 of 132 job orders.').waitFor();

  shrink=true;

  const beforeList=listReads();
  const beforeSummary=summaryReads();

  // Immediate focus must respect the minimum refresh interval.
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(100);

  assert.equal(listReads(),beforeList);
  assert.equal(summaryReads(),beforeSummary);

  // Advance only the synthetic clock, not production configuration.
  // No manual Retry or forced refresh substitutes for focus.
  try {
    const [listResponse,summaryResponse]=await Promise.all([
      page.waitForResponse(response=>{
        const url=new URL(response.url());
        return url.pathname==='/api/production/job-orders' &&
          url.searchParams.get('page')==='22' &&
          response.request().method()==='GET';
      }),
      page.waitForResponse(response=>
        new URL(response.url()).pathname.endsWith('/summary') &&
        response.request().method()==='GET'
      ),
      page.evaluate(()=>{
        window.accountingAdvance(16_000);
        window.dispatchEvent(new Event('focus'));
      })
    ]);

    assert.equal(listResponse.status(),200);
    assert.equal(summaryResponse.status(),200);

    const confirmed=(await listResponse.json()).data;
    assert.equal(confirmed.total,126);
    assert.equal(confirmed.page,21);
    assert.deepEqual(
      confirmed.items.map(item=>item.id),
      ['121','122','123','124','125','126']
    );

    await page.getByText('Showing 121\u2013126 of 126 job orders.').waitFor();

    await cards(page).nth(5).waitFor();
    assert.equal(await cards(page).count(),6);
    assert.equal(await page.getByRole('button',{
      name:'Next',exact:true
    }).isDisabled(),true);

    assert.ok(listReads()>beforeList);
    assert.ok(summaryReads()>beforeSummary);
    assert.ok(calls.every(call=>call.method==='GET'));

  } catch(error) {
    console.log('OPERATIONS READ TRACE:',JSON.stringify(calls));
    console.log('OPERATIONS UI:',(await page.locator('body').innerText()).slice(0,6000));
    throw error;
  }
});
test('obsolete filter response cannot replace the newer page',async t=>{
  let pending=false;
  const {page}=await open(t,{custom:async route=>{if(new URL(route.request().url()).searchParams.get('q')==='Client 131'){
    pending=true;await new Promise(resolve=>setTimeout(resolve,900));try{await send(route,{items:[job(131)],total:1,page:1,pageSize:6});}catch{}return true;}return false;}});
  await page.getByText('Showing 1–6 of 132 job orders.').waitFor();await page.getByRole('searchbox').fill('Client 131');await page.waitForTimeout(400);assert.ok(pending);await page.getByRole('searchbox').fill('Client 132');await page.getByText('Showing 1–1 of 1 job orders.').waitFor();await page.waitForTimeout(1000);assert.match(await cards(page).textContent(),/Client 132/);assert.doesNotMatch(await cards(page).textContent(),/Client 131/);
});
test('detail drawer preserves PO correction, specifications, attribution, dates and read-only actions',async t=>{
  const {page,calls}=await open(t);await page.getByText('Showing 1–6 of 132 job orders.').waitFor();await page.getByRole('button',{name:'View Details',exact:true}).first().click();const drawer=page.getByRole('dialog',{name:/Job order details/});await drawer.getByText('PO-501',{exact:true}).waitFor();await drawer.locator('details summary').first().click();await drawer.getByText('Recorded Operator',{exact:false}).first().waitFor();
  assert.match(await drawer.textContent(),/125.0000/);assert.match(await drawer.textContent(),/AP Cargo/);assert.doesNotMatch(await drawer.textContent(),/WRONG LEGACY PO/);
  assert.equal(await drawer.getByRole('button',{name:/Start|Advance|Complete JO|Revert/}).count(),0);assert.equal(calls.filter(c=>c.path==='/api/production/job-orders/1').length,1);
  await drawer.getByRole('button',{name:'View JO File'}).click();await page.getByRole('dialog',{name:'Job Order Document',exact:true}).waitFor();
  assert.ok(calls.every(c=>c.method==='GET'));
});

test('Operations detail connects authorized product sketches with exact selected job identity',async t=>{
  const {page,calls}=await open(t,{custom:async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/production/job-orders/1/items/2001/sketches/81'){
      await route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=','base64')});return true;
    }
    if(path==='/api/production/job-orders/1/sketches'){
      await send(route,[{itemId:'2001',productName:'Recorded product',status:'available',fileId:'81',originalFilename:'approved-sketch.png',mimeType:'image/png'}]);return true;
    }
    return false;
  }});
  await page.getByRole('button',{name:'View Details',exact:true}).first().click();
  const drawer=page.getByRole('dialog',{name:/Job order details/});
  await drawer.getByText('approved-sketch.png',{exact:true}).waitFor();
  await drawer.getByRole('button',{name:'View Drawing',exact:true}).click();
  const viewer=page.getByRole('dialog',{name:'Product Drawing',exact:true});
  await viewer.getByAltText('approved-sketch.png').waitFor();
  assert.equal(calls.filter(c=>c.path==='/api/production/job-orders/1/items/2001/sketches/81'&&c.method==='GET').length,1);
  await viewer.getByRole('button',{name:'Close preview'}).click();
  assert.equal(calls.filter(c=>c.path==='/api/production/job-orders/1/sketches').length,1);
  await drawer.getByRole('button',{name:'Close job order details'}).click();
  await page.getByRole('button',{name:'View Details',exact:true}).nth(1).click();
  await drawer.getByText('No Job Order product lines recorded.',{exact:true}).waitFor();
  assert.equal(await drawer.getByText('approved-sketch.png',{exact:true}).count(),0);
  assert.equal(calls.filter(c=>c.path==='/api/production/job-orders/2/sketches').length,1);
  assert.equal(await drawer.getByRole('button',{name:/Start|Advance|Complete JO|Revert/}).count(),0);
  assert.ok(calls.every(c=>c.method==='GET'));
});

test('Operations sketch read failure remains unavailable and Retry uses the same authorized job',async t=>{
  let denied=true;
  const {page,calls}=await open(t,{custom:async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/production/job-orders/1/items/2001/sketches/81'){
      await route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=','base64')});return true;
    }
    if(path==='/api/production/job-orders/1/sketches'){
      await send(route,denied?null:[],denied?403:200);return true;
    }
    return false;
  }});
  await page.getByRole('button',{name:'View Details',exact:true}).first().click();
  const drawer=page.getByRole('dialog',{name:/Job order details/});
  const warning=drawer.getByRole('alert').filter({hasText:'Product sketches could not be loaded.'});
  await warning.waitFor();assert.equal(await drawer.getByRole('button',{name:'View Drawing'}).count(),0);
  denied=false;await warning.getByRole('button',{name:'Retry',exact:true}).click();
  await drawer.getByText('No Job Order product lines recorded.',{exact:true}).waitFor();
  assert.equal(calls.filter(c=>c.path==='/api/production/job-orders/1/sketches').length,2);
  assert.ok(calls.every(c=>c.method==='GET'));
});
test('loading/error/Retry and empty states are distinct; Demo does not send Real API requests',async t=>{
  let fail=true;
  const {page}=await open(t,{custom:async route=>{if(fail&&new URL(route.request().url()).pathname==='/api/production/job-orders'){await new Promise(resolve=>setTimeout(resolve,200));await send(route,null,503);return true;}return false;}});
  await page.getByText('Loading Job Orders…').waitFor();await page.getByRole('alert').filter({hasText:'Production unavailable'}).waitFor();fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Showing 1–6 of 132 job orders.').waitFor();
  await page.getByRole('searchbox').fill('Missing');await page.getByText('No matching job orders',{exact:true}).waitFor();await page.getByText('Showing 0–0 of 0 job orders.').waitFor();assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
  const demo=await open(t,{demo:true});await demo.page.getByText('DEMO-JO',{exact:true}).waitFor();assert.equal(demo.calls.length,0);assert.equal(await demo.page.getByRole('navigation').count(),0);
});
