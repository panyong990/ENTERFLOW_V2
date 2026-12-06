import test from "node:test";
import assert from "node:assert/strict";
import {renderOwnerReportPdf} from "./owner-report-pdf.js";
import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";

const report={
  title:"Logistics Report",
  month:"2026-12",
  generatedAt:"2026-12-05T08:00:00.000Z",
  sections:[
    {
      kind:"table",
      title:"Shipment Summary",
      columns:[
        {label:"Metric"},
        {label:"Count"}
      ],
      rows:[
        ["Pending Shipments",0],
        ["In Transit",0],
        ["Completed Shipments",2]
      ]
    },
    {
      kind:"table",
      title:"Delivery Records",
      columns:[
        {label:"JO Reference"},
        {label:"Client",weight:1.5},
        {label:"Method"},
        {label:"Completion Date"},
        {label:"Status"}
      ],
      rows:[
        ["TEST-JO-0001","Synthetic Client",
          "Lalamove","Dec 4, 2026","Delivered"],
        ["TEST-JO-0002","Synthetic Client",
          "Company Vehicle","Dec 4, 2026","Delivered"]
      ]
    },
    {
      kind:"note",
      text:"Live statuses reflect the report generation time."
    }
  ]
};

async function inspect(buffer){
  assert.equal(buffer.subarray(0,5).toString(),"%PDF-");

  const document=await getDocument({
    data:new Uint8Array(buffer),
    useSystemFonts:true,
    isEvalSupported:false
  }).promise;

  const pages=[];

  try{
    for(let i=1;i<=document.numPages;i++){
      const page=await document.getPage(i);
      const content=await page.getTextContent();

      pages.push(content.items.map(item=>item.str).join(" "));
    }

    return pages;
  }finally{
    await document.destroy();
  }
}

test("PDF contains branding, period and actual input records",async()=>{
  const pages=await inspect(await renderOwnerReportPdf(report));
  const content=pages.join(" ");

  assert.match(content,/ENTER-FLOW/);
  assert.match(content,/Logistics Report/);
  assert.match(content,/December 2026/);
  assert.match(content,/TEST-JO-0001/);
  assert.match(content,/TEST-JO-0002/);
  assert.match(content,/Completed Shipments/);
  assert.match(content,/Confidential/);
});

test("Multi-page reports retain all records and repeated headers",async()=>{
  const input=structuredClone(report);

  input.sections[1].rows=Array.from(
    {length:120},(_,i)=>[
      "TEST-ROW-"+String(i+1).padStart(3,"0"),
      "Synthetic Manufacturing Client",
      "Company Vehicle","Dec 4, 2026","Delivered"
    ]
  );

  const pages=await inspect(await renderOwnerReportPdf(input));
  const content=pages.join(" ");

  assert.ok(pages.length>1);

  for(const [index,page] of pages.entries()){
    assert.ok(page.includes("Page "+(index+1)+" of "+pages.length));
    assert.ok(page.includes("JO Reference"));
  }

  for(let i=1;i<=120;i++){
    const id="TEST-ROW-"+String(i).padStart(3,"0");
    assert.equal(content.split(id).length-1,1,id);
  }
});

test("Empty report has a readable empty state",async()=>{
  const input=structuredClone(report);
  input.sections[1].rows=[];

  const pages=await inspect(await renderOwnerReportPdf(input));

  assert.match(
    pages.join(" "),
    /No records for this reporting scope/
  );
});

test("Invalid report is rejected",async()=>{
  await assert.rejects(
    renderOwnerReportPdf({...report,month:"2026-99"})
  );
});

test("Malformed table rows are rejected",async()=>{
  const input=structuredClone(report);
  input.sections[1].rows=[["Incomplete row"]];

  await assert.rejects(renderOwnerReportPdf(input));
});
