import {chromium,expect} from '@playwright/test';
import {mkdir,writeFile,readFile,access} from 'node:fs/promises';
import path from 'node:path';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';

const outputIndex=process.argv.indexOf('--output');
const folder=path.resolve(outputIndex>=0?process.argv[outputIndex+1]:'.vite/ceo-reports-acceptance/browser-live');
if(!folder.startsWith(path.resolve('.')+path.sep))throw Error('Browser evidence must stay in the workspace');
const productionOnly=process.argv.includes('--production-only');
const verificationFile=productionOnly?'verification-production-final.json':'verification.json';
await mkdir(folder,{recursive:true});
const browser=await chromium.launch({headless:false,executablePath:'C:/Users/Stephanie/AppData/Local/ms-playwright/chromium-1194/chrome-win/chrome.exe'});
const context=await browser.newContext({viewport:{width:1600,height:1000},acceptDownloads:true});
const page=await context.newPage();
const results=[];const pageErrors=[];
page.on('pageerror',error=>pageErrors.push(error.message));
await page.route(url=>url.pathname.startsWith('/api/'),async route=>{
  const request=route.request();const url=new URL(request.url());
  if(request.method()!=='GET' && url.pathname!=='/api/auth/login'){
    await route.abort('blockedbyclient');return;
  }
  await route.continue();
});
try{
  await page.goto('http://localhost:5173');
  console.log('REPORTS_BROWSER_LOGIN_READY: Sign in as CEO in the opened browser. Passwords and cookies are never read or saved.');
  await page.getByRole('button',{name:'Reports',exact:true}).waitFor({state:'visible',timeout:1200000});
  console.log('REPORTS_BROWSER_CEO_READY');
  // Parent writes this non-secret readiness flag only after the final backend
  // restart. An existing authenticated browser can safely wait here.
  const ready=path.join(folder,productionOnly?'backend-production-ready.flag':'backend-ready.flag');
  for(let attempt=0;;attempt++){
    try{await access(ready);break;}catch{}
    if(attempt>=1200)throw Error('Final backend readiness not confirmed');
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  await page.getByRole('button',{name:'Reports',exact:true}).click();
  const month=new Date(Date.now()+28800000).toISOString().slice(0,7);
  await page.getByLabel('Reporting Period',{exact:true}).fill(month);
  for(const [key,title] of Object.entries({revenue:'Revenue Report',sales:'Sales Report',production:'Production Report',inventory:'Inventory Report',logistics:'Logistics Report',payments:'Payments Report',executive:'Executive Summary Report'})){
    if(productionOnly && key!=='production')continue;
    const [response]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==='/api/owner/reports/'+key && r.request().method()==='GET',{timeout:120000}),
      page.getByRole('button',{name:'Generate '+title,exact:true}).click()
    ]);
    if(response.status()!==200)throw Error(key+' authenticated endpoint returned '+response.status());
    const {data}=await response.json();
    if(data.month!==month || data.title!==title || !/Owner \/ CEO \(Account ID [1-9]\d*\)/.test(data.generatedBy))throw Error('Invalid authenticated bundle');
    await expect(page.locator('canvas[aria-label="Report PDF page 1"]')).toBeVisible({timeout:120000});
    const doc=await getDocument({data:new Uint8Array(Buffer.from(data.pdf.base64,'base64')),isEvalSupported:false,useSystemFonts:true}).promise;
    const pages=doc.numPages;await doc.destroy();
    // Verify each PDF.js page in the actual Reports component, including the
    // final page. Save actual browser preview screenshots for visual review.
    for(let number=1;number<=pages;number++){
      const canvas=page.locator('canvas[aria-label="Report PDF page '+number+'"]');
      await expect(canvas).toBeVisible({timeout:30000});
      await canvas.screenshot({path:path.join(folder,key+'-preview-page-'+String(number).padStart(3,'0')+'.png')});
      if(number<pages)await page.getByRole('button',{name:'Next PDF page',exact:true}).click();
    }
    for(const format of ['pdf','csv']){
      const [download]=await Promise.all([page.waitForEvent('download'),page.getByRole('button',{name:'Download '+format.toUpperCase(),exact:true}).click()]);
      if(download.suggestedFilename()!==data[format].filename)throw Error('Wrong download filename');
      const target=path.join(folder,data[format].filename);await download.saveAs(target);
      if(!(await readFile(target)).equals(Buffer.from(data[format].base64,'base64')))throw Error('Downloaded bytes differ from preview snapshot');
    }
    await writeFile(path.join(folder,key+'.bundle.json'),JSON.stringify(data,null,2));
    const [regenerated]=await Promise.all([
      page.waitForResponse(r=>new URL(r.url()).pathname==='/api/owner/reports/'+key && r.request().method()==='GET',{timeout:120000}),
      page.getByRole('button',{name:'Regenerate',exact:true}).click()
    ]);
    if(regenerated.status()!==200)throw Error('Regeneration failed');
    const refreshed=(await regenerated.json()).data;
    if(Date.parse(refreshed.generatedAt)<Date.parse(data.generatedAt))throw Error('Regeneration timestamp went backwards');
    await expect(page.locator('canvas[aria-label="Report PDF page 1"]')).toBeVisible({timeout:30000});
    results.push({key,month,authenticated:true,pages,pdfAndCsvDownloaded:true,downloadBytesMatchBundle:true,regenerated:true});
    console.log(JSON.stringify(results.at(-1)));
  }
  await page.getByLabel('Reporting Period',{exact:true}).fill('2026-11');
  await expect(page.getByRole('button',{name:'Download PDF',exact:true})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Download CSV',exact:true})).toHaveCount(0);
  await page.screenshot({path:path.join(folder,'all-seven-cards-month-invalidated.png'),fullPage:true});
  if(pageErrors.length)throw Error('Browser errors occurred');
  await writeFile(path.join(folder,verificationFile),JSON.stringify({results,monthChangeInvalidates:true,pageErrors},null,2));
  console.log(productionOnly?'CEO_REPORTS_PRODUCTION_FINAL_BROWSER_PASSED':'CEO_REPORTS_AUTHENTICATED_BROWSER_PASSED');
}catch(error){
  await writeFile(path.join(folder,verificationFile),JSON.stringify({results,pageErrors,failure:error.message},null,2));
  console.error(error.message);process.exitCode=1;
}finally{await browser.close();}
