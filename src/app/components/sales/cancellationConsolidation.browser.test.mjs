import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium, expect } from '@playwright/test';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import { offlineBrowserCss } from '../../../../backend/test/support/offline-browser-css.mjs';
let browser, bundle, css;
before(async () => {
  bundle = (await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
    import {SessionProvider} from './src/app/store/session';import {OrdersProvider} from './src/app/store/orders';
    import {NotificationsProvider} from './src/app/store/notifications';import {SalesOrders} from './src/app/components/SalesOrders';
    import {NotificationsCenter} from './src/app/components/NotificationsCenter';import {enableRealRequests} from './src/app/api/client';
    enableRealRequests(true);function App(){const[target,setTarget]=useState(),[screen,setScreen]=useState('sales');
      const navigate=(route,id)=>{setTarget(id);setScreen(route)};window.openNotifications=()=>setScreen('notifications');window.target=id=>{setTarget(id);setScreen('sales')};
      return <SessionProvider userId="2" role="sales" name="Synthetic" mode="real" navigate={navigate}><OrdersProvider mode="real"><NotificationsProvider mode="real">{screen==='notifications'?<NotificationsCenter role="sales" onNavigate={navigate}/>:<SalesOrders targetInquiryId={target}/>}</NotificationsProvider></OrdersProvider></SessionProvider>}
    createRoot(document.getElementById('root')).render(<App/>);` }, bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.env.DEV': 'false' }, loader: { '.css': 'empty', '.png': 'dataurl', '.svg': 'dataurl' },
    plugins: [{name:'offline-assets',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));b.onResolve({filter:/^figma:asset\//},a=>({path:path.resolve('src/assets',a.path.replace('figma:asset/',''))}));}}],
  })).outputFiles[0].text;
  css = await offlineBrowserCss(); browser = await chromium.launch({ headless: true });
});
after(async () => browser?.close());
const pending = id => ({ id: '100' + id, kind: 'cancellation', reason: 'Recorded client reason ' + id, requestedAt: '2026-12-08T02:15:00.000Z', status: 'pending' });
const order = (id, stage = 'quotation', request = pending(id)) => ({ id, clientId: '29', reference: 'INQ-' + id, companyName: 'Synthetic Company ' + id, contactPerson: 'Synthetic', status: stage, stageCode: stage, stageLabel: stage === 'cancelled' ? 'Cancelled' : stage === 'quotation' ? 'Quotation' : stage,
  submittedAt: '2026-12-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: 'unchanged', paymentTermCode: 'NET15', paymentTermLabel: '15-Day Terms', archived: ['cancelled','rejected'].includes(stage),
  itemCount: 0, pipelineRequests: request ? [request] : [], items: [], quotations: [], purchaseOrder: null, jobOrders: [], invoices: [], payments: [], requests: request ? [request] : [],
  cancellationHistory: request ? [{ ...request, resolution: request.status }] : [], revisionRequests: [], generalNotes: null });
async function fixture(t, { failRead = false } = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });page.setDefaultTimeout(7000);t.after(()=>page.close());
  const records = Array.from({length:7},(_,i)=>order(String(i+1)));
  records.push(order('20','cancelled',null),order('21','rejected',null),order('22','in_production',null),order('23','inquiry',null));
  records.find(r=>r.id==='20').cancellationHistory=[{reason:'Historical cancellation reason',requestedAt:'2026-12-01T00:00:00Z',resolution:'approved',resolvedAt:'2026-12-02T03:30:00Z',response:'Recorded approval'}];
  const state = { records, calls: [], errors: [], failRead, failWrite: false, writeStatus: 400, hold: false, releases: [] };
  t.after(()=>state.releases.splice(0).forEach(r=>r()));page.on('pageerror',e=>state.errors.push(e.message));
  const notifications=[{id:'901',title:'Pending cancellation notification',message:'Review recorded request',category:'cancellation',createdAt:'2026-12-08T02:00:00Z',isRead:false,orderId:'1'},{id:'902',title:'Historical cancelled notification',message:'Recorded cancellation',category:'cancellation',createdAt:'2026-12-08T02:00:00Z',isRead:false,orderId:'20'}];
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());if(u.origin!=='http://localhost')return route.abort();
    if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'});
    if(u.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:bundle});
    if(u.pathname==='/fixture.css')return route.fulfill({contentType:'text/css',body:css});
    const call={path:u.pathname,method:req.method(),body:req.method()==='POST'?req.postDataJSON():undefined};state.calls.push(call);
    const send=(data,status=200)=>route.fulfill({status,json:status===200?{success:true,data}:{success:false,message:'Synthetic unavailable or invalid decision'}});
    if(u.pathname.includes('/notifications'))return send({items:notifications,total:2,page:1,pageSize:100,unreadCount:2});
    if(u.pathname==='/api/sales/orders')return state.failRead?send(null,503):send({items:records,total:records.length,page:1,pageSize:100});
    const decision=u.pathname.match(/^\/api\/sales\/orders\/(\d+)\/cancellation\/(\d+)\/(accept|decline)$/);
    if(decision){assert.equal(req.method(),'POST');if(state.hold)await new Promise(r=>state.releases.push(r));if(state.failWrite)return send(null,state.writeStatus);
      const r=records.find(r=>r.id===decision[1]),request=r.requests.find(q=>q.id===decision[2]);assert.ok(request);assert.equal(request.status,'pending');
      if(decision[3]==='decline')assert.ok(call.body.reason.trim());else assert.deepEqual(call.body,{});
      const approved=decision[3]==='accept';request.status=approved?'approved':'rejected';r.pipelineRequests=[request];
      r.cancellationHistory=[{reason:request.reason,requestedAt:request.requestedAt,resolution:request.status,resolvedAt:'2026-12-08T03:00:00Z',response:call.body.reason}];
      if(approved){r.status='cancelled';r.stageCode='cancelled';r.stageLabel='Cancelled';r.archived=true;}
      r.updatedAt='decision-'+Date.now();return send({id:request.id,status:request.status,orderId:r.id});
    }
    const match=u.pathname.match(/^\/api\/sales\/orders\/(\d+)(?:\/(.*))?$/);
    if(match){const r=records.find(r=>r.id===match[1]);if(match[2]==='delivery')return send({orderId:r.id,shipments:[],waybills:[],deliveryReceipts:[]});if(match[2]==='stock-availability')return send({orderId:r.id,overallStatus:'unavailable',assessments:[],unmappedItems:[]});return state.failRead || state.failDetail?send(null,503):send(r);}
    return route.abort();
  });
  await page.goto('http://localhost');await page.getByRole('navigation',{name:'Sales & Orders sections'}).waitFor();return {page,state};
}
const nav=page=>page.getByRole('navigation',{name:'Sales & Orders sections'});
const section=page=>page.locator('.sales-cancellation-records');
const card=(page,id)=>section(page).locator('article').filter({has:page.getByRole('button',{name:'Expand INQ-'+id,exact:true})});
const enter=async page=>{await nav(page).getByRole('button',{name:/^Cancellations/}).click();await card(page,'1').waitFor();};

async function openReview(page,id,decision){await card(page,id).getByRole('button',{name:'Review Request',exact:true}).click();const d=page.getByRole('dialog',{name:'Review Cancellation Request'});await d.getByRole('button',{name:'Approve Cancellation',exact:true}).waitFor();if(decision)await d.getByRole('button',{name:decision==='approved'?'Approve Cancellation':'Reject Request',exact:true}).click();return d;}

test('three tabs, default pending collection, filtering, search, pagination and computed Inter typography',async t=>{
 const{page,state}=await fixture(t);assert.deepEqual(await nav(page).getByRole('button').allTextContents(),['Active Pipeline','Cancellations (7)','Completed (1)']);await enter(page);
 await expect(section(page).getByRole('combobox')).toHaveValue('pending');assert.deepEqual(await section(page).locator('option').allTextContents(),['Pending Requests','Cancelled Orders']);
 await expect(card(page,'20')).toHaveCount(0);await expect(section(page).getByText('7 records',{exact:true})).toBeVisible();
 const sizes=await section(page).evaluate(el=>Object.fromEntries([['heading','h2'],['reference','.order-reference'],['button','article button:last-child'],['badge','.status-badge'],['dropdown','select'],['pagination','[aria-label="Cancellation pagination"] button']].map(([key,sel])=>{const s=getComputedStyle(el.querySelector(sel));return[key,[s.fontSize,s.fontWeight,s.lineHeight,s.fontFamily]]})));
 assert.equal(sizes.heading[0],'14px');assert.equal(sizes.heading[1],'700');assert.equal(sizes.reference[0],'13px');assert.equal(sizes.badge[0],'11px');for(const key of ['button','dropdown','pagination'])assert.equal(sizes[key][0],'12px');for(const key of ['button','pagination']){assert.equal(sizes[key][1],'600');assert.equal(sizes[key][2],'18px');}assert.ok(Object.values(sizes).every(s=>s[3].startsWith('Inter')));
 await section(page).getByRole('button',{name:'Next',exact:true}).click();await card(page,'6').waitFor();await card(page,'6').getByRole('button',{name:'Expand INQ-6'}).click();await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await expect(section(page).getByText('Page 2 of 2',{exact:true})).toBeVisible();await expect(card(page,'6').getByRole('button',{name:'Expand INQ-6'})).toHaveAttribute('aria-expanded','true');await section(page).getByRole('combobox').selectOption('cancelled');await card(page,'20').waitFor();await expect(section(page).getByText('1 records',{exact:true})).toBeVisible();await expect(section(page).getByRole('button',{name:'Approve Cancellation'})).toHaveCount(0);
 await expect(section(page).getByText('Cancelled Dec 2, 2026, 11:30 AM',{exact:true})).toBeVisible();await expect(card(page,'21')).toHaveCount(0);
 await section(page).getByRole('combobox').selectOption('pending');await card(page,'1').waitFor();await section(page).getByLabel('Search cancellation records').fill('Synthetic Company 7');await card(page,'7').waitFor();await expect(section(page).locator('article')).toHaveCount(1);
 await page.setViewportSize({width:390,height:800});state.records.find(r=>r.id==='7').requests[0].reason='LongReason'.repeat(100);state.records.find(r=>r.id==='7').updatedAt='long';await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await expect(section(page).getByLabel('Search cancellation records')).toHaveValue('Synthetic Company 7');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await expect(page.getByText('Sales records update when you return to this tab.',{exact:true})).toHaveCount(0);assert.deepEqual(state.errors,[]);
});

test('approval refreshes into cancelled history without switching the selected filter; rejection preserves active stage and decision history',async t=>{
 const{page,state}=await fixture(t);await enter(page);await openReview(page,'1','approved');await page.getByRole('dialog',{name:'Review Cancellation Request'}).getByRole('button',{name:'Confirm decision'}).click();await expect(card(page,'1')).toHaveCount(0);await expect(section(page).getByRole('combobox')).toHaveValue('pending');
 await section(page).getByRole('combobox').selectOption('cancelled');await card(page,'1').waitFor();await card(page,'1').getByRole('button',{name:'Expand INQ-1',exact:true}).click();await expect(card(page,'1').getByText(/Cancellation approved/)).toBeVisible();await card(page,'1').getByRole('button',{name:'View documents & history'}).click();await page.getByRole('dialog',{name:'Order details',exact:true}).getByText('Cancellation History',{exact:false}).waitFor();await page.getByRole('button',{name:'Close order details',exact:true}).click();
 await section(page).getByRole('combobox').selectOption('pending');await openReview(page,'2','declined');const dialog=page.getByRole('dialog',{name:'Review Cancellation Request'});await expect(dialog.getByRole('button',{name:'Confirm decision'})).toBeDisabled();await dialog.getByLabel('Cancellation decision reason').fill('Retain agreed order');await dialog.getByRole('button',{name:'Confirm decision'}).click();await expect(card(page,'2')).toHaveCount(0);assert.equal(state.records.find(r=>r.id==='2').status,'quotation');assert.equal(state.records.find(r=>r.id==='2').cancellationHistory[0].response,'Retain agreed order');assert.equal(state.calls.filter(c=>c.method==='POST').length,2);
 await nav(page).getByRole('button',{name:'Active Pipeline',exact:true}).click();await page.evaluate(()=>window.target('2'));await page.getByRole('button',{name:'View Document History',exact:true}).first().waitFor();assert.equal(state.records.find(r=>r.id==='2').cancellationHistory[0].resolution,'rejected');assert.deepEqual(state.errors,[]);
});

test('failed decision preserves reason and dialog through refresh, and double clicks submit only once',async t=>{
 const{page,state}=await fixture(t);await enter(page);await card(page,'1').getByRole('button',{name:'Expand INQ-1'}).click();await openReview(page,'1','declined');const d=page.getByRole('dialog',{name:'Review Cancellation Request'});assert.deepEqual(await d.evaluate(el=>[getComputedStyle(el.querySelector('h3')).fontSize,getComputedStyle(el.querySelector('p')).fontSize,getComputedStyle(el.querySelector('textarea')).fontSize]),['18px','13px','13px']);await d.getByLabel('Cancellation decision reason').fill('Unsaved rejection reason');state.failWrite=true;await d.getByRole('button',{name:'Confirm decision'}).click();await d.getByRole('alert').waitFor();await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await expect(d.getByLabel('Cancellation decision reason')).toHaveValue('Unsaved rejection reason');await expect(card(page,'1').getByRole('button',{name:'Expand INQ-1'})).toHaveAttribute('aria-expanded','true');
 state.failWrite=false;state.hold=true;await d.getByRole('button',{name:'Confirm decision'}).click();await expect.poll(()=>state.releases.length).toBe(1);await expect(d.getByRole('button',{name:'Saving...'})).toBeDisabled();await d.getByRole('button',{name:'Close',exact:true}).click();await expect(d).toBeVisible();state.hold=false;state.releases.splice(0).forEach(r=>r());await expect(d).toHaveCount(0);assert.equal(state.calls.filter(c=>c.method==='POST').length,2);assert.deepEqual(state.errors,[]);
});

test('existing notifications navigate by order identity to the correct cancellation collection and expand the record',async t=>{
 const{page,state}=await fixture(t);await page.evaluate(()=>window.openNotifications());await page.getByRole('button').filter({hasText:'Pending cancellation notification'}).first().click();await expect(section(page).getByRole('combobox')).toHaveValue('pending');await expect(card(page,'1').getByRole('button',{name:'Expand INQ-1'})).toHaveAttribute('aria-expanded','true');
 await page.evaluate(()=>window.openNotifications());await page.getByRole('button').filter({hasText:'Historical cancelled notification'}).first().click();await expect(section(page).getByRole('combobox')).toHaveValue('cancelled');await expect(card(page,'20').getByRole('button',{name:'Expand INQ-20'})).toHaveAttribute('aria-expanded','true');assert.deepEqual(state.errors,[]);
});

test('empty collections are distinct and a read outage remains unavailable with retry',async t=>{
 const{page,state}=await fixture(t);state.records.splice(0);await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await nav(page).getByRole('button',{name:/^Cancellations/}).click();await section(page).getByText('No pending cancellation requests.',{exact:true}).waitFor();await section(page).getByRole('combobox').selectOption('cancelled');await section(page).getByText('No cancelled orders found.',{exact:true}).waitFor();state.failRead=true;await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await page.getByRole('button',{name:'Retry Sales records'}).waitFor();await expect(section(page).getByRole('combobox')).toHaveValue('cancelled');state.failRead=false;await page.getByRole('button',{name:'Retry Sales records'}).click();await expect(page.getByRole('button',{name:'Retry Sales records'})).toHaveCount(0);
});


test('uncertain cancellation submission keeps its reason and prevents a repeated mutation',async t=>{
 const{page,state}=await fixture(t);await enter(page);await openReview(page,'1','declined');const d=page.getByRole('dialog',{name:'Review Cancellation Request'});await d.getByLabel('Cancellation decision reason').fill('Preserved after uncertain outcome');state.failWrite=true;state.writeStatus=503;await d.getByRole('button',{name:'Confirm decision'}).click();await d.getByRole('alert').waitFor();await expect(d.getByLabel('Cancellation decision reason')).toHaveValue('Preserved after uncertain outcome');await d.getByRole('button',{name:'Confirm decision'}).click();await expect(d.getByRole('alert')).toContainText('previous action could not be confirmed');assert.equal(state.calls.filter(c=>c.method==='POST').length,1);await expect(section(page).getByRole('combobox')).toHaveValue('pending');
});


test('pending card has one review action and the same modal shows recorded request, products, sketches and quotation',async t=>{
 const{page,state}=await fixture(t);const record=state.records.find(row=>row.id==='1');const reason='Complete cancellation reason.\nSecond line.\n'+'LongReason'.repeat(80);record.requests[0].reason=reason;record.items=[{id:'11',filterName:'Recorded hydraulic filter',quantity:10,filterTypeCode:'HYDFIL',od1:'100.25',media:'Microglass',sketchDocumentId:'51'}];record.quotations=[{id:'31',reference:'QT-031',revisionNumber:1,revisionDisplayReference:'QT-031-R01',status:'sent',totalAmount:'10500.00',lines:[],files:[]}];await enter(page);
 const c=card(page,'1');await expect(c.getByRole('button',{name:'Review Request',exact:true})).toHaveCount(1);await expect(c.getByRole('button',{name:/^(Review Order|Approve Cancellation|Reject Request|View documents & history)$/})).toHaveCount(0);
 const d=await openReview(page,'1');await expect(page.getByRole('dialog')).toHaveCount(1);await expect(d.getByRole('region',{name:'Cancellation request information'})).toContainText(reason);await expect(d).toContainText('Synthetic Company 1');await d.locator('summary').filter({hasText:'Recorded hydraulic filter'}).click();await expect(d.getByText('100.25',{exact:true})).toBeVisible();await expect(d.getByRole('button',{name:'View engineer sketch'})).toBeVisible();await d.locator('summary').filter({hasText:'Quotation History'}).click();await expect(d.locator('summary').filter({hasText:'Quotation Versions'})).toHaveCount(0);await expect(d.getByText(/QT-031-R01/).first()).toBeVisible();await expect(d.getByText(/10500/).first()).toBeVisible();await expect(d.getByRole('button',{name:'Close',exact:true})).toHaveCount(1);await expect(d.getByText('No payment records are available for this order.')).toHaveCount(0);assert.equal(state.calls.filter(call=>call.method==='POST').length,0);
 await mkdir('.ef-cancellation-review-evidence',{recursive:true});for(const width of [1280,600]){await page.setViewportSize({width,height:1000});await d.getByRole('region',{name:'Cancellation request information'}).scrollIntoViewIfNeeded();await d.screenshot({path:'.ef-cancellation-review-evidence/'+width+'-review.png'});await d.locator('summary').filter({hasText:'Recorded hydraulic filter'}).scrollIntoViewIfNeeded();await d.screenshot({path:'.ef-cancellation-review-evidence/'+width+'-order.png'});assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth));}
 await d.getByRole('button',{name:'Approve Cancellation',exact:true}).click();await expect(d.getByRole('button',{name:'Confirm decision'})).toBeVisible();await expect(page.getByRole('dialog')).toHaveCount(1);await d.screenshot({path:'.ef-cancellation-review-evidence/confirmation.png'});await d.getByRole('button',{name:'Close',exact:true}).click();assert.equal(state.calls.filter(call=>call.method==='POST').length,0);await openReview(page,'1');await expect(page.getByRole('button',{name:'Confirm decision'})).toHaveCount(0);assert.deepEqual(state.errors,[]);
});

test('review read outage remains unavailable with retry and cannot decide until authoritative details load',async t=>{
 const{page,state}=await fixture(t);await enter(page);state.failDetail=true;const d=await openReview(page,'1');await d.getByRole('button',{name:'Retry review'}).waitFor();await expect(d.getByRole('button',{name:'Approve Cancellation',exact:true})).toBeDisabled();assert.equal(state.calls.filter(call=>call.method==='POST').length,0);state.failDetail=false;await d.getByRole('button',{name:'Retry review'}).click();await expect(d.getByRole('button',{name:'Approve Cancellation',exact:true})).toBeEnabled();assert.deepEqual(state.errors,[]);
});

test('fresh mutation guard refuses a different pending request identity after review opened',async t=>{
 const{page,state}=await fixture(t);await enter(page);const d=await openReview(page,'1','approved');state.records.find(row=>row.id==='1').requests[0].id='9999';await d.getByRole('button',{name:'Confirm decision'}).click();await expect(d.getByRole('alert').last()).toContainText('pending cancellation request changed');assert.equal(state.calls.filter(call=>call.method==='POST').length,0);await expect(d).toBeVisible();assert.deepEqual(state.errors,[]);
});
