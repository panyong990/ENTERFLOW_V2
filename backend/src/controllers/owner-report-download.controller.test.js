import test from "node:test";
import assert from "node:assert/strict";
import {createOwnerReportDownloadController}
  from "./owner-report-download.controller.js";
import {buildOwnerLogisticsDocument}
  from "../phase2/owner-report-logistics.js";
import {buildLogisticsReport}
  from "../phase2/owner-logistics-calculation.js";

function fixture(){
  return {
    ...buildLogisticsReport("2026-12",[
      {
        id:"101",
        jobOrderReference:"TEST-JO-101",
        client:"Synthetic Client",
        method:"Lalamove",
        handoffEligible:1,
        status:"delivered",
        dispatchDate:"2026-12-03",
        estimatedDate:"2026-12-05",
        completedDate:"2026-12-04"
      }
    ],"2026-12-05"),
    timezone:"Asia/Manila",
    generatedAt:"2026-12-05T08:00:00.000Z"
  };
}

function harness(load){
  let calls=0;
  const headers={};

  const controller=createOwnerReportDownloadController({
    reportKey:"Logistics",
    clock:()=>new Date("2026-12-05T08:00:00Z"),
    load:async query=>{
      calls++;
      return load?load(query):{
        success:true,data:fixture()
      };
    },
    build:buildOwnerLogisticsDocument
  });

  const response={
    statusCode:200,
    body:null,
    set(key,value){
      headers[key]=value;
      return this;
    },
    status(code){
      this.statusCode=code;
      return this;
    },
    json(body){
      this.body=body;
      return this;
    }
  };

  async function run(overrides={}){
    await controller({
      auth:{
        roleCode:"owner",
        accountType:"employee",
        userId:"1"
      },
      query:{month:"2026-12"},
      ...overrides
    },response);

    return response;
  }

  return {run,headers,calls:()=>calls};
}

test("PDF and CSV use one verified report snapshot",async()=>{
  const h=harness();
  const res=await h.run();

  assert.equal(res.statusCode,200);
  assert.equal(h.calls(),1);
  assert.equal(h.headers["Cache-Control"],"no-store");

  const data=res.body.data;

  assert.equal(data.month,"2026-12");
  assert.equal(data.pdf.filename,
    "EnterFlow_Logistics_2026-12.pdf");

  assert.equal(data.csv.filename,
    "EnterFlow_Logistics_2026-12.csv");

  const pdf=Buffer.from(data.pdf.base64,"base64");
  const csv=Buffer.from(data.csv.base64,"base64")
    .toString("utf8");

  assert.equal(pdf.subarray(0,5).toString(),"%PDF-");
  assert.match(csv,/TEST-JO-101/);
  assert.match(csv,/On Time/);
});

test('Concurrent generation is bounded and slots recover after completion',async()=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const load=async()=>{await gate;return {success:true,data:fixture()};};
  const a=harness(load),b=harness(load),c=harness();
  const first=a.run(),second=b.run();
  assert.equal((await c.run()).statusCode,429);
  release();
  assert.equal((await first).statusCode,200);
  assert.equal((await second).statusCode,200);
  assert.equal((await harness().run()).statusCode,200);
});

test("Unauthenticated users cannot export",async()=>{
  const h=harness();
  const res=await h.run({auth:null});

  assert.equal(res.statusCode,401);
  assert.equal(h.calls(),0);
});

test("Other roles and clients cannot export",async()=>{
  for(const auth of [
    {roleCode:"sales",accountType:"employee"},
    {roleCode:"owner",accountType:"client"}
  ]){
    const h=harness();
    const res=await h.run({auth});

    assert.equal(res.statusCode,403);
    assert.equal(h.calls(),0);
  }
});

test("Invalid and future months are rejected",async()=>{
  for(const month of [
    undefined,"2026-99","2027-01",["2026-12"]
  ]){
    const h=harness();
    const res=await h.run({query:{month}});

    assert.equal(res.statusCode,400);
    assert.equal(h.calls(),0);
  }
});

test("Unavailable source never returns partial exports",async()=>{
  const h=harness(()=>({success:false}));
  const res=await h.run();

  assert.equal(res.statusCode,503);
  assert.equal(res.body.data,undefined);
});

test("Inconsistent totals prevent exports",async()=>{
  const input=fixture();
  input.metrics.completed=99;

  const h=harness(()=>({success:true,data:input}));
  const res=await h.run();

  assert.equal(res.statusCode,503);
  assert.equal(res.body.data,undefined);
});
