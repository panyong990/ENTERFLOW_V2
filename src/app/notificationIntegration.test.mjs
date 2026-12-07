import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import React from 'react';
import {transformSync} from 'esbuild';
import {loadNotificationPages,notificationTime,notificationDepartment,notificationLink,notificationTargetId,notificationCategoriesForRole,ownerAnalyticsViewForCategory,shouldToastNotification,watchNotificationRefresh,isClientFacingNotification} from './notificationModel.mjs';
const require=createRequire(import.meta.url);
const record=id=>({id,title:'Quotation sent',message:'QT-001-R01',category:'sales',createdAt:'2026-11-30T00:00:00Z',isRead:false});
const flush=()=>new Promise(resolve=>setImmediate(resolve));

test('notification pages preserve BIGINT identities and refuse duplicate or incomplete snapshots',async()=>{
  const signal=new AbortController().signal;
  assert.deepEqual((await loadNotificationPages(async page=>({page,total:2,items:[record(page===1?'9007199254740993':'2')]}),signal)).map(r=>r.id),['9007199254740993','2']);
  await assert.rejects(loadNotificationPages(async page=>({page,total:3,items:[record('1')]}),signal),/incomplete/);
  await assert.rejects(loadNotificationPages(async page=>({page,total:3,items:[]}),signal),/incomplete/);
  await assert.rejects(loadNotificationPages(async page=>({page,total:1,items:[{...record('1'),isRead:1}]}),signal),/incomplete/);
});
test('department, age labels and safe module routes follow existing notification controls',()=>{
  assert.equal(notificationDepartment('payment'),'payments');assert.equal(notificationDepartment('delivery'),'logistics');
  assert.equal(isClientFacingNotification('payment'),true);assert.equal(isClientFacingNotification('delivery'),true);assert.equal(isClientFacingNotification('production'),false);assert.equal(isClientFacingNotification('warehouse'),false);assert.equal(isClientFacingNotification('unknown'),false);
  assert.equal(notificationTime('2026-11-30T00:00:00Z',Date.parse('2026-11-30T00:05:00Z')),'5 min ago');
  assert.equal(notificationLink('payments','client'),'accounting');assert.equal(notificationLink('sales','sales'),'sales');
  assert.equal(notificationLink('payments','accounting'),'accounting');assert.equal(notificationLink('logistics','accounting'),'delivery-receipts');
  assert.equal(notificationLink('logistics','production'),undefined);
  assert.equal(notificationTargetId({deliveryId:'9007199254740993',invoiceId:'2'}),'9007199254740993');
  assert.equal(notificationTargetId({invoiceId:'2',inquiryId:'1'}),'1');
  assert.equal(notificationLink('warehouse','sales'),'sales');
  assert.equal(notificationTargetId({stockRequestId:'3',inquiryId:'1'}),'3');
});

test('management roles have fixed categories and authorized notification destinations',()=>{
  const expected=['sales','production','warehouse','logistics','payments'];
  assert.deepEqual(notificationCategoriesForRole('owner'),expected);
  assert.deepEqual(notificationCategoriesForRole('operations'),expected);
  assert.equal(notificationLink('sales','operations'),'sales');
  assert.equal(notificationLink('production','operations'),'production');
  assert.equal(notificationLink('production','operations','Completed JO ready for Warehouse'),'waybill');
  assert.equal(notificationLink('warehouse','operations'),'inventory');
  assert.equal(notificationLink('warehouse','operations','Completed JO ready for Warehouse'),'waybill');
  assert.equal(notificationLink('logistics','operations'),'logistics');
  assert.equal(notificationLink('payments','operations'),undefined);
  for(const [category,view] of [['sales','sales'],['production','production'],['warehouse','inventory'],['logistics','logistics'],['payments','payments']]) {
    assert.equal(notificationLink(category,'owner'),'analytics');
    assert.equal(ownerAnalyticsViewForCategory(category),view);
  }
});

test('Owner toasts prioritize supported milestones while Operations retains detailed updates',()=>{
  assert.equal(shouldToastNotification('operations','Manufacturing stage completed'),true);
  assert.equal(shouldToastNotification('owner','All manufacturing stages completed'),true);
  assert.equal(shouldToastNotification('owner','Production material shortage reported'),false,'the current producer does not send this event to Owner');
  for(const title of ['Quotation sent','Payment proof submitted','Job order prepared','Manufacturing stage completed']) assert.equal(shouldToastNotification('owner',title),false);
});

test('Owner and Operations pages remove unnecessary controls but keep errors and automatic refresh',()=>{
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  const provider=readFileSync(new URL('./store/notifications.tsx',import.meta.url),'utf8');
  assert.match(center,/error && <button disabled=\{loading\} onClick=\{\(\) => refresh\?\.\(true\)\}/);
  assert.doesNotMatch(center,/Refresh notifications/);
  assert.match(center,/role !== 'logistics' && role !== 'owner' && role !== 'operations' && <button[\s\S]*?Clear read/);
  assert.match(center,/role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div role="status"/);
  assert.match(center,/role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div className="rounded-md px-4 py-3 font-dm"/);
  assert.match(center,/error \? <p role="alert">\{error\}<\/p>/);
  assert.match(provider,/useWarehouseRevalidation\(\{/);
  assert.match(provider,/revalidation\.request\(force\)/);
  assert.match(provider,/\['sales','logistics','owner','operations'\]/);
});
test('Sales bell and full-page category controls share fixed role categories including empty Warehouse',async()=>{
  assert.deepEqual(notificationCategoriesForRole('sales'),['sales','payments','warehouse']);
  assert.deepEqual(notificationCategoriesForRole('accounting'),['payments','logistics']);
  assert.deepEqual(notificationCategoriesForRole('production'),['production','warehouse']);
  assert.deepEqual(notificationCategoriesForRole('logistics'),['warehouse','logistics']);
  assert.equal(notificationLink('logistics','logistics'),'logistics');
  assert.equal(notificationLink('warehouse','logistics'),'logistics');
  const bell=readFileSync(new URL('./components/NotificationBell.tsx',import.meta.url),'utf8');
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  assert.match(bell,/notificationCategoriesForRole\(role\)/);
  assert.doesNotMatch(bell,/new Set\(items\.map\(\(notification\) => notification\.dept\)\)/);
  assert.match(bell,/No \$\{notificationStyle\(categoryFilter\)\.label\} notifications match these filters/);
  assert.match(center,/\["all", \.\.\.notificationCategoriesForRole\(role\)\]/);
});
test('Accounting bell and full-page category controls stay limited to Payments and Logistics',()=>{
  assert.deepEqual(notificationCategoriesForRole('accounting'),['payments','logistics']);
  const bell=readFileSync(new URL('./components/NotificationBell.tsx',import.meta.url),'utf8');
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  assert.match(bell,/notificationCategoriesForRole\(role\)/);
  assert.match(center,/\["all", \.\.\.notificationCategoriesForRole\(role\)\]/);
  assert.match(center,/role === 'accounting' \|\| role === 'warehouse' \|\| role === 'production' \|\| role === 'logistics' \|\| role === 'owner' \|\| role === 'operations' \? "All Categories"/);
  assert.doesNotMatch(bell,/\['production'|\['warehouse'|\['system'/);
});
test('Warehouse bell and full-page category controls share fixed relevant categories',()=>{
  assert.deepEqual(notificationCategoriesForRole('warehouse'),['sales','production','warehouse']);
  assert.equal(notificationLink('sales','warehouse'),'inventory');
  assert.equal(notificationLink('production','warehouse'),'inventory');
  assert.equal(notificationTargetId({stockRequestId:'31',materialShortageId:'91'}),'31');
  assert.equal(notificationTargetId({materialShortageId:'91',inquiryId:'8'}),'91');
  assert.equal(notificationTargetId({inquiryId:'8',jobOrderId:'88'}),'8');
  const bell=readFileSync(new URL('./components/NotificationBell.tsx',import.meta.url),'utf8');
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  assert.match(bell,/notificationCategoriesForRole\(role\)/);
  assert.match(center,/\["all", \.\.\.notificationCategoriesForRole\(role\)\]/);
  assert.match(center,/role === 'accounting' \|\| role === 'warehouse' \|\| role === 'production' \|\| role === 'logistics' \|\| role === 'owner' \|\| role === 'operations' \? "All Categories"/);
  assert.doesNotMatch(center,/role === 'warehouse'[\s\S]{0,150}(payments|system)/);
});
test('Production uses the single Production Manager role and fixed Production and Warehouse categories',()=>{
  assert.deepEqual(notificationCategoriesForRole('production'),['production','warehouse']);
  assert.equal(notificationLink('production','production'),'production');
  assert.equal(notificationLink('warehouse','production'),'production');
  const login=readFileSync(new URL('./components/Login.tsx',import.meta.url),'utf8');
  const auth=readFileSync(new URL('../../backend/src/services/auth.service.js',import.meta.url),'utf8');
  const bell=readFileSync(new URL('./components/NotificationBell.tsx',import.meta.url),'utf8');
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  assert.match(login,/production: \{ label: "Production Manager"/);
  assert.match(auth,/LOWER\(r\.role_name\) AS roleCode/);
  assert.match(auth,/ua\.full_name AS displayName/);
  assert.match(bell,/notificationCategoriesForRole\(role\)/);
  assert.match(center,/\["all", \.\.\.notificationCategoriesForRole\(role\)\]/);
  assert.match(center,/role === 'accounting' \|\| role === 'warehouse' \|\| role === 'production' \|\| role === 'logistics' \|\| role === 'owner' \|\| role === 'operations' \? "All Categories"/);
});
test('Warehouse Notifications page removes manual controls and informational banners while preserving errors and polling',()=>{
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  const provider=readFileSync(new URL('./store/notifications.tsx',import.meta.url),'utf8');
  assert.match(center,/error && <button disabled=\{loading\} onClick=\{\(\) => refresh\?\.\(true\)\}/);
  assert.doesNotMatch(center,/Refresh notifications/);
  assert.match(center,/realMode && role !== 'sales' && role !== 'accounting' && role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div role="status"/);
  assert.match(center,/role !== 'sales' && role !== 'accounting' && role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <button[\s\S]*?<Trash2 size=\{12\} \/> Clear read/);
  assert.match(center,/role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div className="rounded-md px-4 py-3 font-dm"/);
  assert.match(center,/error \? <p role="alert">\{error\}<\/p>/);
  assert.match(provider,/useWarehouseRevalidation\(\{/);
  assert.match(provider,/revalidation\.request\(force\)/);
  assert.match(provider,/shouldToastNotification\(session\.role,record\.title\)/);
});
test('Production Notifications page removes manual controls and banners while retaining errors and automatic fetching',()=>{
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  const provider=readFileSync(new URL('./store/notifications.tsx',import.meta.url),'utf8');
  assert.match(center,/error && <button disabled=\{loading\} onClick=\{\(\) => refresh\?\.\(true\)\}/);
  assert.doesNotMatch(center,/Refresh notifications/);
  assert.match(center,/role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div role="status"/);
  assert.match(center,/role !== 'accounting' && role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <button[\s\S]*?<Trash2 size=\{12\} \/> Clear read/);
  assert.match(center,/role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div className="rounded-md px-4 py-3 font-dm"/);
  assert.match(center,/error \? <p role="alert">\{error\}<\/p>/);
  assert.match(provider,/useWarehouseRevalidation\(\{/);
  assert.match(provider,/revalidation\.request\(force\)/);
});
test('Warehouse notification destinations open exact existing request, shortage, and dispatch records',()=>{
  const app=readFileSync(new URL('./DemoWorkspace.tsx',import.meta.url),'utf8');
  const inventory=readFileSync(new URL('./components/Inventory.tsx',import.meta.url),'utf8');
  const scanner=readFileSync(new URL('./components/WaybillScanner.tsx',import.meta.url),'utf8');
  const stockRequests=readFileSync(new URL('./components/RealWarehouseStockRequests.tsx',import.meta.url),'utf8');
  const shortages=readFileSync(new URL('./components/RealWarehouseShortages.tsx',import.meta.url),'utf8');
  assert.match(app,/targetStockRequestId=\{role === "warehouse" \? targetStockRequestId : undefined\}/);
  assert.match(app,/targetShortageId=\{role === "warehouse" \? targetInquiryId : undefined\}/);
  assert.match(inventory,/initialRequestId=\{targetStockRequestId\}/);
  assert.match(stockRequests,/initialRequestId=\{initialRequestId\}/);
  assert.match(shortages,/reports\.some\(report => report\.id === initialReportId\)/);
  assert.match(scanner,/ready\.some\(row => row\.id === targetInquiryId\)/);
});
test('Production notifications navigate to the exact Job Order and shortage detail',()=>{
  const app=readFileSync(new URL('./DemoWorkspace.tsx',import.meta.url),'utf8');
  const floor=readFileSync(new URL('./components/ProductionFloor.tsx',import.meta.url),'utf8');
  const shortages=readFileSync(new URL('./components/ProductionShortageControls.tsx',import.meta.url),'utf8');
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  assert.match(app,/targetJobOrderId=\{role === "production" \? targetProductionJobOrderId : undefined\}/);
  assert.match(app,/targetShortageId=\{role === "production" \? targetProductionShortageId : undefined\}/);
  assert.match(floor,/setStageMonitorId\(targetJobOrderId\)/);
  assert.match(floor,/targetShortageId=\{targetShortageId\}/);
  assert.match(shortages,/production-shortage-\$\{targetShortageId\}/);
  assert.match(center,/role === 'production' \? notification\.jobOrderId \?\? notificationTargetId\(notification\)/);
});
test('Logistics notifications retain fixed Warehouse and Logistics categories, exact delivery targeting, and focused select styling',()=>{
  const app=readFileSync(new URL('./DemoWorkspace.tsx',import.meta.url),'utf8');
  const logistics=readFileSync(new URL('./components/Logistics.tsx',import.meta.url),'utf8');
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  const provider=readFileSync(new URL('./store/notifications.tsx',import.meta.url),'utf8');
  assert.deepEqual(notificationCategoriesForRole('logistics'),['warehouse','logistics']);
  assert.match(app,/targetDeliveryId=\{role === "logistics" \? targetLogisticsDeliveryId : undefined\}/);
  assert.match(logistics,/setOpenId\(targetDeliveryId\)/);
  assert.match(logistics,/isCompletedLogisticsShipment\(remote\.detail\)\?'history':'active'/);
  assert.match(provider,/session\.role === 'logistics' \? record\.deliveryId \?\? notificationTargetId\(record\)/);
  assert.match(center,/role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <button/);
  assert.match(center,/role === 'accounting' \|\| role === 'warehouse' \|\| role === 'production' \|\| role === 'logistics' \|\| role === 'owner' \|\| role === 'operations' \? "All Categories"/);
  assert.match(center,/role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div className="rounded-md px-4 py-3 font-dm"/);
  assert.match(center,/error \? <p role="alert">\{error\}<\/p>/);
  assert.match(logistics,/Shipment status/);
  assert.match(logistics,/appearance-none border-0 bg-transparent/);
  assert.match(logistics,/focus-within:ring-2 focus-within:ring-\[#1A2B4A\]\/10/);
  assert.match(logistics,/value="today"/);assert.match(logistics,/value="7days"/);assert.match(logistics,/value="30days"/);assert.match(logistics,/value="all"/);
});
test('Sales Notifications page hides manual refresh, technical banner, and Clear read while keeping API errors visible',()=>{
  const center=readFileSync(new URL('./components/NotificationsCenter.tsx',import.meta.url),'utf8');
  assert.match(center,/error && <button disabled=\{loading\} onClick=\{\(\) => refresh\?\.\(true\)\}/);
  assert.doesNotMatch(center,/Refresh notifications/);
  assert.match(center,/realMode && role !== 'sales' && role !== 'accounting' && role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <div role="status"/);
  assert.match(center,/role !== 'sales' && role !== 'accounting' && role !== 'warehouse' && role !== 'production' && role !== 'logistics' && role !== 'owner' && role !== 'operations' && <button[\s\S]*?<Trash2 size=\{12\} \/> Clear read/);
  assert.match(center,/error \? <p role="alert">\{error\}<\/p>/);
});
test('automatic refresh is read-only, skips hidden pages and cleans up subscriptions',()=>{
  let tick,refreshes=0,removed=0;const listeners=new Map();
  const target={visibilityState:'visible',addEventListener:(k,v)=>listeners.set(k,v),removeEventListener:()=>removed++,setInterval:cb=>{tick=cb;return 9;},clearInterval:id=>assert.equal(id,9)};
  const stop=watchNotificationRefresh(()=>refreshes++,target,target);
  tick();target.visibilityState='hidden';tick();assert.equal(refreshes,1);
  target.visibilityState='visible';listeners.get('focus')();assert.equal(refreshes,2);stop();assert.equal(removed,3);
});

function hookRenderer() {
  const values=[],effects=[],cleanups=[];let slot=0,pending=[];
  const hooks={...React,useCallback(callback,deps=[]){const i=slot++;if(!effects[i]||deps.some((d,j)=>!Object.is(d,effects[i][j]))){effects[i]=deps;values[i]=callback;}return values[i];},useState(initial){const i=slot++;if(!(i in values))values[i]=typeof initial==='function'?initial():initial;return [values[i],next=>{values[i]=typeof next==='function'?next(values[i]):next;}];},
    useRef(initial){const i=slot++;return values[i]??=( {current:initial});},useMemo:cb=>cb(),
    useEffect(cb,deps){const i=slot++;if(!effects[i]||deps.some((d,j)=>!Object.is(d,effects[i][j]))){effects[i]=deps;pending.push(()=>{cleanups[i]?.();cleanups[i]=cb();});}}};
  return {hooks,render(fn){slot=0;const tree=fn();const queue=pending;pending=[];queue.forEach(cb=>cb());return tree;},stop(){cleanups.forEach(cb=>cb?.());}};
}
function compile(path,dependencies) {
  const sourceUrl=new URL(path,import.meta.url),fromSource=createRequire(sourceUrl);
  const module=new Module('notification.fixture.cjs');
  module.require=name=>{
    if(Object.hasOwn(dependencies,name))return dependencies[name];
    if(name.startsWith('.'))for(const suffix of ['.ts','.tsx']){
      const nested=new URL(name+suffix,sourceUrl);
      if(existsSync(nested))return compile(nested.href,dependencies);
    }
    return fromSource(name);
  };
  module._compile(transformSync(readFileSync(new URL(path,import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic',define:{'import.meta.env.DEV':'false'}}).code,'notification.fixture.cjs');
  return module.exports;
}
test('actual Client provider polls only notifications and mark-all waits for each server confirmation',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;let tick;const listeners=new Map();
  global.window={setInterval:cb=>{tick=cb;return 1;},clearInterval(){},addEventListener:(k,v)=>listeners.set(k,v),removeEventListener(){}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const renderer=hookRenderer(),reads={profile:0,orders:0,notifications:0},writes=[],errors=[];
  let server=[record('9007199254740993'),record('2')];
  const api={profile:async()=>{reads.profile++;return {};},orders:async()=>{reads.orders++;return {items:[],total:0,page:1};},notifications:async()=>{reads.notifications++;return {items:structuredClone(server),total:server.length,page:1};},
    markNotificationRead:async id=>{writes.push(id);server=server.map(n=>n.id===id?{...n,isRead:true}:n);return {notificationId:id,isRead:true};}};
  try {
    const {ClientDataProvider}=compile('./components/client/data.tsx',{'react':renderer.hooks,'sonner':{toast:{error:m=>errors.push(m)}},'../../api/clientPortal':{clientPortalApi:api},'../../api/client':{ApiError:class ApiError extends Error {}},'./adapters':{},'../../api/referenceData':{},'../../store/attachments':{},'../../notificationModel.mjs':require('./notificationModel.mjs')});
    const render=()=>renderer.render(()=>ClientDataProvider({children:null})).props.value;
    render();await flush();await flush();let state=render();assert.equal(state.notifications.length,2);
    t.mock.timers.tick(61_000);tick();render();await flush();state=render();assert.equal(reads.profile,1);assert.equal(reads.orders,1);assert.equal(reads.notifications,2);
    await state.markAllNotificationsRead();state=render();assert.deepEqual(writes,['9007199254740993','2']);assert.ok(state.notifications.every(n=>n.isRead));assert.deepEqual(errors,[]);
    await flush();state=render();await state.markAllNotificationsRead();assert.equal(writes.length,2);
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});

test('actual employee provider refreshes Sales while keeping mutations and denied roles protected',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  try {
    for(const role of ['sales','production','warehouse','operations','owner','accounting','logistics','admin']) {
      const renderer=hookRenderer(),requests=[];let serverRead=false;
      const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,'sonner':{toast:{error(){}}},
        './session':{useSession:()=>({role,userId:'71',mode:'real'})},'./realMode.js':require('./store/realMode.js'),

        '../api/client': {
          api: async (path, options) => {
            requests.push({path, options});

            if (options?.method === 'PATCH') {
              serverRead = true;

              return path.endsWith('/read-all')
                ? {isRead:true,updatedCount:1}
                : {notificationId:'31',isRead:true};
            }

            return {
              items: [{
                ...record('31'),
                isRead: serverRead,
                category: undefined,
                type: role === 'logistics' ? 'delivery' : 'payment',
                deliveryId: ['accounting','logistics'].includes(role)
                  ? '9007199254740993'
                  : null
              }],
              total:1,page:1,pageSize:100
            };
          }
        },
        '../notificationModel.mjs':require('./notificationModel.mjs')});
      const scoped=NotificationsProvider({children:null,mode:'real'});
      const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
      render();await flush();let state=render();
      const readable=['sales','production','warehouse','operations','owner','accounting','logistics'].includes(role);
      assert.equal(state.available,readable);
      if(!readable){assert.equal(requests.length,0);renderer.stop();continue;}
      assert.equal(state.notifications[0].dept,role==='logistics'?'logistics':'payments');assert.equal(state.notifications[0].read,false);
      assert.equal(state.notifications[0].deliveryId,['accounting','logistics'].includes(role)?'9007199254740993':undefined);
      if(role==='sales'){
        assert.match(requests[0].path,/^\/api\/sales\/notifications/);

        assert.equal(state.canMarkRead,true);

        state.refresh();
        render();
        await flush();
        state=render();

        assert.equal(requests.length,1,
          'ordinary refresh respects the throttle');

        state.refresh(true);
        render();
        await flush();
        state=render();

        assert.equal(requests.length,2,
          'explicit Retry bypasses ordinary throttling');

        state.markAllRead(role);
        await flush();
        state=render();

        assert.equal(state.notifications[0].read,true);

        assert.ok(requests.some(request =>
          request.path==='/api/phase2/notifications/read-all' &&
          request.options?.method==='PATCH'
        ));

        state.refresh(true);
        render();
        await flush();
        await flush();
        state=render();

        assert.equal(state.notifications[0].read,true,
          'confirmed read state survives a fresh server read');

        state.markAllRead(role);
        await flush();

        assert.equal(
          requests.filter(request =>
            request.options?.method==='PATCH'
          ).length,
          1,
          'confirmed read state must not submit twice'
        );
      } else {
        assert.equal(state.canMarkRead,true);state.markAllRead(role);await flush();state=render();assert.equal(state.notifications[0].read,true);
        assert.equal(requests.filter(r=>r.options?.method==='PATCH').length,1);
        if(['logistics','owner','operations'].includes(role))assert.ok(requests.some(request=>request.path==='/api/phase2/notifications/read-all'));
      }
      renderer.stop();
    }
  } finally {global.window=previousWindow;global.document=previousDocument;}
});

test('Owner and Operations incoming toasts skip history, filter by responsibility, dedupe polling, and preserve authorized destinations',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  let tick;global.window={setInterval:cb=>{tick=cb;return 1;},clearInterval(){},addEventListener(){},removeEventListener(){}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  try {
    for(const role of ['owner','operations']) {
      const renderer=hookRenderer(),toasts=[],navigations=[];
      const row=(id,title)=>({...record(id),title,message:`${title} detail`,category:'payments',type:'payment'});
      let server=[row('1','Payment proof submitted')];
      const {NotificationsProvider}=compile('./store/notifications.tsx',{
        'react':renderer.hooks,
        'sonner':{toast:{error(){},info:(title,options)=>toasts.push({title,options})}},
        './session':{useSession:()=>({role,userId:'71',mode:'real',navigate:(...args)=>navigations.push(args)})},
        './realMode.js':require('./store/realMode.js'),
        '../api/client':{api:async(path,options)=>options?.method==='PATCH'?{isRead:true,updatedCount:0}:{items:structuredClone(server),total:server.length,page:1,pageSize:100}},
        '../notificationModel.mjs':require('./notificationModel.mjs')
      });
      const scoped=NotificationsProvider({children:null,mode:'real'});
      const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
      render();await flush();assert.deepEqual(toasts,[],'initial historical rows do not toast');
      server=[...server,row('2','Payment proof submitted'),row('3','Payment verified')];
      t.mock.timers.tick(61_000);tick();render();await flush();render();
      assert.deepEqual(toasts.map(item=>item.title),role==='owner'?['Payment verified']:['Payment proof submitted','Payment verified']);
      if(role==='owner')toasts[0].options.action.onClick();
      assert.deepEqual(navigations,role==='owner'?[['analytics',undefined,'payments']]:[]);
      t.mock.timers.tick(61_000);tick();render();await flush();
      assert.equal(toasts.length,role==='owner'?1:2,'repeated polling does not repeat incoming toasts');
      renderer.stop();
    }
  } finally {global.window=previousWindow;global.document=previousDocument;}
});

test('Sales incoming notification toasts skip history and deduplicate refreshes with exact stock request navigation',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const renderer=hookRenderer(),toasts=[],navigations=[];
  let records=[record('31')];
  try {
    const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,
      'sonner':{toast:{info:(title,options)=>toasts.push({title,options}),error(){}}},
      './session':{useSession:()=>({role:'sales',userId:'71',mode:'real',navigate:(...args)=>navigations.push(args)})},
      './realMode.js':require('./store/realMode.js'),
      '../api/client':{api:async()=>({items:structuredClone(records),total:records.length,page:1,pageSize:100})},
      '../notificationModel.mjs':require('./notificationModel.mjs')});
    const scoped=NotificationsProvider({children:null,mode:'real'});
    const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
    render();await flush();let state=render();
    assert.equal(toasts.length,0,'existing unread history must not replay on first load');

    records=[...records,{...record('32'),title:'Stock Request response received',body:undefined,message:'SR-501: INQ-091',category:undefined,type:'stock_request',orderId:'91',stockRequestId:'501'}];
    t.mock.timers.tick(61_000);state.refresh();render();await flush();state=render();
    assert.equal(toasts.length,1);
    assert.equal(toasts[0].title,'Stock Request response received');
    toasts[0].options.action.onClick();
    assert.deepEqual(navigations,[['sales','91','501']]);

    t.mock.timers.tick(61_000);state.refresh();render();await flush();
    assert.equal(toasts.length,1,'polling the same unread record must not replay its toast');
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});

test('Accounting incoming notification toasts skip login history and navigate to exact invoices and receipts once',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const renderer=hookRenderer(),toasts=[],navigations=[];
  let records=[{...record('41'),title:'Invoice issued',category:undefined,type:'invoice',invoiceId:'501',deliveryId:null}];
  try {
    const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,
      'sonner':{toast:{info:(title,options)=>toasts.push({title,options}),error(){}}},
      './session':{useSession:()=>({role:'accounting',userId:'71',mode:'real',navigate:(...args)=>navigations.push(args)})},
      './realMode.js':require('./store/realMode.js'),
      '../api/client':{api:async()=>({items:structuredClone(records),total:records.length,page:1,pageSize:100})},
      '../notificationModel.mjs':require('./notificationModel.mjs')});
    const scoped=NotificationsProvider({children:null,mode:'real'});
    const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
    render();await flush();let state=render();
    assert.equal(toasts.length,0,'existing Accounting notifications must not replay on first load');

    records=[...records,
      {...record('42'),title:'Payment proof submitted',category:undefined,type:'payment',invoiceId:'502',deliveryId:null},
      {...record('43'),title:'Signed Delivery Receipt received',category:undefined,type:'delivery',invoiceId:null,deliveryId:'602'}];
    t.mock.timers.tick(61_000);state.refresh();render();await flush();state=render();
    assert.equal(toasts.length,2);
    toasts[0].options.action.onClick();
    toasts[1].options.action.onClick();
    assert.deepEqual(navigations,[['accounting','502',undefined],['delivery-receipts','602',undefined]]);

    t.mock.timers.tick(61_000);state.refresh();render();await flush();
    assert.equal(toasts.length,2,'polling the same Accounting notifications must not repeat toasts');
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});

test('Warehouse incoming notification toasts skip history, deduplicate polling, and target supported records',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const renderer=hookRenderer(),toasts=[],navigations=[];
  let records=[{...record('51'),title:'Completed JO ready for Warehouse',category:undefined,type:'production',inquiryId:'8',jobOrderId:'88'}];
  try {
    const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,
      'sonner':{toast:{info:(title,options)=>toasts.push({title,options}),error(){}}},
      './session':{useSession:()=>({role:'warehouse',userId:'81',mode:'real',navigate:(...args)=>navigations.push(args)})},
      './realMode.js':require('./store/realMode.js'),
      '../api/client':{api:async()=>({items:structuredClone(records),total:records.length,page:1,pageSize:100})},
      '../notificationModel.mjs':require('./notificationModel.mjs')});
    const scoped=NotificationsProvider({children:null,mode:'real'});
    const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
    render();await flush();let state=render();assert.equal(toasts.length,0,'historical Warehouse notifications must not replay on login');
    records=[
      {...record('52'),title:'Sales stock request received',message:'SR-31: INQ-008. Review request.',category:undefined,type:'sales',stockRequestId:'31'},
      {...record('53'),title:'Production material shortage reported',category:undefined,type:'production',materialShortageId:'91'},
      {...record('54'),title:'Completed JO ready for Warehouse',category:undefined,type:'production',inquiryId:'8',jobOrderId:'88'}];
    t.mock.timers.tick(61_000);state.refresh();render();await flush();state=render();assert.equal(toasts.length,3);
    toasts.forEach(item=>item.options.action.onClick());
    assert.deepEqual(navigations,[['inventory',undefined,'31'],['inventory','91',undefined],['waybill','8',undefined]]);
    t.mock.timers.tick(61_000);state.refresh();render();await flush();assert.equal(toasts.length,3,'polling must not replay Warehouse toasts');
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});

test('Production incoming toasts skip history, deduplicate polling, and navigate to exact Job Orders and shortages',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const renderer=hookRenderer(),toasts=[],navigations=[];
  let records=[{...record('61'),title:'Job order prepared',category:undefined,type:'production',jobOrderId:'88'}];
  try {
    const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,
      'sonner':{toast:{info:(title,options)=>toasts.push({title,options}),error(){}}},
      './session':{useSession:()=>({role:'production',userId:'83',mode:'real',navigate:(...args)=>navigations.push(args)})},
      './realMode.js':require('./store/realMode.js'),
      '../api/client':{api:async()=>({items:structuredClone(records),total:records.length,page:1,pageSize:100})},
      '../notificationModel.mjs':require('./notificationModel.mjs')});
    const scoped=NotificationsProvider({children:null,mode:'real'});
    const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
    render();await flush();let state=render();assert.equal(toasts.length,0,'historical Production notifications must not replay on login');
    records=[
      {...record('62'),title:'Manufacturing stage completed',category:undefined,type:'production',jobOrderId:'88'},
      {...record('63'),title:'Production material shortages resolved',message:'JO-2026-0008: Material shortage report 92.',category:undefined,type:'production',jobOrderId:'88',materialShortageId:'92'}];
    t.mock.timers.tick(61_000);state.refresh();render();await flush();state=render();assert.equal(toasts.length,2);
    toasts.forEach(item=>item.options.action.onClick());
    assert.deepEqual(navigations,[['production','88',undefined],['production','88','92']]);
    t.mock.timers.tick(61_000);state.refresh();render();await flush();assert.equal(toasts.length,2,'polling must not replay Production toasts');
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});

test('Logistics incoming toasts skip history, deduplicate polling, and open the exact delivery',async t=>{
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-06T00:00:00Z')});
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  const renderer=hookRenderer(),toasts=[],navigations=[];
  let records=[{...record('71'),title:'Delivery handed off',message:'Delivery #9007199254740999: Ready for Logistics dispatch.',category:undefined,type:'delivery',deliveryId:'9007199254740999'}];
  try {
    const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,
      'sonner':{toast:{info:(title,options)=>toasts.push({title,options}),error(){}}},
      './session':{useSession:()=>({role:'logistics',userId:'91',mode:'real',navigate:(...args)=>navigations.push(args)})},
      './realMode.js':require('./store/realMode.js'),
      '../api/client':{api:async()=>({items:structuredClone(records),total:records.length,page:1,pageSize:100})},
      '../notificationModel.mjs':require('./notificationModel.mjs')});
    const scoped=NotificationsProvider({children:null,mode:'real'});
    const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
    render();await flush();let state=render();assert.equal(toasts.length,0,'historical Logistics notifications must not replay on login');
    records=[...records,{...record('72'),title:'Delivery handed off',message:'Delivery #9007199254740999: Ready for Logistics dispatch.',category:undefined,type:'delivery',deliveryId:'9007199254740999'}];
    t.mock.timers.tick(61_000);state.refresh();render();await flush();state=render();assert.equal(toasts.length,1);
    toasts[0].options.action.onClick();assert.deepEqual(navigations,[['logistics','9007199254740999',undefined]]);
    t.mock.timers.tick(61_000);state.refresh();render();await flush();assert.equal(toasts.length,1,'repeated polling must not replay Logistics toasts');
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});
