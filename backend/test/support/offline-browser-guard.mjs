// Preload for intercepted browser fixtures. No credentials or application services.
import {chromium} from 'playwright';

export function allowsOfflineAsset(url,method){
  const u=new URL(url);
  return ['http:','https:'].includes(u.protocol)&&['127.0.0.1','localhost'].includes(u.hostname)&&method==='GET'&&!/^\/api(?:\/|$)/.test(decodeURIComponent(u.pathname));
}

const guarded=new WeakSet();
async function protect(context){
  if(guarded.has(context))return context;
  guarded.add(context);
  await context.route('**/*',route=>allowsOfflineAsset(route.request().url(),route.request().method())?route.continue():route.abort());
  await context.routeWebSocket('**/*',socket=>socket.close());
  return context;
}
const launch=chromium.launch.bind(chromium);
chromium.launch=async function(options){
  const browser=await launch(options);
  const newContext=browser.newContext.bind(browser);
  browser.newContext=async options=>protect(await newContext({...options,serviceWorkers:'block'}));
  // Playwright's convenience newPage delegates to this newContext method.
  return browser;
};
