import test from 'node:test';
import assert from 'node:assert/strict';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {reportsFixture} from '../../test/owner-reports-fixtures.mjs';
import {buildOwnerRevenueDocument,buildOwnerSalesDocument,buildOwnerProductionDocument,buildOwnerInventoryDocument,buildOwnerPaymentsDocument,cents,stageDuration} from './owner-report-departments.js';
import {buildOwnerExecutiveDocument} from './owner-report-executive.js';
import {buildOwnerLogisticsDocument} from './owner-report-logistics.js';
import {renderOwnerReportPdf} from './owner-report-pdf.js';
import {renderOwnerReportCsv} from './owner-report-csv.js';

export const builders={revenue:buildOwnerRevenueDocument,sales:buildOwnerSalesDocument,production:buildOwnerProductionDocument,inventory:buildOwnerInventoryDocument,logistics:buildOwnerLogisticsDocument,payments:buildOwnerPaymentsDocument,executive:buildOwnerExecutiveDocument};
const compact=value=>String(value).replace(/\s/g,'');
function parseCsv(value){
  const rows=[]; let row=[],cell='',quoted=false;
  for(let i=1;i<value.length;i++){
    const c=value[i];
    if(c==='"'){
      if(quoted && value[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;
    }else if(c===',' && !quoted){row.push(cell);cell='';}
    else if(c==='\r' && value[i+1]==='\n' && !quoted){row.push(cell);rows.push(row);row=[];cell='';i++;}
    else cell+=c;
  }
  assert.equal(quoted,false); return rows;
}

for(const [key,build] of Object.entries(builders)){
  for(const [scope,month,size] of [['current','2026-12',2],['historical','2026-11',2],['empty','2000-01',0]]){
    test(key+' '+scope+': pure dashboard calculations, PDF and parsed CSV reconcile',async()=>{
      const sources=reportsFixture(month,size);
      const model={...build(key==='executive'?sources:sources[key]),generatedBy:'Owner / CEO (Account ID 8)'};
      assert.equal(model.month,month);
      const csv=renderOwnerReportCsv(model);
      assert.equal(csv.charCodeAt(0),0xFEFF);
      const parsed=parseCsv(csv);
      for(const section of model.sections.filter(s=>s.kind==='table')){
        const start=parsed.findIndex(row=>row[0]===section.title && row.slice(1).every(cell=>cell===''));
        assert.ok(start>=0,section.title);
        assert.deepEqual(parsed[start+1].slice(0,section.columns.length),section.columns.map(c=>c.label));
        section.rows.forEach((row,index)=>{
          const expected=row.map(value=>value==null?'':String(value));
          // CSV text starting with a formula sign is intentionally escaped.
          assert.deepEqual(parsed[start+2+index].slice(0,row.length),expected.map(value=>/^[\s\uFEFF]*[=+\-@]/.test(value)?"'"+value:value));
        });
      }
      const pdf=await renderOwnerReportPdf(model);
      const doc=await getDocument({data:new Uint8Array(pdf),isEvalSupported:false,useSystemFonts:true}).promise;
      try{
        let content='';
        for(let i=1;i<=doc.numPages;i++){
          const page=await doc.getPage(i);
          const text=(await page.getTextContent()).items.map(item=>item.str).join(' ');
          assert.ok(text.includes('Page '+i+' of '+doc.numPages));
          content+=text;
        }
        const text=compact(content);
        assert.ok(text.includes(compact(model.title)));
        assert.ok(text.includes('AccountID8'));
        for(const section of model.sections.filter(s=>s.kind==='table')){
          assert.ok(text.includes(compact(section.title)),section.title);
          for(const row of section.rows){
            for(const value of row){
              if(typeof value!=='string' || !value || value.startsWith('\u20B1') && process.platform!=='win32')continue;
              assert.ok(text.includes(compact(value)),key+': '+value);
            }
          }
        }
        assert.doesNotMatch(content,/NaN|Infinity|undefined/);
        if(key==='executive')assert.ok(doc.numPages<=6,'Concise executive report');
      }finally{await doc.destroy();}
    });
  }
  test(key+': malformed period fails document generation',()=>{
    const sources=reportsFixture();
    const data=key==='executive'?sources:sources[key];
    if(data.period)data.period.month='2026-13';
    else if(data.schedule)data.schedule.month='2026-13';
    else data.month='2026-13';
    assert.throws(()=>build(data));
  });
}

for(const [key,damage] of [
  ['revenue',r=>r.records.items.pop()],['sales',r=>r.records.purchaseOrders.pop()],
  ['production',r=>r.schedule.scheduled++],['inventory',r=>r.movements.totalRecords++],
  ['payments',r=>r.paymentTransactions.pop()],['logistics',r=>r.metrics.completed++]
]){
  test(key+': incomplete records fail safely',()=>{
    const r=reportsFixture()[key];damage(r);assert.throws(()=>builders[key](r));
  });
}
test('Financial exports retain cents above Number safe precision',()=>{
  const r=reportsFixture();
  assert.equal(cents(r.revenue.summary.invoicedSales),9007199254740911n);
  const revenue=renderOwnerReportCsv(buildOwnerRevenueDocument(r.revenue));
  assert.ok(revenue.includes('\u20B190,071,992,547,409.11'));
  assert.ok(revenue.includes('9007199254740993'));
  const payments=renderOwnerReportCsv(buildOwnerPaymentsDocument(r.payments));
  assert.ok(payments.includes('\u20B190,071,992,547,409.01'));
});
test('Executive summary rejects mismatched departmental snapshot and cutoff',()=>{
  const r=reportsFixture();r.sales.generatedAt='2026-12-05T07:00:00.000Z';
  assert.throws(()=>buildOwnerExecutiveDocument(r));
});
test('Inventory labels live stock and preserves unknown quantities',()=>{
  const model=buildOwnerInventoryDocument(reportsFixture().inventory);
  assert.match(model.sections[0].text,/not historical month-end/);
  const row=model.sections.find(s=>s.title==='Material Stock Records - Live').rows[1];
  assert.equal(row[4],'N/A'); assert.equal(row[6],'N/A');
});
test('Production reuses due-month and stage completion-month definitions and holds',()=>{
  const r=reportsFixture().production;
  const model=buildOwnerProductionDocument(r);
  assert.equal(r.performance.stages[0].averageNetMs,3*3600000);
  assert.equal(r.performance.totalHoldMs,3600000);
  assert.match(renderOwnerReportCsv(model),/1 hrs/);
});
test('Stage durations preserve sub-second measurements instead of rounding to zero',()=>{
  assert.equal(stageDuration(125),'125 ms');assert.equal(stageDuration(1250),'1.25 sec');
  assert.equal(stageDuration(0),'0 ms');assert.equal(stageDuration(null),'N/A');
});
test('Daily exports reject missing zero-activity days',()=>{
  for(const key of ['revenue','sales']){
    const r=reportsFixture()[key];r.dailySeries.shift();
    assert.throws(()=>builders[key](r));
  }
});
test('Historical Sales year view matches the dashboard annual cutoff independently of the selected month',()=>{
  const r=reportsFixture('2026-11').sales;
  assert.equal(r.period.month,'2026-11');assert.equal(r.annualActivity.period.month,'2026-12');
  assert.equal(r.annualActivity.series.length,12);
  assert.match(renderOwnerReportCsv(buildOwnerSalesDocument(r)),/year view through 2026-12/);
});
test('Production weekend schedule exceptions preserve verified completion dates',()=>{
  const r=reportsFixture().production;
  r.schedule.buckets[0].jobs[0].job.productionDueDate='2026-12-05';
  const row=r.schedule.buckets[0].jobs.shift();
  r.schedule.buckets[0].completed--;r.schedule.buckets[0].total--;r.schedule.chartTotal--;
  r.schedule.exceptions.push({job:row.job,reason:'weekend_deadline'});
  const model=buildOwnerProductionDocument(r);
  const record=model.sections.find(s=>s.title==='Scheduled Job Order Records').rows.find(row=>row[0]==='SYN-JO-001');
  assert.equal(record[3],'2026-12-03');assert.equal(record[4],'On Time');
});
test('Multi-page Revenue export retains every record and repeated table headers',async()=>{
  const r=reportsFixture('2026-12',135);
  const model=buildOwnerRevenueDocument(r.revenue);
  const pdf=await renderOwnerReportPdf(model);
  const doc=await getDocument({data:new Uint8Array(pdf),isEvalSupported:false,useSystemFonts:true}).promise;
  try{
    let content='';let continuations=0;
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i);const text=(await page.getTextContent()).items.map(item=>item.str).join(' ');
      content+=text;
      if(text.includes('Invoice Records - Issued in Selected Month (continued)')){
        continuations++;assert.match(text,/Client ID/);assert.match(text,/Billed/);
      }
    }
    for(let i=1;i<=135;i++) assert.ok(compact(content).includes('INV-'+String(i).padStart(3,'0')));
    assert.ok(continuations>0);
  }finally{await doc.destroy();}
});
