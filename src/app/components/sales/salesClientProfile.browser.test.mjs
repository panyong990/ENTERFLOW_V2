import {test,before,after}from'node:test';import assert from'node:assert/strict';import{build}from'esbuild';import{chromium}from'playwright';
let browser,bundle;
before(async()=>{bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{SessionProvider}from'./src/app/store/session';import{OrdersProvider}from'./src/app/store/orders';import{NotificationsProvider}from'./src/app/store/notifications';import{Clients}from'./src/app/components/Clients';import{enableRealRequests}from'./src/app/api/client';enableRealRequests(true);const root=createRoot(document.getElementById('root'));window.mount=(id='2')=>root.render(<SessionProvider key={id} userId={id} role='sales' name='Synthetic Sales' mode='real'><OrdersProvider mode='real'><NotificationsProvider mode='real'><Clients/></NotificationsProvider></OrdersProvider></SessionProvider>);`},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'fixture-assets',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));}}]})).outputFiles[0].text;browser=await chromium.launch({headless:true});});after(async()=>browser?.close());
async function fixture(t,{failure=0,hold=false}={}){
 const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(7000);t.after(()=>page.close());const errors=[];page.on('pageerror',e=>errors.push(e.message));
 const state={profile:{id:'9007199254740993',companyName:'Synthetic Company',industry:'Original industry',contactPerson:'Protected Contact',email:'protected@example.invalid',phone:'123',status:'active',createdAt:'2026-12-01T00:00:00Z',totalOrders:0,activeJobs:0,lastOrderAt:null,addressLine1:'Old road',addressLine2:null,cityProvince:'Caloocan',postalCode:'1400',province:'Metro Manila',cityMunicipality:'Caloocan',barangay:'Barangay 12',profileRevision:'a'.repeat(64)},calls:[],held:[]};
 await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(!u.pathname.startsWith('/api/'))return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});const method=req.method();state.calls.push({path:u.pathname,method,body:method==='PATCH'?req.postDataJSON():undefined});const send=data=>route.fulfill({json:{success:true,data}});
 if(u.pathname==='/api/sales/clients')return send({items:[state.profile],total:1,page:1,pageSize:25,summary:{total:1,active:1,inactive:0,activeJobs:0}});
 if(u.pathname.startsWith('/api/sales/clients/')){
  if(method==='GET')return send(state.profile);
  assert.equal(method,'PATCH');const body=req.postDataJSON();const {addressComponents,...otherChanges}=body.changes;const saved={...state.profile,...otherChanges,...addressComponents,profileRevision:'b'.repeat(64)};
  if(hold)await new Promise(r=>state.held.push(r));
  if(failure)return route.fulfill({status:failure,json:{success:false,code:failure===409?'CONFLICT':'WRITE_OUTCOME_UNKNOWN',message:'Synthetic unconfirmed save'}});
  if(state.profile.id===saved.id)state.profile=saved;return send(saved);
 }
 if(u.pathname==='/api/sales/orders')return send({items:[],total:0,page:1,pageSize:100});
 if(u.pathname.includes('notifications'))return send({items:[],total:0,page:1,pageSize:100,unreadCount:0});
 throw Error('Unexpected drawer fixture request '+method+' '+u.pathname);
 });await page.goto('http://sales-profile-offline.test');await page.addScriptTag({content:bundle});await page.evaluate(()=>window.mount());await page.getByText('Synthetic Company',{exact:true}).click();await page.getByRole('button',{name:'Edit company profile',exact:true}).waitFor();return {page,state,errors};
}
const patches=s=>s.calls.filter(c=>c.method==='PATCH');
test('mounted Sales client drawer edits industry and five address components and confirms one revision-based save',async t=>{const{page,state,errors}=await fixture(t);await page.getByRole('button',{name:'Edit company profile',exact:true}).click();const section=page.getByRole('region',{name:'Edit company profile'});assert.equal(await section.locator('input').count(),7);assert.equal(await section.getByLabel('Region',{exact:true}).count(),1);for(const label of ['Company name','Email','Phone','Contact person','Payment terms'])assert.equal(await section.getByLabel(label,{exact:true}).count(),0);await section.getByLabel('Industry',{exact:true}).fill('Updated industry');await section.getByLabel('Building / Unit / Lot / Block / Street',{exact:true}).fill('New road');await section.getByRole('button',{name:'Save Changes',exact:true}).click();await page.getByText('Company profile saved.',{exact:true}).waitFor();assert.equal(patches(state).length,1);assert.deepEqual(patches(state)[0].body,{revision:'a'.repeat(64),changes:{industry:'Updated industry',addressComponents:{province:'Metro Manila',cityMunicipality:'Caloocan',barangay:'Barangay 12',postalCode:'1400',addressLine1:'New road'}}});assert.equal(state.profile.email,'protected@example.invalid');assert.deepEqual(errors,[]);});
for(const failure of [409,503])test('mounted Sales drawer requires authoritative reload after unconfirmed save '+failure,async t=>{const{page,state}=await fixture(t,{failure});await page.getByRole('button',{name:'Edit company profile',exact:true}).click();await page.getByLabel('Industry',{exact:true}).fill('Unsaved draft');await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.getByRole('button',{name:'Reload current profile',exact:true}).waitFor();assert.equal(patches(state).length,1);assert.equal(await page.getByText('Company profile saved.',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Save Changes',exact:true}).count(),0);state.profile={...state.profile,industry:'Confirmed server industry',profileRevision:'c'.repeat(64)};await page.getByRole('button',{name:'Reload current profile',exact:true}).click();await page.getByRole('button',{name:'Edit company profile',exact:true}).click();assert.equal(await page.getByLabel('Industry',{exact:true}).inputValue(),'Confirmed server industry');assert.equal(patches(state).length,1);});
test('held Sales profile save locks drawer navigation and sends no duplicate mutation',async t=>{const{page,state}=await fixture(t,{hold:true});await page.getByRole('button',{name:'Edit company profile',exact:true}).click();await page.getByLabel('Industry',{exact:true}).fill('Held industry');await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.waitForFunction(()=>document.body.innerText.includes('Saving...'));assert.equal(patches(state).length,1);assert.equal(await page.getByRole('button',{name:'Saving...',exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Close',exact:true}).click();assert.equal(await page.getByRole('region',{name:'Edit company profile'}).count(),1);state.held.splice(0).forEach(r=>r());await page.getByText('Company profile saved.',{exact:true}).waitFor();assert.equal(patches(state).length,1);});
test('late obsolete Sales drawer save cannot refresh or publish into replacement session',async t=>{const{page,state,errors}=await fixture(t,{hold:true});await page.getByRole('button',{name:'Edit company profile',exact:true}).click();await page.getByLabel('Industry',{exact:true}).fill('Obsolete industry');await page.getByRole('button',{name:'Save Changes',exact:true}).click();await page.waitForTimeout(30);assert.equal(state.held.length,1);state.profile={...state.profile,id:'9007199254740994',companyName:'Replacement Company',industry:'Replacement industry',profileRevision:'d'.repeat(64)};await page.evaluate(()=>window.mount('replacement'));await page.getByText('Replacement Company',{exact:true}).waitFor();const before=state.calls.length;state.held.splice(0).forEach(r=>r());await page.waitForTimeout(100);assert.equal(state.calls.length,before);assert.equal(await page.getByText('Obsolete industry',{exact:true}).count(),0);assert.deepEqual(errors,[]);});


test('Sales company information uses one inline pencil editor', async t => {
  const {page, state, errors} = await fixture(t);
  const section = page.getByRole('region', {
    name: 'Edit company profile'
  });
  const pencil = section.getByRole('button', {
    name: 'Edit company profile',
    exact: true
  });

  assert.equal(await page.getByText(
    'Company Information', {exact: true}
  ).count(), 1);

  assert.equal(await page.getByText(
    'Company Profile', {exact: true}
  ).count(), 0);

  assert.equal(await pencil.count(), 1);
  assert.equal((await pencil.innerText()).trim(), '');
  assert.equal(await pencil.locator('svg').count(), 1);
  assert.equal(await section.locator('input').count(), 0);

  await pencil.click();

  assert.equal(await section.getByLabel(
    'Industry', {exact: true}
  ).count(), 1);

  assert.equal(await section.getByLabel(
    'Building / Unit / Lot / Block / Street',
    {exact: true}
  ).count(), 1);

  assert.equal(await section.getByRole('button', {
    name: 'Save Changes', exact: true
  }).count(), 1);

  await section.getByRole('button', {
    name: 'Cancel', exact: true
  }).click();

  await pencil.waitFor();

  assert.equal(await section.locator('input').count(), 0);
  assert.equal(patches(state).length, 0);
  assert.deepEqual(errors, []);
});
