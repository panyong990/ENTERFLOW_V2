
// Synthetic offline acceptance of actual mounted resource hooks.
import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {chromium} from 'playwright';
import {installAccountingClock} from './accounting/revalidationClock.mjs';

let browser,bundle;

before(async()=>{
  bundle=(await build({
    stdin:{
      resolveDir:process.cwd(),
      loader:'tsx',
      contents:`
        import React from 'react';
        import {createRoot} from 'react-dom/client';
        import {SessionProvider} from './src/app/store/session';
        import {enableRealRequests} from './src/app/api/client';
        import {useRealLogisticsShipments} from './src/app/components/RealLogisticsShipments';
        import {useSalesReadResource} from './src/app/components/sales/useSalesReadResource';

        enableRealRequests(true);

        function LogisticsProbe({id}){
          const result=useRealLogisticsShipments(true,id);
          window.resourceProbe=result;
          return <div>{result.detail?.companyName??''}</div>;
        }

        function SalesProbe({id}){
          const result=useSalesReadResource(
            JSON.stringify(['sales-client-history',id]),
            id!==null,
            async signal=>{
              const r=await fetch('/synthetic/sales-history/'+id,{signal});
              if(!r.ok)throw new Error('Synthetic history failure');
              return r.json();
            }
          );
          window.resourceProbe=result;
          return <div>{result.data?.label??''}</div>;
        }

        const root=createRoot(document.getElementById('root'));

        window.mountProbe=(kind,id,identity='7')=>{
          const Component=kind==='logistics'?LogisticsProbe:SalesProbe;
          root.render(
            <SessionProvider key={kind+identity}
              mode="real" role={kind} userId={identity} name="Synthetic">
              <Component id={id}/>
            </SessionProvider>
          );
        };

        window.closeProbe=()=>root.unmount();
      `
    },
    bundle:true,
    write:false,
    platform:'browser',
    format:'iife',
    jsx:'automatic',
    define:{'import.meta.env.DEV':'false'}
  })).outputFiles[0].text;

  browser=await chromium.launch({headless:true});
});

after(async()=>browser?.close());

async function fixture(t,kind){
  const page=await browser.newPage();
  t.after(()=>page.close());
  page.setDefaultTimeout(6000);

  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));

  await installAccountingClock(page);

  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.hostname==='b3-selected.test'&&url.pathname==='/'&&route.request().method()==='GET'){
      return route.fulfill({
        contentType:'text/html',
        body:'<div id="root"></div>'
      });
    }
    return route.abort();
  });

  await page.goto('http://b3-selected.test');

  await page.evaluate(()=>{
    window.calls=[];
    window.pending=[];
    window.label='Initial';
    window.holdId=null;
    window.fail=false;

    const shipment=id=>({
      id,
      jobOrderId:'100',
      orderId:'200',
      orderReference:'ORDER-200',
      jobOrderReference:'JO-100',
      companyName:window.label+' '+id,
      deliveryMethodLabel:'Company Vehicle',
      status:'pending',
      trackingReference:null,
      trackingLink:null,
      waybillReference:'WB-100',
      waybillPrintedAt:null,
      deliveryReceiptReference:null,
      deliveryReceiptGeneratedAt:null,
      deliveryReceiptSentToLogisticsAt:null,
      dispatchedAt:null,
      deliveredAt:null,
      estimatedDeliveryDate:null,
      expectedPickupDate:null,
      updatedAt:null
    });

    window.fetch=async(url,options={})=>{
      const p=new URL(url,location.origin).pathname;
      const method=options.method??'GET';

      window.calls.push({path:p,method});

      if(method!=='GET'){
        throw new Error('Unexpected synthetic mutation');
      }

      if(p==='/api/logistics/shipments'){
        return Response.json({
          success:true,data:[shipment('1'),shipment('2')]
        });
      }

      const logistic=p.startsWith('/api/logistics/shipments/');
      const sales=p.startsWith('/synthetic/sales-history/');

      if(!logistic&&!sales){
        throw new Error('Unexpected synthetic resource: '+p);
      }

      const id=p.split('/').at(-1);
      const data=logistic
        ? {success:true,data:shipment(id)}
        : {id,label:window.label+' '+id};

      const failing=window.fail;

      if(window.holdId===id){
        await new Promise(resolve=>window.pending.push(resolve));
      }

      return Response.json(
        failing?{success:false,message:'Synthetic unavailable'}:data,
        {status:failing?503:200}
      );
    };
  });

  await page.addScriptTag({content:bundle});
  await page.evaluate(kind=>window.mountProbe(kind,'1'),kind);

  return {page,errors};
}

for(const kind of ['logistics','sales']){
  test(kind+' selected resource: visible maintenance, failure retention, scope replacement and cleanup',async t=>{
    const {page,errors}=await fixture(t,kind);

    const label=()=>kind==='logistics'
      ? window.resourceProbe?.detail?.companyName
      : window.resourceProbe?.data?.label;

    const readLabel=()=>page.evaluate(label);

    const advance=()=>page.evaluate(()=>{
      window.accountingAdvance(61_000);
      window.accountingTick();
    });

    const count=()=>page.evaluate(kind=>
      window.calls.filter(c=>kind==='logistics'
        ? c.path.startsWith('/api/logistics/shipments/')
        : c.path.startsWith('/synthetic/sales-history/')
      ).length,kind
    );

    await page.getByText('Initial 1',{exact:true}).waitFor();

    const initial=await count();

    await page.evaluate(()=>{
      for(let i=0;i<5;i++){
        window.dispatchEvent(new Event('focus'));
      }
    });

    await page.waitForTimeout(80);
    assert.equal(await count(),initial);

    await page.evaluate(()=>{
      window.label='Updated';
      window.accountingHidden=true;
    });

    await advance();
    await page.waitForTimeout(100);
    assert.equal(await count(),initial);

    await page.evaluate(()=>{
      window.accountingHidden=false;
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });

    await page.getByText('Updated 1',{exact:true}).waitFor();
    assert.equal(await count(),initial+1);

    await page.evaluate(()=>window.fail=true);
    await advance();

    await page.waitForFunction(kind=>Boolean(
      kind==='logistics'
        ? window.resourceProbe?.detailError
        : window.resourceProbe?.error
    ),kind);

    assert.equal(
      await page.getByText('Updated 1',{exact:true}).count(),1
    );

    await page.evaluate(()=>{
      window.fail=false;
      window.label='Recovered';
    });

    await page.evaluate(kind=>{
      if(kind==='logistics'){
        void window.resourceProbe.retryDetail();
      }else{
        void window.resourceProbe.refresh();
      }
    },kind);

    await page.getByText('Recovered 1',{exact:true}).waitFor();

    await page.evaluate(()=>{
      window.holdId='1';
      window.label='Obsolete';
    });

    await advance();
    await page.waitForFunction(()=>window.pending.length>0);

    await page.evaluate(kind=>{
      window.holdId=null;
      window.label='Selected';
      window.mountProbe(kind,'2');
    },kind);

    await page.getByText('Selected 2',{exact:true}).waitFor();

    await page.evaluate(()=>{
      window.pending.splice(0).forEach(release=>release());
    });

    await page.waitForTimeout(150);

    assert.equal(
      await page.getByText('Obsolete 1',{exact:true}).count(),0
    );

    assert.equal(
      await page.getByText('Selected 2',{exact:true}).count(),1
    );

    await page.evaluate(kind=>window.mountProbe(kind,null),kind);
    await page.waitForTimeout(100);

    const closed=await count();
    await advance();
    await page.waitForTimeout(100);
    assert.equal(await count(),closed);

    await page.evaluate(()=>window.closeProbe());
    const unmounted=await count();
    await advance();
    await page.waitForTimeout(100);
    assert.equal(await count(),unmounted);

    assert.equal(
      await page.evaluate(()=>window.calls.some(c=>c.method!=='GET')),
      false
    );

    assert.deepEqual(errors,[]);
  });
}
