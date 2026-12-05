import test from "node:test";
import assert from "node:assert/strict";

import {
  deliveryTimeliness,
  buildLogisticsReport
} from "./owner-logistics-calculation.js";

const row={
  id:"1",
  jobOrderId:"1",
  method:"Company Vehicle",
  status:"delivered",
  estimatedDate:"2026-12-04",
  completedDate:"2026-12-04",
  handoffEligible:true
};

test("Company vehicle completed on estimated date",()=>{
  assert.equal(deliveryTimeliness(row),"on_time");
});

test("Early delivery is on time",()=>{
  assert.equal(deliveryTimeliness({
    ...row,completedDate:"2026-12-03"
  }),"on_time");
});

test("Late company delivery",()=>{
  assert.equal(deliveryTimeliness({
    ...row,completedDate:"2026-12-05"
  }),"late");
});

test("Missing estimated date is unavailable",()=>{
  assert.equal(deliveryTimeliness({
    ...row,estimatedDate:null
  }),"unavailable");
});

test("Invalid calendar date is unavailable",()=>{
  assert.equal(deliveryTimeliness({
    ...row,estimatedDate:"2026-02-30"
  }),"unavailable");
});

test("Third-party delivery uses available estimate",()=>{
  assert.equal(deliveryTimeliness({
    ...row,method:"Lalamove"
  }),"on_time");
});

test("Client pickup has no delivery timeliness",()=>{
  assert.equal(deliveryTimeliness({
    ...row,method:"Client Pick-up",status:"picked_up"
  }),null);
});

test("Unfinished shipments have no timeliness",()=>{
  for(const status of ["pending","in_transit"]){
    assert.equal(deliveryTimeliness({...row,status}),null);
  }
});

test("Live statuses and monthly completed shipments",()=>{
  const report=buildLogisticsReport("2026-12",[
    row,
    {...row,id:"2",method:"Lalamove"},
    {...row,id:"3",status:"pending"},
    {...row,id:"4",status:"in_transit"},
    {...row,id:"5",status:"cancelled"},
    {...row,id:"6",completedDate:"2026-11-30"},
    {...row,id:"7",handoffEligible:false,status:"pending"},
    {...row,id:"8",method:"Client Pick-up",status:"picked_up"}
  ],"2026-12-05");

  assert.deepEqual(report.metrics,{
    pending:1,inTransit:1,completed:3
  });

  assert.deepEqual(
    report.deliveryMethods.map(m=>m.count),
    [1,1,0,0,1]
  );
});

test("Future completion dates are excluded",()=>{
  const report=buildLogisticsReport("2026-12",[
    {...row,completedDate:"2026-12-20"}
  ],"2026-12-05");

  assert.equal(report.metrics.completed,0);
});

test("Undated completed shipment is not invented",()=>{
  const report=buildLogisticsReport("2026-12",[
    {...row,completedDate:null}
  ],"2026-12-05");

  assert.equal(report.metrics.completed,0);
  assert.equal(report.undatedCompleted,1);
});

test("Duplicate shipment records are rejected",()=>{
  assert.throws(()=>buildLogisticsReport(
    "2026-12",[row,row],"2026-12-05"
  ));
});

test("Invalid reporting month is rejected",()=>{
  assert.throws(()=>buildLogisticsReport(
    "2026-13",[],"2026-12-05"
  ));
});
