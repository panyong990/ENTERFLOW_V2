import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import path from 'node:path';
import {chromium,expect} from '@playwright/test';
import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
let browser,bundle,css;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';
 import{NewOrderWizardModal}from'./src/app/components/ClientPortal';
 import{MeasurementFixtureData}from'./src/app/components/client/data';
 import{FILTER_TYPES,GROUP_TEMPLATES,DIMENSION_LABELS,groupForType}from'./src/app/store/filterTemplates';
 import{enableRealRequests}from'./src/app/api/client';enableRealRequests(true);
 const root=createRoot(document.getElementById('root'));window.catalog={FILTER_TYPES,GROUP_TEMPLATES,DIMENSION_LABELS};
 window.mount=(products)=>root.render(<MeasurementFixtureData><NewOrderWizardModal key={JSON.stringify(products)} clientName="Synthetic Client" {...(products?{reorderSource:{id:'19',code:'INQ-TEST',contactPerson:'Synthetic Contact',products}}:{})} onClose={()=>{}} onSubmitted={()=>{window.submitted=true}}/></MeasurementFixtureData>);
 window.payloads=[];
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'offline-measurement',setup(b){
 b.onLoad({filter:/[\\/]data\.tsx$/},async a=>({contents:(await readFile(a.path,'utf8'))+'\nexport const MeasurementFixtureData=({children})=><Context.Provider value={{profile:null}}>{children}</Context.Provider>;',loader:'tsx',resolveDir:path.dirname(a.path)}));
 b.onLoad({filter:/[\\/]ClientPortal\.tsx$/},async a=>({contents:(await readFile(a.path,'utf8'))+'\nexport { NewOrderWizardModal };',loader:'tsx',resolveDir:path.dirname(a.path)}));
 b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));
 b.onResolve({filter:/^\.\/client\/workspace$/},a=>({path:a.path,namespace:'workspace'}));
 b.onLoad({filter:/.*/,namespace:'workspace'},()=>({contents:`
 export const useClientData=()=>({realMode:true,refresh:()=>{}});
 export const useOrders=()=>({real:{addInquiry:async(input,sketches,key)=>{window.payloads.push({input,sketches:sketches.map(x=>({lineNumber:x.lineNumber,name:x.file.name})),key});throw Error('Synthetic unconfirmed result')}},demo:{}});
 export const useNotifications=()=>({push:()=>{}});export const useSettings=()=>({settings:{}});
 export const useProductSketchLoader=()=>async()=>null;
 export const NotificationBell=()=>null,NotificationsCenter=()=>null,InvoicePreviewModal=()=>null;
 `,loader:'js'}));
 } }]})).outputFiles[0].text;
 css=await offlineBrowserCss();browser=await chromium.launch({headless:true});
});
after(()=>browser?.close());
const product=(patch={})=>({id:'p1',type:'HYDFIL',filterName:'Synthetic Hydraulic',qty:10,media:'Microglass + 1e5 - mm',filtrationRating:'10-micron',od1:'',...patch});
async function fixture(t,products=[product()],recovery=false){
 const context=await browser.newContext({viewport:{width:1100,height:900},permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});t.after(()=>context.close());const page=await context.newPage();page.setDefaultTimeout(6000);const errors=[];t.after(()=>{if(errors.length)console.log('MEASUREMENT_FIXTURE_ERRORS',errors)});page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const u=new URL(route.request().url());if(u.pathname==='/api/phase2/reference-data')return route.fulfill({json:{success:true,data:{deliveryMethods:[]}}});if(u.pathname.includes('/inquiry-submissions/'))return route.fulfill({json:{success:true,data:null}});if(u.pathname.startsWith('/api/'))throw Error('Unexpected API '+u.pathname);if(u.origin!=='http://localhost')return route.abort();return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});});
 await page.goto('http://localhost/'+(recovery?'?inquirySubmission=12345678-1234-4234-8234-123456789abc':''));await page.addStyleTag({content:css});await page.addScriptTag({content:bundle});await page.evaluate(products=>window.mount(products),products);await page.getByRole('heading',{name:'New Order Inquiry'}).waitFor();return{page,errors};
}
const next=page=>page.getByRole('button',{name:/^Next:/});
const dimensions=async page=>{await next(page).click();await page.getByLabel('OD 1 (mm)',{exact:true}).waitFor();};
const media=page=>page.getByPlaceholder('e.g. Microglass Fiber, Pleated ZS20, Cellulose, Stainless mesh...');
async function paste(page,input,text){await input.focus();await input.press('ControlOrMeta+A');await page.evaluate(text=>navigator.clipboard.writeText(text),text);await input.press('ControlOrMeta+V');}

test('actual wizard accepts decimal editing, rejects malformed typing/paste/input events and preserves keyboard selection',async t=>{
 const{page,errors}=await fixture(t);await dimensions(page);const input=page.getByLabel('OD 1 (mm)',{exact:true});await expect(next(page)).toBeDisabled();
 for(const value of ['1','10','100','100.5','100.25','0.5','0.125','0.12345678901234567890']){await paste(page,input,value);await expect(input).toHaveValue(value);}
 await input.fill('');await input.focus();const keypad=await page.context().newCDPSession(page);
 for(const [key,code,windowsVirtualKeyCode] of [['1','Numpad1',97],['.','NumpadDecimal',110],['2','Numpad2',98]]){await keypad.send('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode,text:key,isKeypad:true});await keypad.send('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode,isKeypad:true});}await keypad.detach();await expect(input).toHaveValue('1.2');
 await input.press('ControlOrMeta+A');await input.press('ControlOrMeta+C');assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'1.2');
 await input.fill('');await input.pressSequentially('.5');await expect(input).toHaveValue('.5');await input.press('Tab');await expect(input).toHaveValue('0.5');
 for(const value of ['.','0.','100.']){await input.fill(value);await expect(input).toHaveValue(value);if(value==='.')await expect(next(page)).toBeDisabled();await input.press('Tab');await expect(input).toHaveValue(value==='.'?'.':value.slice(0,-1));}
 for(const bad of ['.e-2222','abc','1e5','1E5','-100','+100','12.5.6','1,000',' 10','10 ','1 0','1+2','2*3','10mm','10cm','%','1\n']){await input.fill('25.5');await paste(page,input,bad);await expect(input).toHaveValue('25.5');await expect(page.getByRole('alert')).toContainText('digits');}
 await input.fill('12.5');await input.press('End');await input.pressSequentially('eE-+, *mm');await expect(input).toHaveValue('12.5');
 await input.fill('123.45');await input.press('Home');await input.press('ArrowRight');await input.press('ArrowRight');await input.pressSequentially('9');await expect(input).toHaveValue('1293.45');assert.equal(await input.evaluate(el=>el.selectionStart),3);await input.press('Backspace');await input.press('Delete');await expect(input).toHaveValue('12.45');await input.press('ControlOrMeta+A');await input.pressSequentially('0.125');await expect(input).toHaveValue('0.125');await input.press('Home');await input.press('ArrowRight');await input.press('Shift+ArrowRight');await input.pressSequentially('.');await expect(input).toHaveValue('0.125');
 await input.fill('');await expect(input).toHaveValue('');await expect(next(page)).toBeDisabled();await input.fill('100');await input.evaluate(el=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'1E5');el.dispatchEvent(new Event('input',{bubbles:true}));});await expect(input).toHaveValue('100');
 await expect(input).toHaveAttribute('type','text');await expect(input).toHaveAttribute('inputmode','decimal');await expect(media(page)).toHaveValue('Microglass + 1e5 - mm');assert.deepEqual(errors,[]);
});

test('every configured filter type uses the same decimal control and retains optional blank and zero rules',async t=>{
 const{page,errors}=await fixture(t);const catalog=await page.evaluate(()=>window.catalog);
 for(const type of Object.values(catalog.FILTER_TYPES)){
  await page.getByRole('button',{name:type.label,exact:false}).click();await next(page).click();const keys=catalog.GROUP_TEMPLATES[type.group].dimensions;
  for(const key of keys){const input=page.getByLabel(catalog.DIMENSION_LABELS[key],{exact:true});await expect(input).toHaveAttribute('type','text');await expect(input).toHaveAttribute('inputmode','decimal');await input.fill('.125');await input.press('Tab');await expect(input).toHaveValue('0.125');await paste(page,input,'-100');await expect(input).toHaveValue('0.125');await input.fill(key===keys[0]?'0':'');}
  await expect(next(page)).toBeEnabled();await page.getByRole('button',{name:/Back/}).click();
 }
 assert.deepEqual(errors,[]);
});

test('an invalid restored measurement on another filter cannot bypass the final submission guard',async t=>{
 const{page,errors}=await fixture(t,[product({od1:'100'}),product({id:'p2',od1:'1e5'})]);await dimensions(page);await next(page).click();await next(page).click();await next(page).click();await page.getByRole('button',{name:'Submit Inquiry',exact:true}).click();await expect(page.getByRole('alert')).toContainText('complete decimal measurements');assert.equal(await page.evaluate(()=>window.payloads.length),0);assert.deepEqual(errors,[]);
});

test('restored measurements, multi-filter navigation, review, exact string payload and uncertain sketch recovery remain intact',async t=>{
 const{page,errors}=await fixture(t,[product({od1:'.125',height:'100.',od2:''}),product({id:'p2',filterName:'Second Synthetic',od1:'200.25'})],true);await dimensions(page);await expect(page.getByRole('alert')).toContainText('previous submission');
 const input=page.getByLabel('OD 1 (mm)',{exact:true});await expect(input).toHaveValue('.125');await expect(next(page)).toBeEnabled();await next(page).click();await next(page).click();await page.getByLabel('Attach sketch for filter 1').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('synthetic image bytes')});await next(page).click();await expect(page.getByText('0.125',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:/Filter #2/}).first().click();await page.getByRole('button',{name:/Dimensions & Material/}).click();await expect(input).toHaveValue('200.25');await input.fill('200.123456789');await page.getByRole('button',{name:/Filter #1/}).first().click();await expect(input).toHaveValue('0.125');await expect(page.getByLabel('Height (mm)',{exact:true})).toHaveValue('100');await next(page).click();await next(page).click();await next(page).click();await page.getByRole('button',{name:'Submit Inquiry',exact:true}).click();await expect.poll(()=>page.evaluate(()=>window.payloads.length)).toBe(1);
 const payload=await page.evaluate(()=>window.payloads[0]);assert.equal(payload.input.products[0].specifications.od1,'0.125');assert.equal(payload.input.products[0].specifications.height,'100');assert.equal(payload.input.products[0].specifications.od2,'');assert.equal(payload.input.products[1].specifications.od1,'200.123456789');assert.equal(payload.input.products[0].specifications.media,'Microglass + 1e5 - mm');assert.deepEqual(payload.sketches,[{lineNumber:1,name:'synthetic.png'}]);assert.equal(payload.key,'12345678-1234-4234-8234-123456789abc');await expect(page.getByRole('alert')).toContainText('Keep this form open');assert.deepEqual(errors,[]);
});

test('invalid restored optional dimensions block navigation rather than silently repairing them; rendered styling stays aligned',async t=>{
 const{page,errors}=await fixture(t,[product({od1:'100.25',od2:'-100'})]);await dimensions(page);await expect(page.getByLabel('OD 2 (mm)',{exact:true})).toHaveValue('-100');await expect(next(page)).toBeDisabled();await page.getByLabel('OD 2 (mm)',{exact:true}).fill('.');await expect(next(page)).toBeDisabled();await page.getByLabel('OD 2 (mm)',{exact:true}).fill('');await expect(next(page)).toBeEnabled();
 await mkdir('.ef-measurement-evidence',{recursive:true});for(const width of [1100,390]){await page.setViewportSize({width,height:900});await page.screenshot({path:'.ef-measurement-evidence/'+width+'-dimensions.png'});const size=await page.getByLabel('OD 1 (mm)',{exact:true}).evaluate(el=>({font:getComputedStyle(el).fontSize,type:el.type}));assert.deepEqual(size,{font:'13px',type:'text'});}
 assert.deepEqual(errors,[]);
});
