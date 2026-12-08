import{test,before,after}from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';import{chromium}from'playwright';import{readFile}from'node:fs/promises';
let browser,bundle;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from'react';import{createRoot}from'react-dom/client';import{SessionProvider}from'./src/app/store/session';import{SettingsProvider}from'./src/app/store/settings';import{OrdersProvider}from'./src/app/store/orders';import{NotificationsProvider}from'./src/app/store/notifications';import{Settings}from'./src/app/components/Settings';import{ClientDataProvider}from'./src/app/components/client/data';import{DeliveryPreference}from'./src/app/components/client/DeliveryPreference';import{SettingsTab}from'./src/app/components/ClientPortal';import{enableRealRequests}from'./src/app/api/client';import{paymentDaysRemaining as clientDays}from'./src/app/components/client/model';import{paymentDaysRemaining as staffDays}from'./src/app/store/orders';enableRealRequests(true);window.dateFunctions={clientDays,staffDays};
 const root=createRoot(document.getElementById('root'));window.mount=(mode='client',id='9')=>root.render(<SessionProvider key={mode+id} mode='real' role={mode==='owner'?'owner':'client'} name='Recorded Owner' userId={id}><SettingsProvider mode='real'><OrdersProvider mode='real'><NotificationsProvider mode='real'>{mode==='owner'?<Settings/>:<ClientDataProvider><textarea aria-label='Unsaved draft'/>{mode==='new'?<DeliveryPreference readOnly/>:<SettingsTab clientName='Recorded Client'/>}</ClientDataProvider>}</NotificationsProvider></OrdersProvider></SettingsProvider></SessionProvider>);
 window.expired=0;window.addEventListener('enterflow:session-expired',()=>window.expired++);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'settings-fixture',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'fixture-url'}));b.onLoad({filter:/.*/,namespace:'fixture-url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));b.onLoad({filter:/[\\/]ClientPortal\.tsx$/},async a=>({contents:await readFile(a.path,'utf8')+'\nexport {SettingsTab};',loader:'tsx'}));}}]})).outputFiles[0].text;
 browser=await chromium.launch({headless:true});
});after(()=>browser?.close());
const names=['Company Vehicle','Lalamove','AP Cargo','Fast Cargo','Client Pick-up'];
async function fixture(t,mode='client'){
 const page=await browser.newPage({timezoneId:'America/Los_Angeles'});t.after(()=>page.close());const state={id:null,fail:false,hold:false,held:[],calls:[],errors:[]};page.on('pageerror',e=>state.errors.push(e.message));
 await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.hostname!=='settings-413b.test')return route.abort();if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});state.calls.push({path:u.pathname,method:req.method(),body:req.method()==='GET'?null:req.postDataJSON()});
  const ok=data=>route.fulfill({contentType:'application/json',body:JSON.stringify({success:true,data})});
  if(u.pathname==='/api/phase2/reference-data')return ok({deliveryMethods:names.map((name,i)=>({id:String(9007199254740993n+BigInt(i)),name})),units:[]});
  if(u.pathname==='/api/client/profile'){
   if(req.method()==='PATCH'){if(state.fail)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({success:false,message:'Synthetic save unavailable'})});state.id=req.postDataJSON().preferredDeliveryMethodId;}
   return ok({id:'1',companyName:'Recorded Client',preferredDeliveryMethodId:state.id});
  }
  if(u.pathname==='/api/auth/change-password'){
   if(state.hold)await new Promise(resolve=>state.held.push(resolve));
   return state.fail?route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({success:false,message:'Synthetic current password denied'})}):ok({});
  }
  return ok({items:[],page:1,pageSize:100,total:0});
 });await page.goto('http://settings-413b.test/');await page.addScriptTag({content:bundle});await page.evaluate(mode=>window.mount(mode),mode);return{page,state};
}
test('Client preference saves through PATCH plus GET, survives remount, clears and preserves a local draft',async t=>{
 const{page,state}=await fixture(t);await page.getByRole('button',{name:/Delivery Preferences/}).click();const select=page.getByLabel('Preferred Delivery Method',{exact:true});await page.waitForFunction(()=>document.querySelector('select')?.options.length===6);
 await page.getByLabel('Unsaved draft').fill('keep upload description');await select.selectOption('9007199254740997');await page.getByRole('button',{name:/Save Settings/}).click();await page.getByText('Company profile saved.',{exact:true}).waitFor();
 assert.equal(await page.getByLabel('Unsaved draft').inputValue(),'keep upload description');assert.deepEqual(state.calls.filter(c=>c.method==='PATCH').map(c=>c.body),[{preferredDeliveryMethodId:'9007199254740997'}]);
 await page.evaluate(()=>window.mount('new'));await page.getByText(/Company delivery preference: Client Pick-up/).waitFor();
 await page.evaluate(()=>window.mount('client'));await page.getByRole('button',{name:/Delivery Preferences/}).click();await page.waitForFunction(()=>document.querySelector('select')?.value==='9007199254740997');await select.selectOption('');await page.getByRole('button',{name:/Save Settings/}).click();await page.getByText('Company profile saved.',{exact:true}).waitFor();assert.equal(state.id,null);assert.deepEqual(state.errors,[]);
});
test('failed Client preference save retains selected value with no persistence-success notice',async t=>{
 const{page,state}=await fixture(t);await page.getByRole('button',{name:/Delivery Preferences/}).click();await page.waitForFunction(()=>document.querySelector('select')?.options.length===6);state.fail=true;await page.getByLabel('Preferred Delivery Method',{exact:true}).selectOption('9007199254740994');await page.getByRole('button',{name:/Save Settings/}).click();await page.getByRole('alert').waitFor();assert.equal(state.id,null);assert.equal(await page.getByText('Company profile saved.',{exact:true}).count(),0);
});
test('Owner own-password form validates, coalesces held submit and requests fresh sign-in on success',async t=>{
 const{page,state}=await fixture(t,'owner');await page.getByText('My Account',{exact:true}).waitFor();assert.equal(await page.getByText('Recorded Owner',{exact:true}).count(),1);const inputs=page.locator('input[type=password]');await inputs.nth(0).fill('old-private-fixture');await inputs.nth(1).fill('new-private-fixture');await inputs.nth(2).fill('different');await page.getByRole('button',{name:'Update password',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(state.calls.filter(c=>c.path==='/api/auth/change-password').length,0);
 await inputs.nth(2).fill('new-private-fixture');state.hold=true;await page.getByRole('button',{name:'Update password',exact:true}).click();await page.waitForFunction(()=>document.querySelector('form button')?.disabled);assert.equal(state.calls.filter(c=>c.path==='/api/auth/change-password').length,1);state.held.splice(0).forEach(r=>r());await page.waitForFunction(()=>window.expired===1);assert.deepEqual(await inputs.evaluateAll(xs=>xs.map(x=>x.value)),['','','']);assert(state.calls.filter(c=>c.method!=='GET').every(c=>c.path==='/api/auth/change-password'));assert.deepEqual(state.errors,[]);
});
test('Accounting and Client day countdowns use Manila midnight regardless of browser timezone',async t=>{
 const{page}=await fixture(t);const result=await page.evaluate(()=>['2026-12-06T15:59:59.999Z','2026-12-06T16:00:00Z'].map(instant=>['2026-12-06','Dec 6, 2026'].flatMap(due=>[window.dateFunctions.staffDays(due,new Date(instant)),window.dateFunctions.clientDays(due,new Date(instant))])));assert.deepEqual(result,[[0,0,0,0],[-1,-1,-1,-1]]);
});

test('Owner rejected current password reports failure without a fresh-sign-in event',async t=>{
 const{page,state}=await fixture(t,'owner');state.fail=true;const fields=page.locator('input[type=password]');await fields.nth(0).fill('wrong-fixture');await fields.nth(1).fill('new-private-fixture');await fields.nth(2).fill('new-private-fixture');await page.getByRole('button',{name:'Update password',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.evaluate(()=>window.expired),0);
});

test('obsolete Owner password response cannot log out a replacement workspace',async t=>{
 const{page,state}=await fixture(t,'owner');state.hold=true;const fields=page.locator('input[type=password]');await fields.nth(0).fill('old-fixture');await fields.nth(1).fill('new-private-fixture');await fields.nth(2).fill('new-private-fixture');await page.getByRole('button',{name:'Update password',exact:true}).click();
 for(let i=0;i<50&&!state.held.length;i++)await page.waitForTimeout(10);assert.equal(state.held.length,1);await page.evaluate(()=>window.mount('client','replacement'));state.held.splice(0).forEach(r=>r());await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.expired),0);
});
