import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
let browser,bundle;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{RealClientPortal}from'./src/app/components/RealClientPortal.tsx';
 import{SessionProvider}from'./src/app/store/session.tsx';
 import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(true);
 const root=createRoot(document.getElementById('root'));
 window.mount=id=>root.render(<SessionProvider key={id} role='client' mode='real' userId={id} name='Fixture'><RealClientPortal/></SessionProvider>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.png':'dataurl','.svg':'dataurl'},plugins:[{name:'unused-pdf-worker',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'asset'}));b.onLoad({filter:/.*/,namespace:'asset'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));}}]})).outputFiles[0].text;
 browser=await chromium.launch({headless:true});
});
after(async()=>browser?.close());
async function fixture(t,{failList=false,overlap=false,jobs=false,single=false,mode='approved'}={}){
 const page=await browser.newPage();page.setDefaultTimeout(6000);t.after(()=>page.close());
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));await page.goto('http://orders-ui.test');
 await page.evaluate(({failList,overlap,jobs,single,mode})=>{
  window.single=single;window.mode=mode;
  window.jobs=jobs;window.version='a';window.emptySpecs=false;window.partialSpecs=false;window.missingJobs=false;window.specChange=false;
  const originalNow=Date.now;window.clockOffset=0;Date.now=()=>originalNow()+window.clockOffset;
  window.overlap=overlap;
  window.owner='1';window.calls=[];window.releases=[];window.hold=true;window.failList=failList;window.failDetails=false;window.active=0;window.maxActive=0;window.firstReferenceAt=null;window.startedAt=performance.now();
  new MutationObserver(()=>{if(window.firstReferenceAt===null&&document.body.innerText.includes('INQ-031'))window.firstReferenceAt=performance.now()-window.startedAt;}).observe(document.body,{subtree:true,childList:true,characterData:true});
  window.rows=()=>Array.from({length:6},(_,i)=>({id:String((window.owner==='1'?31:101)+i),reference:'INQ-'+String((window.owner==='1'?31:101)+i).padStart(3,'0'),itemCount:window.single?1:2,stageLabel:'Inquiry',submittedAt:'2026-12-'+String(i+1).padStart(2,'0')+'T00:00:00Z',updatedAt:'stable',contactPerson:'Historical contact',paymentTermLabel:'30-Day Terms'}));
  window.fetch=async(target,options={})=>{
   const url=new URL(target,location.origin),p=url.pathname;window.calls.push({path:p+url.search,method:options.method??'GET',owner:window.owner});
   const ok=data=>Response.json({success:true,data});
   if(p.endsWith('/sketches'))return ok([{id:'701',originalFilename:'protected-engineering.pdf',uploadedAt:'2026-12-01T01:02:03Z'}]);
   if(p==='/api/client/profile')return ok({id:window.owner,companyName:window.owner==='1'?'First Company':'Second Company',industry:'Manufacturing'});
   if(p==='/api/client/orders'){
    if(window.failList)return Response.json({success:false,message:'List unavailable'},{status:503});
    const rows=window.rows();if(window.overlap)rows[5]=rows[4];
    return ok({items:rows,total:rows.length,page:1,pageSize:100});
   }
   if(p==='/api/client/orders/versions')return ok({contract:'client-order-graph-v1',items:url.searchParams.get('ids').split(',').map(id=>({id,version:window.version.repeat(64)}))});
   if(/^\/api\/client\/orders\/\d+$/.test(p)){
    const row=window.rows().find(x=>x.id===p.split('/').at(-1));
    window.active++;window.maxActive=Math.max(window.maxActive,window.active);
    if(window.hold)await new Promise(resolve=>window.releases.push(resolve));
    window.active--;
    if(window.failDetails)return Response.json({success:false,message:'Detail unavailable'},{status:503});
    const items=[{id:row.id+'1',lineNumber:1,quantity:'1',filterName:window.specChange?'Changed filter':'Filter '+row.id,filterTypeCode:window.jobs?'AIRFIL':'Air Filter'},{id:row.id+'2',lineNumber:2,quantity:'1',filterName:'Second filter',filterTypeCode:window.jobs?'AIRFIL':'Air Filter'}];
    if(window.mode!=='plain'){
     const chosen=window.single?items.slice(0,1):items;
     const quote=(id,status,revisionNumber)=>({id,reference:'Q-031-R'+revisionNumber,revisionDisplayReference:'Q-031-R'+revisionNumber,revisionNumber,status,isLatestRevision:revisionNumber===2,issuedOn:'2026-12-01',sentAt:'2026-12-01T01:02:03Z',createdAt:'2026-12-01T00:00:00Z',validUntil:'2099-12-31',totalAmount:window.single?'130.12':'330.69',downpaymentPercent:'20',downpaymentAmount:window.single?'26.02':'66.14',downpaymentValid:true,paymentTermLabel:'30-Day Terms',timeOfDelivery:'3-4 working weeks',placeOfDelivery:'Recorded destination',note:'Recorded quotation note',
      addons:[{id:'801',quotationId:id,kind:'packaging',label:'Carton',quantity:'1',unitPrice:'10.00',lineTotal:'10.00',includeInUnitPrice:false},{id:'802',quotationId:id,kind:'shipping',label:'AP Cargo',quantity:'1',unitPrice:'20.00',lineTotal:'20.00',includeInUnitPrice:false}],
      lines:chosen.map((it,i)=>({id:it.id+'0',quotationId:id,lineNumber:it.lineNumber,description:it.filterName,subDescription:i?'Height 210mm':window.mode==='encoding'?'OD 11 mm \u00c2\u00b7 ID 11 mm':'Diameter 110mm',quantity:'1',unitPrice:i?'200.5678':'100.1234',lineTotal:i?'200.57':'100.12'}))});
     const po=(id,n,status)=>({id,reference:'PO-031',businessReference:'PO-031',quotationId:'902',status,submissionNumber:n,submittedAt:'2026-12-02T01:00:00Z',decidedAt:'2026-12-03T01:00:00Z',decisionReason:status==='rejected'?'Please correct the PO quantity':null,files:[{id:id+'1',purchaseOrderId:id,originalFilename:'submission-'+n+'.pdf',state:'available',uploadedAt:'2026-12-02T00:00:00Z'}]});
     const currentPO=po('312',2,window.mode==='rejected'?'rejected':'validated');currentPO.submissions=[po('311',1,'rejected'),{...currentPO}];
     return ok({...row,stageLabel:window.mode==='quotation'?'Quotation':'Purchase Order',items:chosen,
      quotations:[quote('901','superseded',1),quote('902',window.mode==='quotation'?'sent':'accepted',2)],purchaseOrder:window.mode==='quotation'?null:currentPO,
      revisionRequests:[{id:'401',quotationId:'901',quotationReference:'Q-031-R1',reason:'Earlier revision note',status:'completed',fulfilled:true,requestedAt:'2026-12-01T00:00:00Z',decidedAt:'2026-12-01T01:00:00Z'}],
      cancellationHistory:[{reason:'Earlier cancellation reason',resolution:'declined',requestedAt:'2026-12-01T00:00:00Z',resolvedAt:'2026-12-02T00:00:00Z'}],
      jobOrders:[],deliveries:[],invoices:window.mode==='invoice'?[{id:'601',reference:'INV-031',orderId:row.id,purchaseOrderId:'312',quotationId:'902',amount:'330.69',requiredDownpayment:'66.14',verifiedAmount:'0.00',verifiedDownpaymentAmount:'0.00',outstandingAmount:'330.69',status:'issued',issuedOn:'2026-12-03',paymentTermLabel:'30-Day Terms'}]:[],payments:[]});
    }
    return ok({...row,items:window.emptySpecs?[]:window.partialSpecs?items.slice(0,1):items,quotations:[],purchaseOrder:null,
     ...(window.missingJobs?{unavailableSections:['jobOrders']}:{jobOrders:window.jobs?[{id:row.id+'0',reference:'JO-'+row.id,quantity:2,status:'Scheduled',completed:false}]:[]}),deliveries:[],invoices:[],payments:[]});
   }
   if(p==='/api/client/notifications')return ok({items:[],total:0,page:1,pageSize:100});
   if(p==='/api/phase2/reference-data')return ok({paymentMethods:[],paymentTerms:[]});
   throw Error('Unexpected fixture request '+p);
  };
 },{failList,overlap,jobs,single,mode});
 await page.addStyleTag({content:await offlineBrowserCss()});
 await page.addScriptTag({content:bundle});await page.evaluate(()=>window.mount('1'));
 return {page,errors};
}
const release=page=>page.evaluate(()=>{window.hold=false;window.releases.splice(0).forEach(resolve=>resolve());});
const complete=page=>page.getByText('INQ-031',{exact:true}).waitFor();

const cardFor=page=>page.locator('article').filter({has:page.getByRole('button',{name:/INQ-031/})}).first();
async function expand(page){await release(page);await page.getByRole('button',{name:/INQ-031/}).click();return cardFor(page);}
const history=(page,card,name)=>card.locator('details').filter({has:page.locator('summary').filter({hasText:name})}).first();


async function assertCompactDocumentView(locator) {
  await locator.waitFor();

  const presentation = await locator.evaluate(element => {
    const copy = element.cloneNode(true);
    copy.querySelectorAll('.sr-only').forEach(node => node.remove());

    return {
      label: copy.textContent.trim(),
      fontSize: getComputedStyle(element).fontSize,
      fontWeight: getComputedStyle(element).fontWeight
    };
  });

  assert.equal(presentation.label, 'View');
  assert.equal(presentation.fontSize, '12px');
  assert.equal(presentation.fontWeight, '600');
}


test('eligible contextual histories independently disclose full records and preserve expansion on refresh',async t=>{
 const{page,errors}=await fixture(t,{mode:'rejected'});const card=await expand(page);
 const revisions=history(page,card,'Quotation Revision History'),po=history(page,card,'PO Submission History'),cancellations=history(page,card,'Cancellation Request History');
 for(const item of [revisions,po,cancellations])assert.equal(await item.getAttribute('open'),null);
 await revisions.locator('summary').click();await card.getByText('Earlier revision note',{exact:true}).waitFor();
 assert.equal(await po.getAttribute('open'),null);await po.locator('summary').click();await assertCompactDocumentView(card.getByRole('button',{name:'View / Download submission-1.pdf',exact:true}));await card.getByText('Latest',{exact:true}).waitFor();
 await cancellations.locator('summary').click();await card.getByText('Earlier cancellation reason',{exact:true}).waitFor();
 await revisions.locator('summary').click();assert.equal(await revisions.getAttribute('open'),null);assert.notEqual(await po.getAttribute('open'),null);
 await page.evaluate(()=>{window.clockOffset+=16000;window.version='b';window.dispatchEvent(new Event('focus'));});
 await page.waitForFunction(()=>window.calls.filter(c=>/^\/api\/client\/orders\/\d+$/.test(c.path)).length>=12&&window.active===0);
 assert.notEqual(await po.getAttribute('open'),null);assert.notEqual(await cancellations.getAttribute('open'),null);assert.equal(await revisions.getAttribute('open'),null);assert.deepEqual(errors,[]);
});

test('approved PO preserves the existing quotation history visibility boundary',async t=>{
 const{page,errors}=await fixture(t,{mode:'approved'});const card=await expand(page);
 assert.equal(await history(page,card,'Quotation Revision History').count(),0);
 const po=history(page,card,'PO Submission History');
 assert.equal(await po.getAttribute('open'),null);
 await po.locator('summary').click();
 await assertCompactDocumentView(card.getByRole('button',{name:'View / Download submission-1.pdf',exact:true}));
 assert.deepEqual(errors,[]);
});

test('current rejection and resubmission remain visible while rejected PO history is collapsed',async t=>{
 const{page,errors}=await fixture(t,{mode:'rejected'});const card=await expand(page);
 await card.getByText(/Rejection reason:.*Please correct the PO quantity/).first().waitFor();await card.getByRole('button',{name:'Resubmit PO',exact:true}).waitFor();
 assert.equal(await history(page,card,'PO Submission History').getAttribute('open'),null);
 const resubmit = card.getByRole('button',{
      name:'Resubmit PO',
      exact:true
    });

    assert.equal(
      await resubmit.evaluate(e => getComputedStyle(e).backgroundColor),
      'rgb(26, 43, 74)'
    );

    assert.ok(await resubmit.evaluate(e =>
      e.getBoundingClientRect().width <
      e.closest('article').getBoundingClientRect().width * 0.6
    ));

    if(process.env.STEP426_SCREENSHOTS) {
      await card.screenshot({
        path:process.env.STEP426_SCREENSHOTS+'/rejected-po.png'
      });
    }

    await resubmit.click();await page.waitForFunction(()=>[...document.querySelectorAll('h1,h2,h3,h4')].some(e=>!e.closest('article')&&/Purchase Order/.test(e.textContent||'')));assert.deepEqual(errors,[]);
});

test('unquoted orders omit irrelevant histories and keep protected per-product sketches available',async t=>{
 const{page,errors}=await fixture(t,{mode:'plain'});await release(page);await page.getByRole('button',{name:/INQ-031/}).click();
 const card=cardFor(page);assert.equal(await card.getByText('Quotation Revision History',{exact:true}).count(),0);assert.equal(await card.getByText('PO Submission History',{exact:true}).count(),0);
 await card.getByText(/Engineer sketch.*Filter 31/).click();await assertCompactDocumentView(card.getByRole('button',{name:'View engineer sketch: protected-engineering.pdf'}));assert.deepEqual(errors,[]);
});

test('product table retains exact price components and matching sketches; terms do not hide required payment',async t=>{
 const{page,errors}=await fixture(t,{mode:'quotation'});const card=await expand(page);
 for(const value of ['100.1234','200.5678','100.12','200.57','330.69'])assert.match(await card.innerText(),new RegExp(value.replace('.','\\.')));
 await card.getByRole('button',{name:'Accept Quotation',exact:true}).waitFor();await card.getByText(/Downpayment Required/).waitFor();
 assert.equal(await card.getByText(/No Refunds:/).isVisible(),false);
 await card.getByRole('button',{name:/View Terms & Conditions/}).click();await card.getByText(/No Refunds:/).waitFor();
 await card.getByRole('button',{name:/Hide Terms & Conditions/}).click();await card.getByText(/Downpayment Required/).waitFor();
 const row=card.getByRole('row').filter({hasText:'Filter 31'});await row.getByText(/Engineer sketch/).click();await assertCompactDocumentView(row.getByRole('button',{name:'View engineer sketch: protected-engineering.pdf'}));
 await row.getByText('View specifications',{exact:true}).click();await row.getByText('Diameter 110mm',{exact:true}).waitFor();
 await history(page,card,'Quotation Revision History').locator('summary').click();await card.getByRole('button',{name:/View Q-031-R1/}).click();await page.getByRole('heading',{name:'Quotation Preview',exact:true}).waitFor();
 await page.locator('.quotation-preview-print-root').getByText('Recorded destination',{exact:true}).first().waitFor();assert.deepEqual(errors,[]);
});

test('invoice information/actions wrap naturally at desktop and narrow widths with no page overflow',async t=>{
 const{page,errors}=await fixture(t,{mode:'invoice'});await page.setViewportSize({width:1440,height:1000});const card=await expand(page);
 await card.getByText('INV-031',{exact:true}).last().waitFor();await card.getByRole('button',{name:'VIEW INVOICE',exact:true}).waitFor();await card.getByText('Due date pending signed delivery receipt',{exact:true}).waitFor();
 assert.equal(await card.getByText(/Downpayment Required/).count(),0);
 assert.equal(await card.getByText(/Quoted Downpayment/).count(),0);
 await card.getByRole('button',{name:/View Terms & Conditions/}).click();
 await card.getByText(/Quoted Downpayment/).waitFor();
 await card.getByRole('button',{name:/Hide Terms & Conditions/}).click();
 assert.equal(await card.getByText(/Quoted Downpayment/).count(),0);
 await card.getByRole('button',{name:'VIEW INVOICE',exact:true}).waitFor();
 assert.equal(await card.evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(255, 255, 255)');
 assert.equal(await card.evaluate(e=>getComputedStyle(e).borderTopWidth),'1px');
 if(process.env.STEP426_SCREENSHOTS){await page.screenshot({path:process.env.STEP426_SCREENSHOTS+'/orders-desktop.png',fullPage:true});await card.screenshot({path:process.env.STEP426_SCREENSHOTS+'/orders-expanded-desktop.png'});}
 await page.setViewportSize({width:390,height:844});await page.waitForTimeout(100);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 assert.equal(await page.locator('article > button').evaluateAll(headers=>headers.every(h=>[...h.querySelectorAll('span,svg')].every(e=>{const r=e.getBoundingClientRect(),b=h.getBoundingClientRect();return r.right<=b.right+1&&r.left>=b.left-1;}))),true);
 if(process.env.STEP426_SCREENSHOTS){await page.screenshot({path:process.env.STEP426_SCREENSHOTS+'/orders-narrow.png',fullPage:true});await card.screenshot({path:process.env.STEP426_SCREENSHOTS+'/orders-expanded-narrow.png'});}
 await card.getByRole('button',{name:'VIEW INVOICE',exact:true}).scrollIntoViewIfNeeded();assert.equal(await card.getByRole('button',{name:'VIEW INVOICE',exact:true}).isVisible(),true);assert.deepEqual(errors,[]);
});

test('single product keeps one priced product and one associated sketch control',async t=>{
 const{page,errors}=await fixture(t,{single:true,mode:'quotation'});const card=await expand(page);
 assert.equal(await card.getByText(/Engineer sketch/).count(),1);assert.equal(await card.getByText('Height 210mm',{exact:true}).count(),0);assert.match(await card.innerText(),/130.12/);assert.deepEqual(errors,[]);
});

test('quotation rejection draft and open disclosures survive held automatic refresh',async t=>{
 const{page,errors}=await fixture(t,{mode:'quotation'});const card=await expand(page);
 await card.getByRole('button',{name:'Reject Quotation',exact:true}).click();await card.getByLabel('Quotation rejection reason').fill('Keep this unsubmitted reason');
 await card.getByRole('button',{name:/View Terms & Conditions/}).click();await history(page,card,'Quotation Revision History').locator('summary').click();
 await page.evaluate(()=>{window.hold=true;window.version='b';window.clockOffset+=16000;window.dispatchEvent(new Event('focus'));});await page.waitForFunction(()=>window.active===3);
 assert.equal(await card.getByLabel('Quotation rejection reason').inputValue(),'Keep this unsubmitted reason');assert.notEqual(await history(page,card,'Quotation Revision History').getAttribute('open'),null);
 await release(page);await page.waitForFunction(()=>window.active===0&&window.calls.filter(c=>/^\/api\/client\/orders\/\d+$/.test(c.path)).length>=12);
 assert.equal(await card.getByLabel('Quotation rejection reason').inputValue(),'Keep this unsubmitted reason');await card.getByRole('button',{name:/Hide Terms & Conditions/}).waitFor();assert.deepEqual(errors,[]);
});


test('compact overview retains exact total and keeps detailed quotation accessible',async t=>{
  const{page,errors}=await fixture(t,{mode:'encoding'});

  await page.setViewportSize({
    width:1440,
    height:1000
  });

  const card=await expand(page);

  const row=card.getByRole('row').filter({
    hasText:'Filter 31'
  });

  await row.getByText('View specifications',{
    exact:true
  }).click();

  await row.getByText('OD 11 mm \u00b7 ID 11 mm',{
    exact:true
  }).waitFor();

  assert.doesNotMatch(
    await row.innerText(),
    /\u00c2\u00b7/
  );

  await row.getByText('Hide specifications',{
    exact:true
  }).click();

  assert.equal(
    await card.getByText(/Freight.*AP Cargo/).count(),
    0
  );

  assert.equal(
    await card.getByText(/Packaging.*Carton/).count(),
    0
  );

  assert.equal(
    await card.getByText('Lead Time',{exact:true}).count(),
    0
  );

  assert.equal(
    await card.getByText('MOQ',{exact:true}).count(),
    0
  );

  assert.equal(
    await card.getByText(/View quotation details/i).count(),
    0
  );

  assert.match(await card.innerText(),/330\.69/);

  const q=card.getByRole('button',{
    name:'View Quotation',
    exact:true
  });

  const terms=card.getByRole('button',{
    name:/View Terms & Conditions/
  });

  assert.equal(
    await q.evaluate(e=>getComputedStyle(e).fontSize),
    '12px'
  );

  assert.deepEqual(
    await q.evaluate(e=>[
      getComputedStyle(e).fontFamily,
      getComputedStyle(e).fontSize,
      getComputedStyle(e).fontWeight
    ]),
    await terms.evaluate(e=>[
      getComputedStyle(e).fontFamily,
      getComputedStyle(e).fontSize,
      getComputedStyle(e).fontWeight
    ])
  );

  if(process.env.STEP426_SCREENSHOTS){
    await card.screenshot({
      path:process.env.STEP426_SCREENSHOTS+'/quotation-overview.png'
    });
  }

  await q.click();

  const modal=page.locator('.quotation-preview-print-root');

  await modal.getByRole('heading',{
    name:'Quotation Preview',
    exact:true
  }).waitFor();

  await modal.getByText(/Carton/).first().waitFor();
  await modal.getByText(/AP Cargo/).first().waitFor();

  await modal.getByText('OD 11 mm \u00b7 ID 11 mm',{
    exact:true
  }).waitFor();

  await modal.getByText('3-4 working weeks',{
    exact:true
  }).waitFor();

  await modal.getByText(/MOQ: 10 pcs per product/).waitFor();
  await modal.getByText(/Revision created:/).waitFor();

  assert.deepEqual(errors,[]);
});


test('compact Client history entries retain dates reasons and aligned document actions',async t=>{
  const{page,errors}=await fixture(t,{mode:'rejected'});
  await page.setViewportSize({width:1440,height:1000});

  const card=await expand(page);

  const po=history(page,card,'PO Submission History');

  assert.equal(await po.getAttribute('open'),null);
  await po.locator('summary').click();

  const record=po.locator('[data-client-history-entry="po"]')
    .filter({hasText:'Submission 1'});

  const view=record.getByRole('button',{
    name:'View / Download submission-1.pdf',
    exact:true
  });

  await view.waitFor();

  const layout=await record.evaluate(element=>{
    const action=element.querySelector('button');
    const header=element.firstElementChild;
    return {
      aligned:header.contains(action),
      background:getComputedStyle(element).backgroundColor,
      font:getComputedStyle(action).fontSize
    };
  });

  assert.equal(layout.aligned,true);
  assert.equal(layout.background,'rgb(255, 255, 255)');
  assert.equal(layout.font,'12px');

  await record.getByText(/Submitted:/).waitFor();
  await record.getByText(/Uploaded:/).waitFor();
  await record.getByText(/Decision:/).waitFor();
  await record.getByText(/Rejection reason:/).waitFor();

  const quote=history(page,card,'Quotation Revision History');

  await quote.locator('summary').click();
  await quote.getByText('Earlier revision note',{exact:true}).waitFor();
  await quote.getByRole('button',{name:/View Q-031-R1/}).waitFor();

  const cancellation=history(page,card,'Cancellation Request History');

  await cancellation.locator('summary').click();
  await cancellation.getByText('Earlier cancellation reason',{exact:true}).waitFor();

  if(process.env.STEP426_SCREENSHOTS){
    await card.screenshot({
      path:process.env.STEP426_SCREENSHOTS+'/compact-histories.png'
    });
  }

  await page.setViewportSize({width:390,height:844});

  assert.equal(
    await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),
    true
  );

  assert.deepEqual(errors,[]);
});
