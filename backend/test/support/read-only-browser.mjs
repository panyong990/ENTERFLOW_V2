import fs from 'node:fs';import path from 'node:path';import {createHash} from 'node:crypto';
export const save=(rt,name,value)=>fs.writeFileSync(path.join(rt.E,name),JSON.stringify(value,null,2)+'\n');
// Pure decision function, testable without accounts, cookies or a live service.
export function readOnlyRouteDecision(scope,policy,url,method,now=Date.now()){
 const start=Date.parse(scope.startsAt),end=Date.parse(scope.expiresAt);
 if(scope.approved!==true||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||now<start||now>=end)return {allow:false,reason:'outside-approved-window'};
 if(url.origin!=='http://127.0.0.1:5173')return {allow:false,reason:'outside-approved-local-origins'};
 if(method!=='GET')return {allow:false,reason:'unapproved-api-request'};
 if(!url.pathname.startsWith('/api/'))return {allow:true,reason:'frontend-asset'};
 return {allow:url.pathname==='/api/auth/me'||policy(url),reason:'reviewed-read-route'};
}
export async function openRole(rt,alias,policy){
 const session=rt.sessions.get(alias);if(!session)throw Error('ACCOUNT_UNAVAILABLE');
 const context=await rt.browser.newContext({viewport:{width:1440,height:1000},serviceWorkers:'block',reducedMotion:'reduce'});
 await context.addCookies([{name:'enterflow_session',value:session.cookie.slice('enterflow_session='.length),url:'http://127.0.0.1:5173',httpOnly:true,sameSite:'Lax'}]);
 const data={alias,role:session.account.role,started:new Date().toISOString(),requests:[],responses:[],blocked:[],errors:[],samples:[],notes:['HTTP routing disables browser HTTP cache. Warm means existing Vite transform/module state, not an HTTP-cache benchmark. External fonts/HMR are blocked consistently.']};
 const started=new Map();
 await context.route('**/*',async route=>{const req=route.request();const u=new URL(req.url());
  const {allow,reason}=readOnlyRouteDecision(rt.scope,policy,u,req.method());
  if(allow&&u.pathname.startsWith('/api/'))rt.approvedGets.add(u.pathname+u.search);
  const item={method:req.method(),path:u.pathname,query:u.pathname.startsWith('/api/')?u.search.slice(0,350):undefined,at:Date.now()};
  if(!allow){data.blocked.push({...item,reason});save(rt,alias+'-browser.json',data);return route.abort('blockedbyclient');}
  started.set(req,performance.now());data.requests.push(item);return route.continue();
 });
 await context.routeWebSocket('**/*',socket=>socket.close());
 context.on('response',async response=>{const req=response.request(),u=new URL(response.url());if(u.pathname.startsWith('/api/'))data.responses.push({path:u.pathname,query:u.search,status:response.status(),durationToHeadersMs:Math.round(performance.now()-(started.get(req)??performance.now()))});});
 const page=await context.newPage();page.on('pageerror',error=>data.errors.push({kind:'pageerror',name:error.name,messageHash:createHash('sha256').update(error.message).digest('hex'),safeMessage:error.message.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi,'[email]').slice(0,500)}));
 rt.contexts.set(alias,{context,page,data});return {context,page,data};
}
export const boundedQuery=u=>[...u.searchParams].every(([k,v])=>{if(['page','pageSize','limit','months'].includes(k))return /^\d+$/.test(v)&&Number(v)>0&&Number(v)<= (k==='page'?3:100);return v.length<=160;});
export const salesPolicy=u=>boundedQuery(u)&&(
 ['/api/sales/dashboard','/api/sales/orders','/api/sales/clients','/api/sales/notifications','/api/sales/top-clients','/api/sales/finished-goods','/api/sales/production-calendar','/api/sales/inquiry-rejections','/api/inventory','/api/stock-requests','/api/phase2/reference-data','/api/workspace/sales/readiness'].includes(u.pathname)||
 /^\/api\/sales\/orders\/(17|18|19|20)(\/(quotations|purchase-order|job-orders|delivery|stock-availability))?$/.test(u.pathname)||
 /^\/api\/sales\/clients\/(1|2)(\/(history|inquiries))?$/.test(u.pathname));
export async function sample(rt,alias,label,action,settleMs=2500){
 const {page,data}=rt.contexts.get(alias);const begin=performance.now(),reqStart=data.requests.length,resStart=data.responses.length;
 try{await action();await page.waitForTimeout(settleMs);const text=await page.locator('body').innerText();
  const result={label,status:'OBSERVED',durationMs:Math.round(performance.now()-begin),newRequests:data.requests.length-reqStart,newApiResponses:data.responses.length-resStart,loadingVisible:/Loading (?:orders|records|data|inventory|dashboard|payments|production)/i.test(text),errorNotice:/could not be loaded|temporarily unavailable|Something went wrong/i.test(text),demoBanner:/Demo Preview - sample data/.test(text),headings:await page.locator('h1,h2').allTextContents()};
  result.headings=result.headings.map(t=>t.slice(0,90));data.samples.push(result);save(rt,alias+'-browser.json',data);return result;
 }catch(error){const result={label,status:'FIXTURE_ACTION_FAILED',code:error.name,durationMs:Math.round(performance.now()-begin)};data.samples.push(result);save(rt,alias+'-browser.json',data);return result;}
}
