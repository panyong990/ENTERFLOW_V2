import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir,readFile} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';
import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
let browser,bundle,css;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React,{useState}from'react';import{createRoot}from'react-dom/client';import{CostEstimationPanel}from'./src/app/components/CostEstimationPanel';
 const categories=['filter_media','endcap','inner_core','outer_core','bonding_adhesive','oring','gasket'];
 window.applied=[];window.dirty=[];window.categories=categories;
 window.materials=categories.map((category,i)=>({id:String(i+1),category,name:'Synthetic '+category,source:'database',referenceUnitPrice:i?10:10500,unitPrice:i?10:10500,unit:i?'pc':'roll',qtyInStock:100,quantityStatus:'verified'}));
 const config={laborCost:0,markupPct:0,vatType:'Exclusive',vatRate:12,includeLabor:false,applyMarkup:false,applyVAT:false,discountPct:0};
 const inquiry={products:[{id:'11',filterName:'First filter',type:'AIRFIL',qty:10},{id:'12',filterName:'Second filter',type:'AIRFIL',qty:20}],costConfig:config};
 window.boms={0:categories.map((partCategory,i)=>({materialId:String(i+1),partCategory,qtyConsumed:0})),1:[{materialId:'1',partCategory:'filter_media',qtyConsumed:0.125}]};
 function App(){const[revision,setRevision]=useState(0);window.refresh=()=>{window.materials=window.materials.map(m=>({...m,qtyInStock:window.nextStock??m.qtyInStock}));setRevision(x=>x+1)};return <CostEstimationPanel inquiry={inquiry} qty={30} initialBoms={structuredClone(window.boms)} serverCosting onApply={data=>window.applied.push(data)} onDraftChange={index=>window.dirty.push(index)}/>}
 createRoot(document.getElementById('root')).render(<App/>);
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty'},plugins:[{name:'offline-materials',setup(b){
 b.onResolve({filter:/^\.\.\/store\/materials$/},a=>a.importer.endsWith('CostEstimationPanel.tsx')?{path:a.path,namespace:'materials'}:undefined);
 b.onLoad({filter:/.*/,namespace:'materials'},()=>({resolveDir:process.cwd(),loader:'js',contents:"export {partCategoryMeta,computeUnitPrice,autofillBOMForType} from './src/app/store/materials.tsx';export function useMaterials(){return {rawMaterials:window.materials,templates:[],findBOMTemplate:()=>undefined}}"}));
 } }]})).outputFiles[0].text;
 css=await offlineBrowserCss()+'\n'+await readFile('src/app/real-sales-quotation.css','utf8');browser=await chromium.launch({headless:true});
});
after(()=>browser?.close());
async function fixture(t,boms){
 const context=await browser.newContext({viewport:{width:1200,height:1000},permissions:['clipboard-read','clipboard-write'],serviceWorkers:'block'});t.after(()=>context.close());const page=await context.newPage();page.setDefaultTimeout(6000);const errors=[];page.on('pageerror',e=>errors.push(e.message));t.after(()=>{if(errors.length)console.log('MATERIAL_FIXTURE_ERRORS',errors)});
 await page.route('**/*',route=>{if(route.request().url()!=='http://localhost/')throw Error('Unexpected network '+route.request().url());return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});});await page.goto('http://localhost/');await page.addStyleTag({content:css});await page.addScriptTag({content:bundle});await quantity(page).waitFor();if(boms)await page.evaluate(boms=>{window.boms=boms;window.refresh()},boms);return{page,errors};
}
const quantity=page=>page.getByRole('textbox',{name:/quantity per filter/}).first();
const apply=page=>page.getByRole('button',{name:/Apply to Quotation/});
async function paste(page,input,text){await input.focus();await input.press('ControlOrMeta+A');await page.evaluate(text=>navigator.clipboard.writeText(text),text);await input.press('ControlOrMeta+V');}

test('actual material input supports decimal typing/clipboard, rejects malformed values whole and keeps native editing usable',async t=>{
 const{page,errors}=await fixture(t);const input=quantity(page);await expect(input).toHaveAttribute('type','text');await expect(input).toHaveAttribute('inputmode','decimal');
 for(const value of ['0','1','10','0.008','0.125','2.5','10.75']){await paste(page,input,value);await expect(input).toHaveValue(value);}
 for(const value of ['-1','-0.008','+1','1e5','1E5','1.2.3','abc','10kg','1,000','1 0','1\n','2*3']){await input.fill('0.008');await paste(page,input,value);await expect(input).toHaveValue('0.008');await expect(page.getByRole('alert')).toContainText('non-negative');}
 await input.fill('');await input.pressSequentially('0.008');await expect(input).toHaveValue('0.008');await input.press('End');await input.pressSequentially('-eE+mm');await expect(input).toHaveValue('0.008');
 await input.fill('123.45');await input.press('Home');await input.press('ArrowRight');await input.press('ArrowRight');await input.pressSequentially('9');await expect(input).toHaveValue('1293.45');assert.equal(await input.evaluate(el=>el.selectionStart),3);await input.press('Backspace');await input.press('Delete');await expect(input).toHaveValue('12.45');
 await input.fill('.008');await input.press('Tab');await expect(input).toHaveValue('0.008');await input.fill('1.');await input.press('Tab');await expect(input).toHaveValue('1');assert.deepEqual(errors,[]);
});

test('all seven material categories share the restriction; zero and incomplete drafts do not create shortages or apply',async t=>{
 const{page,errors}=await fixture(t);const inputs=page.getByRole('textbox',{name:/quantity per filter/});await expect(inputs).toHaveCount(7);
 for(let i=0;i<7;i++){const input=inputs.nth(i);await input.fill('0.008');await paste(page,input,'-0.008');await expect(input).toHaveValue('0.008');await input.fill('0');}
 await expect(page.getByText(/Required:/)).toHaveCount(0);await expect(page.getByText(/Shortage:/)).toHaveCount(0);
 for(const text of ['','.']){await quantity(page).fill(text);await apply(page).click();assert.equal(await page.evaluate(()=>window.applied.length),0);await expect(page.getByText(/Required:/)).toHaveCount(0);await expect(quantity(page)).toHaveValue(text);}
 await quantity(page).fill('0.008');await apply(page).click();const applied=await page.evaluate(()=>window.applied.at(-1));assert.equal(applied.bom[0].qtyConsumed,0.008);assert.ok(applied.bom.every(line=>Number.isFinite(line.qtyConsumed)&&line.qtyConsumed>=0));assert.deepEqual(errors,[]);
});

test('PHP10500/roll at 0.008 per filter and ten filters yields PHP84 unit cost, 0.08 roll and PHP840 total',async t=>{
 const{page,errors}=await fixture(t);await quantity(page).fill('0.008');await expect(page.getByText(/Required: 0\.08 roll/)).toBeVisible();await apply(page).click();const value=await page.evaluate(()=>window.applied.at(-1));assert.equal(value.unitPrice,84);assert.equal(value.total,840);assert.equal(value.bom[0].qtyConsumed*10,0.08);assert.equal(value.costConfig.includeLabor,false);assert.equal(value.costConfig.applyMarkup,false);assert.equal(value.costConfig.applyVAT,false);assert.deepEqual(errors,[]);
});

test('quantity and incomplete text drafts survive product switches and inventory refresh while stock assessments refresh',async t=>{
 const{page,errors}=await fixture(t);await quantity(page).fill('0.008');await page.evaluate(()=>{window.nextStock=0.02;window.refresh()});await expect(quantity(page)).toHaveValue('0.008');await expect(page.getByText(/Required: 0\.08 roll/)).toBeVisible();await expect(page.getByText(/Insufficient/i).first()).toBeVisible();
 await page.getByRole('button',{name:/^#2 /}).click();await expect(quantity(page)).toHaveValue('0.125');await quantity(page).fill('0.25');await page.getByRole('button',{name:/^#1 /}).click();await expect(quantity(page)).toHaveValue('0.008');await quantity(page).fill('.');await page.evaluate(()=>window.refresh());await expect(quantity(page)).toHaveValue('.');await page.getByRole('button',{name:/^#2 /}).click();await expect(quantity(page)).toHaveValue('0.25');await page.getByRole('button',{name:/^#1 /}).click();await expect(quantity(page)).toHaveValue('.');await apply(page).click();assert.equal(await page.evaluate(()=>window.applied.length),0);assert.deepEqual(errors,[]);
});

test('invalid restored quantities remain visible and blocked; screenshots show spinner-free controls',async t=>{
 const{page,errors}=await fixture(t,{0:[{materialId:'1',partCategory:'filter_media',qtyConsumed:-0.008}]});await expect(quantity(page)).toHaveValue('-0.008');await apply(page).click();assert.equal(await page.evaluate(()=>window.applied.length),0);await expect(page.getByText(/Required:/)).toHaveCount(0);await quantity(page).fill('0.008');
 await mkdir('.ef-material-evidence',{recursive:true});for(const width of [1200,600]){await page.setViewportSize({width,height:1000});await page.screenshot({path:'.ef-material-evidence/'+width+'-quantity.png'});assert.equal(await quantity(page).evaluate(el=>getComputedStyle(el).fontSize),'13px');}
 assert.deepEqual(errors,[]);
});

test('duplicate material requirements aggregate and removing a line retains the following quantity draft',async t=>{
 const{page,errors}=await fixture(t,{0:[{materialId:'1',partCategory:'filter_media',qtyConsumed:0.008},{materialId:'1',partCategory:'filter_media',qtyConsumed:0.002}]});await expect(page.getByText(/Required: 0\.1 roll/)).toHaveCount(1);const inputs=page.getByRole('textbox',{name:/quantity per filter/});await inputs.nth(1).fill('0.003');await expect(page.getByText(/Required: 0\.11 roll/)).toHaveCount(1);await page.getByTitle('Remove this part').first().click();await expect(quantity(page)).toHaveValue('0.003');await apply(page).click();assert.equal(await page.evaluate(()=>window.applied.at(-1).bom[0].qtyConsumed),0.003);assert.deepEqual(errors,[]);
});
