import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {installAccountingClock} from '../accounting/revalidationClock.mjs';
let browser,bundle;
before(async()=>{
  bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import React from 'react';import{createRoot}from'react-dom/client';
    import{ClientDataProvider,useClientData,findReceiptForNotification}from'./src/app/components/client/data.tsx';
    import{SessionProvider}from'./src/app/store/session.tsx';
    import{NotificationBell}from'./src/app/components/client/NotificationBell.tsx';
    import{NotificationsCenter}from'./src/app/components/client/NotificationsCenter.tsx';
    import{ClientAccountingTab,SettingsTab}from'./src/app/components/ClientPortal.tsx';
    import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);
    function Probe(){const data=useClientData();window.actions=data;window.lookupReceipt=findReceiptForNotification;
      return <><output id='snapshot'>{JSON.stringify({profile:data.profile,notifications:data.notifications,loading:data.loading,notificationLoading:data.notificationLoading,error:data.notificationError,bundles:data.bundles})}</output>
        <textarea aria-label='Unsaved draft'/><NotificationBell/>{window.showCenter&&<NotificationsCenter/>}{window.showSettings&&<SettingsTab clientName='Synthetic client'/>}{window.showAccounting&&<ClientAccountingTab clientName='Synthetic client'/>}</>;}
    const root=createRoot(document.getElementById('root'));window.mount=id=>root.render(<SessionProvider key={id} role='client' name='Synthetic client' userId={id} mode='real'><ClientDataProvider><Probe/></ClientDataProvider></SessionProvider>);
    window.unmount=()=>root.unmount();
  `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'vite-fixture-contract',setup(b){
    b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));
    b.onLoad({filter:/[\\/]ClientPortal\.tsx$/},async a=>({contents:await readFile(a.path,'utf8')+'\nexport {ClientAccountingTab,SettingsTab};',loader:'tsx'}));
    // Exercise a missing legacy payment label while keeping the owned invoice intact.
    b.onLoad({filter:/[\\/]client[\\/]adapters\.ts$/},async a=>({contents:(await readFile(a.path,'utf8')).replace('inquiryId: order.id, invoiceNo: invoice.reference','inquiryId: order.id, invoiceNo: (globalThis as any).missingPaymentLabel ? undefined : invoice.reference'),loader:'ts'}));
  }}]})).outputFiles[0].text;
  browser=await chromium.launch({headless:true});
});
after(async()=>browser?.close());
async function fixture(t,{accounting=false,settings=false,center=false}={}){
  const page=await browser.newPage();page.setDefaultTimeout(5000);t.after(()=>page.close());
  const errors=[];page.on('pageerror',e=>errors.push(e.message));await installAccountingClock(page);
  await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
  await page.goto('http://b2-client.test');
  await page.evaluate(({accounting,settings,center})=>{
    window.showAccounting=accounting;window.showSettings=settings;window.showCenter=center;window.identity='21';window.calls=[];window.held={};
    window.profile={id:'21',companyName:'Synthetic client',industry:'old',active:true};
    window.notes=[{id:'91',clientId:'21',orderId:'19',invoiceId:'69',category:'invoice',type:'invoice',title:'Official Receipt issued',message:'Recorded receipt',isRead:false,createdAt:'2026-12-06T00:00:00Z'}];
    window.orders=[];window.orderDetails={};window.fakeFetch=async(path,o={})=>{
      const method=o.method??'GET';window.calls.push({path,method,identity:window.identity});
      const ok=data=>Response.json({success:true,data});
      if(path==='/api/client/profile'){
        if(method==='PATCH'){
          if(window.failPatch)return Response.json({success:false,message:'Save unavailable'},{status:503});
          window.profile={...window.profile,...JSON.parse(o.body)};return ok(window.profile);
        }
        const snapshot={...window.profile};
        if(window.holdProfile){window.holdProfile=false;await new Promise(resolve=>window.held.profile=resolve);}
        if(window.failProfile)return Response.json({success:false,message:'Profile unavailable'},{status:503});
        return ok(snapshot);
      }
      if(path.startsWith('/api/client/notifications/')){
        const id=path.split('/')[4];if(window.holdPatch)await new Promise(resolve=>window.held.patch=resolve);
        window.notes=window.notes.map(n=>n.id===id?{...n,isRead:true}:n);return ok({notificationId:id,isRead:true});
      }
      if(path.startsWith('/api/client/notifications?')){
        const rows=structuredClone(window.notes);
        if(window.holdNotifications){window.holdNotifications=false;await new Promise(resolve=>window.held.notifications=resolve);}
        if(window.failNotifications)return Response.json({success:false,message:'Notifications unavailable'},{status:503});
        return ok({items:rows,total:rows.length,page:1,pageSize:100});
      }
      if(path.startsWith('/api/client/orders?'))return ok({items:window.orders,total:window.orders.length,page:1,pageSize:100});
      if(path.startsWith('/api/client/orders/'))return ok(window.orderDetails[path.split('/')[4]]);
      if(path==='/api/phase2/reference-data')return ok({paymentMethods:[],paymentTerms:[]});
      if(path.includes('/official-receipt/'))return new Response('%PDF-1.4 synthetic',{headers:{'content-type':'application/pdf'}});
      throw Error('Unexpected synthetic request '+path);
    };window.fetch=window.fakeFetch;
  },{accounting,settings,center});
  await page.addScriptTag({content:bundle});await page.evaluate(()=>window.mount('21'));
  await page.waitForFunction(()=>window.actions.profile?.industry==='old'&&!window.actions.loading&&!window.actions.notificationLoading);
  return {page,errors};
}
const tick=page=>page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});
test('Client Accounting groups verified setup, activated cycle and paid history by authoritative invoice sections',async t=>{
 const{page,errors}=await fixture(t,{accounting:true});
 await page.evaluate(()=>{
  window.orders=[{id:'19'}];
  const invoices=['downpayment','downpayment','downpayment','active-cycle','history','history'].map((ledgerSection,index)=>({id:String(69+index),orderId:'19',reference:'INV-'+(69+index),ledgerSection,status:ledgerSection==='history'?'paid':'partially_paid',amount:'1000.00',requiredDownpayment:'200.00',verifiedAmount:ledgerSection==='history'?'1000.00':'200.00',verifiedDownpaymentAmount:'200.00',outstandingAmount:ledgerSection==='history'?'0.00':'800.00',paymentTermCode:'NET30',paymentCycleStartedAt:ledgerSection==='downpayment'?null:'2026-12-06'}));
  window.orderDetails['19']={id:'19',reference:'INQ-019',stageLabel:'Invoiced',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],invoices,payments:[]};window.actions.refresh();
 });
 await page.waitForFunction(()=>window.actions.bundles[0]?.invoices.length===6);
 assert.match(await page.locator('body').innerText(),/Downpayment\s*3/);
 await page.getByRole('tab',{name:'Downpayment 3',exact:true}).waitFor();
 await page.getByRole('tab',{name:'Active Payment Cycle 1',exact:true}).click();
 await page.getByText('INV-72',{exact:true}).first().waitFor();
 assert.equal(await page.getByText('INV-72',{exact:true}).count()>0,true);
 assert.equal(await page.getByText('INV-69',{exact:true}).count(),0);
 await page.getByRole('tab',{name:'Downpayment 3',exact:true}).click();
 await page.getByText('INV-69',{exact:true}).first().waitFor();
 assert.equal(await page.getByText('INV-69',{exact:true}).count()>0,true);
 assert.equal(await page.getByText('INV-72',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:/View Paid Transactions \(2\)/}).count(),1);
 assert.deepEqual(errors,[]);
});
test('actual Client payment history distinguishes recorded types and keeps unclassified proofs unavailable',async t=>{
  const {page,errors}=await fixture(t,{accounting:true});
  await page.evaluate(()=>{
    window.orders=[{id:'19'}];
    const invoices=[{id:'69',orderId:'19',reference:'INV-069',status:'issued',amount:'1000.00',requiredDownpayment:'200.00',verifiedAmount:'200.00',verifiedDownpaymentAmount:'200.00',outstandingAmount:'800.00',paymentTermCode:'NET30'}];
    const payments=['DOWNPAYMENT','BALANCE_PAYMENT','FULL_PAYMENT',null].map((paymentType,index)=>({id:String(80+index),invoiceId:'69',paymentType,paidOn:paymentType?'2026-12-06':null,submittedAmount:String(200+index)+'.00',verifiedAmount:paymentType?'200.00':null,verificationStatus:paymentType?'verified':'rejected',submittedAt:'2026-12-06T00:00:00Z'}));
    window.orderDetails['19']={id:'19',reference:'INQ-019',stageLabel:'Invoiced',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],invoices,payments};
    window.actions.refresh();
  });
  await page.getByText('PAYMENT TYPE UNAVAILABLE · ₱203.00',{exact:true}).waitFor();
  for(const label of ['DOWNPAYMENT · ₱200.00','BALANCE PAYMENT · ₱201.00','FULL PAYMENT · ₱202.00'])assert.equal(await page.getByText(label,{exact:true}).count(),1);
  assert.equal(await page.getByText('FULL PAYMENT · ₱203.00',{exact:true}).count(),0);
  assert.match(await page.locator('body').innerText(),/Payment date unavailable/);
  assert.deepEqual(errors,[]);
});
test('held pre-save profile GET cannot revert confirmed sequential saves or discard order results/drafts',async t=>{
  const {page}=await fixture(t);await page.getByLabel('Unsaved draft').fill('Keep typed draft');
  await page.evaluate(()=>{window.orders=[{id:'19'}];window.orderDetails['19']={id:'19',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],invoices:[],payments:[]};window.holdProfile=true;window.actions.refresh();});await page.waitForFunction(()=>window.held.profile);
  await page.evaluate(async()=>{await window.actions.saveProfile({industry:'first'});await window.actions.saveProfile({industry:'second'});});
  await page.evaluate(()=>window.held.profile());await page.waitForFunction(()=>!window.actions.loading);
  assert.equal(await page.evaluate(()=>window.actions.profile.industry),'second');assert.equal(await page.getByLabel('Unsaved draft').inputValue(),'Keep typed draft');
  assert.equal(await page.evaluate(()=>window.actions.bundles[0].order.id),'19');
  await tick(page);await page.waitForTimeout(100);assert.equal(await page.evaluate(()=>window.actions.profile.industry),'second');
});

test('actual Settings form keeps a new typed draft when the pre-save GET resolves after confirmed save',async t=>{
  const {page,errors}=await fixture(t,{settings:true});const industry=page.locator('input').filter({visible:true}).nth(1);await industry.fill('Confirmed settings');
  await page.evaluate(()=>{window.holdProfile=true;window.actions.refresh();});await page.waitForFunction(()=>window.held.profile);
  await page.getByRole('button',{name:/Save Settings/}).click();await page.getByText('Company profile saved.',{exact:true}).waitFor();
  await industry.fill('New unsaved settings draft');await page.evaluate(()=>window.held.profile());await page.waitForTimeout(100);
  assert.equal(await page.evaluate(()=>window.actions.profile.industry),'Confirmed settings');assert.equal(await industry.inputValue(),'New unsaved settings draft');assert.deepEqual(errors,[]);
});

test('actual Bell opens only the owned issued receipt through the authenticated preview/download endpoint',async t=>{
  const {page,errors}=await fixture(t);
  await page.evaluate(()=>{window.orders=[{id:'19'}];window.orderDetails['19']={id:'19',reference:'INQ-19',stageLabel:'Invoiced',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],payments:[],invoices:[{id:'69',orderId:'19',reference:'INV-069',status:'paid',amount:'100.00',requiredDownpayment:'20.00',verifiedAmount:'100.00',officialReceiptStatus:'issued',officialReceiptDocumentId:'77',officialReceiptReference:'OR-077'}]};window.actions.refresh();});
  await page.waitForFunction(()=>window.actions.bundles.length===1);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.path.includes('/official-receipt/')).length),0);
  await page.getByRole('button',{name:'Notifications (1 unread)',exact:true}).click();await page.getByText('Official Receipt issued',{exact:true}).click();
  const viewer=page.getByRole('dialog',{name:'Official Receipt',exact:true});
  const download=viewer.getByRole('link',{name:'Download',exact:true});
  await download.waitFor();
  assert.match(await download.getAttribute('href'), /^blob:/);
  assert.equal(await download.getAttribute('download'),'OR-077.pdf');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.path.includes('/official-receipt/')).map(c=>[c.path,c.method])),
    [['/api/phase2/documents/invoices/69/official-receipt/77','GET']]);
  await viewer.getByRole('button',{name:'Close preview'}).click();
  await viewer.waitFor({state:'detached'});
  assert.deepEqual(errors,[]);
});

for(const missing of [false,true])test(`mounted rejected-payment history keeps each owned invoice without a ReferenceError (missing label=${missing})`,async t=>{
  const {page,errors}=await fixture(t,{accounting:true});
  await page.evaluate(missing=>{window.missingPaymentLabel=missing;window.orders=[{id:'19'}];const invoices=[69,70].map(id=>({id:String(id),orderId:'19',reference:'INV-'+id,status:'issued',amount:'1000.00',requiredDownpayment:'200.00',verifiedAmount:'0.00',verifiedDownpaymentAmount:'0.00',outstandingAmount:'1000.00',officialReceiptStatus:'not_issued'}));
    window.orderDetails['19']={id:'19',reference:'INQ-19',stageLabel:'Invoiced',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],invoices,payments:invoices.map(i=>({id:'8'+i.id,invoiceId:i.id,submittedAmount:'200.00',verifiedAmount:null,verificationStatus:'rejected',rejectionReason:'Rejected for '+i.reference,paymentType:'DOWNPAYMENT',paidOn:'2026-12-06'}))};window.actions.refresh();},missing);
  await page.getByText('INV-69',{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'Expand invoice INV-69',exact:true}).first().click();
  await page.getByText('Rejected for INV-69',{exact:true}).waitFor();
  assert.match(await page.locator('#client-invoice-details-69').textContent(),/INV-69/);
  assert.doesNotMatch(await page.locator('#client-invoice-details-69').textContent(),/Rejected for INV-70/);
  assert.deepEqual(errors,[]);
});
test('failed PATCH/confirming read preserve last confirmed profile; replacement/unmount reject obsolete callbacks',async t=>{
  const {page}=await fixture(t);
  assert.equal(await page.evaluate(async()=>{window.failPatch=true;try{await window.actions.saveProfile({industry:'bad'});}catch{return window.actions.profile.industry;}}),'old');
  assert.equal(await page.evaluate(async()=>{window.failPatch=false;window.failProfile=true;try{await window.actions.saveProfile({industry:'unconfirmed'});}catch{return window.actions.profile.industry;}}),'old');
  await page.evaluate(()=>{window.oldSave=window.actions.saveProfile;window.failProfile=false;window.profile={...window.profile,id:'22',industry:'replacement'};window.identity='22';window.mount('22');});
  await page.waitForFunction(()=>window.actions.profile?.industry==='replacement');
  assert.equal(await page.evaluate(async()=>{try{await window.oldSave({industry:'obsolete'});return false;}catch{return true;}}),true);
  await page.evaluate(()=>{window.oldSave=window.actions.saveProfile;window.unmount();});
  assert.equal(await page.evaluate(async()=>{try{await window.oldSave({industry:'obsolete'});return false;}catch{return true;}}),true);
});
test('notification policy coalesces focus bursts, suppresses hidden reads and retains snapshots on failure/Retry',async t=>{
  const {page}=await fixture(t);const count=()=>page.evaluate(()=>window.calls.filter(c=>c.path.startsWith('/api/client/notifications?')).length);
  assert.equal(await count(),1);await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(80);assert.equal(await count(),1);
  await tick(page);await page.waitForTimeout(80);assert.equal(await count(),2);
  await page.evaluate(()=>{window.accountingHidden=true;window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(80);assert.equal(await count(),2);
  await page.evaluate(()=>{window.accountingHidden=false;document.dispatchEvent(new Event('visibilitychange'));window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(80);assert.equal(await count(),3);
  await page.evaluate(()=>{window.failNotifications=true;window.actions.refreshNotifications();});await page.waitForFunction(()=>window.actions.notificationError);assert.equal(await page.evaluate(()=>window.actions.notifications.length),1);
  await page.evaluate(()=>{window.failNotifications=false;window.notes=[];window.actions.refreshNotifications();});await page.waitForFunction(()=>!window.actions.notificationError&&window.actions.notifications.length===0);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method!=='GET').length),0);
});
test('GET held across mark-read cannot restore unread; mark-all waits for each server confirmation',async t=>{
  const {page}=await fixture(t);
  await page.evaluate(()=>{window.holdNotifications=true;window.actions.refreshNotifications();});await page.waitForFunction(()=>window.held.notifications);
  await page.evaluate(async()=>window.actions.markRead('91'));assert.equal(await page.evaluate(()=>window.actions.notifications[0].isRead),true);
  await page.evaluate(()=>window.held.notifications());await page.waitForTimeout(120);assert.equal(await page.evaluate(()=>window.actions.notifications[0].isRead),true);
  await page.evaluate(()=>{window.notes=[91,92].map(id=>({...window.notes[0],id:String(id),isRead:false}));window.actions.refreshNotifications();});await page.waitForFunction(()=>window.actions.notifications.length===2);
  await page.evaluate(()=>{window.holdPatch=true;window.marking=window.actions.markAllNotificationsRead();});await page.waitForFunction(()=>window.held.patch);
  assert.equal(await page.evaluate(()=>window.actions.markingNotifications),true);
  const before=await page.evaluate(()=>window.calls.filter(c=>c.method==='PATCH').length);
  await page.evaluate(()=>{window.holdPatch=false;window.held.patch();});await page.evaluate(()=>window.marking);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method==='PATCH').length),before+1);
  assert.equal(await page.evaluate(()=>window.actions.notifications.every(n=>n.isRead)),true);
});
test('receipt lookup uses exact owned invoice/order/client associations and rejects conflict/unissued/ambiguous data',async t=>{
  const {page}=await fixture(t);
  const result=await page.evaluate(()=>{
    const invoice={id:'69',orderId:'19',reference:'INV-069',officialReceiptStatus:'issued',officialReceiptDocumentId:'77',officialReceiptReference:'OR-077'};
    const row={orderId:'19',ownedClientId:'21',clientName:'Synthetic client',source:{invoices:[invoice,{...invoice,id:'70',reference:'INV-070',officialReceiptDocumentId:'78'}]}};
    const n={invoiceId:'69',orderId:'19',clientId:'21'};const lookup=(note=n,rows=[row])=>window.lookupReceipt(note,rows);
    return {valid:lookup(),otherClient:lookup({...n,clientId:'22'}),otherOrder:lookup({...n,orderId:'20'}),missingId:lookup({...n,invoiceId:null}),conflict:lookup(n,[{...row,source:{invoices:[{...invoice,officialReceiptStatus:'conflict'}]}}]),unissued:lookup(n,[{...row,source:{invoices:[{...invoice,officialReceiptStatus:'not_issued'}]}}]),ambiguous:lookup(n,[row,{...row,source:{invoices:[{...invoice,officialReceiptDocumentId:'99'}]}}])};
  });
  assert.equal(result.valid.invoiceNo,'INV-069');assert.equal(result.valid.documentDataUrl,'/api/phase2/documents/invoices/69/official-receipt/77');
  for(const name of ['otherClient','otherOrder','missingId','conflict','unissued','ambiguous'])assert.equal(result[name],undefined,name);
});

test('additional B2: new-order notification reconciles only the affected owned order without automatic marking',async t=>{
  const {page,errors}=await fixture(t);await page.evaluate(()=>{
    window.orderDetails['20']={id:'20',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],invoices:[],payments:[]};
    window.notes.push({...window.notes[0],id:'92',orderId:'20',invoiceId:null});window.actions.refreshNotifications();
  });await page.waitForFunction(()=>window.actions.bundles.some(b=>b.order.id==='20'));
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.path==='/api/client/orders/20').length),1);
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.method!=='GET').length),0);assert.deepEqual(errors,[]);
});

test('additional B2: Notifications Center receipt action opens the exact secure invoice document',async t=>{
  const {page,errors}=await fixture(t,{center:true});await page.evaluate(()=>{
    window.orders=[{id:'19'}];window.orderDetails['19']={id:'19',reference:'INQ-19',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],payments:[],invoices:[{id:'69',orderId:'19',reference:'INV-069',officialReceiptStatus:'issued',officialReceiptDocumentId:'77',officialReceiptReference:'OR-077'}]};window.actions.refresh();
  });await page.waitForFunction(()=>window.actions.bundles.length===1);
  await page.getByText('Official Receipt issued',{exact:true}).click();
  const viewer=page.getByRole('dialog',{name:'Official Receipt',exact:true});
  const download=viewer.getByRole('link',{name:'Download',exact:true});
  await download.waitFor();
  assert.equal(await download.getAttribute('download'),'OR-077.pdf');
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.path.includes('/official-receipt/')).map(c=>[c.path,c.method])),
    [['/api/phase2/documents/invoices/69/official-receipt/77','GET']]);
  await viewer.getByRole('button',{name:'Close preview'}).click();
  await page.getByText('Official Receipt issued',{exact:true}).waitFor();
  assert.deepEqual(errors,[]);
});

test('additional B2: unavailable invoice references render honest empty history without guessing an invoice',async t=>{
  const {page,errors}=await fixture(t,{accounting:true});await page.evaluate(()=>{
    window.orders=[{id:'19'}];window.orderDetails['19']={id:'19',reference:'INQ-19',items:[],quotations:[],purchaseOrder:null,jobOrders:[],deliveries:[],payments:[],invoices:[{id:'69',orderId:'19',reference:null,status:'issued',amount:'100.00',requiredDownpayment:'20.00'}]};window.actions.refresh();
  });await page.waitForFunction(()=>window.actions.bundles.length===1);await page.waitForTimeout(80);
  assert.equal(await page.getByRole('button',{name:/Expand invoice/}).count(),0);assert.match(await page.locator('body').textContent(),/No unpaid invoices/);assert.deepEqual(errors,[]);
});
