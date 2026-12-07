import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
let server,browser,base;
const names=['Molding','Cutting of Steel Plate','Spotting of Filter Core','Assembling','Inserting of Filter Media','Trimming','Top/Bottom Cap Sealing (Heating)','Gasket / O-Ring Fitting','Quality / Product Inspection'];
before(async()=>{
  const bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{ProductionFloor}from'./src/app/components/ProductionFloor.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<ProductionFloor/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},define:{'import.meta.env.DEV':'true'},plugins:[{name:'isolated-contexts',setup(b){
    b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({loader:'js',contents:"export default '/unused-worker.mjs'"}));
    b.onResolve({filter:/\/store\/(session|orders|notifications)$/},a=>({path:a.path,namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({loader:'js',contents:a.path.endsWith('/notifications')?`export const notificationDestination=()=>null;export const notificationStyle=()=>({});export const useNotifications=()=>({unreadFor:()=>[],isReadFor:()=>false,items:[],unreadCount:0,push(){throw Error('No notification writes')}});`:a.path.endsWith('/session')?`export const useSession=()=>({mode:location.search==='?demo'?'demo':'real',role:'production',userId:'9'});`:`export const PRODUCTION_STAGES=${JSON.stringify(names)};export const useOrders=()=>({completedJOs:[{id:'demo',code:'DEMO-JO',joNumber:'DEMO-JO',clientName:'Demo client',stage:'in_production',products:[{type:'Demo product',qty:3}]}]});export const poNumberForDisplay=()=> 'WRONG LEGACY PO';export const stageColor={jo:{bg:'white',fg:'black'},in_production:{bg:'white',fg:'black'}};export const stageLabel={jo:'Active',in_production:'In Production'};`}));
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
  const errors=[];page.on('pageerror',e=>errors.push(e.message));const calls=[],records=Array.from({length:180},(_,index)=>job(index+1));
  await page.route('**/api/**',async route=>{
    const request=route.request(),url=new URL(request.url());calls.push({path:url.pathname,query:Object.fromEntries(url.searchParams),method:request.method()});
    assert.equal(request.method(),'GET');
    if(custom&&await custom(route,{records,calls}))return;
    if(url.pathname==='/api/phase2/operations/production/summary')return send(route,{activeJobs:88,inProgress:44,overdue:22,completedJobs:44});
    if(url.pathname==='/api/production/job-orders'){
      const q=url.searchParams;let items=[...records];
      if(q.get('q'))items=items.filter(r=>[r.clientName,r.filterName,r.reference].some(v=>v.toLowerCase().includes(q.get('q').toLowerCase())));
      if(q.get('jobStatus')==='active')items=items.filter(active);
      if(q.get('jobStatus')==='completed')items=items.filter(r=>!!r.completedAt);
      if(q.get('jobStatus')==='overdue')items=items.filter(overdue);
      if(q.get('jobStatus')==='inProgress')items=items.filter(r=>active(r)&&!overdue(r));
      if(q.get('dueDate')==='today')items=items.filter(r=>r.productionDueDate===today);
      if(q.get('dueDate')==='upcoming')items=items.filter(r=>r.productionDueDate>today);
      if(q.get('dueDate')==='overdue')items=items.filter(overdue);
      if(q.get('stage')&&q.get('stage')!=='all')items=items.filter(r=>r.currentStageCursor===Number(q.get('stage'))||r.completedAt&&r.currentStageCursor===9&&q.get('stage')==='8');
      const total=items.length,pageNumber=Math.min(Number(q.get('page')),Math.max(1,Math.ceil(total/12)));
      return send(route,{items:items.slice((pageNumber-1)*12,pageNumber*12),total,page:pageNumber,pageSize:12});
    }
    const match=/\/job-orders\/(\d+)$/.exec(url.pathname);
    if(match){const r=records.find(r=>r.id===match[1]);return send(route,{...r,productionEvents:[{id:'1',stageId:'11',stagePosition:0,stageLabel:names[0],action:'done',performedBy:'45',performedByName:'Recorded Operator',occurredAt:'2026-12-01T08:00:00Z'}]});}
    if(url.pathname.endsWith('/sketches'))return send(route,[]);
    return send(route,null,404);
  });
  await page.goto(base+(demo?'?demo':''));await page.waitForTimeout(350);assert.ok((await page.locator('body').textContent()).includes('Showing 1\u201312 of 120 Job Orders.'),JSON.stringify({errors,calls,body:(await page.locator('body').textContent()).slice(0,1000)}));return {page,calls,records};
}

const nav=p=>p.getByRole('navigation',{name:'Job Orders pages'});
const cards=p=>p.locator('[data-card-ref]');
test('Floor: >100 eligible jobs, full unique traversal and bounded authoritative totals',async t=>{
 const {page,calls,records}=await open(t);await nav(page).getByText('Showing 1–12 of 120 Job Orders.').waitFor();const ids=[];
 for(let n=1;n<=10;n++){await nav(page).getByText(`Showing ${(n-1)*12+1}–${n*12} of 120 Job Orders.`).waitFor();ids.push(...await cards(page).allTextContents());if(n<10)await nav(page).getByRole('button',{name:'Next',exact:true}).click();}
 assert.equal(ids.length,120);assert.equal(new Set(ids).size,120);assert.deepEqual([...ids].sort(),records.filter(active).map(r=>r.reference).sort());
 assert.ok(calls.filter(c=>c.path==='/api/production/job-orders').every(c=>c.query.pageSize==='12'&&c.query.view==='floor'));assert.equal(calls.filter(c=>c.method!=='GET').length,0);
});
test('Floor: complete-population search, obsolete response rejection and later-page exact selected target',async t=>{
 let old=false;const {page,calls}=await open(t,{custom:async(route)=>{const u=new URL(route.request().url());if(u.searchParams.get('q')==='Client 1'){old=true;await new Promise(r=>setTimeout(r,600));try{await send(route,{items:[job(1)],total:1,page:1,pageSize:12});}catch{}return true;}return false;}});
 await nav(page).getByText('Showing 1–12 of 120 Job Orders.').waitFor();await nav(page).getByRole('button',{name:'Page 10',exact:true}).click();await page.getByText('Showing 109–120 of 120 Job Orders.').waitFor();const selected=await cards(page).last().textContent();await cards(page).last().click();
 const card=page.locator('.ef-job-card').filter({has:page.locator('[data-card-ref]',{hasText:selected})});await card.getByRole('button',{name:/View Stages/}).click();await page.getByText('Full stage history', {exact:false}).waitFor();assert.ok(calls.some(c=>c.path.endsWith('/'+String(Number(selected.split('-').at(-1))))));
 await page.getByRole('button',{name:/Back to Production Floor|Close/}).first().click();
 await page.getByPlaceholder('Search JO, client, or product...').fill('Client 1');await page.waitForTimeout(100);assert.ok(old);await page.getByPlaceholder('Search JO, client, or product...').fill('Beyond first hundred');await page.getByText('Showing 1–1 of 1 Job Orders.').waitFor();await page.waitForTimeout(750);assert.deepEqual(await cards(page).allTextContents(),['JO-2026-0125']);
});
