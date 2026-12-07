// Offline browser contracts. All HTTP is intercepted; no live database access.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';

const uuid = '2cd40fa5-1cc9-4b45-9fd6-1e1dce041eb8';
const bundle = await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
  import React from 'react'; import {createRoot} from 'react-dom/client';
  import {enableRealRequests} from './src/app/api/client';
  import {WarehouseReference} from './src/app/components/WarehouseReference';
  import {WarehouseProductSketches} from './src/app/components/WarehouseProductSketches';
  import {RealWarehouseStockRequests} from './src/app/components/RealWarehouseStockRequests';
  import {MaterialsProvider,useMaterials} from './src/app/store/materials';
  function InventoryRefreshProbe(){window.refreshFixtureInventory=useMaterials().synchronizeInventory;return null;}
  import {OrdersProvider} from './src/app/store/orders';
  import {SessionProvider} from './src/app/store/session';
  import {StockRequestsProvider} from './src/app/store/stockRequests';
  import {NotificationsProvider} from './src/app/store/notifications';
  enableRealRequests(true);
  createRoot(document.getElementById('root')).render(window.location.pathname === '/stock'
    ? <SessionProvider role="warehouse" userId="7" name="Offline employee" mode="real"><MaterialsProvider mode="real" loadInventory={true}><OrdersProvider mode="real"><NotificationsProvider mode="real"><StockRequestsProvider mode="real"><InventoryRefreshProbe/><RealWarehouseStockRequests onClose={()=>{}}/></StockRequestsProvider></NotificationsProvider></OrdersProvider></MaterialsProvider></SessionProvider>
    : <><div style={{width:180}} data-testid="reference"><WarehouseReference value={'INQ-${uuid}'}/></div><WarehouseProductSketches deliveryId="9"/></>);
`},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"','import.meta.env.DEV':'false'}});

async function fixture(t, {stock=false, unavailable=false, currentStock=5}={}) {
  const browser=await chromium.launch({headless:true,...(existsSync(chromium.executablePath())?{}:{channel:'msedge'})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:500,height:900}});
  page.setDefaultTimeout(8000);
  const writes=[],unexpected=[],errors=[],requests=[];
  let status='pending',stockQuantity=currentStock,evidence=null;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const {pathname}=new URL(route.request().url());
    requests.push({
      method:route.request().method(),
      path:pathname,
      writesObserved:writes.length
    });
    const json=(data,code=200)=>route.fulfill({status:code,contentType:'application/json',body:JSON.stringify({success:code===200,data})});
    if(pathname==='/'||pathname==='/stock')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><style>.hidden{display:none}@media print{.print\\:hidden{display:none}.print\\:inline{display:inline}}</style>'});
    if(pathname==='/api/warehouse/shipments/9/sketches')return unavailable?json(null,503):json([
      {itemId:'2',productName:'Product Alpha',status:'available',fileId:'8',originalFilename:'alpha.png',mimeType:'image/png'},
      {itemId:'3',productName:'Product Beta',status:'available',fileId:'10',originalFilename:'beta.pdf',mimeType:'application/pdf'},
      {itemId:'4',productName:'Product Gamma',status:'available',fileId:'11',originalFilename:'gamma.jpeg',mimeType:'image/jpeg'},
      {itemId:'5',productName:'Product Delta',status:'none',fileId:null,originalFilename:null,mimeType:null},
      {itemId:'6',productName:'Product Epsilon',status:'unavailable',fileId:null,originalFilename:null,mimeType:null}
    ]);
    if(/^\/api\/warehouse\/shipments\/9\/items\/\d+\/sketches\/\d+$/.test(pathname))
      return route.fulfill({contentType:'application/octet-stream',body:'Synthetic original drawing'});
    if(pathname==='/api/stock-requests'&&route.request().method()==='GET')return json([{id:'1',reference:'SR-1',orderId:'2',orderReference:'INQ-'+uuid,clientReference:null,clientName:'Actual client field',requestedBy:'Sales employee',createdAt:'2026-11-28T01:00:00Z',status,lines:[{id:'3',materialId:'4',materialName:'Observed material',unit:'kg',requiredQuantity:'5.0000',stockAtRequest:null,shortageAtRequest:null,liveStockQuantity:stockQuantity}]}]);
    if(pathname==='/api/stock-requests/1'&&route.request().method()==='PATCH'){
      const body=route.request().postDataJSON();writes.push(body);
      if(body.replenishment){const cmd=body.replenishment,old=stockQuantity;stockQuantity+=Number(cmd.items[0].addedQuantity);status=stockQuantity>=5?'updated':'responded';evidence={state:'committed',requestId:'1',operationId:cmd.operationId,inventoryChanges:[{materialId:'4',before:String(old),after:String(stockQuantity),added:cmd.items[0].addedQuantity,operationKey:'sr:'+cmd.operationId+':4'}]};}else status=body.status;
      return json({id:'1',status});
    }
    if(pathname.startsWith('/api/stock-requests/1/replenishment/'))return json(evidence);
    if(pathname==='/api/inventory')return json({materials:[],finishedGoods:[]});
    if(pathname==='/api/phase2/notifications'&&route.request().method()==='GET')return json([]);
    unexpected.push(pathname);return route.abort();
  });
  await page.goto('https://warehouse.test'+(stock?'/stock':'/'));
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  return {page,writes,unexpected,errors,requests,
    setStock:value=>{stockQuantity=value;},
    snapshot:()=>({status,stockQuantity})
  };
}

test('legacy display retains full accessible/printed reference and exact per-product drawing links',async t=>{
  const h=await fixture(t);
  const ref=h.page.getByTitle('INQ-'+uuid,{exact:true});
  assert.equal(await ref.getAttribute('aria-label'),'INQ-'+uuid);
  assert.equal(await ref.innerText(),'INQ-2cd40fa5…1eb8');
  await h.page.emulateMedia({media:'print'});
  assert.equal(await ref.innerText(),'INQ-'+uuid);
  await h.page.emulateMedia({media:'screen'});
  const buttons=h.page.getByRole('button',{name:'View Drawing',exact:true});
  await buttons.nth(2).waitFor();
  assert.equal(h.requests.filter(r=>r.path.includes('/items/')).length,0);
  const files=[
    ['alpha.png','/api/warehouse/shipments/9/items/2/sketches/8'],
    ['beta.pdf','/api/warehouse/shipments/9/items/3/sketches/10'],
    ['gamma.jpeg','/api/warehouse/shipments/9/items/4/sketches/11'],
  ];
  for(const [index,[filename,path]] of files.entries()){
    await buttons.nth(index).click();
    const viewer=h.page.getByRole('dialog',{name:'Product Drawing',exact:true});
    const original=viewer.getByRole('link',{name:'Download',exact:true});
    await original.waitFor();
    assert.equal(await original.getAttribute('download'),filename);
    assert.equal(h.requests.filter(r=>r.path===path&&r.method==='GET').length,1);
    await viewer.getByRole('button',{name:'Close preview'}).click();
  }
  assert.equal(await h.page.getByText('No sketch on file for this product.').count(),1);
  assert.equal(await h.page.getByText('The linked drawing is currently unavailable.').count(),1);
  assert.deepEqual(h.writes,[]);assert.deepEqual(h.unexpected,[]);assert.deepEqual(h.errors,[]);
});

test('unavailable sketch storage/list response exposes a retry, never a drawing URL',async t=>{
  const h=await fixture(t,{unavailable:true});
  await h.page.getByRole('button',{name:'Retry',exact:true}).waitFor();
  assert.equal(await h.page.getByRole('button',{name:'View Drawing'}).count(),0);
  assert.deepEqual(h.writes,[]);assert.deepEqual(h.unexpected,[]);
});

test('request response leaves inventory unchanged; unknown snapshots stay unrecorded',async t=>{
  const h=await fixture(t,{stock:true});
  const search=h.page.getByRole('textbox',{name:'Search Stock Requests'});
  await search.fill('unrelated full reference');
  assert.equal(await h.page.getByRole('button',{name:'SEND UPDATED STOCK LEVELS',exact:true}).count(),0);
  await search.fill('INQ-'+uuid);
  await h.page.getByRole('button',{name:'VIEW REQUEST',exact:true}).click();
  assert.equal(await h.page.getByText('Actual client field',{exact:false}).count()>0,true);
  assert.ok(await h.page.getByText('Not recorded',{exact:true}).count()>=1);
  assert.equal(await h.page.getByText('5 kg',{exact:true}).count()>0,true);
  const [response]=await Promise.all([
    h.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stock-requests/1'&&r.request().method()==='PATCH'),
    h.page.getByRole('button',{name:'CONFIRM RESOLUTION',exact:true}).click()
  ]);
  assert.equal(response.status(),200);
  assert.deepEqual(h.writes,[{status:'responded',lines:[]}]);
  assert.deepEqual(h.snapshot(),{status:'responded',stockQuantity:5});
  assert.deepEqual(h.unexpected,[]);assert.deepEqual(h.errors,[]);
});

test('inventory update requires an entered reason, physical receipt confirmation and expected-current-stock identity',async t=>{
  const h=await fixture(t,{stock:true,currentStock:2});
  await h.page.getByRole('button',{name:'VIEW REQUEST',exact:true}).click();
  await h.page.getByRole('button',{name:'REPLENISH STOCK',exact:true}).click();
  await h.page.getByPlaceholder('0',{exact:true}).fill('2.25');
  const submit=h.page.getByRole('button',{name:'UPDATE STOCK & SEND RESPONSE',exact:true});
  assert.equal(await submit.isDisabled(),true);assert.deepEqual(h.writes,[]);
  await h.page.getByPlaceholder('Describe the stock received...').fill('Physical delivery received for offline test');
  assert.equal(await submit.isDisabled(),true);
  assert.deepEqual(h.writes,[]);
  await h.page.getByRole('checkbox').check();
  assert.equal(await submit.isEnabled(),true);
  const [patchResponse,verificationResponse,requestRead,inventoryRead]=await Promise.all([
    h.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stock-requests/1'&&r.request().method()==='PATCH'),
    h.page.waitForResponse(r=>new URL(r.url()).pathname.startsWith('/api/stock-requests/1/replenishment/')&&r.request().method()==='GET'),
    h.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/stock-requests'&&r.request().method()==='GET'&&h.writes.length===1),
    h.page.waitForResponse(r=>new URL(r.url()).pathname==='/api/inventory'&&r.request().method()==='GET'&&h.writes.length===1),
    submit.click()
  ]).catch(async error=>{
    console.log('WAREHOUSE REQUEST TRACE:',JSON.stringify(h.requests));
    console.log('WAREHOUSE WRITE COUNT:',h.writes.length);
    console.log('WAREHOUSE FIXTURE STATE:',JSON.stringify(h.snapshot()));
    console.log('WAREHOUSE UNEXPECTED:',JSON.stringify(h.unexpected));
    console.log('WAREHOUSE PAGE ERRORS:',JSON.stringify(h.errors));
    console.log('WAREHOUSE UI:',(await h.page.locator('body').innerText()).slice(0,6000));
    throw error;
  });
  assert.equal(patchResponse.status(),200);
  assert.equal(verificationResponse.status(),200);
  const verified=(await verificationResponse.json()).data;
  assert.equal(verified.state,'committed');
  assert.equal(verified.requestId,'1');
  assert.equal(verified.operationId,h.writes[0].replenishment.operationId);
  assert.deepEqual(h.snapshot(),{status:'responded',stockQuantity:4.25});
  assert.equal(requestRead.status(),200);
  assert.equal(inventoryRead.status(),200);

  const patchIndex=h.requests.findIndex(r=>
    r.method==='PATCH'&&r.path==='/api/stock-requests/1'
  );
  const verifyIndex=h.requests.findIndex(r=>
    r.method==='GET'&&r.path.startsWith('/api/stock-requests/1/replenishment/')
  );
  const inventoryIndex=h.requests.findIndex((r,i)=>
    i>verifyIndex&&r.method==='GET'&&r.path==='/api/inventory'
  );
  const refreshedRequestIndex=h.requests.findIndex((r,i)=>
    i>verifyIndex&&r.method==='GET'&&r.path==='/api/stock-requests'
  );

  assert.ok(patchIndex>=0,'Explicit replenishment PATCH required');
  assert.ok(verifyIndex>patchIndex,'Committed evidence must follow submission');
  assert.ok(inventoryIndex>verifyIndex,'Inventory must reconcile after verification');
  assert.ok(refreshedRequestIndex>verifyIndex,'Stock Request must reconcile after verification');
  console.log('WAREHOUSE REQUEST TRACE:',JSON.stringify(h.requests));
  const reconciled=(await requestRead.json()).data;
  const request=reconciled.find(row=>row.id==='1');
  assert.ok(request,'The adjusted request must remain available');
  assert.equal(request.status,'responded');
  assert.equal(Number(request.lines[0].liveStockQuantity),4.25);
  assert.ok(Number(request.lines[0].liveStockQuantity)<Number(request.lines[0].requiredQuantity));
  // The preview status belongs to the editing form.
  // Successful reconciliation should leave that form.
  try {
    await h.page.getByRole('region',{name:'Stock replenishment',exact:true}).waitFor({state:'hidden'});
    await h.page.getByText('Stock updated and response sent.',{exact:true}).waitFor();
  } catch(error) {
    throw new Error('Replenishment did not leave editing state. UI: '+(await h.page.locator('body').innerText()).slice(0,6000),{cause:error});
  }
  assert.equal(h.writes.length,1);const {replenishment:cmd}=h.writes[0];assert.equal(cmd.confirmed,true);assert.match(cmd.operationId,/^[a-f0-9-]{36}$/);assert.equal(cmd.reason,'Physical delivery received for offline test');assert.deepEqual(cmd.items,[{materialId:'4',expectedQuantity:'2',addedQuantity:'2.25'}]);
  assert.deepEqual(h.unexpected,[]);assert.deepEqual(h.errors,[]);
});


// Reconciled authoritative observation coverage.
// Merely viewing a request must never write inventory.

test('Unverified inventory cannot confirm resolution or fabricate a quantity',async t=>{
  const h=await fixture(t,{stock:true,currentStock:null});

  await h.page.getByRole('button',{
    name:'VIEW REQUEST',exact:true
  }).click();

  const row=h.page.locator('tr').filter({
    hasText:'Observed material'
  });

  await row.waitFor();

  assert.equal(await row.count(),1);
  assert.ok((await row.innerText()).includes('Not verified'));

  assert.equal(await h.page.getByRole('button',{
    name:'CONFIRM RESOLUTION',exact:true
  }).count(),0);

  assert.equal(await h.page.getByRole('button',{
    name:'REPLENISH STOCK',exact:true
  }).count(),0);

  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});

test('Verified zero remains distinct from unknown and cannot resolve a shortage',async t=>{
  const h=await fixture(t,{stock:true,currentStock:0});

  await h.page.getByRole('button',{
    name:'VIEW REQUEST',exact:true
  }).click();

  const row=h.page.locator('tr').filter({
    hasText:'Observed material'
  });

  await row.waitFor();

  assert.ok((await row.innerText()).includes('0 kg'));

  assert.equal(await h.page.getByRole('button',{
    name:'CONFIRM RESOLUTION',exact:true
  }).count(),0);

  assert.equal(await h.page.getByRole('spinbutton').count(),0);

  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});

test('Insufficient verified stock cannot be falsely resolved or directly overwritten',async t=>{
  const h=await fixture(t,{stock:true,currentStock:2.25});

  await h.page.getByRole('button',{
    name:'VIEW REQUEST',exact:true
  }).click();

  const row=h.page.locator('tr').filter({
    hasText:'Observed material'
  });

  await row.waitFor();

  assert.ok((await row.innerText()).includes('2.25 kg'));

  assert.equal(await h.page.getByRole('button',{
    name:'CONFIRM RESOLUTION',exact:true
  }).count(),0);

  assert.equal(await h.page.getByRole('spinbutton').count(),0);

  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});

test('Warehouse request search retains the complete inquiry reference',async t=>{
  const h=await fixture(t,{stock:true});

  const search=h.page.getByRole('textbox',{
    name:'Search Stock Requests'
  });

  const view=h.page.getByRole('button',{
    name:'VIEW REQUEST',exact:true
  });

  await view.waitFor();

  await search.fill('unrelated full reference');
  await view.waitFor({state:'hidden'});

  await search.fill('INQ-'+uuid);
  await view.waitFor();

  assert.deepEqual(h.writes,[]);
  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});

test('external inventory refresh reacquires authoritative request observations without writing inventory',async t=>{
 const h=await fixture(t,{stock:true,currentStock:2});await h.page.getByRole('button',{name:'VIEW REQUEST',exact:true}).click();const row=h.page.locator('tr').filter({hasText:'Observed material'});await row.waitFor();await h.page.waitForTimeout(50);const before=h.requests.filter(r=>r.path==='/api/stock-requests'&&r.method==='GET').length;h.setStock(7.5);await h.page.evaluate(()=>window.refreshFixtureInventory());await h.page.waitForFunction(()=>[...document.querySelectorAll('tr')].some(r=>r.textContent.includes('Observed material')&&r.textContent.includes('7.5')));assert.equal(h.requests.filter(r=>r.path==='/api/stock-requests'&&r.method==='GET').length,before+1);assert.deepEqual(h.writes,[]);assert.deepEqual(h.unexpected,[]);assert.deepEqual(h.errors,[]);
});

test('external inventory refresh defers protected replenishment observations and retains the entered draft',async t=>{
 const h=await fixture(t,{stock:true,currentStock:2});await h.page.getByRole('button',{name:'VIEW REQUEST',exact:true}).click();await h.page.getByRole('button',{name:'REPLENISH STOCK',exact:true}).click();await h.page.getByPlaceholder('0',{exact:true}).fill('2.25');await h.page.getByPlaceholder('Describe the stock received...').fill('Keep physical receipt draft');await h.page.waitForTimeout(40);const before=h.requests.filter(r=>r.path==='/api/stock-requests'&&r.method==='GET').length;h.setStock(7.5);await h.page.evaluate(()=>window.refreshFixtureInventory());await h.page.waitForTimeout(100);assert.equal(await h.page.getByPlaceholder('0',{exact:true}).inputValue(),'2.25');assert.equal(await h.page.getByPlaceholder('Describe the stock received...').inputValue(),'Keep physical receipt draft');assert.equal(h.requests.filter(r=>r.path==='/api/stock-requests'&&r.method==='GET').length,before);assert.deepEqual(h.writes,[]);assert.deepEqual(h.errors,[]);
});
