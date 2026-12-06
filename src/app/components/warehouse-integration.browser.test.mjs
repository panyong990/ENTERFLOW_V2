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
  import {MaterialsProvider} from './src/app/store/materials';
  import {OrdersProvider} from './src/app/store/orders';
  import {SessionProvider} from './src/app/store/session';
  import {StockRequestsProvider} from './src/app/store/stockRequests';
  import {NotificationsProvider} from './src/app/store/notifications';
  enableRealRequests(true);
  createRoot(document.getElementById('root')).render(window.location.pathname === '/stock'
    ? <SessionProvider role="warehouse" name="Offline employee" mode="real"><MaterialsProvider mode="real" loadInventory={false}><OrdersProvider mode="real"><NotificationsProvider mode="real"><StockRequestsProvider mode="real"><RealWarehouseStockRequests onClose={()=>{}}/></StockRequestsProvider></NotificationsProvider></OrdersProvider></MaterialsProvider></SessionProvider>
    : <><div style={{width:180}} data-testid="reference"><WarehouseReference value={'INQ-${uuid}'}/></div><WarehouseProductSketches deliveryId="9"/></>);
`},bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',define:{'process.env.NODE_ENV':'"test"','import.meta.env.DEV':'false'}});

async function fixture(t, {stock=false, unavailable=false, stockQuantity=null}={}) {
  const browser=await chromium.launch({headless:true,...(existsSync(chromium.executablePath())?{}:{channel:'msedge'})});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:500,height:900}});
  page.setDefaultTimeout(8000);
  const writes=[],unexpected=[],errors=[];
  let status='pending';
  let liveStockQuantity=stockQuantity;
  let latestResponse=null;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const {pathname}=new URL(route.request().url());
    const json=(data,code=200)=>route.fulfill({status:code,contentType:'application/json',body:JSON.stringify({success:code===200,data})});
    if(pathname==='/'||pathname==='/stock')return route.fulfill({contentType:'text/html',body:'<div id="root"></div><style>.hidden{display:none}@media print{.print\\:hidden{display:none}.print\\:inline{display:inline}}</style>'});
    if(pathname==='/api/warehouse/shipments/9/sketches')return unavailable?json(null,503):json([
      {itemId:'2',productName:'Product Alpha',status:'available',fileId:'8',originalFilename:'alpha.png',mimeType:'image/png'},
      {itemId:'3',productName:'Product Beta',status:'available',fileId:'10',originalFilename:'beta.pdf',mimeType:'application/pdf'},
      {itemId:'4',productName:'Product Gamma',status:'available',fileId:'11',originalFilename:'gamma.jpeg',mimeType:'image/jpeg'},
      {itemId:'5',productName:'Product Delta',status:'none',fileId:null,originalFilename:null,mimeType:null},
      {itemId:'6',productName:'Product Epsilon',status:'unavailable',fileId:null,originalFilename:null,mimeType:null}
    ]);
    if(pathname==='/api/stock-requests'&&route.request().method()==='GET')return json([{id:'1',reference:'SR-1',orderId:'2',orderReference:'INQ-'+uuid,clientReference:null,clientName:'Actual client field',requestedBy:'Sales employee',createdAt:'2026-11-28T01:00:00Z',status,lines:[{id:'3',materialId:'4',materialName:'Observed material',unit:'kg',requiredQuantity:'5.0000',stockAtRequest:null,shortageAtRequest:null,
        liveStockQuantity,
        liveQuantityStatus:liveStockQuantity===null?'unknown':'verified',
        latestResponse}]}]);
    if(pathname==='/api/stock-requests/1'&&route.request().method()==='PATCH'){
      const body=route.request().postDataJSON();
      writes.push(body);

      assert.deepEqual(body,{status:'responded',lines:[]});

      const shortage=liveStockQuantity===null
        ?null
        :Math.max(0,5-Number(liveStockQuantity)).toFixed(4);

      latestResponse={
        currentQuantity:liveStockQuantity,
        shortageQuantity:shortage,
        respondedAt:'2026-12-06T08:00:00Z'
      };

      status=shortage!==null && Number(shortage)===0
        ?'updated':'update_requested';

      return json({
        id:'1',
        status,
        observations:[{
          lineId:'3',
          materialId:'4',
          currentQuantity:liveStockQuantity,
          shortageQuantity:shortage,
          quantityStatus:liveStockQuantity===null
            ?'unknown':'verified'
        }]
      });
    }
    unexpected.push(pathname);return route.abort();
  });
  await page.goto('http://warehouse.test'+(stock?'/stock':'/'));
  await page.addScriptTag({content:bundle.outputFiles[0].text});
  return {
    page,writes,unexpected,errors,
    setLiveStock(value){liveStockQuantity=value;}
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
  const links=h.page.getByRole('link',{name:'View Drawing',exact:true});
  await links.nth(2).waitFor();
  assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.getAttribute('href'))),[
    '/api/warehouse/shipments/9/items/2/sketches/8','/api/warehouse/shipments/9/items/3/sketches/10','/api/warehouse/shipments/9/items/4/sketches/11'
  ]);
  assert.equal(await h.page.getByText('No sketch on file for this product.').count(),1);
  assert.equal(await h.page.getByText('The linked drawing is currently unavailable.').count(),1);
  assert.deepEqual(h.writes,[]);assert.deepEqual(h.unexpected,[]);assert.deepEqual(h.errors,[]);
});

test('unavailable sketch storage/list response exposes a retry, never a drawing URL',async t=>{
  const h=await fixture(t,{unavailable:true});
  await h.page.getByRole('button',{name:'Retry',exact:true}).waitFor();
  assert.equal(await h.page.getByRole('link',{name:'View Drawing'}).count(),0);
  assert.deepEqual(h.writes,[]);assert.deepEqual(h.unexpected,[]);
});

test('unknown inventory stays unverified; refreshed verified zero is sent without inventory writes',async t=>{
  const h=await fixture(t,{stock:true});

  const search=h.page.getByRole('textbox',{
    name:'Search Stock Requests'
  });

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).waitFor();

  await search.fill('unrelated full reference');

  assert.equal(await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).count(),0);

  await search.fill('INQ-'+uuid);

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).click();

  const row=h.page.locator('tr').filter({
    hasText:'Observed material'
  });

  await row.getByText('UNVERIFIED',{exact:true}).waitFor();

  assert.deepEqual(await row.locator('td').allTextContents(),[
    'Observed material','5 kg','Not verified','UNVERIFIED','Not verified'
  ]);

  assert.equal(await h.page.getByText('Actual client field',{
    exact:false
  }).count()>0,true);

  assert.equal(await h.page.getByRole('spinbutton').count(),0);
  assert.deepEqual(h.writes,[]);

  // Simulate a new verified observation from Inventory.
  h.setLiveStock('0.0000');

  await h.page.getByRole('button',{
    name:'REFRESH STOCK',exact:true
  }).click();

  await row.getByText('SHORTAGE',{exact:true}).waitFor();

  assert.deepEqual(await row.locator('td').allTextContents(),[
    'Observed material','5 kg','0 kg','SHORTAGE','5 kg'
  ]);

  assert.deepEqual(h.writes,[]);

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).click();

  await h.page.getByText('STOCK UPDATE REQUESTED',{exact:true}).waitFor();

  assert.deepEqual(h.writes,[{
    status:'responded',
    lines:[]
  }]);

  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});

test('Inventory remains authoritative; refresh reads replenishment without direct stock edits',async t=>{
  const h=await fixture(t,{
    stock:true,
    stockQuantity:'2.2500'
  });

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).click();

  const row=h.page.locator('tr').filter({
    hasText:'Observed material'
  });

  await row.getByText('SHORTAGE',{exact:true}).waitFor();

  assert.deepEqual(await row.locator('td').allTextContents(),[
    'Observed material','5 kg','2.25 kg','SHORTAGE','2.75 kg'
  ]);

  assert.equal(await h.page.getByText(
    'Current stock is retrieved from Inventory. Replenish materials through Inventory before sending revised stock levels.',
    {exact:true}
  ).isVisible(),true);

  assert.equal(await h.page.getByRole('spinbutton').count(),0);

  assert.equal(await h.page.getByRole('button',{
    name:'Record received stock',exact:true
  }).count(),0);

  assert.deepEqual(h.writes,[]);

  // Simulate externally replenished Inventory, not a modal write.
  h.setLiveStock('6.2500');

  await h.page.getByRole('button',{
    name:'REFRESH STOCK',exact:true
  }).click();

  await row.getByText('SUFFICIENT',{exact:true}).waitFor();

  assert.deepEqual(await row.locator('td').allTextContents(),[
    'Observed material','5 kg','6.25 kg','SUFFICIENT','-'
  ]);

  assert.deepEqual(h.writes,[]);

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).click();

  await h.page.getByText('UPDATED',{exact:true}).waitFor();

  assert.deepEqual(h.writes,[{
    status:'responded',
    lines:[]
  }]);

  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});


test('Unverified inventory response preserves unknown quantities and requests a stock update',async t=>{
  const h=await fixture(t,{stock:true});

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).click();

  const row=h.page.locator('tr').filter({
    hasText:'Observed material'
  });

  await row.getByText('UNVERIFIED',{exact:true}).waitFor();

  await h.page.getByRole('button',{
    name:'SEND UPDATED STOCK LEVELS',exact:true
  }).click();

  await h.page.getByText('STOCK UPDATE REQUESTED',{
    exact:true
  }).waitFor();

  assert.deepEqual(await row.locator('td').allTextContents(),[
    'Observed material','5 kg','Not verified','UNVERIFIED','Not verified'
  ]);

  assert.deepEqual(h.writes,[{
    status:'responded',
    lines:[]
  }]);

  assert.deepEqual(h.unexpected,[]);
  assert.deepEqual(h.errors,[]);
});
