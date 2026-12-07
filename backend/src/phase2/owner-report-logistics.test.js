import test from "node:test";
import assert from "node:assert/strict";
import {buildOwnerLogisticsDocument} from "./owner-report-logistics.js";
import {buildLogisticsReport} from "./owner-logistics-calculation.js";
import {renderOwnerReportPdf} from "./owner-report-pdf.js";
import {getDocument} from "pdfjs-dist/legacy/build/pdf.mjs";

function shipment(id,overrides={}){
  return {
    id,
    jobOrderId:id,
    jobOrderReference:"TEST-JO-"+id,
    client:"Synthetic Client",
    method:"Company Vehicle",
    handoffEligible:1,
    status:"delivered",
    dispatchDate:"2026-12-03",
    estimatedDate:"2026-12-05",
    completedDate:"2026-12-04",
    ...overrides
  };
}

function fixture(month="2026-12",rows=[
  shipment("101"),
  shipment("102",{
    method:"Lalamove",
    estimatedDate:null
  }),
  shipment("103",{
    status:"pending",
    dispatchDate:null,
    estimatedDate:null,
    completedDate:null
  }),
  shipment("104",{
    status:"in_transit",
    completedDate:null
  }),
  shipment("105",{
    dispatchDate:"2026-11-29",
    estimatedDate:"2026-11-30",
    completedDate:"2026-11-30"
  })
]){
  return {
    ...buildLogisticsReport(month,rows,"2026-12-05"),
    timezone:"Asia/Manila",
    generatedAt:"2026-12-05T08:00:00.000Z"
  };
}

test("Report matches all three verified shipment KPIs",()=>{
  const input=fixture();
  const result=buildOwnerLogisticsDocument(input);

  assert.deepEqual(
    result.sections[0].rows.map(row=>row[1]),
    [1,1,2]
  );

  assert.deepEqual(
    result.sections[1].rows.map(row=>row[1]),
    [1,1,0,0,0]
  );

  assert.equal(result.sections[2].rows.length,2);
  assert.equal(result.sections[3].rows.length,1);
  assert.equal(result.sections[4].rows.length,1);
});

test("All eight delivery columns are preserved",()=>{
  const result=buildOwnerLogisticsDocument(fixture());
  const records=result.sections[2];

  assert.equal(records.columns.length,8);

  assert.deepEqual(records.rows[0],[
    "TEST-JO-101",
    "Synthetic Client",
    "Company Vehicle",
    "2026-12-03",
    "2026-12-05",
    "2026-12-04",
    "Delivered",
    "On Time"
  ]);

  assert.equal(records.rows[1][4],"N/A");
  assert.equal(records.rows[1][7],"N/A");
});

test("Historical month excludes later completed shipments",()=>{
  const result=buildOwnerLogisticsDocument(
    fixture("2026-11")
  );

  assert.equal(result.sections[2].rows.length,1);

  assert.equal(
    result.sections[2].rows[0][0],
    "TEST-JO-105"
  );

  assert.deepEqual(
    result.sections[0].rows.map(row=>row[1]),
    [1,1,1]
  );
});

test("Empty month preserves real zeros and empty tables",()=>{
  const result=buildOwnerLogisticsDocument(
    fixture("2026-12",[])
  );

  assert.deepEqual(
    result.sections[0].rows.map(row=>row[1]),
    [0,0,0]
  );

  assert.equal(result.sections[2].rows.length,0);
});

test("Inconsistent shipment totals are rejected",()=>{
  const input=fixture();
  input.metrics.completed=99;

  assert.throws(()=>buildOwnerLogisticsDocument(input));
});

test("Inconsistent delivery method distribution is rejected",()=>{
  const input=fixture();
  input.deliveryMethods[0].count=99;

  assert.throws(()=>buildOwnerLogisticsDocument(input));
});

test("Duplicate records are rejected",()=>{
  const input=fixture();

  input.records.completed.push(input.records.completed[0]);
  input.metrics.completed++;

  assert.throws(()=>buildOwnerLogisticsDocument(input));
});

test("Unverified completion dates are disclosed",()=>{
  const input=fixture("2026-12",[
    shipment("201",{completedDate:null})
  ]);

  const result=buildOwnerLogisticsDocument(input);

  assert.match(
    result.sections.at(-1).text,
    /completion dates could not be verified/
  );

  assert.equal(result.sections[2].rows.length,0);
});

test("Generated PDF contains every applicable shipment",async()=>{
  const model=buildOwnerLogisticsDocument(fixture());
  const buffer=await renderOwnerReportPdf(model);

  const pdf=await getDocument({
    data:new Uint8Array(buffer),
    useSystemFonts:true,
    isEvalSupported:false
  }).promise;

  try{
    const pages=[];

    for(let i=1;i<=pdf.numPages;i++){
      const page=await pdf.getPage(i);
      const content=await page.getTextContent();

      pages.push(content.items.map(item=>item.str).join(" "));
    }

    const content=pages.join(" ");

    for(const id of ["101","102","103","104"]){
      assert.ok(content.includes("TEST-JO-"+id));
    }

    assert.ok(!content.includes("TEST-JO-105"));
    assert.match(content,/On Time/);
    assert.match(content,/N\/A/);
    assert.match(content,/December 2026/);
    assert.match(content,/not historical month-end snapshots/);

  }finally{
    await pdf.destroy();
  }
});


function updateExportShipment(input,field,value){
  const record=input.records.completed[0];
  const id=record.id;

  record[field]=value;

  for(const group of input.deliveryMethods){
    for(const row of group.records){
      if(row.id===id) row[field]=value;
    }
  }
}

test("Reject completion after report generation",()=>{
  const input=fixture();

  updateExportShipment(input,"completedDate","2026-12-20");
  updateExportShipment(input,"timeliness","late");

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Reject incorrect delivery timeliness",()=>{
  const input=fixture();

  updateExportShipment(input,"timeliness","late");

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Reject conflicting delivery method records",()=>{
  const input=structuredClone(fixture());

  // Separate the method copy from the canonical record,
  // as happens after JSON serialization.
  input.deliveryMethods=JSON.parse(
    JSON.stringify(input.deliveryMethods)
  );

  input.deliveryMethods[0].records[0].method="Lalamove";

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Reject completion timeliness for pending shipments",()=>{
  const input=fixture();

  input.records.pending[0].timeliness="on_time";

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Reject future dispatch dates",()=>{
  const input=fixture();

  updateExportShipment(input,"dispatchDate","2026-12-20");

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Reject future reporting months",()=>{
  const input=fixture("2027-01",[]);

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Reject invalid report timestamp calendar dates",()=>{
  const input=fixture();

  input.generatedAt="2026-02-30T08:00:00.000Z";

  assert.throws(()=>buildOwnerLogisticsDocument(input),
    /Invalid Logistics report data/);
});

test("Export respects Philippine midnight",()=>{
  const input=fixture("2026-12",[
    shipment("301",{
      completedDate:"2026-12-06"
    })
  ]);

  const rows=[
    shipment("301",{
      completedDate:"2026-12-06"
    })
  ];

  const actual={
    ...buildLogisticsReport("2026-12",rows,"2026-12-06"),
    timezone:"Asia/Manila",
    generatedAt:"2026-12-05T17:00:00.000Z"
  };

  const result=buildOwnerLogisticsDocument(actual);

  assert.equal(result.sections[2].rows.length,1);
  assert.equal(result.sections[2].rows[0][5],"2026-12-06");
  assert.equal(result.sections[2].rows[0][7],"Late");
});

test("Client pickup has no delivery timeliness in export",()=>{
  const input=fixture("2026-12",[
    shipment("302",{
      method:"Client Pick-up",
      status:"picked_up",
      estimatedDate:null
    })
  ]);

  const result=buildOwnerLogisticsDocument(input);

  assert.equal(result.sections[2].rows[0][6],"Picked Up");
  assert.equal(result.sections[2].rows[0][7],"N/A");
});
