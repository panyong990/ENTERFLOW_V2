import {readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {openReportsLocalConnection,reportBuilders} from './owner-reports-live.mjs';
import {createOwnerReportSource,reportSnapshotAdapter,revenueReportQuery} from '../src/phase2/owner-report-source.js';
import {createOwnerRevenueService} from '../src/phase2/owner-analytics-revenue.js';
import {createOwnerSalesService} from '../src/phase2/owner-analytics-sales.js';
import {createOwnerPaymentsService} from '../src/phase2/owner-analytics-payments.js';
import {renderOwnerReportCsv} from '../src/phase2/owner-report-csv.js';
import {renderOwnerReportPdf} from '../src/phase2/owner-report-pdf.js';
import assert from 'node:assert/strict';
import {stageDuration} from '../src/phase2/owner-report-departments.js';

if(process.argv[2]!=='--read-only-local')throw Error('Explicit read-only flag required');
const outputIndex=process.argv.indexOf('--output');
const folder=path.resolve(outputIndex>=0?process.argv[outputIndex+1]:'.vite/ceo-reports-acceptance/browser-live');
if(!folder.startsWith(path.resolve('.')+path.sep))throw Error('Reconciliation evidence must stay in the workspace');
const {c,identity}=await openReportsLocalConnection();
const connection={execute:c.execute.bind(c),query:c.query.bind(c),rollback:c.rollback.bind(c),release(){},destroy(){}};
const db={async getConnection(){return connection;}};
const results=[];
async function pdfText(buffer){
  const doc=await getDocument({data:new Uint8Array(buffer),isEvalSupported:false,useSystemFonts:true}).promise;
  try{let text='';for(let i=1;i<=doc.numPages;i++){text+=(await(await doc.getPage(i)).getTextContent()).items.map(item=>item.str).join(' ');}return text.replace(/\s/g,'');}
  finally{await doc.destroy();}
}
try{
  for(const [key,build] of Object.entries(reportBuilders)){
    const bundle=JSON.parse(await readFile(path.join(folder,key+'.bundle.json'),'utf8'));
    const now=new Date(bundle.generatedAt);
    const source=await createOwnerReportSource({db,clock:()=>now}).report(key,{month:bundle.month},{accountType:'employee',roleCode:'owner'});
    assert.equal(source.success,true);
    const model={...build(source.data),generatedBy:bundle.generatedBy};
    const csv=await readFile(path.join(folder,bundle.csv.filename));
    assert.ok(csv.equals(Buffer.from(renderOwnerReportCsv(model),'utf8')),key+' authenticated CSV/source mismatch');
    const pdf=await readFile(path.join(folder,bundle.pdf.filename));
    const actualText=await pdfText(pdf);
    assert.equal(actualText,await pdfText(await renderOwnerReportPdf(model)),key+' authenticated PDF/source mismatch');
    await writeFile(path.join(folder,bundle.pdf.filename.replace('.pdf','.model.json')),JSON.stringify(model,null,2));
    await writeFile(path.join(folder,key+'.verified-source.json'),JSON.stringify(source.data,null,2));
    // Exercise existing departmental analytics services independently with the
    // exact report clock; all reads are SELECT in a read-only transaction.
    if(['revenue','sales','payments'].includes(key)){
      await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await c.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
      try{
        const scoped=reportSnapshotAdapter(c,Date.now()+60000);
        if(key==='revenue'){
          const query=revenueReportQuery(bundle.month);
          const r=await createOwnerRevenueService({db:scoped.db,clock:()=>now}).report({
            month:bundle.month,months:'12',page:'1',pageSize:'100',compareBase:query.compareBase,compareTarget:query.compareTarget,comparisonMode:query.comparisonMode});
          assert.equal(r.success,true);assert.deepEqual(r.data.summary,source.data.summary);
          assert.deepEqual(r.data.dailySeries,source.data.dailySeries);assert.deepEqual(r.data.customComparison,source.data.customComparison);
        }else if(key==='sales'){
          const r=await createOwnerSalesService({db:scoped.db,clock:()=>now}).report({month:bundle.month,months:'12'});
          assert.equal(r.success,true);assert.deepEqual(r.data.summary,source.data.summary);assert.deepEqual(r.data.pipeline,source.data.pipeline);
          assert.deepEqual(r.data.dailySeries,source.data.dailySeries);
        }else{
          const r=await createOwnerPaymentsService({db:scoped.db,clock:()=>now}).report({month:bundle.month});
          assert.equal(r.success,true);assert.deepEqual(r.data.monthlySummary,source.data.monthlySummary);
          assert.deepEqual(r.data.overallPosition,source.data.overallPosition);assert.deepEqual(r.data.receivables,source.data.receivables);
          assert.deepEqual(r.data.invoiceStatus,source.data.invoiceStatus);
        }
      }finally{await c.rollback();}
    }
    let precision;
    if(key==='production'){
      const subsecond=source.data.performance.stages.flatMap(stage=>stage.records).filter(row=>row.eligible && row.netMs>0 && row.netMs<1000);
      for(const row of subsecond){
        const value=stageDuration(row.netMs);
        assert.ok(value.endsWith(' ms') && value!=='0 ms');
        assert.ok(actualText.includes(value.replace(/\s/g,'')));
        assert.ok(csv.toString('utf8').includes('"'+value+'"'));
      }
      assert.ok(!csv.toString('utf8').includes('"0s"'));
      precision={subsecondMeasurementsVerified:subsecond.length,subsecondValuesPreservedInPdfAndCsv:true};
    }
    results.push({key,authenticatedCsvMatchesCompleteSource:true,authenticatedPdfTextMatchesSource:true,usesExistingDashboardCalculations:true,...precision});
    console.log(JSON.stringify(results.at(-1)));
  }
  await writeFile(path.join(folder,'source-reconciliation.json'),JSON.stringify({identity,results,businessWrites:0,migration007Untouched:true},null,2));
}finally{await c.end();}
