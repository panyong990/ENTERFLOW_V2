// Passive CDP lifecycle observer. No network, credentials, headers or product
// changes occur on import. Only caller-approved GET URLs may enter the trace.
export function createBrowserNetworkTimeline(allowUrl){
 const requests=new Map(),marks=[];
 return {
  request(event){if(event.request.method!=='GET'||!allowUrl(event.request.url))return;const u=new URL(event.request.url);requests.set(event.requestId,{id:event.requestId,path:u.pathname,query:u.search,started:event.timestamp});},
  headers(event){const row=requests.get(event.requestId);if(row){row.headersAt=event.timestamp;row.status=event.response.status;}},
  finish(event){const row=requests.get(event.requestId);if(row){row.finished=event.timestamp;row.encodedDataLength=event.encodedDataLength;}},
  fail(event){const row=requests.get(event.requestId);if(row){row.failedAt=event.timestamp;row.failed=true;}},
  mark(name,timestamp,source){marks.push({name,timestamp,source});},
  report(){const rows=[...requests.values()].map(x=>({...x})),edges=[];
   for(const r of rows.filter(x=>/^\/api\/client\/orders\/\d+$/.test(x.path))){edges.push([r.started,1]);const end=r.finished??r.failedAt;if(end!==undefined)edges.push([end,-1]);}
   edges.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);let active=0,peak=0;for(const[,change]of edges){active+=change;peak=Math.max(peak,active);}
   const versions=rows.filter(x=>x.path==='/api/client/orders/versions'&&x.finished!==undefined&&!x.failed);
   const details=rows.filter(x=>/^\/api\/client\/orders\/\d+$/.test(x.path));
   return {requests:rows,marks,detailNetworkPeak:peak,versionNetworkCompletedBeforeDetails:details.length?details.every(d=>versions.some(v=>v.finished<=d.started)):null,
    parsing:'Not observable from Network.loadingFinished; do not label network completion JSON parse completion.',providerScheduling:'Not directly observable; source-specific diagnostic marks required.',statePublication:'Not directly observable; React/provider commit marks required.',reactReadiness:'DOM commit/usable marker must be recorded separately; not network completion.'};
  }
 };
}
export async function attachBrowserNetworkTiming(page,allowUrl){
 const session=await page.context().newCDPSession(page),trace=createBrowserNetworkTimeline(allowUrl);
 session.on('Network.requestWillBeSent',e=>trace.request(e));session.on('Network.responseReceived',e=>trace.headers(e));session.on('Network.loadingFinished',e=>trace.finish(e));session.on('Network.loadingFailed',e=>trace.fail(e));
 await session.send('Network.enable');return{trace,async close(){await session.detach();}};
}
export function clientAcquisitionBudgets({samples=5,maintenance=1,orderIds}){
 if(!Number.isSafeInteger(samples)||samples<1||!Number.isSafeInteger(maintenance)||maintenance<0||!Array.isArray(orderIds)||!orderIds.length||orderIds.length>100||orderIds.some(x=>typeof x!=='string'||!(/^[1-9]\d{0,19}$/).test(x))||new Set(orderIds).size!==orderIds.length)throw Error('INVALID_MEASUREMENT_BUDGET');
 return{profile:samples+maintenance,orderList:samples+maintenance,versions:samples+maintenance,notifications:samples+maintenance,details:Object.fromEntries(orderIds.map(id=>[id,samples])),newLogins:1,maintenanceDetailGets:0};
}
