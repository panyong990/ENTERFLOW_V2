import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdir} from 'node:fs/promises';
import {chromium,expect} from '@playwright/test';
import {offlineBrowserCss} from '../../../../backend/test/support/offline-browser-css.mjs';
let browser,bundle,css;
before(async()=>{
 bundle=(await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{PurchaseOrderSection}from'./src/app/components/sales/SalesDocumentSections';
 import{enableRealRequests}from'./src/app/api/client';enableRealRequests(true);
 const file=(id,po,name)=>({id,purchaseOrderId:po,originalFilename:name,mimeType:'image/png',sizeBytes:68,state:'available',uploadedAt:'2026-12-08T02:15:00Z'});
 const current={id:'16',reference:'PO-016',businessReference:'PO-015',status:'received',submittedAt:'2026-12-08T02:00:00Z',files:[file('702','16','current.png')],submissions:[{id:'15',reference:'PO-015',status:'rejected',submittedAt:'2026-12-01T02:00:00Z',decisionReason:'Earlier rejection',files:[file('701','15','historical.png')]}]};
 const root=createRoot(document.getElementById('root'));window.mount=(extra=false,inlinePreview=false)=>{root.render(<PurchaseOrderSection key={extra+':'+inlinePreview} purchaseOrder={{...current,files:extra?[...current.files,file('703','16','additional.png')]:current.files}} compact readOnly inlinePreview={inlinePreview} loading={false} error="" retry={()=>{}} client={{clientName:'Synthetic Client',contactPerson:'Synthetic'}} processPurchaseOrder={()=>{throw Error('Mutation forbidden')}} actionLoading={false} actionError=""/>)};
 `},bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',define:{'import.meta.env.DEV':'false'},loader:{'.css':'empty','.png':'dataurl','.svg':'dataurl'},plugins:[{name:'offline-worker',setup(b){b.onResolve({filter:/\?url$/},a=>({path:a.path,namespace:'url'}));b.onLoad({filter:/.*/,namespace:'url'},()=>({contents:"export default '/unused-worker.mjs'",loader:'js'}));}}]})).outputFiles[0].text;
 css=await offlineBrowserCss();browser=await chromium.launch({headless:true});
});
after(()=>browser?.close());
async function fixture(t,extra=false,inline=false){
 const page=await browser.newPage({viewport:{width:1000,height:1000},serviceWorkers:'block'});t.after(()=>page.close());page.setDefaultTimeout(6000);const calls=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>{const req=route.request(),u=new URL(req.url());assert.equal(req.method(),'GET');if(u.origin!=='http://localhost')return route.abort();if(u.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});if(u.pathname.startsWith('/api/documents/sales/purchase-order-files/')){calls.push(u.pathname+u.search);return route.fulfill({contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6A1sAAAAASUVORK5CYII=','base64')});}throw Error('Unexpected fixture request '+req.url());});
 await page.goto('http://localhost');await page.addStyleTag({content:css});await page.addScriptTag({content:bundle});await page.evaluate(([extra,inline])=>window.mount(extra,inline),[extra,inline]);const summary=page.locator('summary').filter({hasText:'Purchase Order & Submission History'});if(!await summary.locator('..').evaluate(node=>node.open))await summary.click();return{page,calls,errors};
}

test('current PO has one top viewer and metadata without a redundant link; history opens its own associated attachment',async t=>{
 const{page,calls,errors}=await fixture(t);await expect(page.getByRole('button',{name:'View PO',exact:true})).toHaveCount(1);await expect(page.getByRole('button',{name:'View upload',exact:true})).toHaveCount(0);
 const card=page.getByText('current.png',{exact:true}).first().locator('..');await expect(card).toContainText('image/png');await expect(card).toContainText('68 bytes');await expect(card).toContainText('Dec 8, 2026, 10:15 AM');await expect(card.locator('button,a')).toHaveCount(0);
 await mkdir('.po-detail-view-evidence',{recursive:true});await page.screenshot({path:'.po-detail-view-evidence/summary.png'});
 await page.getByRole('button',{name:'View PO',exact:true}).click();await expect.poll(()=>calls.includes('/api/documents/sales/purchase-order-files/702?purchaseOrderId=16')).toBe(true);await expect(page.getByRole('region',{name:'Document pages'}).locator('img')).toBeVisible();await page.getByRole('button',{name:/Close/}).last().click();
 await page.locator('summary').filter({hasText:'Submission 1'}).click();await page.getByRole('button',{name:/View.*historical.png/}).click();await expect.poll(()=>calls.includes('/api/documents/sales/purchase-order-files/701?purchaseOrderId=15')).toBe(true);await expect(page.getByRole('region',{name:'Document pages'}).locator('img')).toBeVisible();assert.deepEqual(errors,[]);
});

test('an additional attachment keeps its independent access because the top viewer opens only the primary file',async t=>{
 const{page,calls,errors}=await fixture(t,true);await expect(page.getByRole('button',{name:'View upload',exact:true})).toHaveCount(1);const extra=page.getByText('additional.png',{exact:true}).first().locator('..');await extra.getByRole('button',{name:'View upload',exact:true}).click();await expect.poll(()=>calls.includes('/api/documents/sales/purchase-order-files/703?purchaseOrderId=16')).toBe(true);assert.deepEqual(errors,[]);
});

test('inline PO review retains its sole metadata-card viewer',async t=>{
 const{page,calls,errors}=await fixture(t,false,true);await expect(page.getByRole('button',{name:'View PO',exact:true})).toHaveCount(1);await page.getByRole('button',{name:'View PO',exact:true}).click();await expect.poll(()=>calls.includes('/api/documents/sales/purchase-order-files/702?purchaseOrderId=16')).toBe(true);assert.deepEqual(errors,[]);
});
