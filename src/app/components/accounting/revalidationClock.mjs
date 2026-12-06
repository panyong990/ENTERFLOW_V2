// Controlled clock for offline browser tests; production timers are unchanged.
export async function installAccountingClock(page){
  await page.addInitScript(()=>{
    const now=Date.now;let offset=0;Date.now=()=>now()+offset;
    window.accountingAdvance=ms=>offset+=ms;
    const interval=window.setInterval.bind(window),clear=window.clearInterval.bind(window),ticks=new Map();
    window.setInterval=(fn,ms,...args)=>{const id=interval(fn,ms,...args);if(ms===60_000)ticks.set(id,fn);return id;};
    window.clearInterval=id=>{ticks.delete(id);clear(id);};
    window.accountingTick=()=>{for(const fn of [...ticks.values()])fn();};
    window.accountingHidden=false;
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>window.accountingHidden?'hidden':'visible'});
  });
}
