import { before, after, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Real mounted React providers and Warehouse Dashboard. Entirely in-memory
// document and fetch fixtures: no development server or database connection.
let browser, bundle;
before(async () => {
  bundle = (await build({ stdin: { resolveDir: process.cwd(), loader:'tsx', contents: `
    import React from 'react'; import {createRoot} from 'react-dom/client';
    import {enableRealRequests} from './src/app/api/client.ts';
    import {SessionProvider} from './src/app/store/session.tsx';
    import {OrdersProvider} from './src/app/store/orders.tsx';
    import {MaterialsProvider,useMaterials} from './src/app/store/materials.tsx';
    import {NotificationsProvider,useNotifications} from './src/app/store/notifications.tsx';
    import {Dashboard} from './src/app/components/Dashboard.tsx';
    import {NotificationBell} from './src/app/components/NotificationBell.tsx';
    import {NotificationsCenter} from './src/app/components/NotificationsCenter.tsx';
    enableRealRequests(true);
    const root=createRoot(document.getElementById('root'));
    function Probe({role,screen}) {
      const n=useNotifications(), i=useMaterials();
      window.state={list:n.notifications,loading:n.loading,error:n.error,marking:n.marking,
        materials:i.rawMaterials,inventoryError:i.inventoryError};
      window.actions={refresh:n.refresh,mark:()=>n.markRead('1',role),
        sync:()=>i.synchronizeInventory(),inventoryRefresh:i.refreshInventory};
      return screen==='dashboard'?<Dashboard variant={role}/>:screen==='center'?<NotificationsCenter/>:<NotificationBell/>;
    }
    window.render=(role='warehouse',userId='10',screen='probe')=>root.render(
      <SessionProvider mode='real' role={role} userId={userId} name='Fixture employee'>
       <OrdersProvider mode='real'><MaterialsProvider mode='real'>
        <NotificationsProvider mode='real'><Probe role={role} screen={screen}/></NotificationsProvider>
       </MaterialsProvider></OrdersProvider>
      </SessionProvider>);
    window.closeRoot=()=>root.unmount(); window.render();
  `}, bundle:true, write:false, format:'iife', platform:'browser', jsx:'automatic',
  define:{'import.meta.env.DEV':'false'} })).outputFiles[0].text;
  browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();});

const notification=(title='First',isRead=false)=>({items:[{id:'1',title,message:'Fixture message',createdAt:'2026-12-06T01:00:00Z',isRead}],total:1,page:1,pageSize:100});
const dashboard=(count=17)=>({trackedRawMaterialItems:count,finishedGoods:{recordedItems:2,totalQuantity:'12.5000'},
  lowStock:{confirmedItems:0,unverifiedItems:1,complete:false},lowStockAlerts:[],topClientsByOrders:{total:0,items:[]},readyForDispatch:{total:'0',items:[]},recentActivity:[]});
const material=(name)=>({materials:[{id:'9007199254740993',itemCode:'FIXTURE',name,category:'filter_media',unit:'kg',referenceUnitPrice:'10.0000',approvedCostingPrice:null,threshold:'3.0000',qtyInStock:'4.0000'}],finishedGoods:[]});

async function pageFor(t) {
  const page=await browser.newPage(); t.after(()=>page.close());
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.goto('http://step411k.test');
  await page.evaluate(()=>{
    window.calls=[]; window.held=[]; window.hold={}; window.fail={}; window.responses={}; window.aborts=[];
    window.tick=0; const epoch=Date.now(); Date.now=()=>epoch+window.tick;
    let next=0; window.timers=new Map();
    window.setInterval=(fn,ms)=>{const id=++next;window.timers.set(id,{fn,ms});return id;};
    window.clearInterval=id=>window.timers.delete(id);
    window.advance=ms=>{window.tick+=ms;};
    window.visible=true;
    Object.defineProperty(document,'visibilityState',{get:()=>window.visible?'visible':'hidden'});
    window.fetch=(path,options)=>{
      const key=path.includes('/notifications')?'notifications':path==='/api/inventory'?'inventory':'dashboard';
      window.calls.push({key,path,method:options.method});
      const onAbort=()=>window.aborts.push(key);
      options.signal.addEventListener('abort',onAbort,{once:true});
      const data=structuredClone(window.responses[key]);
      const fail=window.fail[key];
      const respond=()=>{options.signal.removeEventListener('abort',onAbort);return new Response(JSON.stringify(fail?{success:false,message:'Temporary failure'}:{success:true,data}),{status:fail?503:200,headers:{'Content-Type':'application/json'}});};
      if(options.method==='PATCH')return Promise.resolve(new Response(JSON.stringify({success:true,data:{notificationId:'1',isRead:true}})));
      if(window.hold[key])return new Promise(resolve=>window.held.push({key,release:()=>resolve(respond())}));
      return Promise.resolve(respond());
    };
  });
  await page.evaluate(({n,d,i})=>{window.responses={notifications:n,dashboard:d,inventory:i};},{n:notification(),d:dashboard(),i:material('Initial inventory')});
  await page.addScriptTag({content:bundle});
  await page.waitForFunction(()=>window.state?.list.length===1 && window.state.materials.length===1);
  return page;
}
const count=(page,key)=>page.evaluate(k=>window.calls.filter(c=>c.key===k&&c.method==='GET').length,key);
const settle=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));

test('notifications initial load, coalescing, throttle, focus, visibility and 60-second maintenance',async t=>{
  const p=await pageFor(t); assert.equal(await count(p,'notifications'),1);
  assert.deepEqual(await p.evaluate(()=>[...window.timers.values()].map(t=>t.ms)),[60000]);
  await p.evaluate(()=>{window.actions.refresh();window.dispatchEvent(new Event('focus'));});
  await settle(p); assert.equal(await count(p,'notifications'),1);
  await p.evaluate(()=>{window.advance(15000);window.hold.notifications=true;window.dispatchEvent(new Event('focus'));});
  await p.waitForFunction(()=>window.held.length===1);
  await p.evaluate(()=>{window.actions.refresh();window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});
  await settle(p); assert.equal(await count(p,'notifications'),2);
  await p.evaluate(()=>{window.hold.notifications=false;window.held.splice(0).forEach(x=>x.release());});await settle(p);
  await p.evaluate(()=>{window.visible=false;window.advance(60000);[...window.timers.values()].forEach(t=>t.fn());window.dispatchEvent(new Event('focus'));});
  await settle(p);assert.equal(await count(p,'notifications'),2);
  await p.evaluate(()=>{window.visible=true;document.dispatchEvent(new Event('visibilitychange'));});
  await p.waitForFunction(()=>window.calls.filter(c=>c.key==='notifications').length===3);
  await p.evaluate(()=>{window.advance(60000);[...window.timers.values()].forEach(t=>t.fn());});
  await p.waitForFunction(()=>window.calls.filter(c=>c.key==='notifications').length===4);
  await p.evaluate(()=>window.closeRoot());assert.equal(await p.evaluate(()=>window.timers.size),0);
  const before=await count(p,'notifications');
  await p.evaluate(()=>{window.advance(60000);window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});
  await settle(p);assert.equal(await count(p,'notifications'),before);
});

test('read-state mutation rejects an older automatic snapshot and preserves unread state',async t=>{
  const p=await pageFor(t);
  await p.getByRole('button',{name:'Notifications (1 unread)',exact:true}).waitFor();
  await p.evaluate(()=>{window.advance(15000);window.hold.notifications=true;window.actions.refresh();});
  await p.waitForFunction(()=>window.held.length===1);
  await p.evaluate(()=>{window.responses.notifications.items[0].isRead=true;window.actions.mark();});
  await p.waitForFunction(()=>window.state.list[0].read===true);
  await p.evaluate(()=>{window.hold.notifications=false;window.held.splice(0).forEach(x=>x.release());});
  await p.waitForFunction(()=>window.calls.filter(c=>c.key==='notifications'&&c.method==='GET').length===3&&!window.state.marking);
  await settle(p);assert.equal(await p.evaluate(()=>window.state.list[0].read),true);
  await p.getByRole('button',{name:'Notifications (0 unread)',exact:true}).waitFor();
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.method==='PATCH').length),1);
});

test('notifications preserve snapshots on failure and contextual Retry restores them without clearing filters',async t=>{
  const p=await pageFor(t); await p.evaluate(()=>window.render('warehouse','10','center'));
  const search=p.getByPlaceholder('Search notifications...');await search.fill('First');
  await p.evaluate(()=>{window.fail.notifications=true;window.advance(15000);window.dispatchEvent(new Event('focus'));});
  await p.waitForFunction(()=>!!window.state.error);
  assert.equal(await p.evaluate(()=>window.state.list[0].title),'First');assert.equal(await search.inputValue(),'First');
  await p.evaluate(()=>window.fail.notifications=false);await p.getByRole('button',{name:'Retry notifications'}).click();
  await p.waitForFunction(()=>!window.state.error);assert.equal(await search.inputValue(),'First');
});

test('account and role changes discard old notification/inventory responses and prohibit unsupported notification roles',async t=>{
  const p=await pageFor(t);
  await p.evaluate(()=>{window.hold.notifications=true;window.hold.inventory=true;window.advance(15000);window.actions.refresh();window.actions.inventoryRefresh();});
  await p.waitForFunction(()=>window.held.length===2);
  await p.evaluate(({n,i})=>{window.hold={};window.responses.notifications=n;window.responses.inventory=i;window.render('warehouse','11');},{n:notification('New account'),i:material('New inventory')});
  await p.waitForFunction(()=>window.state.list[0]?.title==='New account'&&window.state.materials[0]?.name==='New inventory');
  await p.evaluate(()=>window.held.splice(0).forEach(x=>x.release()));await settle(p);
  assert.equal(await p.evaluate(()=>window.state.list[0].title),'New account');
  assert.equal(await p.evaluate(()=>window.state.materials[0].name),'New inventory');
  assert.ok(await p.evaluate(()=>window.aborts.includes('inventory')&&window.aborts.includes('notifications')));
  const beforeLogistics=await count(p,'notifications');await p.evaluate(()=>window.render('logistics','11'));await p.waitForFunction(()=>window.state.list.length===1);assert.equal(await count(p,'notifications'),beforeLogistics+1);
  for(const role of ['admin','client']){
    const before=await count(p,'notifications');await p.evaluate(r=>window.render(r,'11'),role);await settle(p);
    assert.equal(await count(p,'notifications'),before,role);assert.equal(await p.evaluate(()=>window.state.list.length),0);
  }
  await p.evaluate(()=>window.render('sales','12'));await p.waitForFunction(()=>window.state.list.length===1);
  assert.match(await p.evaluate(()=>window.calls.filter(c=>c.key==='notifications').at(-1).path),/^\/api\/sales\/notifications/);
});

test('mounted Warehouse Dashboard presents authoritative KPIs, auto refreshes, preserves failure snapshots and scopes accounts',async t=>{
  const p=await pageFor(t);await p.evaluate(()=>window.render('warehouse','10','dashboard'));
  await p.getByText('12.5 pcs',{exact:true}).waitFor();assert.equal(await count(p,'dashboard'),1);
  assert.match(await p.locator('[aria-label="Warehouse summary"]').textContent(),/17/);
  await p.evaluate(()=>{window.responses.dashboard.trackedRawMaterialItems=23;window.advance(15000);document.dispatchEvent(new Event('visibilitychange'));});
  await p.waitForFunction(()=>document.querySelector('[aria-label="Warehouse summary"]').textContent.includes('23'));
  await p.evaluate(()=>{window.fail.dashboard=true;window.advance(60000);[...window.timers.values()].forEach(t=>t.fn());});
  await p.getByText('Refresh failed. Showing last confirmed Warehouse records.').waitFor();
  assert.match(await p.locator('[aria-label="Warehouse summary"]').textContent(),/23/);
  await p.evaluate(()=>{window.hold.dashboard=true;window.render('warehouse','99','dashboard');});
  await p.getByRole('status').filter({hasText:'Loading Warehouse records...'}).waitFor();
  const text=await p.locator('[aria-label="Warehouse summary"]').textContent();assert.ok(!text.includes('23'));assert.match(text,/—/);
  await p.evaluate(()=>window.closeRoot());assert.equal(await p.evaluate(()=>window.timers.size),0);
});

test('provider inventory synchronization coalesces fresh reads, remains awaitable and preserves snapshots on failure',async t=>{
  const p=await pageFor(t);
  await p.evaluate(()=>{window.hold.inventory=true;window.actions.inventoryRefresh();});
  await p.waitForFunction(()=>window.held.length===1);
  await p.evaluate(()=>{window.responses.inventory.materials[0].name='Fresh inventory';window.done=0;window.syncs=[window.actions.sync(),window.actions.sync()];window.syncs.forEach(s=>s.then(()=>window.done++));});
  assert.equal(await count(p,'inventory'),2);
  await p.evaluate(()=>{window.hold.inventory=false;window.held.splice(0).forEach(x=>x.release());});
  await p.waitForFunction(()=>window.done===2&&window.state.materials[0]?.name==='Fresh inventory');assert.equal(await count(p,'inventory'),3);
  await p.evaluate(async()=>{window.fail.inventory=true;try{await window.actions.sync();}catch{window.syncRejected=true;}});
  assert.equal(await p.evaluate(()=>window.syncRejected),true);assert.equal(await p.evaluate(()=>window.state.materials[0].name),'Fresh inventory');
});

test('consumer replacement keeps shared inventory work alive; provider unmount rejects reconciliation',async t=>{
  const p=await pageFor(t);
  await p.evaluate(()=>{window.hold.inventory=true;window.syncError='';window.actions.sync().catch(e=>window.syncError=e.message);});
  await p.waitForFunction(()=>window.held.length===1);
  await p.evaluate(()=>window.render('warehouse','10','center'));await settle(p);
  assert.equal(await p.evaluate(()=>window.aborts.filter(k=>k==='inventory').length),0);
  await p.evaluate(()=>window.closeRoot());
  await p.waitForFunction(()=>window.syncError.includes('closed'));
  assert.equal(await p.evaluate(()=>window.aborts.filter(k=>k==='inventory').length),1);
});

test('all approved employee notification roles load without expanding read permissions',async t=>{
  const p=await pageFor(t);
  for(const role of ['production','operations','owner','accounting']){
    const before=await count(p,'notifications');await p.evaluate(r=>window.render(r,'20'),role);
    await p.waitForFunction(r=>window.state.list[0]?.recipients[0]===r,role);
    assert.equal(await count(p,'notifications'),before+1,role);
  }
  assert.equal(await p.evaluate(()=>window.calls.filter(c=>c.method==='PATCH').length),0);
});

test('Warehouse rejects malformed KPI data, displays unavailable dashes and recovers through contextual Retry',async t=>{
  const p=await pageFor(t);
  await p.evaluate(()=>{window.responses.dashboard.finishedGoods.totalQuantity=null;window.render('warehouse','10','dashboard');});
  await p.getByRole('alert').filter({hasText:'Warehouse data is unavailable.'}).waitFor();
  assert.match(await p.locator('[aria-label="Warehouse summary"]').textContent(),/—/);
  assert.ok(!(await p.locator('[aria-label="Warehouse summary"]').textContent()).includes('12.5 pcs'));
  await p.evaluate(d=>window.responses.dashboard=d,dashboard());
  await p.getByRole('button',{name:'Retry',exact:true}).click();
  await p.getByText('12.5 pcs',{exact:true}).waitFor();
});
