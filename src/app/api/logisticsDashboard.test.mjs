
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {transformSync} from "esbuild";
import {
  validateOwnerLogisticsReport,
  OWNER_LOGISTICS_METHODS
} from "../components/ownerLogisticsReportModel.mjs";

const source=fs.readFileSync(
  new URL("./logisticsDashboard.ts",import.meta.url),"utf8"
);

const stub=source.replace(
  /import\s*\{\s*api\s*,\s*queryString\s*\}\s*from\s*["']\.\/client["'];?/,
  "const api=async()=>globalThis.__logisticsFixture; const queryString=v=>new URLSearchParams(v).toString();"
);

assert.notEqual(stub,source);

const {getLogisticsDashboard,getLogisticsJobs}=await import(
  "data:text/javascript;base64,"+
  Buffer.from(transformSync(stub,{
    loader:"ts",format:"esm"
  }).code).toString("base64")
);

const job={
  id:"1",reference:"JO-1",client:"Fixture",
  itemSummary:"Filter",currentStage:"In Warehouse",
  dueOn:"2026-12-20"
};

const shipment={
  id:"1",jobReference:"JO-1",client:"Fixture",
  itemSummary:"Filter",quantity:"3.1250",
  method:"Company Vehicle",status:"pending"
};

function dashboard(){
  return {
    metrics:{
      activeDeliveries:"2",inTransit:"1",
      delivered:"1",activeJobs:"1"
    },
    activeDeliveries:[
      {...shipment},
      {...shipment,id:"2",status:"in_transit"}
    ],
    deliveryMethods:[
      {id:"1",label:"Company Vehicle",count:"3"}
    ],
    activeJobs:[{...job}],
    previews:{deliveryLimit:20,jobsLimit:20},
    asOf:"2026-12-06T09:59:28.752Z"
  };
}

async function runDashboard(payload){
  globalThis.__logisticsFixture=payload;
  try{return await getLogisticsDashboard();}
  finally{delete globalThis.__logisticsFixture;}
}

async function runJobs(payload){
  globalThis.__logisticsFixture=payload;
  try{
    return await getLogisticsJobs({
      q:"",page:2,pageSize:20
    });
  }finally{delete globalThis.__logisticsFixture;}
}

test("Valid Logistics dashboard",async()=>{
  const r=dashboard();
  assert.deepEqual(await runDashboard(r),r);
});

const cases=[
  ["Transit exceeds active",r=>r.metrics.inTransit="3"],
  ["Excess method count",r=>r.deliveryMethods[0].count="4"],
  ["Missing method distribution",r=>r.deliveryMethods=[]],
  ["Incomplete shipment preview",r=>r.activeDeliveries.pop()],
  ["Incomplete job preview",r=>r.activeJobs=[]],
  ["Contradictory transit preview",r=>r.activeDeliveries[0].status="in_transit"],
  ["Contradictory pending preview",r=>r.activeDeliveries[1].status="pending"],
  ["Excess quantity precision",r=>r.activeDeliveries[0].quantity="1.00001"],
  ["Zero shipment quantity",r=>r.activeDeliveries[0].quantity="0"],
  ["Missing item summary",r=>r.activeDeliveries[0].itemSummary=null],
  ["Impossible due date",r=>r.activeJobs[0].dueOn="2026-02-30"],
  ["Duplicate shipment",r=>r.activeDeliveries[1].id="1"]
];

for(const [name,mutate] of cases){
  test("Reject: "+name,async()=>{
    const r=dashboard();mutate(r);
    await assert.rejects(()=>runDashboard(r),/Invalid Logistics/);
  });
}

test("Unknown item details remain unavailable",async()=>{
  const r=dashboard();
  r.activeDeliveries[0].quantity=null;
  r.activeDeliveries[0].itemSummary=null;
  assert.deepEqual(await runDashboard(r),r);
});

test("Legitimately limited previews remain valid",async()=>{
  const r=dashboard();
  r.metrics.activeDeliveries="125";
  r.metrics.inTransit="1";
  r.metrics.activeJobs="125";
  r.deliveryMethods[0].count="126";
  r.activeDeliveries=[
    ...r.activeDeliveries,
    ...Array.from({length:18},(_,i)=>({
      ...shipment,id:String(i+3)
    }))
  ];
  r.activeJobs=Array.from({length:20},(_,i)=>({
    ...job,id:String(i+1)
  }));
  assert.deepEqual(await runDashboard(r),r);
});

function jobs(){
  return {
    items:Array.from({length:5},(_,i)=>({
      ...job,id:String(i+21)
    })),
    total:"25",page:2,pageSize:20
  };
}

test("Valid final jobs page",async()=>{
  const r=jobs();
  assert.deepEqual(await runJobs(r),r);
});

test("Reject incomplete second page",async()=>{
  const r=jobs();r.items.pop();
  await assert.rejects(()=>runJobs(r),/Invalid Logistics/);
});

test("Reject excess remaining records",async()=>{
  const r=jobs();r.items.push({...job,id:"26"});
  await assert.rejects(()=>runJobs(r),/Invalid Logistics/);
});

test("Empty out-of-range jobs page is legitimate",async()=>{
  const r={items:[],total:"15",page:2,pageSize:20};
  assert.deepEqual(await runJobs(r),r);
});

function owner(){
  const completed={
    id:"2",jobOrderId:"2",jobOrderReference:"JO-2",
    client:"Fixture",method:"Company Vehicle",status:"delivered",
    estimatedDate:"2026-12-05",dispatchDate:"2026-12-04",
    completedDate:"2026-12-04",timeliness:"on_time"
  };

  return {
    month:"2026-12",timezone:"Asia/Manila",
    generatedAt:"2026-12-06T09:59:28.752Z",
    metrics:{pending:1,inTransit:0,completed:1},
    records:{
      pending:[{...completed,id:"1",status:"pending",
        dispatchDate:null,completedDate:null,timeliness:null}],
      inTransit:[],completed:[completed]
    },
    deliveryMethods:OWNER_LOGISTICS_METHODS.map(method=>({
      method,count:method===completed.method?1:0,
      records:method===completed.method?[{...completed}]:[]
    })),
    undatedCompleted:0
  };
}

function changeCompletion(r,value){
  r.records.completed[0].completedDate=value;
  r.deliveryMethods[0].records[0].completedDate=value;
}

test("Valid CEO Logistics report",()=>{
  const r=owner();
  assert.deepEqual(validateOwnerLogisticsReport(r,r.month),r);
});

const ownerCases=[
  ["Wrong timezone",r=>r.timezone="UTC"],
  ["Completion outside month",r=>changeCompletion(r,"2026-11-30")],
  ["Impossible completion date",r=>changeCompletion(r,"2026-12-32")],
  ["Future completion date",r=>changeCompletion(r,"2026-12-20")],
  ["Incorrect timeliness",r=>{
    r.records.completed[0].timeliness="late";
    r.deliveryMethods[0].records[0].timeliness="late";
  }],
  ["Conflicting method record",r=>r.deliveryMethods[0].records[0].method="Lalamove"],
  ["Pending shipment has timeliness",r=>r.records.pending[0].timeliness="on_time"],
  ["Duplicate shipment identity",r=>r.records.pending[0].id="2"]
];

for(const [name,mutate] of ownerCases){
  test("CEO reject: "+name,()=>{
    const r=owner();mutate(r);
    assert.throws(()=>validateOwnerLogisticsReport(r,r.month),
      /Invalid CEO Logistics/);
  });
}

test("Missing estimate remains unavailable",()=>{
  const r=owner();
  for(const row of [
    r.records.completed[0],r.deliveryMethods[0].records[0]
  ]){
    row.estimatedDate=null;
    row.timeliness="unavailable";
  }
  assert.deepEqual(validateOwnerLogisticsReport(r,r.month),r);
});

test("Completion uses Philippine calendar date",()=>{
  const r=owner();
  r.generatedAt="2026-12-05T17:00:00.000Z";
  changeCompletion(r,"2026-12-06");

  for(const row of [
    r.records.completed[0],r.deliveryMethods[0].records[0]
  ]) row.timeliness="late";

  assert.deepEqual(validateOwnerLogisticsReport(r,r.month),r);
});
