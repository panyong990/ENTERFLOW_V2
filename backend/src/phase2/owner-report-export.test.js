import test from "node:test";
import assert from "node:assert/strict";
import {renderOwnerReportPdf} from "./owner-report-pdf.js";
import {renderOwnerReportCsv} from "./owner-report-csv.js";
import {buildOwnerLogisticsDocument} from "./owner-report-logistics.js";
import {buildLogisticsReport} from "./owner-logistics-calculation.js";
import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";

function fixture(empty=false){

  const shipments=empty?[]:[
    {
      id:"101",
      jobOrderReference:"TEST-JO-101",
      client:'Synthetic Client, Inc.',
      method:"Lalamove",
      handoffEligible:1,
      status:"delivered",
      dispatchDate:"2026-12-03",
      estimatedDate:null,
      completedDate:"2026-12-04"
    },
    {
      id:"102",
      jobOrderReference:"TEST-JO-102",
      client:"Synthetic Client",
      method:"Company Vehicle",
      handoffEligible:1,
      status:"delivered",
      dispatchDate:"2026-12-03",
      estimatedDate:"2026-12-05",
      completedDate:"2026-12-04"
    }
  ];

  return buildOwnerLogisticsDocument({
    ...buildLogisticsReport(
      "2026-12",shipments,"2026-12-05"
    ),
    timezone:"Asia/Manila",
    generatedAt:"2026-12-05T08:00:00.000Z"
  });
}

async function pdfText(model){

  const buffer=await renderOwnerReportPdf(model);

  const document=await getDocument({
    data:new Uint8Array(buffer),
    useSystemFonts:true,
    isEvalSupported:false
  }).promise;

  try{
    const pages=[];

    for(let i=1;i<=document.numPages;i++){
      const page=await document.getPage(i);
      const content=await page.getTextContent();

      pages.push(content.items.map(item=>item.str).join(" "));
    }

    return pages.join(" ");
  }finally{
    await document.destroy();
  }
}

test("Donut uses existing verified method distribution",async()=>{
  const model=fixture();

  assert.equal(model.sections[1].chart,"donut");

  const content=await pdfText(model);

  assert.match(content,/Delivery Method Distribution/);
  assert.match(content,/Company Vehicle/);
  assert.match(content,/Lalamove/);
  assert.equal(content.split("50%").length-1,2);
});

test("Empty donut does not invent shipment percentages",async()=>{
  const content=await pdfText(fixture(true));

  assert.match(content,
    /No completed shipments in this reporting month/);

  assert.doesNotMatch(content,/NaN|Infinity|100%/);
});

test("CSV contains full delivery records and metadata",()=>{
  const csv=renderOwnerReportCsv(fixture());

  assert.equal(csv.charCodeAt(0),0xFEFF);
  assert.match(csv,/"Reporting Period","2026-12"/);
  assert.match(csv,/"Estimated Delivery"/);
  assert.match(csv,/"Timeliness"/);
  assert.match(csv,/"Synthetic Client, Inc\."/);
  assert.match(csv,/"TEST-JO-101"/);
  assert.match(csv,/"TEST-JO-102"/);
  assert.match(csv,/"On Time"/);
});

test("CSV safely escapes quotes and preserves Unicode text",()=>{
  const model=fixture();

  model.sections[2].rows[0][1]=
    'Pe\u00F1a "Manufacturing"';

  const csv=renderOwnerReportCsv(model);

  assert.ok(csv.includes(
    '"Pe\u00F1a ""Manufacturing"""'
  ));
});

test("CSV prevents spreadsheet formula injection",()=>{
  const model=fixture();

  model.sections[2].rows[0][1]="=1+1";

  assert.ok(renderOwnerReportCsv(model)
    .includes("\"'=1+1\""));
});

test("CSV includes a readable empty state",()=>{
  assert.match(
    renderOwnerReportCsv(fixture(true)),
    /No records for this reporting scope/
  );
});

test("CSV rejects incomplete record rows",()=>{
  const model=fixture();

  model.sections[2].rows=[["Incomplete"]];

  assert.throws(()=>renderOwnerReportCsv(model));
});


test("Compact Logistics report uses two readable pages",async()=>{
  const model={
    ...fixture(),
    generatedBy:"Owner / CEO (Account ID 8)"
  };

  const buffer=await renderOwnerReportPdf(model);

  const document=await getDocument({
    data:new Uint8Array(buffer),
    useSystemFonts:true,
    isEvalSupported:false
  }).promise;

  try{
    assert.equal(document.numPages,2);

    const pages=[];

    for(let i=1;i<=document.numPages;i++){

      const page=await document.getPage(i);
      const content=await page.getTextContent();

      pages.push(
        content.items.map(item=>item.str).join(" ")
      );
    }

    assert.match(pages[0],/Shipment Summary/);
    assert.match(pages[0],/Delivery Method Distribution/);

    assert.match(pages[1],/Completed Shipment Records/);
    assert.match(pages[1],/TEST-JO-101/);
    assert.match(pages[1],/TEST-JO-102/);

    assert.match(pages[1],/Pending Shipment Records/);
    assert.match(pages[1],/In-Transit Shipment Records/);

    assert.equal(
      pages[1].split("No records for this reporting scope.").length-1,
      2
    );

    assert.match(pages[1],/not historical month-end snapshots/);

  }finally{
    await document.destroy();
  }
});
