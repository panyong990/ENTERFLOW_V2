import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {mkdir} from 'node:fs/promises';
import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
import {installAccountingClock} from './revalidationClock.mjs';
let browser,bundle,css,base='http://gitc-ledger.test';
before(async()=>{
  bundle=await build({stdin:{contents:`import React from 'react';import{createRoot}from'react-dom/client';import{Accounting}from'./src/app/components/Accounting.tsx';import{enableRealRequests}from'./src/app/api/client.ts';enableRealRequests(location.search!=='?demo');createRoot(document.getElementById('root')).render(<Accounting/>);`,resolveDir:process.cwd(),loader:'tsx'},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'true'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'isolated-accounting-context',setup(b){
    b.onResolve({filter:/\/store\/(orders|session|notifications)$|\/NotificationBell$/},a=>({path:a.path,namespace:'fixture'}));
    b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'asset'}));b.onLoad({filter:/.*/,namespace:'asset'},()=>({loader:'js',contents:"export default '/unused-worker.mjs';"}));
    b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:process.cwd(),loader:'js',contents:a.path.endsWith('/orders')?`export * from ${JSON.stringify(resolve('src/app/store/orders.tsx'))};export const useOrders=()=>({inquiriesByStage:()=>[],byClient:()=>[],updateInquiry(){throw Error('Local write')},markPOCleared(){},confirmClientPayment(){},verifyPayment(){},rejectPayment(){},generateOfficialReceiptNumber(){},issueOfficialReceipt(){}});`:a.path.endsWith('/session')?`export const useSession=()=>({mode:location.search==='?demo'?'demo':'real',role:'accounting',userId:'9',name:'Fixture Staff'});`:a.path.endsWith('/notifications')?`export const useNotifications=()=>({push(){throw Error('Local notification')}});`:`export const NotificationBell=()=>null;`}));
  }}]});
  css=await offlineBrowserCss();browser=await chromium.launch({headless:true});
});
after(async()=>{await browser?.close();});
const invoice=n=>({id:String(n),orderId:String(n+1000),orderReference:'INQ-'+(n+1000),companyName:n===125?'Needle Client':'Client '+n,reference:'INV-'+String(n).padStart(3,'0'),businessPurchaseOrderReference:'PO-'+n,issuedOn:n%2?'2026-12-05':'2026-11-01',amount:'1000.00',requiredDownpayment:'200.00',verifiedDownpaymentAmount:'0.00',verifiedAmount:'0.00',outstandingAmount:'1000.00',status:'issued',ledgerStatus:'AWAITING VERIFICATION',hasPendingProof:1,latestProofStatus:'pending',paymentTermCode:'NET30',paymentTermLabel:'30-Day Terms',itemNames:'Recorded filter',officialReceiptStatus:'not_issued',section:n<=130?'downpayment':'active-cycle'});
const summary={totalInvoices:260,totalBilled:'260000.00',pendingCollection:'260000.00',paidAndClosed:'0.00',pendingInvoices:260};
const send=(route,data,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(status===200?{success:true,data}:{success:false,code:'SERVICE_UNAVAILABLE',message:'Section unavailable'})});
const setup=page=>page.getByRole('region',{name:'DOWNPAYMENT / PAYMENT SETUP',exact:true});
const cycle=page=>page.getByRole('region',{name:'ACTIVE PAYMENT CYCLE',exact:true});
test('verified payment history preserves a nullable recorded payment type without crashing or inventing one',async t=>{
  const {page}=await open(t,{custom:async(route,{records})=>{
    const url=new URL(route.request().url());
    if(url.pathname!=='/api/accounting/ledger-page')return false;
    const q=url.searchParams,items=records.filter(row=>row.section===q.get('section')).slice(0,1);
    const payments=items.map(row=>({id:'10001',invoiceId:row.id,orderId:row.orderId,paymentType:null,submittedAmount:'100.00',verifiedAmount:'100.00',verificationStatus:'verified',proofFileId:null,paidOn:null,submittedAt:'2026-12-05T08:00:00Z',reviewedAt:null,method:'Bank Transfer',referenceNumber:'Recorded reference',rejectionReason:null}));
    await send(route,{items,payments,proofs:[],total:items.length,page:1,pageSize:Number(q.get('pageSize'))});
    return true;
  }});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await setup(page).getByRole('button',{name:'View All',exact:true}).click();
  await setup(page).getByText('INV-001',{exact:true}).click();
  await setup(page).getByText(/Type not recorded.*Bank Transfer.*Recorded reference/).waitFor().catch(async error=>{console.log('NULL TYPE FIXTURE',await page.locator('body').innerText(),errors);throw error;});
  assert.deepEqual(errors,[]);
});
async function open(t,{custom,demo=false,controlled=false}={}){
  const page=await browser.newPage({viewport:{width:1440,height:1000}});page.setDefaultTimeout(6500);t.after(()=>page.close());const calls=[],records=Array.from({length:260},(_,n)=>invoice(n+1)),reviewed=new Set();
  if(controlled)await installAccountingClock(page);
  await page.route('**/*',route=>new URL(route.request().url()).pathname==='/bundle.js'?route.fulfill({contentType:'application/javascript',body:bundle.outputFiles[0].text}):route.fulfill({contentType:'text/html',body:'<style>'+css+'</style><div id="root"></div><script src="/bundle.js"></script>'}));
  await page.route('**/api/**',async route=>{
    const req=route.request(),url=new URL(req.url());calls.push({path:url.pathname,query:Object.fromEntries(url.searchParams),method:req.method(),body:req.method()==='POST'?req.postDataJSON():null});
    if(custom&&await custom(route,{records,calls,reviewed}))return;
    if(url.pathname==='/api/accounting/ledger-summary')return send(route,summary);
    if(url.pathname==='/api/accounting/ledger-page'){
      const q=url.searchParams;let rows=records.filter(r=>r.section===q.get('section'));
      if(q.get('q'))rows=rows.filter(r=>[r.reference,r.companyName,r.businessPurchaseOrderReference].some(v=>v.toLowerCase().includes(q.get('q').toLowerCase())));
      if(q.get('from'))rows=rows.filter(r=>r.issuedOn>=q.get('from'));if(q.get('to'))rows=rows.filter(r=>r.issuedOn<=q.get('to'));
      if(q.get('status')!=='ALL')rows=rows.filter(r=>r.ledgerStatus===q.get('status'));
      const total=rows.length,size=Number(q.get('pageSize')),p=Math.min(Number(q.get('page')),Math.max(1,Math.ceil(total/size))),items=rows.slice((p-1)*size,p*size);
      const payments=items.map(r=>({id:String(Number(r.id)+10000),invoiceId:r.id,orderId:r.orderId,paymentType:r.section==='downpayment'?'DOWNPAYMENT':'BALANCE_PAYMENT',submittedAmount:'100.00',verifiedAmount:reviewed.has(r.id)?'100.00':null,verificationStatus:reviewed.has(r.id)?'verified':'pending',proofFileId:'55',paidOn:null,submittedAt:'2026-12-05T08:00:00Z',reviewedAt:null,method:'Bank Transfer',referenceNumber:'Receipt reference',rejectionReason:null}));
      const proofs=payments.map(r=>({...r,fileId:'55',requiredDownpayment:'200.00'}));
      return send(route,{items,payments,proofs,total,page:p,pageSize:size});
    }
    if(req.method()==='POST'&&/\/payments\/\d+\/verify$/.test(url.pathname)){const id=String(Number(url.pathname.split('/').at(-2))-10000);reviewed.add(id);Object.assign(records.find(r=>r.id===id),{hasPendingProof:0,ledgerStatus:'AWAITING DOWNPAYMENT',verifiedAmount:'100.00',verifiedDownpaymentAmount:'100.00',outstandingAmount:'900.00',status:'partially_paid'});await new Promise(resolve=>setTimeout(resolve,80));return send(route,{paymentId:String(Number(id)+10000),verificationStatus:'verified'});}
    if(/\/api\/accounting\/invoices\/\d+$/.test(url.pathname)){const id=url.pathname.split('/').at(-1);return send(route,{...records.find(r=>r.id===id),lines:[]});}
    if(url.pathname==='/api/accounting/invoices')return send(route,[]);
    if(url.pathname==='/api/accounting/payments'||url.pathname.endsWith('/payment-proof-queue'))return send(route,[]);
    return send(route,null,404);
  });await page.goto(base+(demo?'?demo':''));return {page,calls,records,reviewed};
}
test('overview has two independent complete table cards, five rows each and unchanged global KPI totals',async t=>{
  const {page,calls}=await open(t);await setup(page).getByText('INV-001',{exact:true}).waitFor();await cycle(page).getByText('INV-131',{exact:true}).waitFor();
  assert.equal(await setup(page).locator('tbody>tr').count(),5);assert.equal(await cycle(page).locator('tbody>tr').count(),5);assert.equal(await setup(page).locator('th').count(),8);assert.deepEqual(await setup(page).locator('th').allTextContents(),await cycle(page).locator('th').allTextContents());
  assert.match(await page.getByTestId('payment-section-cards').getAttribute('class'),/gap-6/);assert.equal(await page.getByRole('button',{name:'View All',exact:true}).count(),2);assert.equal(calls.filter(c=>c.path==='/api/accounting/ledger-page').length,2);assert.ok(calls.filter(c=>c.path==='/api/accounting/ledger-page').every(c=>c.query.pageSize==='5'));assert.match(await page.locator('body').textContent(),/260,000.00/);
});

test('pre-Phase 1 ledger responses retain exact Setup badges and identify the stale section contract', async t=>{
  const {page}=await open(t,{custom:async route=>{
    const url=new URL(route.request().url());
    if(url.pathname!=='/api/accounting/ledger-page')return false;
    const amounts={requiredDownpayment:'200.00',verifiedDownpaymentAmount:'200.00',
      verifiedAmount:'200.00',outstandingAmount:'800.00',status:'partially_paid'};
    const records=[
      {...invoice(1),...amounts,hasPendingProof:'0'},
      {...invoice(2),...amounts,hasPendingProof:0,verifiedDownpaymentAmount:'199.99'},
      {...invoice(3),...amounts,hasPendingProof:true},
      {...invoice(4),...amounts,hasPendingProof:false,verifiedDownpaymentAmount:null},
      {...invoice(5),...amounts,hasPendingProof:false,signedDeliveryReceiptReceivedAt:'2026-12-04T10:00:00Z',
        paymentCycleStartedAt:'2026-12-04',dueOn:'2027-01-03',fulfillmentStatus:'completed'}
    ];
    const items=url.searchParams.get('section')==='downpayment'
      ? records.map(({ledgerStatus,...legacy})=>legacy) : [];
    await send(route,{items,payments:[],proofs:[],total:items.length,page:1,pageSize:Number(url.searchParams.get('pageSize'))});
    return true;
  }});
  const row=(id)=>setup(page).getByRole('row').filter({hasText:id});
  for(const [reference,badge] of [['INV-001','Verified'],['INV-002','Awaiting Downpayment'],
    ['INV-003','Awaiting Verification'],['INV-004','Unavailable'],['INV-005','Verified']]){
    await row(reference).getByText(badge,{exact:true}).waitFor();
  }
  await page.getByRole('alert').filter({hasText:'This backend uses the previous ledger rules'}).waitFor();
  assert.equal(await setup(page).getByRole('combobox').isDisabled(),true);
  assert.equal(await cycle(page).getByRole('combobox').isDisabled(),true);
  assert.equal(await page.getByText('INV-005',{exact:true}).count(),1);
});

test('a verified downpayment moves to the cycle without a balance proof and settles only in history', async t=>{
  let stage='downpayment', releaseSetup;
  const {page,calls}=await open(t,{controlled:true,custom:async route=>{
    const url=new URL(route.request().url());
    if(url.pathname!=='/api/accounting/ledger-page')return false;
    const section=url.searchParams.get('section');
    if(stage==='active-cycle'&&section==='downpayment')await new Promise(resolve=>{releaseSetup=resolve;});
    const item={...invoice(5),ledgerSection:stage,hasPendingProof:0,status:stage==='history'?'paid':'partially_paid',
      ledgerStatus:stage==='history'?'PAID':stage==='downpayment'?'VERIFIED':'PARTIAL',
      verifiedDownpaymentAmount:'200.00',verifiedAmount:stage==='history'?'1000.00':'200.00',
      outstandingAmount:stage==='history'?'0.00':'800.00',fulfillmentStatus:'completed',
      paymentCycleStartedAt:stage==='downpayment'?null:'2026-12-04',
      dueOn:stage==='downpayment'?null:'2027-01-03',signedDeliveryReceiptStatus:'received',
      signedDeliveryReceiptReceivedAt:'2026-12-05T08:00:00Z',signedDeliveryReceiptSubmittedBy:'Receipt Staff'};
    const selected=url.searchParams.get('status');
    const items=section===stage&&(selected==='ALL'||selected===item.ledgerStatus)?[item]:[];
    const payments=items.map(row=>({id:'10005',invoiceId:row.id,orderId:row.orderId,
      paymentType:'DOWNPAYMENT',verificationStatus:'verified',verifiedAmount:'200.00'}));
    await send(route,{items,payments,proofs:[],total:items.length,page:1,pageSize:Number(url.searchParams.get('pageSize'))});
    return true;
  }});
  await setup(page).getByText('INV-005',{exact:true}).waitFor();
  await setup(page).getByText('Verified',{exact:true}).waitFor();
  assert.equal(await cycle(page).getByText('INV-005',{exact:true}).count(),0);
  stage='active-cycle';
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});
  await cycle(page).getByText('INV-005',{exact:true}).waitFor();
  assert.equal((await cycle(page).getByRole('row').filter({hasText:'INV-005'}).locator('td').nth(5).innerText()).trim(),'30-Day Terms');
  assert.equal(await page.getByText('INV-005',{exact:true}).count(),1);
  releaseSetup();
  await cycle(page).getByRole('combobox').selectOption('PARTIAL');
  await cycle(page).getByText('Partial',{exact:true}).waitFor();
  stage='history';
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});
  await cycle(page).getByText('INV-005',{exact:true}).waitFor({state:'hidden'});
  assert.equal(await setup(page).getByText('INV-005',{exact:true}).count(),0);
  await page.getByRole('button',{name:/View Paid & Closed History/}).click();
  await page.getByText('INV-005',{exact:true}).click();
  await page.getByText('Receipt Staff',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Issue Official Receipt',exact:true}).waitFor();
  assert.equal(await page.getByRole('combobox').count(),0);
  assert.equal(calls.some(call=>call.query.section==='fulfillment'),false);
});

test('reminders retain legacy preview candidates through a lazy read without a fulfillment ledger card',async t=>{
  const {page,calls}=await open(t,{custom:async route=>{
    const url=new URL(route.request().url());
    if(url.searchParams.get('section')!=='reminder-preview')return false;
    const row={...invoice(500),hasPendingProof:0,ledgerStatus:'AWAITING DOWNPAYMENT'};
    await send(route,{items:[row],payments:[],proofs:[],total:1,page:1,pageSize:15});
    return true;
  }});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();
  assert.equal(calls.some(call=>call.query.section==='reminder-preview'),false);
  await page.getByRole('button',{name:'Send Payment Reminders',exact:true}).click();
  await page.getByText('INV-500',{exact:true}).waitFor();
  assert.equal(calls.filter(call=>call.query.section==='reminder-preview').length,1);
  assert.equal(calls.some(call=>call.method==='POST'),false);
});
test('dedicated views page ten records independently, preserve overview search/dates and show no KPI panels',async t=>{
  const {page,calls}=await open(t);await setup(page).getByText('INV-001',{exact:true}).waitFor();
  await page.getByPlaceholder('Search invoice, PO, or client...').fill('Client');await page.getByTitle('From',{exact:true}).fill('2026-11-01');await page.waitForTimeout(450);
  await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();assert.equal(await setup(page).locator('tbody>tr').count(),10);assert.equal(await cycle(page).count(),0);assert.equal(await page.getByText('Total Billed',{exact:true}).count(),0);
  const summaries=calls.filter(c=>c.path.endsWith('/ledger-summary')).length;await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 11–20 of 130 invoices.').waitFor();assert.equal(calls.filter(c=>c.path.endsWith('/ledger-summary')).length,summaries);
  await page.getByPlaceholder('Search invoice, PO, or client...').fill('Needle');await page.getByText('Showing 1–1 of 1 invoices.').waitFor();await setup(page).getByText('INV-125',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Back to Payments Ledger'}).click();assert.equal(await page.getByPlaceholder('Search invoice, PO, or client...').inputValue(),'Client');assert.equal(await page.getByTitle('From',{exact:true}).inputValue(),'2026-11-01');await cycle(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();assert.equal(await setup(page).count(),0);
});
test('status filters reset page and out-of-range pages clamp without duplicate invoice rows',async t=>{
  let shrink=false;
  const {page}=await open(t,{custom:async(route,{records})=>{const q=new URL(route.request().url());if(shrink&&q.pathname==='/api/accounting/ledger-page'){
    const items=records.slice(110,120),payments=[],proofs=[];await send(route,{items,payments,proofs,total:120,page:12,pageSize:10});return true;}return false;}});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();await page.getByRole('button',{name:'Page 13'}).click();await page.getByText('Showing 121–130 of 130 invoices.').waitFor();
  shrink=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.getByText('Showing 111–120 of 120 invoices.').waitFor();assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});
test('section errors and Retry are independent; loading and genuinely empty results differ',async t=>{
  let fail=true;
  const {page}=await open(t,{custom:async route=>{const u=new URL(route.request().url());if(fail&&u.pathname==='/api/accounting/ledger-page'&&u.searchParams.get('section')==='downpayment'){await new Promise(resolve=>setTimeout(resolve,120));await send(route,null,503);return true;}return false;}});
  await cycle(page).getByText('INV-131',{exact:true}).waitFor();await setup(page).getByText('Section unavailable',{exact:false}).first().waitFor();assert.match(await page.locator('body').textContent(),/260,000.00/);assert.equal(await cycle(page).getByRole('button',{name:'Retry',exact:true}).count(),0);
  await cycle(page).getByText('INV-131',{exact:true}).click();
  await cycle(page).locator('button[aria-controls="invoice-details-active-active-cycle-131-proof-10131"]').click();
  assert.equal(await cycle(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).isEnabled(),true);
  fail=false;await setup(page).getByRole('button',{name:'Retry',exact:true}).click();await setup(page).getByText('INV-001',{exact:true}).waitFor();
  await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();await page.getByPlaceholder('Search invoice, PO, or client...').fill('Missing');await page.getByText('Showing 0–0 of 0 invoices.').waitFor();assert.equal(await page.getByRole('button',{name:'Next',exact:true}).isDisabled(),true);
});
test('focus/visibility revalidate once; obsolete search results cannot replace current scope',async t=>{
  let delayed=false;
  const {page,calls}=await open(t,{custom:async route=>{const u=new URL(route.request().url());if(u.searchParams.get('q')==='Client 124'){delayed=true;await new Promise(resolve=>setTimeout(resolve,1000));try{await send(route,{items:[invoice(124)],payments:[],proofs:[],total:1,page:1,pageSize:Number(u.searchParams.get('pageSize'))});}catch{}return true;}return false;}});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await cycle(page).getByText('INV-131',{exact:true}).waitFor();const before=calls.length;
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(250);assert.equal(calls.length,before+3);
  await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();await page.getByPlaceholder('Search invoice, PO, or client...').fill('Client 124');await page.waitForTimeout(400);assert.ok(delayed);await page.getByPlaceholder('Search invoice, PO, or client...').fill('Needle');await page.getByText('Showing 1–1 of 1 invoices.').waitFor();await page.waitForTimeout(1100);assert.equal(await setup(page).getByText('INV-125',{exact:true}).count(),1);assert.equal(await setup(page).getByText('INV-124',{exact:true}).count(),0);
});
test('existing expanded payment controls verify once and re-read authoritative records; invoice action still works',async t=>{
  const {page,calls}=await open(t);await setup(page).getByText('INV-001',{exact:true}).waitFor();await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();await setup(page).getByText('INV-001',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();await setup(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).first().waitFor();
  await setup(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).first().evaluate(b=>{b.click();b.click();});await page.waitForTimeout(400);assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.ok(calls.filter(c=>c.path==='/api/accounting/ledger-page'&&c.query.pageSize==='10').length>=2);
  await setup(page).getByRole('button',{name:'View Invoice',exact:true}).first().click();await page.waitForTimeout(150);assert.ok(calls.some(c=>c.path==='/api/accounting/invoices/1'));
});
test('Demo stays independent and Paid & Closed History retains its existing navigation',async t=>{
  const demo=await open(t,{demo:true});await demo.page.getByRole('heading',{name:'Payments Ledger',exact:true}).waitFor();assert.equal(demo.calls.length,0);assert.equal(await demo.page.getByRole('button',{name:'View All',exact:true}).count(),2);
  const {page,calls}=await open(t);await setup(page).getByText('INV-001',{exact:true}).waitFor();await page.getByRole('button',{name:/View Paid & Closed History/}).click();await page.getByRole('heading',{name:'Paid & Closed History',exact:true}).waitFor();assert.ok(calls.some(c=>c.path==='/api/accounting/ledger-page'&&c.query.section==='history'));
});

test('dedicated status changes reset page atomically and do not reload the summary',async t=>{
  const {page,calls}=await open(t);await setup(page).getByText('INV-001',{exact:true}).waitFor();await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 11–20 of 130 invoices.').waitFor();const before=calls.filter(c=>c.path.endsWith('/ledger-summary')).length;
  await setup(page).getByRole('combobox').selectOption('VERIFIED');await page.getByText('Showing 0–0 of 0 invoices.').waitFor();const filtered=calls.filter(c=>c.query.status==='VERIFIED');assert.equal(filtered.length,1);assert.equal(filtered[0].query.page,'1');assert.equal(calls.filter(c=>c.path.endsWith('/ledger-summary')).length,before);
});
test('uncertain payment review blocks duplicate submissions and focus reads until explicit authoritative Retry',async t=>{
  let posts=0;
  const {page,calls}=await open(t,{custom:async route=>{if(route.request().method()==='POST'){posts++;await send(route,null,503);return true;}return false;}});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();await setup(page).getByText('INV-001',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();const verify=setup(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).first();await verify.click();await page.getByText('Payment status requires a fresh record check.').waitFor();assert.equal(await verify.isDisabled(),true);const reads=calls.length;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(150);assert.equal(calls.length,reads);assert.equal(posts,1);await page.getByRole('button',{name:'Retry',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();// The banner also hides while Retry is loading. Wait for this proof's
  // review action to become available after the authoritative read.
  await page.waitForTimeout(200);
  assert.equal(await verify.isDisabled(),true);assert.equal(posts,1);
});

test('periodic ledger reads preserve selected page/search, expanded rows and global totals through background failure',async t=>{
  let fail=false;
  const {page,calls}=await open(t,{controlled:true,custom:async route=>{
    const url=new URL(route.request().url());
    if(fail&&['/api/accounting/ledger-page','/api/accounting/ledger-summary'].includes(url.pathname)){await send(route,null,503);return true;}return false;
  }});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await cycle(page).getByText('INV-131',{exact:true}).waitFor();
  await setup(page).getByRole('button',{name:'View All',exact:true}).click();await page.getByText('Showing 1–10 of 130 invoices.').waitFor();
  await page.getByPlaceholder('Search invoice, PO, or client...').fill('Client');await page.waitForTimeout(450);await page.getByRole('button',{name:'Next',exact:true}).click();await page.getByText('Showing 11–20 of 130 invoices.').waitFor();
  await setup(page).getByText('INV-011',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-11-proof-10011"]').waitFor();
  const before=calls.length;fail=true;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();window.dispatchEvent(new Event('focus'));});
  await page.getByRole('alert').filter({hasText:'Section unavailable'}).first().waitFor();assert.equal(calls.length,before+2);
  await setup(page).getByText('INV-011',{exact:true}).waitFor();await page.getByText('Showing 11–20 of 130 invoices.').waitFor();assert.equal(await page.getByPlaceholder('Search invoice, PO, or client...').inputValue(),'Client');
  await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-11-proof-10011"]').waitFor();
  await page.evaluate(()=>{window.accountingHidden=true;window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(calls.length,before+2);
  fail=false;await page.evaluate(()=>{window.accountingHidden=false;});await page.getByRole('button',{name:'Retry',exact:true}).first().click();
  await page.getByText('Showing 11–20 of 130 invoices.').waitFor();await page.waitForTimeout(100);assert.equal(calls.length,before+4);assert.equal(calls.at(-1).method,'GET');
});

test('global ledger summary and both preview snapshots survive failed maintenance and recover without local KPI calculations',async t=>{
  let fail=false;const {page,calls}=await open(t,{controlled:true,custom:async route=>{
    if(fail&&['/api/accounting/ledger-page','/api/accounting/ledger-summary'].includes(new URL(route.request().url()).pathname)){await send(route,null,503);return true;}return false;
  }});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await cycle(page).getByText('INV-131',{exact:true}).waitFor();const before=calls.length;
  fail=true;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.getByText('Ledger totals unavailable.',{exact:false}).waitFor();
  assert.match(await page.locator('body').textContent(),/260,000.00/);assert.equal(await setup(page).locator('tbody>tr').count(),5);assert.equal(await cycle(page).locator('tbody>tr').count(),5);assert.equal(calls.length,before+3);
  fail=false;await page.getByRole('button',{name:'Retry',exact:true}).first().click();await page.getByText('Ledger totals unavailable.',{exact:false}).waitFor({state:'hidden'});assert.equal(calls.length,before+6);
});

test('payment rejection draft and uncertain review block automatic reads and duplicate financial writes',async t=>{
  const {page,calls}=await open(t,{controlled:true,custom:async route=>{if(route.request().method()==='POST'){await send(route,null,503);return true;}return false;}});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await cycle(page).getByText('INV-131',{exact:true}).waitFor();await setup(page).getByText('INV-001',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();
  await setup(page).getByRole('button',{name:'Reject Payment',exact:true}).first().click();const dialog=page.getByRole('dialog',{name:'Reject Payment',exact:true});const reason=dialog.getByRole('textbox');await reason.fill('Keep this unsaved financial review reason');const before=calls.length;
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();window.dispatchEvent(new Event('focus'));});await page.waitForTimeout(100);assert.equal(calls.length,before);assert.equal(await reason.inputValue(),'Keep this unsaved financial review reason');
  await dialog.getByRole('button',{name:'Reject Payment',exact:true}).click();await dialog.getByRole('alert').waitFor();assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(await reason.inputValue(),'Keep this unsaved financial review reason');
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();const after=calls.length;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(calls.length,after);
  await page.getByRole('button',{name:'Retry',exact:true}).first().click();await page.waitForTimeout(250);assert.equal(await page.getByText('Payment status requires a fresh record check.').isVisible(),true);assert.equal(calls.filter(c=>c.method==='POST').length,1);
});

test('official receipt confirmation remains protected and issuance immediately synchronizes authoritative history',async t=>{
  let issued=false;const settled={...invoice(1),status:'paid',verifiedAmount:'1000.00',verifiedDownpaymentAmount:'200.00',outstandingAmount:'0.00',hasPendingProof:0,latestProofStatus:'verified',lines:[]};
  const {page,calls}=await open(t,{controlled:true,custom:async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/accounting/ledger-page'&&url.searchParams.get('section')==='history'){await send(route,{items:[{...settled,officialReceiptStatus:issued?'issued':'not_issued',officialReceiptReference:issued?'OR-001':null,officialReceiptDocumentId:issued?'71':null}],payments:[],proofs:[],total:1,page:1,pageSize:10});return true;}
    if(url.pathname==='/api/accounting/invoices/1'){await send(route,settled);return true;}
    if(url.pathname.endsWith('/official-receipt')){assert.equal(route.request().method(),'POST');assert.deepEqual(route.request().postDataJSON(),{confirmed:true});issued=true;await send(route,{documentId:'71',reference:'OR-001',alreadyIssued:false});return true;}return false;
  }});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await page.getByRole('button',{name:/View Paid & Closed History/}).click();await page.getByRole('button',{name:'Issue Official Receipt',exact:true}).click();
  const number=page.getByLabel('OR Number');assert.equal(await number.getAttribute('readonly'),'');const input=await number.inputValue(),before=calls.length;
  await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(calls.length,before);assert.equal(await number.inputValue(),input);
  await page.getByRole('button',{name:'Issue Official Receipt',exact:true}).last().click();await page.getByRole('button',{name:'View Official Receipt',exact:true}).waitFor();await page.waitForTimeout(150);
  assert.equal(calls.filter(c=>c.method==='POST').length,1);assert.equal(calls.filter(c=>c.path==='/api/accounting/ledger-page'&&c.query.section==='history').length,2);
});

test('held ledger GET blocks fresh payment decisions and preserves selected proof identity until reconciliation',async t=>{
  let hold=false;const pending=[];
  const {page,calls}=await open(t,{controlled:true,custom:async(route,{records})=>{
    const u=new URL(route.request().url());
    if(hold&&u.pathname==='/api/accounting/ledger-page'){
      await new Promise(resolve=>pending.push(resolve));
      const q=u.searchParams,items=records.filter(r=>r.section===q.get('section')).slice(0,5);
      await send(route,{items,payments:items.map(r=>({id:String(Number(r.id)+10000),invoiceId:r.id,orderId:r.orderId,paymentType:'DOWNPAYMENT',submittedAmount:'100.00',verifiedAmount:null,verificationStatus:'pending',proofFileId:'55'})),proofs:items.map(r=>({id:String(Number(r.id)+10000),invoiceId:r.id,orderId:r.orderId,verificationStatus:'pending',fileId:'55'})),total:130,page:1,pageSize:5});return true;
    }return false;
  }});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await cycle(page).getByText('INV-131',{exact:true}).waitFor();
  await setup(page).getByText('INV-001',{exact:true}).click();const proof=setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]');await proof.click();
  hold=true;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(pending.length,2);
  const reject=setup(page).getByRole('button',{name:'Reject Payment',exact:true}).first(),verify=setup(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).first();
  assert.equal(await reject.isDisabled(),true);assert.equal(await verify.isDisabled(),true);
  assert.equal(await proof.getAttribute('aria-expanded'),'true');assert.equal(await page.getByRole('dialog').count(),0);
  hold=false;pending.splice(0).forEach(resolve=>resolve());await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='Reject Payment'&&!b.disabled));
  await reject.click();const dialog=page.getByRole('dialog',{name:'Reject Payment',exact:true});await dialog.getByRole('textbox').fill('Retain this exact reason and proof selection');
  const before=calls.length;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);
  assert.equal(await dialog.getByRole('textbox').inputValue(),'Retain this exact reason and proof selection');assert.equal(calls.length,before);
  assert.equal(await proof.getAttribute('aria-expanded'),'true');assert.equal(calls.filter(c=>c.method==='POST').length,0);
  await dialog.getByRole('button',{name:'Cancel',exact:true}).click();await page.waitForTimeout(150);assert.ok(calls.length>before,'reads resume after protection ends');
});

test('legacy invoice GET begun before receipt confirmation cannot replace its captured invoice or issue a transaction',async t=>{
  const settled={...invoice(1),status:'paid',verifiedAmount:'1000.00',verifiedDownpaymentAmount:'200.00',outstandingAmount:'0.00',hasPendingProof:0,latestProofStatus:'verified',lines:[]};
  let hold=false,release;const {page,calls}=await open(t,{controlled:true,custom:async route=>{
    const p=new URL(route.request().url()).pathname;
    if(p==='/api/accounting/ledger-page'&&new URL(route.request().url()).searchParams.get('section')==='history'){
      if(hold)await new Promise(resolve=>release=resolve);
      await send(route,{items:[settled],payments:[],proofs:[],total:1,page:1,pageSize:10});return true;
    }if(p==='/api/accounting/invoices/1'){await send(route,settled);return true;}return false;
  }});
  await setup(page).getByText('INV-001',{exact:true}).waitFor();await page.getByRole('button',{name:/View Paid & Closed History/}).click();await page.getByRole('button',{name:'Issue Official Receipt',exact:true}).waitFor();
  hold=true;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(100);assert.equal(typeof release,'function');
  await page.getByRole('button',{name:'Issue Official Receipt',exact:true}).click();const number=page.getByLabel('OR Number');await number.waitFor();const before=await number.inputValue();
  hold=false;release();await page.waitForTimeout(100);assert.equal(await number.inputValue(),before);assert.equal(await number.getAttribute('readonly'),'');
  assert.equal(calls.filter(c=>c.method==='POST').length,0);assert.match(await number.locator('xpath=../../..').textContent(),/INV-001/);
  await page.getByRole('button',{name:'Cancel',exact:true}).last().click();const count=calls.length;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.waitForTimeout(150);assert.ok(calls.length>count);
});

test('settled history: >100 closed invoices, full-population date/search, exact preview and preserved maintenance scope',async t=>{
 let fail=false;const settled=Array.from({length:137},(_,n)=>({...invoice(n+1000),reference:'CLOSED-'+(n+1),section:'history',status:'paid',verifiedAmount:'1000.00',outstandingAmount:'0.00',hasPendingProof:n>134?1:0,companyName:n===124?'Older settled needle':'Settled client',issuedOn:n%2?'2026-12-05':'2025-01-01'}));
 const {page,calls}=await open(t,{controlled:true,custom:async route=>{
  const u=new URL(route.request().url());if(u.pathname==='/api/accounting/ledger-page'&&u.searchParams.get('section')==='history'){
   if(fail){await send(route,null,503);return true;}const q=u.searchParams;let rows=settled.filter(r=>!r.hasPendingProof);if(q.get('q'))rows=rows.filter(r=>r.companyName.includes(q.get('q'))||r.reference.includes(q.get('q')));if(q.get('from'))rows=rows.filter(r=>r.issuedOn>=q.get('from'));if(q.get('to'))rows=rows.filter(r=>r.issuedOn<=q.get('to'));const size=10,total=rows.length,p=Math.min(Number(q.get('page')),Math.max(1,Math.ceil(total/size)));await send(route,{items:rows.slice((p-1)*size,p*size),payments:[],proofs:[],total,page:p,pageSize:size});return true;
  }
  if(u.pathname.startsWith('/api/accounting/invoices/')){await send(route,{...settled.find(r=>r.id===u.pathname.split('/').at(-1)),lines:[]});return true;}return false;
 }});
 await setup(page).getByText('INV-001',{exact:true}).waitFor();await page.getByRole('button',{name:/View Paid & Closed History/}).click();await page.getByText('Showing 1–10 of 135 settled invoices.').waitFor();await page.getByRole('button',{name:'Page 14',exact:true}).click();await page.getByText('Showing 131–135 of 135 settled invoices.').waitFor();await page.getByText('CLOSED-135',{exact:true}).waitFor();assert.equal(await page.getByText('CLOSED-136',{exact:true}).count(),0);
 await page.getByPlaceholder('Search invoice, PO, or client...').fill('Older settled needle');await page.getByText('Showing 1–1 of 1 settled invoices.').waitFor();await page.getByText('CLOSED-125',{exact:true}).click();await page.getByRole('button',{name:'View Invoice',exact:true}).first().click();await page.waitForTimeout(100);assert.ok(calls.some(c=>c.path==='/api/accounting/invoices/1124'));await page.getByRole('button',{name:'Close',exact:true}).last().click();
 fail=true;await page.evaluate(()=>{window.accountingAdvance(61_000);window.accountingTick();});await page.getByRole('alert').filter({hasText:'Section unavailable'}).first().waitFor();assert.equal(await page.getByPlaceholder('Search invoice, PO, or client...').inputValue(),'Older settled needle');assert.ok(await page.getByText('CLOSED-125',{exact:true}).count());fail=false;await page.getByRole('button',{name:'Retry',exact:true}).first().click();await page.getByText('Showing 1–1 of 1 settled invoices.').waitFor();
 await page.getByPlaceholder('Search invoice, PO, or client...').fill('');await page.getByTitle('From',{exact:true}).fill('2025-01-01');await page.getByTitle('To',{exact:true}).fill('2025-01-01');await page.getByText('Showing 1–10 of 68 settled invoices.').waitFor();assert.equal(calls.filter(c=>c.method!=='GET').length,0);assert.ok(calls.some(c=>c.query.section==='history'&&c.query.from==='2025-01-01'));
});


for(const scenario of ['none','pending','partial','settled','missing'])test('corrected ledger financial and stage presentation: '+scenario,async t=>{
 const partial=scenario==='partial',settled=scenario==='settled',missing=scenario==='missing';const verified=settled?'100000.00':partial?'50000.00':'0.00',outstanding=settled?'0.00':partial?'50000.00':'100000.00';
 const record={...invoice(1),companyName:'Synthetic Accounting Company with a long recorded name',section:settled?'history':'downpayment',ledgerSection:settled?'history':'downpayment',ledgerStatus:settled?'PAID':partial?'VERIFIED':scenario==='pending'?'AWAITING VERIFICATION':'AWAITING DOWNPAYMENT',status:settled?'paid':partial?'partially_paid':'issued',amount:missing?null:'100000.00',requiredDownpayment:'50000.00',verifiedAmount:verified,outstandingAmount:outstanding,verifiedDownpaymentAmount:partial||settled?'50000.00':'0.00',hasPendingProof:scenario==='pending'?1:0,paymentCycleStartedAt:null,dueOn:null,signedDeliveryReceiptStatus:'not_generated',deliveryReceiptStatus:'not_generated',verifiedTransactions:partial||settled?[{id:'501',invoiceId:'1',proofId:null,paymentType:'DOWNPAYMENT',verifiedAmount:'50000.00',paidOn:'2026-12-07',method:'Bank Transfer',referenceNumber:'Recorded reference'},...(settled?[{id:'502',invoiceId:'1',proofId:'10001',paymentType:'BALANCE_PAYMENT',verifiedAmount:'50000.00',paidOn:'2026-12-08',method:'Cash',referenceNumber:null}]:[])]:[]};
 const {page,calls}=await open(t,{custom:async route=>{const u=new URL(route.request().url());if(u.pathname==='/api/accounting/ledger-summary'){await send(route,{totalInvoices:1,totalBilled:record.amount,pendingCollection:record.outstandingAmount,paidAndClosed:settled?'100000.00':'0.00',pendingInvoices:settled?0:1});return true;}if(u.pathname!=='/api/accounting/ledger-page')return false;const q=u.searchParams,items=q.get('section')===record.section?[record]:[];const payments=scenario==='pending'&&items.length?[{id:'10001',invoiceId:'1',orderId:record.orderId,paymentType:null,submittedAmount:'50000.00',verifiedAmount:null,verificationStatus:'pending',evidenceComplete:false,proofFileId:null,paidOn:null,submittedAt:'2026-12-08T02:00:00Z',reviewedAt:null,method:null,referenceNumber:null}]:[];await send(route,{items,payments,proofs:payments.map(p=>({...p,fileId:null,requiredDownpayment:'50000.00'})),total:items.length,page:1,pageSize:Number(q.get('pageSize'))});return true;}});
 if(settled)await page.getByRole('button',{name:/View Paid & Closed History/}).click();await page.getByText('INV-001',{exact:true}).first().click();
 const heading=page.getByText('Payment Ledger',{exact:true}),table=heading.locator('..').locator('table');await table.waitFor();assert.ok((await table.innerText()).includes(settled?'100,000.00':partial?'50,000.00':missing?'Amount not recorded':'100,000.00'));
 if(!missing)assert.equal(await table.getByRole('alert').count(),0);else await table.getByRole('alert').waitFor();
 if(settled){assert.ok(await page.getByText('Not started',{exact:true}).count()>0);assert.ok(await page.getByText('Not yet received',{exact:true}).count()>0);}
 else{assert.equal(await page.getByText('DELIVERY & PAYMENT CYCLE',{exact:true}).count(),0);assert.equal(await page.getByText('Not started',{exact:true}).count(),0);assert.equal(await page.getByText('Not yet received',{exact:true}).count(),0);await page.getByText('Downpayment Shortfall',{exact:true}).waitFor();}
 if(scenario==='pending'){await page.locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();assert.ok(await page.getByText('Pending verification',{exact:true}).count()>0);assert.ok(await page.getByText('Not recorded',{exact:true}).count()>0);assert.equal(await setup(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).isDisabled(),true);assert.equal(await setup(page).getByRole('button',{name:'Reject Payment',exact:true}).isEnabled(),true);}
 await mkdir('.ef-ledger-evidence',{recursive:true});await heading.scrollIntoViewIfNeeded();await page.screenshot({path:'.ef-ledger-evidence/'+scenario+'-ledger.png'});assert.ok(!calls.some(c=>c.method==='POST'));
});

test('ledger proof action loads the authorized attachment into the existing viewer without a financial write',async t=>{
 const {page,calls}=await open(t,{custom:async route=>{
  if(new URL(route.request().url()).pathname!=='/api/documents/accounting/payment-files/55')return false;
  assert.equal(new URL(route.request().url()).searchParams.get('paymentId'),'10001');
  await route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aY9sAAAAASUVORK5CYII=','base64')});return true;
 }});
 await setup(page).getByText('INV-001',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();
 await setup(page).getByRole('button',{name:'VIEW PROOF OF PAYMENT',exact:true}).click();
 await page.getByRole('region',{name:'Document pages',exact:true}).locator('img').waitFor();
 assert.equal(await page.getByRole('region',{name:'Document pages'}).locator('img').evaluate(img=>img.naturalWidth),1);
 await page.getByRole('button',{name:'Close preview',exact:true}).click();assert.ok(calls.some(c=>c.path==='/api/documents/accounting/payment-files/55'));assert.ok(!calls.some(c=>c.method==='POST'));
});

test('invalid rejection reasons remain editable and cannot send an oversized or empty financial decision',async t=>{
 const {page,calls}=await open(t);await setup(page).getByText('INV-001',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();
 await setup(page).getByRole('button',{name:'Reject Payment',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Reject Payment',exact:true}),reason=dialog.getByRole('textbox'),submit=dialog.getByRole('button',{name:'Reject Payment',exact:true});
 assert.equal(await submit.isDisabled(),true);await reason.fill('x'.repeat(2001));assert.equal(await submit.isDisabled(),true);
 await reason.fill('漢'.repeat(1500));assert.equal(await submit.isDisabled(),true);await dialog.getByText(/supported request size/).waitFor();
 await reason.fill('The recorded reference cannot be verified.');assert.equal(await submit.isEnabled(),true);await dialog.getByRole('button',{name:'Cancel',exact:true}).click();assert.ok(!calls.some(c=>c.method==='POST'));
});

test('terminal proof detail cannot unlock a contradictory pending invoice page after an uncertain write',async t=>{
 const {page,calls,reviewed,records}=await open(t,{custom:async route=>{
  const path=new URL(route.request().url()).pathname;
  if(route.request().method()==='POST'){await send(route,null,503);return true;}
  if(path==='/api/accounting/payments/10001'){await send(route,{id:'10001',invoiceId:'1',orderId:'1001',verificationStatus:'verified'});return true;}
  return false;
 }});
 await setup(page).getByText('INV-001',{exact:true}).click();await setup(page).locator('button[aria-controls="invoice-details-active-downpayment-1-proof-10001"]').click();const verify=setup(page).getByRole('button',{name:'VERIFY PAYMENT',exact:true}).first();await verify.click();
 await page.getByRole('button',{name:'Retry',exact:true}).first().click();await page.getByText('Payment review is confirmed; refresh records to reconcile invoice totals.',{exact:true}).waitFor();assert.equal(await verify.isDisabled(),true);
 reviewed.add('1');Object.assign(records[0],{hasPendingProof:0,verifiedAmount:'100.00',verifiedDownpaymentAmount:'100.00',outstandingAmount:'900.00',status:'partially_paid'});
 await page.getByRole('button',{name:'Retry',exact:true}).first().click();await page.getByText('Payment status requires a fresh record check.',{exact:true}).waitFor({state:'hidden'});assert.equal(calls.filter(c=>c.method==='POST').length,1);
});

for(const days of [15,30])for(const state of ['awaiting','pending','verified','active','overdue'])test(`stage presentation: ${state}, ${days}-Day Terms`,async t=>{
 const active=['active','overdue'].includes(state),pending=state==='pending',credited=['verified','active','overdue'].includes(state);
 const section=active?'active-cycle':'downpayment',terms=`${days}-Day Terms`,start=state==='overdue'?'2026-10-01':'2026-12-08',due=state==='overdue'?(days===15?'2026-10-16':'2026-10-31'):(days===15?'2026-12-23':'2027-01-07');
 const record={...invoice(1),issuedOn:'2026-09-01',section,ledgerSection:section,paymentTermCode:`NET${days}`,paymentTermLabel:terms,
  ledgerStatus:state==='overdue'?'OVERDUE':active?'PARTIAL':credited?'VERIFIED':pending?'AWAITING VERIFICATION':'AWAITING DOWNPAYMENT',
  hasPendingProof:pending?1:0,status:credited?'partially_paid':'issued',verifiedAmount:credited?'200.00':'0.00',verifiedDownpaymentAmount:credited?'200.00':'0.00',outstandingAmount:credited?'800.00':'1000.00',
  quotationReference:'Q-RECORDED',quotationDisplayReference:'Q-RECORDED',itemNames:'Recorded stage product',
  paymentCycleStartedAt:active?start:null,dueOn:active?due:null,fulfillmentStatus:active?'completed':'unavailable',deliveryReceiptStatus:active?'generated':'not_generated',signedDeliveryReceiptStatus:active?'received':'not_generated',signedDeliveryReceiptReceivedAt:active?`${start}T02:00:00Z`:null,signedDeliveryReceiptSubmittedBy:active?'Recorded delivery staff':null,
  verifiedTransactions:credited?[{id:'501',invoiceId:'1',proofId:null,paymentType:'DOWNPAYMENT',verifiedAmount:'200.00',paidOn:'2026-09-30',method:'Bank Transfer',referenceNumber:'Recorded payment'}]:[]};
 const {page,calls}=await open(t,{custom:async route=>{
  const u=new URL(route.request().url());if(u.pathname!=='/api/accounting/ledger-page')return false;
  const q=u.searchParams,items=q.get('section')===section?[record]:[],payments=pending&&items.length?[{id:'10001',invoiceId:'1',orderId:'1001',paymentType:null,submittedAmount:'200.00',verifiedAmount:null,verificationStatus:'pending',proofFileId:'55',evidenceComplete:true,method:'Bank Transfer'}]:[];
  await send(route,{items,payments,proofs:payments.map(p=>({...p,fileId:'55'})),total:items.length,page:1,pageSize:Number(q.get('pageSize'))});return true;
 }});
 const region=active?cycle(page):setup(page),row=region.getByRole('row').filter({hasText:'INV-001'}).first();
 await row.waitFor();assert.equal((await region.locator('th').nth(5).textContent()).trim(),'Payment Terms');assert.equal((await row.locator('td').nth(5).innerText()).trim(),terms);
 assert.equal(await row.getByText('Not applicable',{exact:true}).count(),0);await row.getByRole('button',{name:'View Invoice',exact:true}).waitFor();
 await row.getByText('INV-001',{exact:true}).click();const details=page.locator('#invoice-details-active-'+section+'-1');
 await details.getByText('Recorded stage product',{exact:true}).waitFor();assert.match(await details.innerText(),/INQ-1001/);assert.match(await details.innerText(),/Q-RECORDED/);
 const money=details.getByText('Invoice Total',{exact:true}).locator('..');assert.match(await money.innerText(),/1,000.00/);assert.match(await details.getByText('Balance Due',{exact:true}).locator('..').innerText(),credited?/800.00/:/1,000.00/);
 if(active){
  await details.getByText('DELIVERY & PAYMENT CYCLE',{exact:true}).waitFor();await details.getByText('Recorded delivery staff',{exact:true}).waitFor();
  assert.match(await details.getByText('Payment Cycle Started',{exact:true}).locator('..').innerText(),state==='overdue'?/Oct 1, 2026/:/Dec 8, 2026/);
  assert.match(await details.getByText('Payment Due',{exact:true}).locator('..').innerText(),state==='overdue'?(days===15?/Oct 16, 2026/:/Oct 31, 2026/):(days===15?/Dec 23, 2026/:/Jan 7, 2027/));
  if(state==='overdue')await row.getByText('Overdue',{exact:true}).waitFor();
 }else{
  for(const text of ['DELIVERY & PAYMENT CYCLE','Signed DR Received','Submitted By','Payment Cycle Started','Payment Due','Not started','Not yet active','FULFILLMENT UNAVAILABLE'])assert.equal(await details.getByText(text,{exact:true}).count(),0,text);
  assert.doesNotMatch(await details.innerText(),/Cycle started:|Due:/);assert.match(await details.getByText('Downpayment Shortfall',{exact:true}).locator('..').innerText(),credited?/0.00/:/200.00/);
  if(state==='verified'){await row.getByText('Verified',{exact:true}).waitFor();assert.equal(await cycle(page).getByText('INV-001',{exact:true}).count(),0);}
  if(pending){await details.locator('button[aria-controls$="proof-10001"]').click();assert.equal(await details.getByRole('button',{name:'VIEW PROOF OF PAYMENT',exact:true}).isEnabled(),true);assert.equal(await details.getByRole('button',{name:'VERIFY PAYMENT',exact:true}).isEnabled(),true);}
 }
 await mkdir('.ef-ledger-stage-evidence',{recursive:true});await details.scrollIntoViewIfNeeded();await page.screenshot({path:`.ef-ledger-stage-evidence/${state}-${days}.png`});assert.ok(!calls.some(c=>c.method==='POST'));
});
