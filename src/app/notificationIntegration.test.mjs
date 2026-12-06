import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire,Module} from 'node:module';
import React from 'react';
import {transformSync} from 'esbuild';
import {loadNotificationPages,notificationTime,notificationDepartment,notificationLink,notificationTargetId,watchNotificationRefresh,isClientFacingNotification} from './notificationModel.mjs';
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
  assert.equal(notificationTargetId({invoiceId:'2',inquiryId:'1'}),'2');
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
  const module=new Module('notification.fixture.cjs');
  module.require=name=>Object.hasOwn(dependencies,name)?dependencies[name]:require(name);
  module._compile(transformSync(readFileSync(new URL(path,import.meta.url),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic',define:{'import.meta.env.DEV':'false'}}).code,'notification.fixture.cjs');
  return module.exports;
}
test('actual Client provider polls only notifications and mark-all waits for each server confirmation',async()=>{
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
    tick();render();await flush();state=render();assert.equal(reads.profile,1);assert.equal(reads.orders,1);assert.equal(reads.notifications,2);
    await state.markAllNotificationsRead();state=render();assert.deepEqual(writes,['9007199254740993','2']);assert.ok(state.notifications.every(n=>n.isRead));assert.deepEqual(errors,[]);
    await flush();state=render();await state.markAllNotificationsRead();assert.equal(writes.length,2);
  } finally {renderer.stop();global.window=previousWindow;global.document=previousDocument;}
});

test('actual employee provider refreshes Sales while keeping mutations and denied roles protected',async()=>{
  const previousWindow=global.window,previousDocument=global.document;
  global.window={setInterval:()=>1,clearInterval(){},addEventListener(){},removeEventListener(){},dispatchEvent(){return true;}};
  global.document={visibilityState:'visible',addEventListener(){},removeEventListener(){}};
  try {
    for(const role of ['sales','production','warehouse','operations','owner','accounting','logistics','admin']) {
      const renderer=hookRenderer(),requests=[];
      const {NotificationsProvider}=compile('./store/notifications.tsx',{'react':renderer.hooks,'sonner':{toast:{error(){}}},
        './session':{useSession:()=>({role,userId:'71',mode:'real'})},'./realMode.js':require('./store/realMode.js'),
        '../api/client':{api:async(path,options)=>{requests.push({path,options});return options?.method==='PATCH'?{notificationId:'31',isRead:true}:{items:[{...record('31'),category:undefined,type:'payment',deliveryId:role==='accounting'?'9007199254740993':null}],total:1,page:1,pageSize:100};}},
        '../notificationModel.mjs':require('./notificationModel.mjs')});
      const scoped=NotificationsProvider({children:null,mode:'real'});
      const render=()=>renderer.render(()=>scoped.type(scoped.props)).props.value;
      render();await flush();let state=render();
      const readable=['sales','production','warehouse','operations','owner','accounting'].includes(role);
      assert.equal(state.available,readable);
      if(!readable){assert.equal(requests.length,0);renderer.stop();continue;}
      assert.equal(state.notifications[0].dept,'payments');assert.equal(state.notifications[0].read,false);
      assert.equal(state.notifications[0].deliveryId,role==='accounting'?'9007199254740993':undefined);
      if(role==='sales'){
        assert.match(requests[0].path,/^\/api\/sales\/notifications/);
        assert.equal(state.canMarkRead,false);state.refresh();render();await flush();state=render();assert.equal(requests.length,2);
        assert.throws(()=>state.markAllRead(role),/not connected|unavailable|not available|Real Mode/i);
      } else {
        assert.equal(state.canMarkRead,true);state.markAllRead(role);await flush();state=render();assert.equal(state.notifications[0].read,true);
        assert.equal(requests.filter(r=>r.options?.method==='PATCH').length,1);
      }
      renderer.stop();
    }
  } finally {global.window=previousWindow;global.document=previousDocument;}
});
