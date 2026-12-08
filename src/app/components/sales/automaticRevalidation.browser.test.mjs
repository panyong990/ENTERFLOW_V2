import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {build} from 'esbuild';
import {chromium} from 'playwright';
let server,browser,base;
before(async()=>{
  const bundle=await build({stdin:{contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{api,enableRealRequests}from'./src/app/api/client.ts';import{useSalesWorkspaceData}from'./src/app/components/sales/useSalesWorkspaceData.ts';import{useOriginalSalesAdapter}from'./src/app/components/sales/useOriginalSalesAdapter.ts';import{SalesProductionCalendarMini}from'./src/app/components/SalesProductionCalendarMini.tsx';
    enableRealRequests(true);
    function Resource(){const[q,setQ]=useState(''),[page,setPage]=useState(1),[open,setOpen]=useState(false),[draft,setDraft]=useState('');const remote=useSalesWorkspaceData('/api/sales/dashboard?q='+q+'&page='+page);return <main><input aria-label="Search" value={q} onChange={e=>setQ(e.target.value)}/><button onClick={()=>setPage(2)}>Page 2</button><button onClick={()=>setOpen(true)}>Edit</button><button onClick={remote.refresh}>Explicit read</button>{open&&<div role="dialog"><textarea aria-label="Draft" value={draft} onChange={e=>setDraft(e.target.value)}/></div>}<div role="status">{remote.loading?'Loading':remote.refreshing?'Updating':'Ready'}</div>{remote.error&&<div role="alert">{remote.error}<button onClick={remote.refresh}>Retry</button></div>}<output>{remote.data?.value}</output><span>Current page {page}</span><div style={{height:2000}}/></main>}
    function Pipeline(){
      const a=useOriginalSalesAdapter();
      React.useEffect(()=>{
        const releases=(a.rows??[]).map(row=>a.details.watchOrder(row.id));
        return()=>releases.forEach(release=>release());
      },[a.details.watchOrder,a.details.scope,(a.rows??[]).map(row=>row.id).join(',')]);
      const pending=(a.rows??[]).some(row=>!a.details.records[row.id]&&!a.details.errors[row.id]);
      return <main><button onClick={a.refresh}>Reconcile list</button><button onClick={()=>a.refreshOrder('1')}>Post mutation read</button><div role="status">{a.loading?'Loading':a.details.loading||pending?'Details':'Ready'}</div><output>{JSON.stringify(a.details.records)}</output><aside>{JSON.stringify(a.details.errors)}</aside>{a.error&&<div role="alert">{a.error}</div>}<span>{a.rows?.length ?? 0} rows</span></main>;
    }
    createRoot(document.getElementById('root')).render(location.pathname==='/pipeline'?<Pipeline/>:location.pathname==='/calendar'?<SalesProductionCalendarMini dueDate="2026-12-10"/>:<Resource/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'true'},plugins:[{name:'session-fixture',setup(b){b.onResolve({filter:/\/store\/session$/},a=>({path:a.path,namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({resolveDir:process.cwd(),loader:'js',contents:`import{useState,useEffect}from'react';export function useSession(){const[id,setId]=useState('9');useEffect(()=>{const f=()=>setId('10');window.addEventListener('test-session',f);return()=>window.removeEventListener('test-session',f);},[]);return {mode:location.search==='?demo'?'demo':'real',role:location.search==='?owner'?'owner':'sales',userId:id};}`}));}}]});
  server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<div id="root"></div><script>'+bundle.outputFiles[0].text+'</script>');});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));});
const row=n=>({id:String(n),clientId:'29',reference:'INQ-'+n,companyName:'Client '+n,stageCode:'inquiry',updatedAt:'same',paymentTermCode:'NET15',submittedAt:'2026-12-01',archived:false});
const detail=r=>({...r,items:[{id:r.id,quantity:2,filterName:'Filter'}],quotations:[],purchaseOrders:[],jobOrders:[],invoices:[],payments:[],requests:[]});
const send=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data}:{success:false,message:'Synthetic read unavailable'})});
async function open(t,path='/resource',custom){
  const page=await browser.newPage({viewport:{width:1100,height:700}});page.setDefaultTimeout(6000);t.after(()=>page.close());
  await page.addInitScript(()=>{
    const now=Date.now;let offset=0;Date.now=()=>now()+offset;window.advance=ms=>offset+=ms;
    const interval=window.setInterval.bind(window),clear=window.clearInterval.bind(window),ticks=new Map();window.setInterval=(fn,ms,...args)=>{const id=interval(fn,ms,...args);if(ms===60000)ticks.set(id,fn);return id;};window.clearInterval=id=>{ticks.delete(id);clear(id);};window.tick=()=>{for(const fn of [...ticks.values()])fn();};window.hidden=false;Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.hidden?'hidden':'visible'});
  });
  const calls=[],records=Array.from({length:8},(_,i)=>row(i+1));
  await page.route('**/api/**',async route=>{
    const url=new URL(route.request().url()),call={path:url.pathname,query:Object.fromEntries(url.searchParams)};calls.push(call);assert.equal(route.request().method(),'GET');
    if(custom&&await custom(route,{call,records,calls}))return;
    if(call.path==='/api/sales/orders')return send(route,{items:records,total:records.length,page:1,pageSize:100});
    const match=/\/orders\/(\d+)$/.exec(call.path);if(match)return send(route,detail(records.find(r=>r.id===match[1])));
    if(call.path==='/api/sales/production-calendar')return send(route,{items:[],total:0,page:1,pageSize:100});
    return send(route,{value:call.query.q||'Snapshot '+calls.length});
  });await page.goto(base+path);return {page,calls,records};
}
const waitReady=page=>page.getByRole('status').filter({hasText:/^Ready$/}).waitFor();
test('Sales read events throttle/coalesce; hidden tabs do no background work; visible interval refreshes',async t=>{
  const {page,calls}=await open(t);await waitReady(page);assert.equal(calls.length,1);
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(70);assert.equal(calls.length,1);
  await page.evaluate(()=>{window.advance(16000);window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(100);assert.equal(calls.length,2);
  await page.evaluate(()=>{window.hidden=true;window.advance(60000);window.tick();window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(100);assert.equal(calls.length,2);
  await page.evaluate(()=>{window.hidden=false;document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(100);assert.equal(calls.length,3);
});
test('background failures retain snapshot, search/page/scroll/open modal and unsaved draft; Retry recovers',async t=>{
  let fail=false;const {page,calls}=await open(t,'/resource',async(route,{call})=>{if(fail){await send(route,null,503);return true;}return false;});await waitReady(page);
  await page.getByRole('textbox',{name:'Search',exact:true}).fill('kept filter');await page.getByRole('button',{name:'Page 2'}).click();await waitReady(page);await page.getByRole('button',{name:'Edit',exact:true}).click();await page.getByRole('textbox',{name:'Draft',exact:true}).fill('unsaved costing and calendar notes');await page.evaluate(()=>window.scrollTo(0,220));const scroll=await page.evaluate(()=>window.scrollY);fail=true;
  await page.evaluate(()=>{window.advance(60000);window.tick();});await page.getByRole('alert').waitFor();assert.equal(await page.locator('output').textContent(),'kept filter');assert.equal(await page.getByRole('textbox',{name:'Search',exact:true}).inputValue(),'kept filter');assert.equal(await page.getByRole('textbox',{name:'Draft',exact:true}).inputValue(),'unsaved costing and calendar notes');assert.equal(await page.getByRole('dialog').count(),1);assert.match(await page.locator('main').textContent(),/Current page 2/);assert.ok(Math.abs(await page.evaluate(()=>window.scrollY)-scroll)<=32,'Scroll stays anchored when the contextual error row appears');assert.equal(calls.at(-1).query.page,'2');
  fail=false;await page.getByRole('button',{name:'Retry',exact:true}).click();await waitReady(page);assert.equal(await page.getByRole('alert').count(),0);
});
test('superseded filter responses and old-session snapshots are discarded',async t=>{
  const {page}=await open(t,'/resource',async(route,{call})=>{if(call.query.q==='old'){await new Promise(resolve=>setTimeout(resolve,500));try{await send(route,{value:'Obsolete'});}catch{}return true;}return false;});await waitReady(page);await page.getByRole('textbox',{name:'Search',exact:true}).fill('old');await page.waitForTimeout(80);await page.getByRole('textbox',{name:'Search',exact:true}).fill('new');await waitReady(page);await page.waitForTimeout(550);assert.equal(await page.locator('output').textContent(),'new');await page.evaluate(()=>window.dispatchEvent(new Event('test-session')));await waitReady(page);assert.equal(await page.locator('output').textContent(),'new');
});
test('forced explicit refresh during an active read queues one reconciliation and does not overlap',async t=>{
  let active=0,max=0;const {page,calls}=await open(t,'/resource',async route=>{active++;max=Math.max(max,active);await new Promise(resolve=>setTimeout(resolve,180));active--;await send(route,{value:'Read'});return true;});await page.getByRole('button',{name:'Explicit read'}).click();await page.getByRole('button',{name:'Explicit read'}).click();await page.waitForTimeout(650);assert.equal(max,1);assert.equal(calls.length,2);await waitReady(page);
});
test('workspace adapter reuses fresh details, refreshes changed/new rows immediately and preserves explicit refresh',async t=>{
  const {page,calls,records}=await open(t,'/pipeline');await waitReady(page);assert.equal(calls.filter(c=>/\/orders\/\d+$/.test(c.path)).length,8);
  await page.getByRole('button',{name:'Reconcile list'}).click();await waitReady(page);await page.waitForTimeout(100);assert.equal(calls.filter(c=>/\/orders\/\d+$/.test(c.path)).length,8);
  records[0].updatedAt='changed';records.push(row(9));await page.getByRole('button',{name:'Reconcile list'}).click();await page.getByText('9 rows',{exact:true}).waitFor();await waitReady(page);assert.equal(calls.filter(c=>/\/orders\/\d+$/.test(c.path)).length,10);
  await page.getByRole('button',{name:'Post mutation read'}).click();await page.waitForTimeout(150);assert.equal(calls.filter(c=>c.path.endsWith('/orders/1')).length,3);assert.ok(calls.filter(c=>c.path==='/api/sales/orders').length>=4);
});
test('pipeline revalidates related departmental detail after TTL even when inquiry timestamp stays unchanged',async t=>{
  const {page,calls}=await open(t,'/pipeline');await waitReady(page);await page.evaluate(()=>{window.advance(61000);window.tick();});await page.waitForTimeout(200);await waitReady(page);assert.equal(calls.filter(c=>/\/orders\/\d+$/.test(c.path)).length,16);
});
test('pipeline detail failures retain prior records and recover on explicit retry',async t=>{
  let fail=false;const {page}=await open(t,'/pipeline',async(route,{call})=>{if(fail&&call.path.endsWith('/orders/1')){await send(route,null,503);return true;}return false;});await waitReady(page);const before=await page.locator('output').textContent();fail=true;await page.getByRole('button',{name:'Post mutation read'}).click();await page.waitForTimeout(150);assert.match(await page.locator('aside').textContent(),/could not be updated/);assert.equal(await page.locator('output').textContent(),before);fail=false;await page.getByRole('button',{name:'Post mutation read'}).click();await page.waitForTimeout(150);assert.equal(await page.locator('aside').textContent(),'{}');
});
test('mini calendar refresh preserves chosen month/day and stays read-only',async t=>{
  const {page,calls}=await open(t,'/calendar');await page.getByText('View Production Calendar',{exact:true}).click();await page.getByRole('button',{name:'Next month'}).click();await page.getByRole('heading',{name:'January 2027',exact:true}).waitFor();await page.waitForTimeout(100);const before=calls.length;await page.evaluate(()=>{window.advance(61000);window.tick();});await page.waitForTimeout(150);assert.ok(calls.length>before);await page.getByRole('heading',{name:'January 2027',exact:true}).waitFor();assert.ok(calls.at(-1).query.dueFrom.startsWith('2027-01'));
});
test('Sales automatic scheduler is disabled for Owner and Demo consumers of the shared read hook',async t=>{
  for(const mode of ['owner','demo']){const {page,calls}=await open(t,'/resource?'+mode);await waitReady(page);const before=calls.length;await page.evaluate(()=>{window.advance(61000);window.tick();window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(80);assert.equal(calls.length,before);}
});

test('pipeline rejects an overlapping last page and can reload the complete snapshot',async t=>{
  let overlaps=true;
  const population=Array.from({length:101},(_,i)=>row(i+1));
  const {page,calls}=await open(t,'/pipeline',async(route,{call})=>{
    if(call.path==='/api/sales/orders'){
      const pageNumber=Number(call.query.page);
      const items=pageNumber===1?population.slice(0,100):[population[overlaps?99:100]];
      await send(route,{items,total:101,page:pageNumber,pageSize:100});
      return true;
    }
    const match=/\/orders\/(\d+)$/.exec(call.path);
    if(!match)return false;
    await send(route,detail(population[Number(match[1])-1]));
    return true;
  });
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByText('0 rows',{exact:true}).count(),1);
  assert.equal(calls.filter(c=>/\/orders\/\d+$/.test(c.path)).length,0);
  overlaps=false;
  await page.getByRole('button',{name:'Reconcile list'}).click();
  await page.getByText('101 rows',{exact:true}).waitFor();
  assert.equal(await page.getByRole('alert').count(),0);
});
