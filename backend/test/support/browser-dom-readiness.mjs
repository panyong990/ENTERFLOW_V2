// Read-only DOM observation, separate from network and internal React state.
// Adds no fetch wrapper, fake response, accelerated timer or application state.
export async function installOrderDomReadinessProbe(page,orderIds){
 await page.addInitScript(ids=>{
  const result={kind:'DOM observed after commit, not internal provider publication',ready:null};
  Object.defineProperty(window,'__enterflowTimingDom',{value:result,configurable:true});
  const inspect=()=>{if(result.ready||!document.body)return;const text=document.body.innerText;
   if(ids.every(id=>text.includes('INQ-'+id.padStart(3,'0')))&&!Array.from(document.querySelectorAll('[role="status"]')).some(node=>/loading/i.test(node.textContent??''))&&!document.querySelector('[role="alert"]')){
    result.ready={performanceNowMs:performance.now(),timeOriginMs:performance.timeOrigin,orderIds:[...ids]};observer.disconnect();
   }
  };
  const observer=new MutationObserver(inspect);observer.observe(document,{childList:true,subtree:true,characterData:true});document.addEventListener('DOMContentLoaded',inspect,{once:true});
 },orderIds);
}
