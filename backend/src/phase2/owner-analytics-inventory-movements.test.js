import test from "node:test";
import assert from "node:assert/strict";
import {
  classifyMovement,
  buildMovementReport,
  createOwnerInventoryMovementService
} from "./owner-analytics-inventory-movements.js";

const restock={
  id:"1",
  reason:"Restocked from supplier",
  quantityStatusBefore:"verified",
  previousQty:"6.0000",
  newQty:"100.0000",
  quantityChange:"94.0000",
  jobOrderId:null,
  recordedAt:"2026-12-05T03:51:02.670Z"
};

const consumption={
  ...restock,id:"2",
  reason:"Job Order material consumption",
  previousQty:"50.0000",
  newQty:"30.0000",
  quantityChange:"-20.0000",
  jobOrderId:"5"
};

test("Verified supplier replenishment is Stock In",()=>{
  assert.equal(classifyMovement(restock),"stockIn");
});

test("JO deductions and shortage supply are Stock Out",()=>{
  assert.equal(classifyMovement(consumption),"stockOut");

  assert.equal(classifyMovement({
    ...consumption,reason:"Production shortage supply"
  }),"stockOut");
});

test("Inconsistent restocking is excluded",()=>{
  assert.equal(classifyMovement({
    ...consumption,reason:"Restocked from supplier",
    jobOrderId:null
  }),"excluded");
});

test("Unknown previous quantity is excluded",()=>{
  assert.equal(classifyMovement({
    ...restock,quantityStatusBefore:"unknown",
    previousQty:null,quantityChange:null
  }),"excluded");
});

test("Corrections, returns and manual consumption are excluded",()=>{
  for(const reason of [
    "Correction","Returned to stock",
    "Physical count / recount","Used in production"
  ]){
    assert.equal(classifyMovement({
      ...restock,reason
    }),"excluded");
  }
});

test("JO linkage and quantity reconciliation are required",()=>{
  assert.equal(classifyMovement({
    ...consumption,jobOrderId:null
  }),"excluded");

  assert.equal(classifyMovement({
    ...restock,quantityChange:"95.0000"
  }),"excluded");
});

test("Monthly totals reconcile with weekly records",()=>{
  const report=buildMovementReport("2026-12",[
    restock,consumption,
    {...restock,id:"3",reason:"Correction"}
  ]);

  assert.deepEqual(report.totals,{
    stockIn:1,stockOut:1,excluded:1
  });

  assert.equal(report.weeks[0].records.length,2);
  assert.equal(report.totalRecords,3);
});

test("Philippine midnight and weekend movements are included",()=>{
  const report=buildMovementReport("2026-12",[
    {...restock,recordedAt:"2026-11-30T16:00:00Z"},
    {...consumption,recordedAt:"2026-12-06T15:59:59Z"},
    {...restock,id:"3",recordedAt:"2026-12-06T16:00:00Z"}
  ]);

  assert.equal(report.weeks[0].start,"2026-12-01");
  assert.equal(report.weeks[0].end,"2026-12-06");
  assert.equal(report.weeks[0].stockOut,1);
  assert.equal(report.weeks[1].stockIn,1);
});

test("Empty reporting month contains zero movements",()=>{
  const report=buildMovementReport("2027-01",[]);
  assert.equal(report.totalRecords,0);
  assert.equal(report.totals.stockIn,0);
});

test("Duplicate records and wrong-month records are rejected",()=>{
  assert.throws(()=>buildMovementReport("2026-12",[restock,restock]));
  assert.throws(()=>buildMovementReport("2026-11",[restock]));
});

test("Invalid reporting filters do not query the database",async()=>{
  let called=false;

  const service=createOwnerInventoryMovementService({
    db:{async getConnection(){called=true;throw Error();}}
  });

  await service.report({month:"2026-13"});
  assert.equal(called,false);
});

test("Service uses bounded read-only queries and releases connection",async()=>{
  const calls=[];

  const connection={
    async query(sql){calls.push(sql);},
    async execute(sql,params){
      assert.match(sql,/LIMIT 20001/);
      assert.match(sql,/stock_movement/);
      assert.equal(params[0],"2026-11-30 16:00:00.000");
      assert.equal(params[1],"2026-12-31 16:00:00.000");
      return [[restock,consumption]];
    },
    async rollback(){calls.push("rollback");},
    release(){calls.push("release");},
    destroy(){calls.push("destroy");}
  };

  const service=createOwnerInventoryMovementService({
    db:{async getConnection(){return connection;}},
    clock:()=>new Date("2026-12-05T10:00:00Z")
  });

  const result=await service.report({month:"2026-12"});

  assert.equal(result.success,true);
  assert.equal(result.data.totals.stockIn,1);
  assert.equal(result.data.totals.stockOut,1);
  assert.ok(calls.some(x=>x.includes("READ ONLY")));
  assert.deepEqual(calls.slice(-2),["rollback","release"]);
});
