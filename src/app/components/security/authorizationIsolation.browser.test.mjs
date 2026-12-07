import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import path from 'node:path';
let browser,app,shell,clientMutations;
const assetPlugin={name:'offline-assets',setup(b){
  b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'offline-url'}));
  b.onLoad({filter:/.*/,namespace:'offline-url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));
  b.onResolve({filter:/^figma:asset\//},a=>({path:path.resolve('src/assets',a.path.replace('figma:asset/',''))}));
}};
const options={bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'}};
before(async()=>{
  app=(await build({...options,plugins:[assetPlugin,{name:'isolate-unrelated-admin-dashboard',setup(b){
    b.onResolve({filter:/\/AdminDashboard$/},a=>({path:a.path,namespace:'dashboard'}));
    b.onLoad({filter:/.*/,namespace:'dashboard'},()=>({contents:'export const AdminDashboard=()=>null;',loader:'js'}));
  }}],stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import App from './src/app/App.tsx';createRoot(document.getElementById('root')).render(<App/>);`}})).outputFiles[0].text;
  shell=(await build({...options,plugins:[assetPlugin,{name:'isolate-shell-screen',setup(b){
    b.onResolve({filter:/\/RealRoleWorkspace$/},a=>({path:a.path,namespace:'screen'}));
    b.onLoad({filter:/.*/,namespace:'screen'},()=>({resolveDir:process.cwd(),contents:`import React from 'react';import{useMaterials}from'./src/app/store/materials.tsx';export function RealRoleWorkspace(){const m=useMaterials();return <button onClick={()=>m.synchronizeInventory()}>Synchronize fixture inventory</button>}`,loader:'tsx'}));
  }}],stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`import React from 'react';import{createRoot}from'react-dom/client';import{RealEmployeeShell}from'./src/app/components/RealEmployeeShell.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);window.mount=role=>createRoot(document.getElementById('root')).render(<RealEmployeeShell identity={{userId:'1',roleCode:role,displayName:'Synthetic employee',accountType:'employee',mustChangePassword:false}} onLogout={()=>{}}/>);`}})).outputFiles[0].text;
  clientMutations=(await build({...options,plugins:[assetPlugin],stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import React from 'react';import{createRoot}from'react-dom/client';
    import{ClientDataProvider,useClientData,useOrderAdapter}from'./src/app/components/client/data.tsx';
    import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);
    function Probe(){const data=useClientData();const orders=useOrderAdapter({...data,profile:null,bundles:[{order:{id:'19'},quotations:[{id:'59',isLatestRevision:true,status:'accepted'}]}]});
      window.captureOld=()=>{const file=new File(['synthetic'],'proof.pdf',{type:'application/pdf'});window.oldActions=[
        ()=>data.saveProfile({industry:'Old account'}),()=>orders.addInquiry({products:[]}),
        ()=>orders.decideQuotation('19','59',{decision:'accepted'}),()=>orders.submitPurchaseOrder('19',file),
        ()=>orders.requestQuotationRevision('19','Please revise'),()=>orders.requestCancellation('19',{reason:'Cancel',termsAcknowledged:true}),
        ()=>orders.submitPayment('19','69',{amount:'20.00',paymentMethodId:'1',file}),()=>data.markRead('91')];};
      return <span>{data.profile?.companyName??'Loading'}</span>;}
    const root=createRoot(document.getElementById('root'));window.mount=id=>root.render(<ClientDataProvider key={id}><Probe/></ClientDataProvider>);
  `}})).outputFiles[0].text;
  browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();});
const send=(route,data)=>route.fulfill({json:{success:true,data}});
async function fixture(t,role='client'){
  const page=await browser.newPage({viewport:{width:1440,height:1100}});page.setDefaultTimeout(5000);t.after(()=>page.close());
  const state={identity:{userId:'1',roleCode:role,accountType:role==='client'?'client':'employee',displayName:'Account A',mustChangePassword:false},calls:[],held:[],hold:false};
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.route('**/api/**',async route=>{
    const u=new URL(route.request().url()),id=state.identity.userId;state.calls.push({path:u.pathname,method:route.request().method(),identity:id});
    if(u.pathname==='/api/auth/me')return send(route,state.identity);
    if(u.pathname==='/api/auth/logout'||u.pathname==='/api/auth/login')return send(route,{});
    const profile={id,companyName:'Company '+(id==='1'?'A':'B'),industry:'Industry '+id,active:true,contactPerson:'Contact '+id,email:'synthetic@example.test',phone:'555',addressLine1:'Address '+id};
    const row={id:'101',accountId:'201',companyName:'Directory '+id,email:'synthetic@example.test',username:'fixture',phone:'555',active:true,joinedOn:'2026-01-01',createdAt:'2026-01-01',revision:id};
    if(u.pathname==='/api/client/profile'||u.pathname==='/api/admin/clients'){
      const payload=u.pathname==='/api/client/profile'?profile:{items:[row],total:1,page:1,pageSize:10};
      if(state.hold){await new Promise(resolve=>state.held.push(resolve));}
      try{return await send(route,payload);}catch{/* old request may be aborted by identity cleanup */return;}
    }
    if(u.pathname.startsWith('/api/client/orders')||u.pathname==='/api/client/notifications')return send(route,{items:[],total:0,page:1,pageSize:100});
    if(u.pathname.startsWith('/api/admin/clients/')){
      if(state.hold)await new Promise(resolve=>state.held.push(resolve));
      try{return await send(route,row);}catch{return;}
    }
    return route.fulfill({status:404,json:{success:false,message:'Unexpected synthetic request'}});
  });
  await page.addInitScript(()=>{window.testNow=Date.now();Date.now=()=>window.testNow;});
  await page.goto('http://offline-identity.test');await page.addScriptTag({content:app});
  return {page,state};
}
async function replace(page,state,id){state.identity={...state.identity,userId:id,displayName:'Account '+id};await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:session-recheck')));}
async function focus(page){await page.evaluate(()=>{window.testNow+=16000;window.dispatchEvent(new Event('focus'));});}

for(const role of ['logistics','accounting','sales','warehouse','production','operations','owner'])test(`actual employee shell inventory eligibility: ${role}`,async t=>{
  const page=await browser.newPage();t.after(()=>page.close());const calls=[];
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.route('**/api/**',route=>{const p=new URL(route.request().url()).pathname;calls.push(p);return send(route,p==='/api/inventory'?{materials:[],finishedGoods:[]}:{items:[],total:0,page:1,pageSize:100});});
  await page.goto('http://offline-shell.test');await page.addScriptTag({content:shell});await page.evaluate(role=>window.mount(role),role);await page.getByText('Synchronize fixture inventory',{exact:true}).waitFor();await page.waitForTimeout(100);
  const allowed=!['logistics','accounting'].includes(role);assert.equal(calls.includes('/api/inventory'),allowed);
  if(allowed){await page.getByRole('button',{name:'Synchronize fixture inventory'}).click();await page.waitForTimeout(100);assert.equal(calls.filter(p=>p==='/api/inventory').length,2);}
});

test('actual App/Client portal clears old profile, draft and late GET on same-route account replacement',async t=>{
  const {page,state}=await fixture(t);await page.getByText('Company A',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();const industry=page.locator('input').filter({visible:true}).nth(1);
  await industry.fill('Unsaved account A draft');state.hold=true;await focus(page);await page.waitForFunction(()=>true);await page.waitForTimeout(80);assert.equal(state.held.length,1);
  await replace(page,state,'2');await page.waitForTimeout(100);
  assert.equal(await page.getByText('Company A',{exact:true}).count(),0,'prior profile must clear before replacement profile resolves');
  state.hold=false;for(const release of state.held.splice(0))release();await page.getByText('Company B',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();assert.equal(await page.locator('input').filter({visible:true}).nth(1).inputValue(),'Industry 2');
  assert.equal(state.calls.filter(c=>!['GET'].includes(c.method)).length,0);
  await page.locator('input').filter({visible:true}).nth(1).fill('Preserve account B draft');await replace(page,state,'2');await page.waitForTimeout(100);assert.equal(await page.locator('input').filter({visible:true}).nth(1).inputValue(),'Preserve account B draft');
  await page.getByRole('button',{name:'Logout',exact:true}).click();await page.getByRole('button',{name:'Sign In',exact:true}).waitFor();
  assert.equal(await page.getByText('Company B',{exact:true}).count(),0);
  await page.getByLabel('Email or username',{exact:true}).fill('synthetic@example.test');await page.locator('input[type=password]').fill('Synthetic-only-password');
  await page.getByRole('button',{name:'Sign In',exact:true}).click();await page.getByText('Company B',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();assert.equal(await page.locator('input').filter({visible:true}).nth(1).inputValue(),'Industry 2');
});

test('actual App/Admin directory clears selected edit and old response on identity replacement',async t=>{
  const {page,state}=await fixture(t,'admin');await page.getByRole('button',{name:'Client Management',exact:true}).first().click();await page.getByRole('button',{name:'Edit Directory 1',exact:true}).waitFor();
  state.hold=true;await focus(page);await page.waitForTimeout(100);assert.equal(state.held.length,1);
  await page.getByRole('button',{name:'Edit Directory 1',exact:true}).click();await page.getByRole('dialog',{name:'Edit client details'}).getByLabel('Company name').fill('Unsaved admin A edit');
  await replace(page,state,'2');await page.waitForTimeout(100);assert.equal(await page.getByRole('dialog').count(),0,'old edit must be unmounted');
  assert.equal(await page.getByText('Directory 1',{exact:true}).count(),0);
  state.hold=false;for(const release of state.held.splice(0))release();await page.getByRole('button',{name:'Edit Directory 2',exact:true}).waitFor();
  assert.equal(state.calls.filter(c=>c.method!=='GET').length,0);
});

test('old Client profile mutation completion cannot launch a follow-up under the replacement account',async t=>{
  const {page,state}=await fixture(t);await page.getByText('Company A',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Settings',exact:true}).first().click();await page.locator('input').filter({visible:true}).nth(1).fill('Old save');
  state.hold=true;await page.getByRole('button',{name:/Save Settings/}).click();await page.waitForTimeout(100);assert.equal(state.held.length,1);
  await replace(page,state,'2');await page.waitForTimeout(100);state.hold=false;for(const release of state.held.splice(0))release();
  await page.getByText('Company B',{exact:true}).first().waitFor();await page.waitForTimeout(100);
  assert.equal(state.calls.filter(c=>c.path==='/api/client/profile'&&c.identity==='2'&&c.method==='GET').length,1);
  assert.equal(state.calls.filter(c=>c.method==='PATCH').length,1);assert.equal(state.calls.find(c=>c.method==='PATCH').identity,'1');
});

test('captured obsolete Client write callbacks cannot send any mutation using the replacement session',async t=>{
  const page=await browser.newPage();page.setDefaultTimeout(5000);t.after(()=>page.close());let identity='1';const writes=[];
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.route('**/api/**',route=>{
    const request=route.request(),p=new URL(request.url()).pathname;
    if(request.method()!=='GET')writes.push({path:p,identity});
    if(p==='/api/client/profile')return send(route,{id:identity,companyName:'Company '+identity});
    if(p==='/api/client/notifications')return send(route,{items:[{id:'91',isRead:false,type:'invoice',category:'invoice',createdAt:'2026-12-06T00:00:00Z'}],total:1,page:1,pageSize:100});
    return send(route,{items:[],total:0,page:1,pageSize:100});
  });
  await page.goto('http://offline-mutations.test');await page.addScriptTag({content:clientMutations});
  await page.evaluate(()=>window.mount('1'));await page.getByText('Company 1',{exact:true}).waitFor();
  await page.evaluate(()=>window.captureOld());identity='2';await page.evaluate(()=>window.mount('2'));await page.getByText('Company 2',{exact:true}).waitFor();
  const outcomes=await page.evaluate(async()=>Promise.all(window.oldActions.map(async action=>{try{await action();return 'no-op';}catch{return 'rejected';}})));
  assert.deepEqual(outcomes,['rejected','rejected','rejected','rejected','rejected','rejected','rejected','no-op']);
  assert.deepEqual(writes,[]);assert.equal(await page.getByText('Company 2',{exact:true}).count(),1);
});

test('held Admin save is sent once under the old identity and same-account refresh preserves the new draft',async t=>{
  const {page,state}=await fixture(t,'admin');await page.getByRole('button',{name:'Client Management',exact:true}).first().click();
  await page.getByRole('button',{name:'Edit Directory 1',exact:true}).click();
  await page.getByRole('dialog',{name:'Edit client details'}).getByLabel('Company name').fill('Old admin save');
  state.hold=true;await page.getByRole('button',{name:'Save changes',exact:true}).click();await page.waitForTimeout(100);assert.equal(state.held.length,1);
  await replace(page,state,'2');await page.waitForTimeout(100);assert.equal(await page.getByRole('dialog').count(),0);
  state.hold=false;for(const release of state.held.splice(0))release();
  await page.getByRole('button',{name:'Edit Directory 2',exact:true}).click();
  const name=page.getByRole('dialog',{name:'Edit client details'}).getByLabel('Company name');await name.fill('Preserve admin B draft');
  await replace(page,state,'2');await page.waitForTimeout(100);assert.equal(await name.inputValue(),'Preserve admin B draft');
  assert.deepEqual(state.calls.filter(c=>c.method!=='GET').map(c=>({identity:c.identity,method:c.method})),[{identity:'1',method:'PATCH'}]);
});
