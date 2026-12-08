import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
let browser,bundle;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{RealOwnerExecutiveOverview}from'./src/app/components/RealOwnerExecutiveOverview';
 import{RealOwnerInventory}from'./src/app/components/RealOwnerInventory';
 import{SessionProvider}from'./src/app/store/session';import{enableRealRequests}from'./src/app/api/client';enableRealRequests(true);
 const root=createRoot(document.getElementById('root'));
 window.mount=(month='2026-12',id='owner')=>root.render(<SessionProvider mode='real' role='owner' userId={id} name='Synthetic Owner'><RealOwnerExecutiveOverview month={month} onNavigate={()=>{}}/></SessionProvider>);
 window.mountInventory=()=>root.render(<SessionProvider mode='real' role='owner' userId='owner' name='Synthetic Owner'><RealOwnerInventory/></SessionProvider>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'}})).outputFiles[0].text;
 browser=await chromium.launch({headless:true});
});
after(()=>browser?.close());
async function fixture(t,{amount='100.01',summary=amount,fail=false,hold=false,materials=[]}={}){
 const page=await browser.newPage();t.after(()=>page.close());const state={amount,summary,fail,hold,held:[],calls:[],errors:[]};
 page.on('pageerror',e=>state.errors.push(e.message));
 await page.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url());if(u.hostname!=='owner-413b.test')return route.abort();
  if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
  state.calls.push({path:u.pathname,method:req.method()});assert.equal(req.method(),'GET');
  const month=u.searchParams.get('month')??'2026-12';let data;
  if(u.pathname==='/api/owner/analytics/revenue'&&!state.fail){
   data={period:{month},months:12,summary:{invoicedSales:state.summary},series:Array.from({length:Number(month.slice(5))},(_,i)=>({month:month.slice(0,4)+'-'+String(i+1).padStart(2,'0'),invoicedSales:i+1===Number(month.slice(5))?state.amount:'0.00'}))};
   if(state.hold)await new Promise(resolve=>state.held.push(resolve));
  }else if(u.pathname==='/api/owner/analytics/payments'&&!state.fail)data={period:{month,asOfDate:month+'-07'},monthlySummary:{paymentsApplied:'20.00'},overallPosition:{remainingBalance:'80.01'}};
  else if(u.pathname==='/api/inventory'&&!state.fail)data={materials};
  try{await route.fulfill({status:data?200:503,contentType:'application/json',body:JSON.stringify(data?{success:true,data}:{success:false,message:'Synthetic unavailable'})});}catch{}
 });
 await page.goto('http://owner-413b.test/');await page.addScriptTag({content:bundle});await page.evaluate(()=>window.mount());
 return {page,state};
}
const billed=page=>page.getByRole('button').filter({hasText:'Monthly Invoiced Sales'});
test('nonempty Owner overview keeps billed, collected and outstanding distinct when other departments fail',async t=>{
 const{page,state}=await fixture(t);await page.getByRole('alert').waitFor();
 assert.match(await billed(page).innerText(),/₱100\.01/);
 assert.match(await page.getByRole('button').filter({hasText:'Collections'}).first().innerText(),/₱20\.00/);
 assert.match(await page.getByRole('button').filter({hasText:'Outstanding'}).first().innerText(),/₱80\.01/);
 assert.doesNotMatch(await page.getByRole('alert').innerText(),/revenue/);assert.deepEqual(state.errors,[]);
});

test('Owner inventory displays the exact recorded stock and threshold without Number rounding',async t=>{
 const{page,state}=await fixture(t,{materials:[{id:'9007199254740993',name:'Exact material',category:'Steel',unit:'kg',qtyInStock:'999999999999999.9999',quantityStatus:'verified',threshold:'999999999999999.9998',thresholdStatus:'verified'}]});
 await page.evaluate(()=>window.mountInventory());
 await page.getByRole('button').filter({hasText:'Total Materials'}).click();
 const row=page.getByRole('row').filter({hasText:'Exact material'});await row.waitFor();
 assert.deepEqual(await row.getByRole('cell').allTextContents(),['Exact material','Steel','999,999,999,999,999.9999 kg','999,999,999,999,999.9998 kg','In Stock']);
 assert.deepEqual(state.errors,[]);assert.ok(state.calls.every(call=>call.method==='GET'));
});
test('verified empty revenue shows zero while failed source stays unavailable',async t=>{
 const{page}=await fixture(t,{amount:'0.00'});await page.getByRole('alert').waitFor();assert.match(await billed(page).innerText(),/₱0\.00/);
 const other=await fixture(t,{fail:true});await other.page.getByRole('alert').waitFor();assert.match(await billed(other.page).innerText(),/—/);await other.page.getByText('Revenue data unavailable.',{exact:true}).waitFor();
});
test('Owner revenue consistency rejects a one-cent mismatch within DECIMAL(19,2) beyond Number precision',async t=>{
 const{page}=await fixture(t,{amount:'9007199254740992.00',summary:'9007199254740992.01'});await page.getByRole('alert').waitFor();
 assert.match(await page.getByRole('alert').innerText(),/revenue/);assert.match(await billed(page).innerText(),/—/);
});
test('equivalent decimal spellings are valid and failed refresh retains the confirmed month snapshot',async t=>{
 const{page,state}=await fixture(t,{amount:'100.0',summary:'100.00'});await page.getByRole('alert').waitFor();assert.match(await billed(page).innerText(),/₱100\.00/);
 state.fail=true;await page.getByRole('button',{name:'Retry',exact:true}).click();await page.waitForFunction(()=>document.querySelector('[role="alert"]')?.textContent.includes('revenue'));assert.match(await billed(page).innerText(),/₱100\.00/);
 await page.evaluate(()=>window.mount('2026-11'));await page.getByText('November 2026',{exact:true}).waitFor();await page.getByText('Revenue data unavailable.',{exact:true}).waitFor();assert.match(await billed(page).innerText(),/—/);
});
