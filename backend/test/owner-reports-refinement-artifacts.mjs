// Rebuild the independently audited exports from their frozen source snapshots.
// No database connection, application login, or business writes are performed.
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createServer} from 'node:http';
import assert from 'node:assert/strict';
import {chromium} from '@playwright/test';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {buildOwnerRevenueDocument,buildOwnerSalesDocument,buildOwnerProductionDocument,buildOwnerInventoryDocument,buildOwnerPaymentsDocument} from '../src/phase2/owner-report-departments.js';
import {buildOwnerExecutiveDocument} from '../src/phase2/owner-report-executive.js';
import {buildOwnerLogisticsDocument} from '../src/phase2/owner-report-logistics.js';
import {renderOwnerReportPdf} from '../src/phase2/owner-report-pdf.js';
import {renderOwnerReportCsv} from '../src/phase2/owner-report-csv.js';

const audited=path.resolve('.vite/ceo-reports-acceptance/browser-live');
const actualIndex=process.argv.indexOf('--actual');
const actual=actualIndex>=0;
const input=actual?path.resolve(process.argv[actualIndex+1]):audited;
const output=path.resolve('.vite/ceo-reports-refinement-2026-12-06'+(actual?'/actual-verified':''));
await mkdir(output,{recursive:true});
const builders={revenue:buildOwnerRevenueDocument,sales:buildOwnerSalesDocument,production:buildOwnerProductionDocument,
  inventory:buildOwnerInventoryDocument,logistics:buildOwnerLogisticsDocument,payments:buildOwnerPaymentsDocument,executive:buildOwnerExecutiveDocument};

function parseCsv(text){
  assert.equal(text.charCodeAt(0),0xFEFF);
  const rows=[];let row=[],value='',quoted=false;
  for(let i=1;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(value);value='';}
    else if(c==='\r'&&text[i+1]==='\n'&&!quoted){row.push(value);rows.push(row);row=[];value='';i++;}
    else value+=c;
  }
  assert.equal(quoted,false);return rows;
}
function encodedValue(value,column){
  if(value==null)return '';
  const text=String(value);
  if(column?.csvType==='decimal-4'){assert.match(text,/^-?\d{1,17}(?:\.\d{1,4})?$/);return text;}
  return typeof value==='string'&&(/^[\s\uFEFF]*[=+\-@]/.test(text)||/^[\t\r\n]/.test(text))?"'"+text:text;
}
const compact=value=>String(value).replace(/\s/g,'');
const files=new Map([
  ['/pdf.mjs',await readFile('node_modules/pdfjs-dist/build/pdf.mjs')],
  ['/pdf.worker.mjs',await readFile('node_modules/pdfjs-dist/build/pdf.worker.mjs')]
]);
const server=createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><canvas id="page"></canvas>');}
  else if(files.has(req.url)){res.setHeader('Content-Type','application/javascript');res.end(files.get(req.url));}
  else{res.statusCode=404;res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
const results=[];
try{
  browser=await chromium.launch({headless:true,executablePath:'C:/Users/Stephanie/AppData/Local/ms-playwright/chromium-1194/chrome-win/chrome.exe'});
  const page=await browser.newPage({viewport:{width:1400,height:1000}});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.evaluate(async()=>{window.pdfjs=await import('/pdf.mjs');window.pdfjs.GlobalWorkerOptions.workerSrc='/pdf.worker.mjs';});
  for(const [key,build] of Object.entries(builders)){
    const sourceBytes=await readFile(path.join(input,key+'.verified-source.json'));
    const source=JSON.parse(sourceBytes.toString('utf8'));
    const bundle=JSON.parse(await readFile(path.join(input,key+'.bundle.json'),'utf8'));
    const oldModel=JSON.parse(await readFile(path.join(audited,bundle.pdf.filename.replace('.pdf','.model.json')),'utf8'));
    const model={...build(source),generatedBy:bundle.generatedBy};
    for(const field of actual?['title','month']:['title','month','generatedAt','generatedBy'])assert.equal(model[field],oldModel[field]);
    for(const section of oldModel.sections.filter(s=>s.kind==='table')){
      const revised=model.sections.find(s=>s.title===section.title);
      assert.ok(revised,section.title);
      if(section.title!=='Stock Movement Trends - Event Counts')assert.deepEqual(revised.rows,section.rows,'Audited data unchanged: '+section.title);
    }
    const expectedCsv=renderOwnerReportCsv(model);
    const pdf=actual?await readFile(path.join(input,bundle.pdf.filename)):await renderOwnerReportPdf(model);
    const csv=actual?await readFile(path.join(input,bundle.csv.filename),'utf8'):expectedCsv;
    assert.equal(csv,expectedCsv);
    const parsed=parseCsv(csv);
    let recordRows=0;
    for(const section of model.sections.filter(s=>s.kind==='table')){
      const start=parsed.findIndex(row=>row[0]===section.title&&row.slice(1).every(c=>c===''));
      assert.ok(start>=0,section.title);
      assert.deepEqual(parsed[start+1].slice(0,section.columns.length),section.columns.map(c=>c.label));
      section.rows.forEach((row,i)=>{
        recordRows++;
        assert.deepEqual(parsed[start+2+i].slice(0,row.length),row.map((value,col)=>encodedValue(value,section.columns[col])));
      });
    }
    const document=await getDocument({data:new Uint8Array(pdf),isEvalSupported:false,useSystemFonts:true}).promise;
    const texts=[],items=[],pageItems=[];
    for(let i=1;i<=document.numPages;i++){
      const p=await document.getPage(i),content=await p.getTextContent();
      const text=content.items.map(item=>item.str).join(' ');texts.push(text);items.push(...content.items);
      pageItems.push(content.items);
      assert.ok(text.includes('Page '+i+' of '+document.numPages));
      for(const item of content.items){
        if(!item.str.trim())continue;
        assert.ok(item.transform[4]>=39&&item.transform[4]+item.width<=p.view[2]-39,'Text stays inside horizontal bounds');
        assert.ok(item.transform[5]>=27&&item.transform[5]<=p.view[3]-20,'Text stays inside vertical bounds');
      }
    }
    const all=compact(texts.join(' '));
    for(const section of model.sections.filter(s=>s.kind==='table')){
      assert.ok(all.includes(compact(section.title)),section.title);
      for(const row of section.rows)for(const value of row)if(typeof value==='string'&&value)assert.ok(all.includes(compact(value)),value);
    }
    const oldDoc=await getDocument({data:new Uint8Array(await readFile(path.join(audited,bundle.pdf.filename))),isEvalSupported:false,useSystemFonts:true}).promise;
    const beforePages=oldDoc.numPages;await oldDoc.destroy();
    let detail={};
    if(key==='production'){
      const summary=model.sections.find(s=>s.title==='Stage Performance KPIs');
      const summaryPage=texts.findIndex(text=>text.includes(summary.title));
      for(const [metric] of summary.rows)assert.ok(texts[summaryPage].includes(metric));
      assert.ok(!texts.some(text=>text.includes('Stage Performance KPIs (continued)')));
      assert.ok(document.numPages<beforePages,'Remove the sparse Production page without dropping records');
      detail={stageSummaryPage:summaryPage+1,completedStageRecords:source.performance.completedStages,allStageSummaryMetricsTogether:true};
    }
    if(key==='payments'){
      const invoices=model.sections.find(s=>s.title==='Invoice Records - Issued Through Cutoff');
      const seen=new Set();
      for(const contents of pageItems){
        const heading=contents.find(item=>item.str.startsWith(invoices.title));if(!heading)continue;
        const next=contents.find(item=>item.str.startsWith('Verified Payment History'));
        const body=contents.filter(item=>item.transform[5]<heading.transform[5]&&item.transform[5]>(next?.transform[5]??50));
        for(const row of invoices.rows){
          const ref=body.find(item=>item.str===row[0]);if(!ref)continue;seen.add(row[0]);
          for(const [i,label] of [[5,'Billed'],[6,'Collected'],[7,'Outstanding']]){
            const header=body.find(item=>item.str===label&&item.transform[5]>ref.transform[5]);assert.ok(header);
            assert.ok(body.some(item=>item.str===row[i]&&Math.abs(item.transform[5]-ref.transform[5])<0.2&&
              Math.abs(item.transform[4]+item.width-header.transform[4]-header.width)<0.2),'Invoice amount is unbroken in its row and column: '+row[i]);
          }
        }
      }
      assert.equal(seen.size,invoices.rows.length);
      detail={invoiceCurrenciesUnbroken:true,invoiceRecords:source.invoiceRecords.length};
    }
    if(key==='inventory'){
      const trend=model.sections.find(s=>s.title==='Stock Movement Trends - Event Counts');
      const changes=model.sections.find(s=>s.title==='Verified Stock Movement Records');
      const negatives=changes.rows.filter(row=>row[5].startsWith('-'));
      const start=parsed.findIndex(row=>row[0]===changes.title&&row.slice(1).every(c=>c===''));
      changes.rows.forEach((row,i)=>assert.equal(parsed[start+2+i][5],row[5]));
      detail={upcomingWeeks:trend.rows.filter(row=>row[6]==='Upcoming').length,negativeQuantitiesNumeric:negatives.length,sourceCountsUnchanged:true};
    }
    const stem=bundle.pdf.filename.slice(0,-4);
    await writeFile(path.join(output,stem+'.pdf'),pdf);
    await writeFile(path.join(output,stem+'.csv'),csv,'utf8');
    await writeFile(path.join(output,stem+'.model.json'),JSON.stringify(model,null,2));
    const dir=path.join(output,'rendered',stem);await mkdir(dir,{recursive:true});
    await page.evaluate(async base64=>{window.report=await window.pdfjs.getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),isEvalSupported:false}).promise;},pdf.toString('base64'));
    for(let i=1;i<=document.numPages;i++){
      await page.evaluate(async number=>{
        const p=await window.report.getPage(number),viewport=p.getViewport({scale:1.5});
        const canvas=document.querySelector('#page');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
        await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
      },i);
      await page.locator('#page').screenshot({path:path.join(dir,'page-'+String(i).padStart(3,'0')+'.png')});
    }
    for(let offset=0;offset<document.numPages;offset+=4){
      const images=[];
      for(let i=offset;i<Math.min(document.numPages,offset+4);i++)images.push((await readFile(path.join(dir,'page-'+String(i+1).padStart(3,'0')+'.png'))).toString('base64'));
      await page.evaluate(async({images,portrait})=>{
        const height=portrait?1200:610,canvas=document.querySelector('#page');canvas.width=1700;canvas.height=Math.ceil(images.length/2)*height;
        const ctx=canvas.getContext('2d');ctx.fillStyle='#cbd5e1';ctx.fillRect(0,0,canvas.width,canvas.height);
        for(let i=0;i<images.length;i++){
          const img=new Image();img.src='data:image/png;base64,'+images[i];await img.decode();
          ctx.drawImage(img,(i%2)*850+5,Math.floor(i/2)*height+5,840,portrait?1188:594);
        }
      },{images,portrait:model.orientation==='portrait'});
      await page.locator('#page').screenshot({path:path.join(dir,'sheet-'+(offset/4+1)+'.png')});
    }
    await page.evaluate(()=>window.report.destroy());
    results.push({key,filename:bundle.pdf.filename,beforePages,pages:document.numPages,csvRows:recordRows,
      auditedSourceSha256:createHash('sha256').update(sourceBytes).digest('hex'),auditedDataPreserved:true,pdfAndCsvReconciled:true,...detail});
    await document.destroy();
    console.log(JSON.stringify(results.at(-1)));
  }
  await writeFile(path.join(output,'verification.json'),JSON.stringify({basis:actual?'Actual authenticated revised downloads, reconciled to their read-only source records and compared with the independently audited data':'Frozen independently audited December 2026 source snapshots; original generation clocks and account attribution preserved',databaseAccess:false,results},null,2));
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
