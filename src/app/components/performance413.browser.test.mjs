import {test,before,after} from 'node:test';import assert from 'node:assert/strict';import {build} from 'esbuild';import {chromium} from 'playwright';
import {installAccountingClock} from './accounting/revalidationClock.mjs';
let browser,bundle;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from'react';import{createRoot}from'react-dom/client';import{SessionProvider}from'./src/app/store/session.tsx';import{ClientDataProvider,useClientData}from'./src/app/components/client/data.tsx';import{SalesOrders}from'./src/app/components/SalesOrders.tsx';import{RealWarehouseWaybillRecords}from'./src/app/components/RealWarehouseWaybillRecords.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);
 import{NotificationsProvider}from'./src/app/store/notifications.tsx';import{OrdersProvider}from'./src/app/store/orders.tsx';
 function Client(){const d=useClientData();window.actions=d;return <><textarea aria-label='Upload description draft'/><output>{JSON.stringify({loading:d.loading,bundles:d.bundles,error:d.error})}</output></>}
 const root=createRoot(document.getElementById('root'));window.mount=(mode,id='1')=>root.render(<SessionProvider key={mode+id} userId={id} role={mode==='client'?'client':mode==='warehouse'?'warehouse':'sales'} mode='real' name='Synthetic test'><OrdersProvider mode='real'><NotificationsProvider mode='real'>{mode==='client'?<ClientDataProvider><Client/></ClientDataProvider>:mode==='warehouse'?<RealWarehouseWaybillRecords/>:<SalesOrders/>}</NotificationsProvider></OrdersProvider></SessionProvider>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'url',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));}}]})).outputFiles[0].text;
 browser=await chromium.launch({headless:true});
});
after(async()=>browser?.close());
async function open(t,mode,count=4,holdSales=false,waitReady=true){
 const page=await browser.newPage({viewport:{width:1440,height:1100}});t.after(()=>page.close());page.setDefaultTimeout(8000);await installAccountingClock(page);
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));await page.goto('http://performance413.test/');
 await page.evaluate(({mode,count,holdSales})=>{
  window.calls=[];window.rows=Array.from({length:count},(_,i)=>({id:String(i+1),reference:'INQ-'+String(i+1).padStart(3,'0'),companyName:'Synthetic company',contactPerson:'Synthetic contact',clientId:'1',stageCode:'inquiry',status:mode==='sales'&&i>0?'archived':'inquiry',archived:mode==='sales'&&i>0,submittedAt:'2026-12-01',itemCount:7,paymentTermCode:'NET15',paymentTermLabel:'15-Day Terms',updatedAt:'same'}));
  window.tokens=Object.fromEntries(window.rows.map(r=>[r.id,'a'.repeat(64)]));window.details=Object.fromEntries(window.rows.map(r=>[r.id,{...r,items:[{id:'1',quantity:1,filterTypeCode:'AIR'}],quotations:[],purchaseOrder:null,purchaseOrders:[],jobOrders:[],deliveries:[],invoices:[],payments:[],revision:'a'.repeat(64)}]));
  if(mode==='warehouse'){
   window.rows=window.rows.map(r=>({...r,jobOrderId:r.id,jobOrderReference:'JO-'+r.id,status:'pending',waybillItems:[{name:'Recorded filter '+r.id,quantity:'3'}]}));
   window.details=Object.fromEntries(window.rows.map(r=>[r.id,{...r,waybills:[{id:r.id,shipmentId:r.id,reference:'WB-'+r.id,qrIdentifier:'QR-'+r.id,printedAt:'2026-12-01'}],deliveryReceipts:[]}]));
  }
  window.failVersion=false;window.failDetail=null;window.holdId=holdSales?'1':null;window.held=[];
  window.fetch=async(path,o={})=>{const u=new URL(path,location.href);window.calls.push({path:u.pathname,query:u.search,method:o.method??'GET'});const ok=data=>Response.json({success:true,data});
   if(u.pathname==='/api/client/profile')return ok({id:'1',companyName:'Synthetic company',active:true});
   if(u.pathname==='/api/warehouse/shipments'){const page=Number(u.searchParams.get('page')),pageSize=12;return ok({items:window.rows.slice((page-1)*pageSize,page*pageSize),page,pageSize,total:window.rows.length});}
   const shipment=/^\/api\/warehouse\/shipments\/(\d+)$/.exec(u.pathname);if(shipment)return ok(window.details[shipment[1]]);
   if(u.pathname.endsWith('/sketches'))return ok([]);
   if(u.pathname.endsWith('/orders/versions')){if(window.failVersion)return Response.json({success:false},{status:503});return ok({contract:'client-order-graph-v1',items:u.searchParams.get('ids').split(',').map(id=>({id,version:window.tokens[id]}))});}
   if(u.pathname.endsWith('/orders')){const page=Number(u.searchParams.get('page')??1),size=Number(u.searchParams.get('pageSize')??100);return ok({items:window.rows.slice((page-1)*size,page*size),page,pageSize:size,total:window.rows.length});}
   const detail=/\/orders\/(\d+)$/.exec(u.pathname);if(detail){const id=detail[1],snapshot=structuredClone(window.details[id]);if(window.holdId===id)await new Promise(resolve=>window.held.push(resolve));if(window.failDetail===id)return Response.json({success:false},{status:503});return ok(snapshot);}
   if(u.pathname.includes('notifications'))return ok({items:[],page:1,pageSize:100,total:0});
   if(u.pathname==='/api/phase2/reference-data')return ok({paymentMethods:[],paymentTerms:[],deliveryMethods:[]});
   return ok([]);
  };
 },{mode,count,holdSales});await page.addScriptTag({content:bundle});await page.evaluate(mode=>window.mount(mode),mode);
 await page.waitForTimeout(50);assert.deepEqual(errors,[]);
 if(mode==='client'&&waitReady)await page.waitForFunction(()=>window.actions&&!window.actions.loading&&window.actions.bundles.length===window.rows.length);
 return page;
}
const detailCount=page=>page.evaluate(()=>window.calls.filter(x=>/\/orders\/\d+$/.test(x.path)).length);
const ready=page=>page.waitForFunction(()=>!window.actions.loading&&window.actions.bundles.length===window.rows.length);
async function cycle(page){await page.evaluate(()=>{window.accountingAdvance(61000);window.accountingTick();});await page.waitForTimeout(100);await ready(page);}
test('mounted Sales workspace renders160 mixed summaries but reads only the observed active card',async t=>{
 const page=await open(t,'sales',160);await page.waitForTimeout(500);assert.match(await page.locator('body').innerText(),/INQ-001/,JSON.stringify(await page.evaluate(()=>({calls:window.calls,body:document.body.innerText.slice(0,1500)}))));await page.waitForTimeout(250);assert.equal(await detailCount(page),1);
 const calls=await page.evaluate(()=>window.calls);assert.equal(calls.filter(c=>c.path==='/api/sales/orders').length,2);assert(calls.every(c=>c.method==='GET'));
 await page.getByRole('button',{name:'REVIEW & SEND QUOTATION',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'REVIEW & SEND QUOTATION',exact:true}).isEnabled(),true);
});

test('Sales action prerequisites stay disabled until the observed authoritative detail arrives',async t=>{
 const page=await open(t,'sales',160,true),button=page.getByRole('button',{name:'REVIEW & SEND QUOTATION',exact:true});
 await page.waitForFunction(()=>window.held.length===1);assert.equal(await button.isDisabled(),true);
 await page.evaluate(()=>{window.holdId=null;window.held[0]();});await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.includes('REVIEW & SEND QUOTATION')&&!b.disabled));
 assert.equal(await detailCount(page),1);assert.equal(await button.isEnabled(),true);
});
test('mounted Client provider reuses unchanged160 orders, targets child-only change and removes deleted records while retaining draft',async t=>{
 const page=await open(t,'client',160);assert.equal(await detailCount(page),160);await page.getByLabel('Upload description draft').fill('Preserve unsaved attachment description');
 await cycle(page);assert.equal(await detailCount(page),160);
 await page.evaluate(()=>{window.tokens['2']='b'.repeat(64);window.details['2'].payments=[{id:'p',verificationStatus:'verified',verifiedAmount:'1.01'}];window.rows=window.rows.filter(r=>r.id!=='3');});await cycle(page);assert.equal(await detailCount(page),161);
 await page.waitForFunction(()=>!window.actions.bundles.some(b=>b.order.id==='3')&&window.actions.bundles.find(b=>b.order.id==='2').payments.length===1);assert.equal(await page.getByLabel('Upload description draft').inputValue(),'Preserve unsaved attachment description');
 await page.evaluate(()=>window.accountingHidden=true);const before=await detailCount(page);await cycle(page);assert.equal(await detailCount(page),before);
});
test('Client failed version falls back, failed changed detail recovers, forced refresh ignores version reuse',async t=>{
 const page=await open(t,'client');await page.evaluate(()=>window.failVersion=true);await cycle(page);assert.equal(await detailCount(page),8);
 await page.evaluate(()=>{window.failVersion=false;window.tokens['2']='b'.repeat(64);window.failDetail='2';});await cycle(page);await page.waitForFunction(()=>window.actions.bundles.find(b=>b.order.id==='2').errors.length>0);
 await page.evaluate(()=>window.failDetail=null);await cycle(page);await page.waitForFunction(()=>window.actions.bundles.find(b=>b.order.id==='2').errors.length===0);
 const before=await detailCount(page);await page.evaluate(()=>window.actions.refreshOrder('1'));assert.equal(await detailCount(page),before+1);
});
test('Client held obsolete detail cannot reappear after session replacement',async t=>{
 const page=await open(t,'client');await page.evaluate(()=>{window.holdId='2';window.tokens['2']='c'.repeat(64);window.accountingAdvance(61000);window.accountingTick();});await page.waitForFunction(()=>window.held.length===1);
 await page.evaluate(()=>{window.rows=[];window.mount('client','other');});await ready(page);await page.evaluate(()=>{window.held[0]();});await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.actions.bundles.length),0);
});

test('Warehouse authoritative pages traverse137 records with zero summary detail fan-out and target selected identity',async t=>{
 const page=await open(t,'warehouse',137),nav=page.getByRole('navigation',{name:'pending shipments pages'});
 const seen=[];
 for(let p=1;p<=12;p++){
  const expected=Math.min(12,137-(p-1)*12);
  await page.waitForFunction(({p,expected})=>{const rows=[...document.querySelectorAll('tr[data-shipment-id]')];return rows.length===expected&&rows[0]?.getAttribute('data-shipment-id')===String((p-1)*12+1);},{p,expected});
  seen.push(...await page.locator('tr[data-shipment-id]').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-shipment-id'))));
  if(p<12)await nav.getByRole('button',{name:'Next',exact:true}).click();
 }
 assert.equal(seen.length,137);assert.equal(new Set(seen).size,137);assert.match(await nav.innerText(),/137 pending shipments/);
 const count=()=>page.evaluate(()=>window.calls.filter(c=>/^\/api\/warehouse\/shipments\/\d+$/.test(c.path)).length);
 assert.equal(await count(),0);
 await nav.getByRole('button',{name:'Page 1',exact:true}).click();await page.locator('tr[data-shipment-id="1"]').waitFor();
 await page.evaluate(()=>{window.rows[0].waybillItems[0].quantity='5';window.accountingAdvance(61000);window.accountingTick();});
 await page.waitForFunction(()=>document.querySelector('tr[data-shipment-id="1"]')?.textContent.includes('5'));
 assert.equal(await count(),0);
 await page.locator('tr[data-shipment-id="1"]').click();await page.getByText('WB-1',{exact:true}).waitFor();assert.equal(await count(),1);
 assert.equal(await nav.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
 await page.locator('tr[data-shipment-id="1"]').click();
 await page.evaluate(()=>{window.details['1'].waybills[0].reference='WB-1-updated';});
 await page.locator('tr[data-shipment-id="1"]').click();await page.getByText('WB-1-updated',{exact:true}).waitFor();assert.equal(await count(),2);
 assert.equal(await page.evaluate(()=>window.calls.every(c=>c.method==='GET')),true);
});

test('Client free detail slots refill behind a held order without publishing complete acquisition early',async t=>{
 const page=await open(t,'client',8,true,false);
 await page.waitForFunction(()=>window.held.length===1&&window.actions.bundles.length===7);
 assert.equal(await detailCount(page),8);
 assert.equal(await page.evaluate(()=>window.actions.loading),true);
 assert.equal(await page.evaluate(()=>window.actions.bundles.some(b=>b.order.id==='1')),false);
 await page.getByLabel('Upload description draft').fill('Keep during acquisition');
 await page.evaluate(()=>{window.holdId=null;window.held[0]();});await ready(page);
 assert.equal(await page.evaluate(()=>window.actions.bundles.length),8);
 assert.equal(await page.getByLabel('Upload description draft').inputValue(),'Keep during acquisition');
 await cycle(page);assert.equal(await detailCount(page),8);
});
