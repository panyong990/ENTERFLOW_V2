import test from 'node:test';
import assert from 'node:assert/strict';
import {getDocument,OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';
import {reportsFixture} from '../../test/owner-reports-fixtures.mjs';
import {buildMovementReport} from './owner-analytics-inventory-movements.js';
import {buildOwnerInventoryDocument,buildOwnerProductionDocument,buildOwnerPaymentsDocument} from './owner-report-departments.js';
import {renderOwnerReportPdf} from './owner-report-pdf.js';
import {renderOwnerReportCsv} from './owner-report-csv.js';

async function inspect(model,work){
  const pdf=await renderOwnerReportPdf(model);
  const doc=await getDocument({data:new Uint8Array(pdf),isEvalSupported:false,useSystemFonts:true}).promise;
  try{return await work(doc);}finally{await doc.destroy();}
}
const trend=model=>model.sections.find(section=>section.title==='Stock Movement Trends - Event Counts');

test('Inventory uses the dashboard generation date in Philippine time for upcoming weeks',()=>{
  const source=reportsFixture().inventory;
  source.movements.generatedAt='2026-12-06T16:00:00.000Z'; // Monday 7 December PHT
  const data=trend(buildOwnerInventoryDocument(source));
  assert.deepEqual(data.rows[0].slice(3,6),[1,0,0]);
  assert.equal(data.rows[0][6],'Elapsed');
  assert.deepEqual(data.rows[1].slice(3,6),[0,0,0]);
  assert.equal(data.rows[1][6],'Week to date');
  for(const row of data.rows.slice(2)){
    assert.deepEqual(row.slice(3,6),[null,null,null]);
    assert.equal(row[6],'Upcoming');assert.match(row[0],/Upcoming/);
  }
  assert.equal(source.movements.weeks[2].stockIn,0,'Source aggregates remain unchanged');
});
test('Historical Inventory zero-activity weeks remain observed zeros',()=>{
  const rows=trend(buildOwnerInventoryDocument(reportsFixture('2026-11',0).inventory)).rows;
  assert.ok(rows.every(row=>row[3]===0 && row[4]===0 && row[5]===0 && row[6]==='Elapsed'));
});
test('Upcoming weeks export empty counts, not zero, and contradicting source records fail',()=>{
  const source=reportsFixture().inventory;
  const model=buildOwnerInventoryDocument(source), rows=trend(model).rows;
  const csv=renderOwnerReportCsv(model);
  assert.ok(rows.slice(1).every(row=>row[3]===null && row[4]===null));
  assert.match(csv,/"Week 2 \(Upcoming\)","2026-12-07","2026-12-13",,,,"Upcoming"/);
  source.movements.weeks[1].excluded++;
  source.movements.totalRecords++;source.movements.totals.excluded++;
  assert.throws(()=>buildOwnerInventoryDocument(source));
});
test('Horizontal chart bars use their legend series color',async()=>{
  const model={title:'Chart Color Regression',month:'2026-12',generatedAt:'2026-12-05T08:00:00.000Z',
    sections:[{kind:'table',title:'Counts',columns:[{label:'Category'},{label:'Count'}],rows:[['A',3],['B',1]],chart:{type:'bar',columns:[1]}}]};
  await inspect(model,async doc=>{
    const ops=await(await doc.getPage(1)).getOperatorList();
    const fills=ops.fnArray.flatMap((fn,i)=>fn===OPS.setFillRGBColor?[ops.argsArray[i]]:[]);
    const colors=fills.map(value=>typeof value[0]==='string'?value[0]:Array.from(value).join(','));
    assert.ok(colors.some(value=>value==='#1a2b4a'||value==='26,43,74'),JSON.stringify(colors));
    assert.ok(!colors.some(value=>value==='#15803d'||value==='21,128,61'),'No mismatched green bars with a navy legend');
  });
});
test('Production stage summary stays together without dropping metrics or stage records',async()=>{
  const source=reportsFixture().production;
  const model={...buildOwnerProductionDocument(source),generatedBy:'Owner / CEO (Account ID 8)'};
  const summary=model.sections.find(section=>section.title==='Stage Performance KPIs');
  await inspect(model,async doc=>{
    const pages=[];
    for(let i=1;i<=doc.numPages;i++)pages.push((await(await doc.getPage(i)).getTextContent()).items.map(item=>item.str).join(' '));
    const page=pages.find(text=>text.includes('Stage Performance KPIs'));
    assert.ok(page);
    for(const row of summary.rows)assert.ok(page.includes(row[0]),row[0]);
    assert.ok(pages.every(text=>!text.includes('Stage Performance KPIs (continued)')));
    assert.ok(pages.join(' ').includes('SYN-JO-001'));
    assert.equal(model.sections.find(section=>section.title==='Completed Stage Records').rows.length,source.performance.completedStages);
  });
});
test('Payments invoice currencies remain whole on one text line, including very large amounts',async()=>{
  const model={...buildOwnerPaymentsDocument(reportsFixture().payments),generatedBy:'Owner / CEO (Account ID 8)'};
  const invoices=model.sections.find(section=>section.title==='Invoice Records - Issued Through Cutoff');
  await inspect(model,async doc=>{
    const invoiceRows=new Map();
    for(let i=1;i<=doc.numPages;i++){
      const items=(await(await doc.getPage(i)).getTextContent()).items;
      const heading=items.find(item=>item.str.startsWith(invoices.title));
      if(!heading)continue;
      const next=items.find(item=>item.str.startsWith('Verified Payment History'));
      const body=items.filter(item=>item.transform[5]<heading.transform[5]&&item.transform[5]>(next?.transform[5]??50));
      for(const row of invoices.rows){
        const reference=body.find(item=>item.str===row[0]);
        if(!reference)continue;
        invoiceRows.set(row[0],true);
        for(const [index,header] of [[5,'Billed'],[6,'Collected'],[7,'Outstanding']]){
          const column=body.find(item=>item.str===header&&item.transform[5]>reference.transform[5]);
          assert.ok(column,header);
          assert.ok(body.some(item=>item.str===row[index]&&Math.abs(item.transform[5]-reference.transform[5])<0.2&&
            Math.abs(item.transform[4]+item.width-column.transform[4]-column.width)<0.2),'Unbroken currency in its invoice row/column: '+row[index]);
        }
      }
    }
    assert.equal(invoiceRows.size,invoices.rows.length);
  });
});

test('Inventory CSV emits strictly validated negative quantities as numeric decimal tokens',()=>{
  const source=reportsFixture().inventory;
  source.movements={...buildMovementReport('2026-12',[{
    id:'2',material:'-100.0000',quantityStatusBefore:'verified',previousQty:'200.0000',newQty:'100.0000',quantityChange:'-100.0000',
    reason:'Job Order material consumption',jobOrderId:'1',jobOrderReference:'SYN-JO-001',unit:'pc',recordedAt:'2026-12-03T02:00:00.000Z'
  }]),generatedAt:source.generatedAt};
  const model=buildOwnerInventoryDocument(source);
  const csv=renderOwnerReportCsv(model);
  assert.match(csv,/"'-100\.0000","2026-12-03 10:00:00 PHT","StockOut",200\.0000,-100\.0000,100\.0000/);
  assert.doesNotMatch(csv,/,"'-100\.0000",100\.0000/);
  const section=model.sections.find(s=>s.title==='Verified Stock Movement Records');
  for(const invalid of ['-1+1','-1E2','-1\t',' -1','+1','=1','@SUM(A1)','-1.00001','1,000.00','1\r\n=1',-1,null]){
    section.rows[0][5]=invalid;
    assert.throws(()=>renderOwnerReportCsv(model),String(invalid));
  }
});
test('Typed CSV quantities preserve decimal strings exactly; untrusted formula text stays protected',()=>{
  const model={title:'CSV Type Regression',month:'2026-12',generatedAt:'2026-12-05T08:00:00.000Z',sections:[{
    kind:'table',title:'Records',columns:[{label:'Quantity',csvType:'decimal-4'},{label:'Untrusted Text'}],
    rows:[['-9007199254740993.1234','-9007199254740993.1234'],['-0.0001','=HYPERLINK("evil")'],['1.2300','\t-1+1']]
  }]};
  const csv=renderOwnerReportCsv(model);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('-9007199254740993.1234,"\'-9007199254740993.1234"'));
  assert.ok(csv.includes('-0.0001,"\'=HYPERLINK(""evil"")"'));
  assert.ok(csv.includes('1.2300,"\'\t-1+1"'));
});
