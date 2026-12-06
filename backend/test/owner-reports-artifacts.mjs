import {mkdir,writeFile,readdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium} from '@playwright/test';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {reportsFixture} from './owner-reports-fixtures.mjs';
import {reportBuilders} from './owner-reports-live.mjs';
import {renderOwnerReportPdf} from '../src/phase2/owner-report-pdf.js';
import {renderOwnerReportCsv} from '../src/phase2/owner-report-csv.js';

const root=path.resolve('.vite/ceo-reports-acceptance');
const authenticatedOnly=process.argv.includes('--authenticated-only');
const synthetic=path.join(root,'synthetic');
await mkdir(synthetic,{recursive:true});
const fixture=reportsFixture();
for(const [key,build] of Object.entries(reportBuilders)){
  const model={...build(key==='executive'?fixture:fixture[key]),generatedBy:'Synthetic acceptance fixture'};
  await writeFile(path.join(synthetic,key+'.pdf'),await renderOwnerReportPdf(model));
  await writeFile(path.join(synthetic,key+'.csv'),renderOwnerReportCsv(model),'utf8');
  await writeFile(path.join(synthetic,key+'.model.json'),JSON.stringify(model,null,2));
}
const stressFixture=reportsFixture('2026-12',135);
const stress={...reportBuilders.revenue(stressFixture.revenue),generatedBy:'Synthetic pagination fixture'};
await writeFile(path.join(synthetic,'revenue-multipage.pdf'),await renderOwnerReportPdf(stress));
await writeFile(path.join(synthetic,'revenue-multipage.csv'),renderOwnerReportCsv(stress),'utf8');
await writeFile(path.join(synthetic,'revenue-multipage.model.json'),JSON.stringify(stress,null,2));

function parseCsv(text){
  const rows=[];let row=[],value='',quoted=false;
  for(let i=1;i<text.length;i++){
    const c=text[i];
    if(c==='"'){if(quoted && text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(c===',' && !quoted){row.push(value);value='';}
    else if(c==='\r' && text[i+1]==='\n' && !quoted){row.push(value);rows.push(row);row=[];value='';i++;}
    else value+=c;
  }
  if(quoted)throw Error('CSV quoting error');return rows;
}
const browser=await chromium.launch({headless:true,executablePath:'C:/Users/Stephanie/AppData/Local/ms-playwright/chromium-1194/chrome-win/chrome.exe'});
const page=await browser.newPage({viewport:{width:1400,height:1000}});
const results=[];
try{
  await page.goto('http://localhost:5173');
  await page.evaluate(async()=>{
    document.body.innerHTML='<canvas id="report-page"></canvas>';
    window.reportPdfJs=await import('/node_modules/pdfjs-dist/build/pdf.mjs');
    window.reportPdfJs.GlobalWorkerOptions.workerSrc='/node_modules/pdfjs-dist/build/pdf.worker.mjs';
  });
  for(const group of authenticatedOnly?['browser-live']:['live','synthetic']){
    const folder=path.join(root,group);
    for(const name of (await readdir(folder)).filter(name=>name.endsWith('.pdf'))){
      const stem=name.slice(0,-4);
      const model=JSON.parse(await readFile(path.join(folder,stem+'.model.json'),'utf8'));
      const csv=await readFile(path.join(folder,stem+'.csv'),'utf8');
      if(csv.charCodeAt(0)!==0xFEFF)throw Error('Missing CSV BOM');
      const parsed=parseCsv(csv);
      let records=0;
      for(const section of model.sections.filter(s=>s.kind==='table')){
        const start=parsed.findIndex(row=>row[0]===section.title && row.slice(1).every(c=>c===''));
        if(start<0)throw Error('Missing CSV section '+section.title);
        for(let i=0;i<section.columns.length;i++)if(parsed[start+1][i]!==section.columns[i].label)throw Error('CSV header mismatch');
        for(let i=0;i<section.rows.length;i++){
          records++;
          const values=section.rows[i].map(value=>{
            let result=value==null?'':String(value);
            if(typeof value==='string' && (/^[\s\uFEFF]*[=+\-@]/.test(result)||/^[\t\r\n]/.test(result)))result="'"+result;
            return result;
          });
          if(JSON.stringify(parsed[start+2+i].slice(0,values.length))!==JSON.stringify(values))throw Error('CSV record mismatch');
        }
      }
      const pdf=await readFile(path.join(folder,name));
      const doc=await getDocument({data:new Uint8Array(pdf),isEvalSupported:false,useSystemFonts:true}).promise;
      let text='';let outside=0;
      for(let i=1;i<=doc.numPages;i++){
        const p=await doc.getPage(i);const content=await p.getTextContent();
        for(const item of content.items){
          text+=item.str+' ';
          if(item.str.trim() && (item.transform[4]<39 || item.transform[4]+item.width>p.view[2]-39 || item.transform[5]<27 || item.transform[5]>p.view[3]-20))outside++;
        }
      }
      for(const section of model.sections.filter(s=>s.kind==='table')){
        for(const row of section.rows)for(const cell of row){
          if(typeof cell==='string' && cell && !text.replace(/\s/g,'').includes(cell.replace(/\s/g,'')))throw Error('PDF missing value: '+cell);
        }
      }
      if(outside)throw Error('PDF text outside page bounds: '+stem);
      const count=await page.evaluate(async base64=>{
        window.reviewDoc=await window.reportPdfJs.getDocument({data:Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),isEvalSupported:false}).promise;
        return window.reviewDoc.numPages;
      },pdf.toString('base64'));
      const renderDir=path.join(folder,'rendered-final',stem);await mkdir(renderDir,{recursive:true});
      for(let number=1;number<=count;number++){
        await page.evaluate(async number=>{
          const p=await window.reviewDoc.getPage(number),viewport=p.getViewport({scale:1.5});
          const canvas=document.querySelector('#report-page');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
          await p.render({canvasContext:canvas.getContext('2d'),viewport}).promise;
        },number);
        await page.locator('#report-page').screenshot({path:path.join(renderDir,'page-'+String(number).padStart(3,'0')+'.png')});
      }
      // Contact sheets retain every page; individual full-resolution renders are
      // available for checking the small table text and any suspicious regions.
      for(let offset=0;offset<count;offset+=4){
        const data=[];
        for(let i=offset;i<Math.min(count,offset+4);i++)data.push((await readFile(path.join(renderDir,'page-'+String(i+1).padStart(3,'0')+'.png'))).toString('base64'));
        await page.evaluate(async images=>{
          const canvas=document.querySelector('#report-page');canvas.width=1700;canvas.height=Math.ceil(images.length/2)*610;
          const ctx=canvas.getContext('2d');ctx.fillStyle='#cbd5e1';ctx.fillRect(0,0,canvas.width,canvas.height);
          for(let i=0;i<images.length;i++){
            const img=new Image();img.src='data:image/png;base64,'+images[i];await img.decode();
            ctx.drawImage(img,(i%2)*850+5,Math.floor(i/2)*610+5,840,594);
          }
        },data);
        await page.locator('#report-page').screenshot({path:path.join(renderDir,'sheet-'+String(offset/4+1)+'.png')});
      }
      await page.evaluate(()=>window.reviewDoc.destroy());await doc.destroy();
      results.push({group,file:name,pages:count,csvRows:records,pdfTextAndCsvReconciled:true,textWithinBounds:true});
      console.log(JSON.stringify(results.at(-1)));
    }
  }
  await writeFile(path.join(root,authenticatedOnly?'authenticated-artifact-verification.json':'artifact-verification.json'),JSON.stringify(results,null,2));
}finally{await browser.close();}
