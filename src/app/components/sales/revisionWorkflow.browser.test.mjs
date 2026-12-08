import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium,expect} from '@playwright/test';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
let bundle,browser,css;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useEffect,useState}from'react';import{createRoot}from'react-dom/client';import{SessionProvider}from'./src/app/store/session';
 import{OrdersProvider}from'./src/app/store/orders';import{StockRequestsProvider}from'./src/app/store/stockRequests';import{RealClientPortal}from'./src/app/components/RealClientPortal';import{LiveSalesCardActions}from'./src/app/components/sales/LiveSalesActions';
 import{RealQuotationPreparation}from'./src/app/components/sales/RealQuotationPreparation';import{originalSalesInquiry}from'./src/app/components/sales/useOriginalSalesAdapter';
 import{getSalesOrder,mapSalesOrder}from'./src/app/api/salesOrders';import{enableRealRequests}from'./src/app/api/client';enableRealRequests(true);
 function Sales(){const[d,setD]=useState(),[prepare,setPrepare]=useState(false);const refresh=async()=>setD(mapSalesOrder(await getSalesOrder('19')));useEffect(()=>{refresh();const f=()=>refresh();window.addEventListener('enterflow:sales-changed',f);return()=>window.removeEventListener('enterflow:sales-changed',f)},[]);
 if(!d)return <p>Loading</p>;return <><LiveSalesCardActions inquiry={originalSalesInquiry(d,d)} adapter={{invoiceActions:{},details:{errors:{}},busy:false,refreshOrder:refresh}} onAction={action=>{if(action==='quotation')setPrepare(true)}} onReject={()=>{throw Error('Unrelated mutation')}}/>{prepare&&<RealQuotationPreparation orderId="19" detail={d} onClose={()=>setPrepare(false)} onSaved={()=>{}}/>}</>}
 const client=location.pathname==='/client';createRoot(document.getElementById('root')).render(<SessionProvider role={client?'client':'sales'} userId={client?'39':'9'} mode="real" name="Synthetic">{client?<RealClientPortal/>:<OrdersProvider mode="real"><StockRequestsProvider mode="real"><Sales/></StockRequestsProvider></OrdersProvider>}</SessionProvider>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.svg':'dataurl','.png':'dataurl'},plugins:[{name:'offline-assets',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));b.onResolve({filter:/^figma:asset\//},a=>({path:path.resolve('src/assets',a.path.replace('figma:asset/',''))}));b.onResolve({filter:/\/store\/materials$/},a=>({path:a.path,namespace:'materials'}));b.onLoad({filter:/.*/,namespace:'materials'},()=>({resolveDir:process.cwd(),contents:"export {partCategoryMeta,computeUnitPrice,autofillBOMForType} from './src/app/store/materials.tsx';export function useMaterials(){return {rawMaterials:[],bomTemplates:[],templates:[],findBOMTemplate:()=>undefined,costConfig:{}}}",loader:'js'}));}}]})).outputFiles[0].text;
 css=await offlineBrowserCss();browser=await chromium.launch({headless:true});
});after(()=>browser?.close());
const longReason='Please review the recorded price.\nSecond paragraph must remain readable.\n'+'UnbrokenRequest'.repeat(80);
const quote=(id='59',rev=1)=>({id,reference:'QT-SYNTHETIC-'+rev,revisionDisplayReference:'QT-059-R0'+rev,revisionNumber:rev,isCurrent:true,isLatestRevision:true,status:'sent',issuedOn:'2026-12-01',validUntil:'2099-12-31',sentAt:'2026-12-01T01:00:00Z',totalAmount:'425225.88',downpaymentPercent:20,downpaymentAmount:'85045.18',downpaymentValid:true,subtotal:'425225.88',addonsTotal:'0.00',paymentTermCode:'NET15',paymentTermLabel:'15-Day Terms',timeOfDelivery:'14 days',placeOfDelivery:'Recorded destination',lines:[{id:'71',quotationId:id,orderItemId:'11',lineNumber:1,quantity:1,unitLabel:'pc',description:'Synthetic filter',unitPrice:'425225.8800',lineTotal:'425225.88'}],addons:[],costing:[],files:[]});
async function fixture(t,{client=false,pending=true,expired=false,initial=false,approved=false,address='Recorded destination'}={}){
 const page=await browser.newPage({viewport:{width:1100,height:900},serviceWorkers:'block'});page.setDefaultTimeout(6500);t.after(()=>page.close());
 const state={requests:pending?[{id:'49',quotationId:'59',quotationReference:'QT-SYNTHETIC-1',quotationDisplayReference:'QT-059-R01',revisionNumber:1,reason:longReason,status:approved?'approved':'pending',requestedAt:'2026-12-08T02:00:00Z',fulfilled:0}]:[],quotes:initial?[]:[{...quote(),placeOfDelivery:address}],calls:[],errors:[],failure:0,hold:false,releases:[],version:0};
 t.after(()=>state.releases.splice(0).forEach(r=>r()));if(expired){state.quotes[0].status='expired';state.quotes[0].validUntil='2020-01-01';}
 const detail=()=>({id:'19',clientId:'29',reference:'INQ-019',companyName:'Synthetic Company',registeredCompanyAddress:address,contactPerson:'Synthetic Client',stageCode:initial?'inquiry':'quotation',status:initial?'inquiry':'quotation',stageLabel:'Quotation',submittedAt:'2026-12-01T00:00:00Z',createdAt:'2026-12-01T00:00:00Z',updatedAt:'stable',paymentTermCode:'NET15',paymentTermLabel:'15-Day Terms',items:[{id:'11',lineNumber:1,quantity:1,filterName:'Synthetic filter',filterTypeCode:'AIRFIL',specificationId:'11'}],quotations:state.quotes,purchaseOrder:null,jobOrders:[],deliveries:[],invoices:[],payments:[],revisionRequests:state.requests,requests:state.requests.map(r=>({...r,kind:'quotation_revision'})),cancellationHistory:[],latestQuotationStatus:state.quotes.at(-1)?.status,latestQuotationReference:state.quotes.at(-1)?.reference,latestQuotationRevision:state.quotes.at(-1)?.revisionNumber});
 page.on('pageerror',e=>state.errors.push(e.message));t.after(()=>{if(state.errors.length)console.log('REVISION_UI_ERRORS',state.errors)});
 await page.route('**/*',async route=>{const req=route.request(),u=new URL(req.url());if(u.origin!=='http://localhost')return route.abort();
 if(u.pathname==='/sales'||u.pathname==='/client')return route.fulfill({contentType:'text/html',body:'<link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'});if(u.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:bundle});if(u.pathname==='/fixture.css')return route.fulfill({contentType:'text/css',body:css});
 const call={path:u.pathname,method:req.method(),body:req.method()==='POST'?req.postDataJSON():undefined};state.calls.push(call);const send=(data,status=200)=>route.fulfill({status,json:status===200?{success:true,data}:{success:false,code:status===503?'WRITE_OUTCOME_UNKNOWN':'INVALID_STATE',message:'Synthetic review failure'}});
 if(u.pathname==='/api/phase2/sales/orders/19/revisions/49/review'){
  assert.equal(req.method(),'POST');if(state.hold)await new Promise(r=>state.releases.push(r));if(state.failure)return send(null,state.failure);
  const request=state.requests.find(r=>r.id==='49');assert.equal(request.status,'pending');assert.equal(call.body.quotationId,'59');Object.assign(request,{status:call.body.decision,reviewNote:call.body.reason??call.body.reviewNote??null,decidedAt:'2026-12-08T03:00:00Z'});state.version++;return send({...request});
 }
 if(u.pathname==='/api/client/orders/19/quotation-revision'){assert.equal(call.body.quotationId,'59');state.requests=[{id:'49',quotationId:'59',quotationReference:'QT-SYNTHETIC-1',revisionNumber:1,reason:call.body.reason,status:'pending',requestedAt:'2026-12-08T02:00:00Z',fulfilled:0}];state.version++;return send({...state.requests[0],orderId:'19'});}
 if(u.pathname.includes('/notifications'))return send({items:[],total:0,page:1,pageSize:100});
 if(u.pathname==='/api/client/profile')return send({id:'29',companyName:'Synthetic Company',industry:'Manufacturing'});
 if(u.pathname==='/api/client/orders')return send({items:[detail()],total:1,page:1,pageSize:100});
 if(u.pathname==='/api/client/orders/versions')return send({contract:'client-order-graph-v1',items:[{id:'19',version:String(state.version).padStart(64,'a')}]});
 if(u.pathname==='/api/sales/orders/19'||u.pathname==='/api/client/orders/19')return send(detail());
 if(u.pathname.endsWith('/orders/19/quotations'))return send(state.quotes);
 if(u.pathname==='/api/phase2/reference-data')return send({units:[{id:'1',name:'pc',abbreviation:'pc'}],deliveryMethods:[{id:'82',name:'Lalamove'}],paymentMethods:[],paymentTerms:[]});
 if(u.pathname.endsWith('/stock-availability'))return send({orderId:'19',overallStatus:'unavailable',assessments:[],unmappedItems:[],stockChanged:false});
 return route.abort();});
 await page.goto('http://localhost/'+(client?'client':'sales'));return{page,state,detail};
}
const posts=state=>state.calls.filter(c=>c.method==='POST');
const dialog=page=>page.getByRole('dialog',{name:'Review Quotation Revision'});
const open=async page=>{await page.getByRole('button',{name:'Review Request',exact:true}).click();await dialog(page).getByLabel('Sales response').waitFor();};
const clientOrder=async page=>{await page.getByRole('button',{name:/INQ-019/}).first().click();};

test('one pending summary opens full, readable, keyboard accessible review without mutation; closing and refresh preserve state',async t=>{
 const{page,state}=await fixture(t);await page.getByRole('button',{name:'Review Request',exact:true}).waitFor();await expect(page.locator('[data-pending-revision]')).toHaveCount(1);assert(!await page.getByText(longReason,{exact:true}).count());await open(page);const d=dialog(page);await expect(d.getByRole('region',{name:'Client revision request'})).toHaveText(longReason);await expect(d).toContainText('QT-059-R01');await expect(d).toContainText(String.fromCharCode(0x20b1)+'425,225.88');assert.equal(posts(state).length,0);
 const computed=await d.evaluate(el=>({heading:getComputedStyle(el.querySelector('h3')).fontSize,button:getComputedStyle([...el.querySelectorAll('button')].find(b=>b.textContent==='Approve Request')).fontSize,line:getComputedStyle([...el.querySelectorAll('button')].find(b=>b.textContent==='Approve Request')).lineHeight}));assert.deepEqual(computed,{heading:'18px',button:'12px',line:'18px'});
 await d.getByLabel('Sales response').fill('Kept review draft');await page.evaluate(()=>window.dispatchEvent(new Event('enterflow:sales-changed')));await expect(d.getByLabel('Sales response')).toHaveValue('Kept review draft');await page.setViewportSize({width:390,height:760});assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth));await d.getByRole('button',{name:'Close',exact:true}).click();assert.equal(posts(state).length,0);assert.deepEqual(state.errors,[]);
});
test('approval is confirmed, never applies the requested discount and opens preparation with original context',async t=>{
 const{page,state}=await fixture(t);await open(page);const d=dialog(page);await d.getByRole('button',{name:'Approve Request',exact:true}).click();assert.equal(posts(state).length,0);await d.getByRole('button',{name:'Confirm decision'}).click();await expect(d).toHaveCount(0);assert.equal(state.quotes[0].totalAmount,'425225.88');assert.equal(state.quotes.length,1);await page.getByRole('button',{name:'PREPARE QUOTATION REVISION',exact:true}).click();await page.getByRole('region',{name:'Approved revision request context'}).waitFor();await expect(page.getByRole('region',{name:'Approved revision request context'})).toContainText(longReason);await expect(page.getByRole('region',{name:'Approved revision request context'})).toContainText('QT-059-R01');assert.equal(posts(state).length,1);assert.deepEqual(state.errors,[]);
});
test('rejection requires response and confirmation, retains text on failure and submits once while held',async t=>{
 const{page,state}=await fixture(t);await open(page);const d=dialog(page);await d.getByRole('button',{name:'Reject Request',exact:true}).click();await d.getByRole('alert').waitFor();assert.equal(posts(state).length,0);await d.getByLabel('Sales response').fill('Recorded rejection reason');await d.getByRole('button',{name:'Reject Request',exact:true}).click();state.failure=400;await d.getByRole('button',{name:'Confirm decision'}).click();await expect(d.getByLabel('Sales response')).toHaveValue('Recorded rejection reason');await expect(d.getByRole('alert')).toContainText('Synthetic review failure');state.failure=0;state.hold=true;await d.getByRole('button',{name:'Confirm decision'}).click();await expect.poll(()=>state.releases.length).toBe(1);await expect(d.getByRole('button',{name:'Confirm decision'})).toBeDisabled();await d.getByRole('button',{name:'Close',exact:true}).click();await expect(d).toBeVisible();state.hold=false;state.releases.splice(0).forEach(r=>r());await expect(d).toHaveCount(0);assert.equal(posts(state).length,2);assert.equal(state.requests[0].reviewNote,'Recorded rejection reason');assert.equal(state.quotes[0].status,'sent');assert.equal(state.quotes[0].totalAmount,'425225.88');assert.deepEqual(state.errors,[]);
});
test('uncertain approval cannot repeat across close/reopen and reconciles an authoritative completed decision',async t=>{
 const{page,state}=await fixture(t);await open(page);let d=dialog(page);await d.getByRole('button',{name:'Approve Request',exact:true}).click();state.failure=503;await d.getByRole('button',{name:'Confirm decision'}).click();await d.getByRole('button',{name:'Check recorded decision'}).waitFor();await d.getByRole('button',{name:'Close',exact:true}).click();await open(page);d=dialog(page);await expect(d.getByRole('button',{name:'Approve Request',exact:true})).toHaveCount(0);await d.getByRole('button',{name:'Check recorded decision'}).click();assert.equal(posts(state).length,1);await expect(d).toBeVisible();Object.assign(state.requests[0],{status:'approved',reviewNote:null,decidedAt:'2026-12-08T03:00:00Z'});state.failure=0;await d.getByRole('button',{name:'Check recorded decision'}).click();await expect(d).toHaveCount(0);assert.equal(posts(state).length,1);
});
test('Client action hierarchy preserves exact notices and submits revision for the current quotation',async t=>{
 const{page,state}=await fixture(t,{client:true,pending:false});await clientOrder(page);const area=page.locator('[data-quotation-decisions]');await area.waitFor();const accept=area.getByRole('button',{name:'Accept Quotation',exact:true});assert.equal(await accept.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(21, 128, 61)');assert.equal(await accept.evaluate(el=>getComputedStyle(el).fontSize),'12px');await expect(area.getByRole('button',{name:'Request Revision',exact:true})).toBeVisible();await expect(area.getByRole('button',{name:'Reject Quotation',exact:true})).toBeVisible();assert.ok(await accept.evaluate(el=>el.closest('[data-quotation-decisions]').querySelector('.border-t')?.contains(el)===false));await expect(page.getByText(/85045|85,045/).first()).toBeVisible();await area.getByRole('button',{name:'Request Revision',exact:true}).click();await page.getByRole('heading',{name:'Request Quotation Revision',exact:true}).waitFor();await page.locator('textarea').fill('Please review my requested terms');await page.getByRole('button',{name:'Request revision',exact:true}).click();await expect.poll(()=>posts(state).length).toBe(1);assert.equal(posts(state)[0].body.quotationId,'59');assert.equal(state.requests[0].status,'pending');assert.deepEqual(state.errors,[]);
});
for(const expired of [false,true])test('Client rejected revision shows recorded response without reviving expiry '+expired,async t=>{
 const{page,state}=await fixture(t,{client:true,expired});Object.assign(state.requests[0],{status:'rejected',reviewNote:'Recorded Sales response',decidedAt:'2026-12-08T03:00:00Z'});await clientOrder(page);await page.getByText(/Revision Request Rejected/).first().waitFor();await expect(page.getByText(/Sales response: Recorded Sales response/).first()).toBeVisible();await expect(page.getByRole('button',{name:'Accept Quotation',exact:true})).toHaveCount(expired?0:1);await expect(page.getByRole('button',{name:'Request Revision',exact:true})).toHaveCount(1);assert.equal(posts(state).length,0);
});
test('Client sees the fulfilled request and revised quotation as the eligible latest record while retaining history',async t=>{
 const{page,state}=await fixture(t,{client:true});Object.assign(state.requests[0],{status:'approved',fulfilled:1,reviewNote:'Prepared revised terms',decidedAt:'2026-12-08T03:00:00Z'});state.quotes[0].isCurrent=false;state.quotes[0].isLatestRevision=false;state.quotes.push({...quote('60',2),isCurrent:false,isLatestRevision:false},quote('61',3));await clientOrder(page);await page.getByText(/Revised Quotation Received/).first().waitFor();await expect(page.getByRole('status').filter({hasText:'Revised Quotation Received'})).toContainText('QT-059-R02');await expect(page.getByRole('status').filter({hasText:'Revised Quotation Received'})).not.toContainText('QT-059-R03');await expect(page.getByRole('button',{name:'Accept Quotation',exact:true})).toHaveCount(1);await expect(page.getByText('QT-059-R02',{exact:false}).first()).toBeVisible();assert.equal(posts(state).length,0);assert.deepEqual(state.errors,[]);
});


test('a decision changed after the review opened is rejected by fresh read before another mutation',async t=>{
 const{page,state}=await fixture(t);await open(page);const d=dialog(page);await d.getByLabel('Sales response').fill('Preserved draft response');await d.getByRole('button',{name:'Approve Request',exact:true}).click();state.requests[0].status='rejected';await d.getByRole('button',{name:'Confirm decision'}).click();await expect(d.getByRole('alert')).toContainText('changed or was already decided');assert.equal(posts(state).length,0);await expect(d.getByLabel('Sales response')).toHaveValue('Preserved draft response');
});
test('Client sees approval as preparing with its Sales note while quotation decisions stay blocked',async t=>{
 const{page,state}=await fixture(t,{client:true});Object.assign(state.requests[0],{status:'approved',reviewNote:'Recorded preparation response',decidedAt:'2026-12-08T03:00:00Z'});await clientOrder(page);await expect(page.getByText('Preparing Revised Quotation',{exact:true}).filter({visible:true}).first()).toBeVisible();await expect(page.getByText(/Sales response: Recorded preparation response/).filter({visible:true}).first()).toBeVisible();await expect(page.getByRole('button',{name:'Accept Quotation',exact:true})).toHaveCount(0);await expect(page.getByRole('button',{name:'Request Revision',exact:true})).toHaveCount(0);assert.equal(posts(state).length,0);
});

for(const width of [1100,390])test('revision footer has separate confirmation rows and safe X dismissal at '+width+'px',async t=>{
 const{page,state}=await fixture(t);await page.setViewportSize({width,height:width===390?760:900});await open(page);const d=dialog(page);
 await mkdir('.ef-ui-footer-evidence',{recursive:true});
 const footer=d.locator(':scope > div').last();
 const checkControls=async()=>{await expect(d.getByRole('button',{name:'Close',exact:true})).toHaveCount(1);await expect(footer.getByRole('button',{name:/^(Close|Back|Cancel)$/})).toHaveCount(0);assert.ok(await d.evaluate(el=>el.scrollWidth<=el.clientWidth));};
 await checkControls();
 const reject=d.getByRole('button',{name:'Reject Request',exact:true}),approve=d.getByRole('button',{name:'Approve Request',exact:true});
 const r=await reject.boundingBox(),a=await approve.boundingBox();assert.equal(r.y,a.y);assert.equal(r.height,a.height);
 await d.screenshot({path:'.ef-ui-footer-evidence/'+width+'-initial.png'});
 if(width===1100){await d.getByRole('button',{name:'View Quotation',exact:true}).click();const preview=page.locator('.quotation-preview-dialog');await expect(preview.getByRole('heading',{name:'Quotation Preview',exact:true})).toBeVisible();await expect(preview).toContainText('QT-059-R01');assert.equal(posts(state).length,0);await preview.getByRole('button',{name:'Close',exact:true}).click();await expect(d).toBeVisible();}
 for(const decision of ['approved','rejected']){
  await d.getByLabel('Sales response').fill('Recorded response for '+decision);
  await d.getByRole('button',{name:decision==='approved'?'Approve Request':'Reject Request',exact:true}).click();
  await checkControls();const message=footer.getByRole('status');const confirm=footer.getByRole('button',{name:'Confirm decision'});
  await expect(message).toHaveText(decision==='approved'?'Confirm approval to prepare a revision?':'Confirm rejection of this request?');
  const m=await message.boundingBox(),c=await confirm.boundingBox(),f=await footer.boundingBox();assert.ok(c.y>=m.y+m.height+7);assert.ok(Math.abs(c.x+c.width-(m.x+m.width))<2);assert.ok(c.x>=f.x&&c.x+c.width<=f.x+f.width);assert.equal(await confirm.evaluate(el=>getComputedStyle(el).whiteSpace),'nowrap');
  await expect(confirm).toBeEnabled();assert.equal(posts(state).length,0);
  await d.screenshot({path:'.ef-ui-footer-evidence/'+width+'-'+decision+'.png'});
  await d.getByRole('button',{name:'Close',exact:true}).focus();await page.keyboard.press('Enter');await expect(d).toHaveCount(0);assert.equal(posts(state).length,0);
  await open(page);await expect(d.getByRole('button',{name:'Confirm decision'})).toHaveCount(0);await expect(d.getByRole('button',{name:'Approve Request',exact:true})).toBeEnabled();
 }
 assert.deepEqual(state.errors,[]);
});

for(const initial of [true,false])for(const long of [false,true])test('quotation presentation is compact for '+(initial?'initial':'revision')+' preparation with '+(long?'long':'short')+' address',async t=>{
 const address=long?'Building 3, Unit 2, Lot 14, '+ 'LongUnbrokenDeliveryStreet'.repeat(9)+', Quezon City, Metro Manila 0123':'100 Registered Street';
 const{page,state}=await fixture(t,{initial,approved:!initial,pending:!initial,address});await page.clock.setFixedTime(new Date('2026-12-08T16:15:00Z'));
 await page.getByRole('button',{name:initial?'REVIEW & SEND QUOTATION':'PREPARE QUOTATION REVISION',exact:true}).click();
 const d=page.getByRole('dialog',{name:/Review & Send Quotation/});await d.getByRole('tab',{name:/3.*Quotation/}).click();
 await expect(d.getByText(/Starting from .*Saving creates a new revision/)).toHaveCount(0);await expect(d.getByText(/Order lines are read-only. Prices before saving/)).toHaveCount(0);
 const place=d.getByLabel('Place of Delivery',{exact:true}),duration=d.getByLabel('Validity duration',{exact:true}),until=d.getByLabel('Valid Until',{exact:true});await expect(place).toHaveText(address);await expect(until).toBeVisible();
 for(const field of [place,duration,until]){await expect(field).toHaveCSS('font-size','12px');await expect(field).toHaveCSS('font-weight','400');await expect(field).toHaveCSS('line-height','18px');}
 await duration.fill('12');await expect(until).toHaveText('Dec 21, 2026');
 await expect(d.getByRole('heading',{name:'Client-Facing Quotation'})).toHaveCSS('font-size','14px');await expect(d.getByRole('tab').first()).toHaveCSS('font-size','13px');assert.equal(posts(state).length,0);
 await mkdir('.ef-quotation-presentation-evidence',{recursive:true});
 for(const width of [1100,600]){await page.setViewportSize({width,height:1000});await place.scrollIntoViewIfNeeded();assert.ok(await place.evaluate(el=>el.scrollWidth<=el.clientWidth+1));assert.ok(await place.evaluate(el=>el.scrollHeight<=el.clientHeight+1));await d.screenshot({path:'.ef-quotation-presentation-evidence/'+(initial?'initial':'revision')+'-'+(long?'long':'short')+'-'+width+'.png'});if(long&&width===600){await until.scrollIntoViewIfNeeded();await d.screenshot({path:'.ef-quotation-presentation-evidence/'+(initial?'initial':'revision')+'-long-600-validity.png'});}}
 assert.deepEqual(state.errors,[]);
});
