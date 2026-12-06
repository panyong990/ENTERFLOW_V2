import test from "node:test";
import assert from "node:assert/strict";
import {
  buildShortageReport,
  createOwnerInventoryShortageService
} from "./owner-analytics-inventory-shortages.js";

const now=new Date("2026-12-05T10:00:00Z");

const pending={
  id:"1",
  jobOrderId:"2",
  materialId:"101",
  material:"Synthetic Material",
  quantityNeeded:"4.0000",
  unit:"pc",
  storedStatus:"pending",
  jobStatus:"in_production",
  archivedAt:null,
  completedAt:null,
  reportedAt:"2026-11-29T18:34:14.200Z",
  suppliedAt:null,
  resolvedAt:null
};

const supplied={
  ...pending,
  id:"2",
  suppliedAt:"2026-11-29T19:15:17.236Z",
  supplyMaterialId:"101",
  supplyJobOrderId:"2",
  supplyReason:"Production shortage supply",
  supplyDeduction:"-4.0000"
};

const resolved={
  ...supplied,
  id:"3",
  storedStatus:"resolved",
  jobStatus:"delivered",
  resolvedAt:"2026-11-29T19:16:49.181Z",
  completedAt:"2026-11-29T19:18:57.649Z"
};

test("Pending and supplied reports remain live across months",()=>{
  for(const month of ["2026-11","2026-12"]){
    const report=buildShortageReport(month,[pending,supplied],now);

    assert.deepEqual(report.counts,{
      pending:1,supplied:1,resolved:0
    });

    assert.equal(report.affectedActiveJobOrders,1);
  }
});

test("Resolved shortages use resolution month",()=>{
  const november=buildShortageReport("2026-11",[resolved],now);
  const december=buildShortageReport("2026-12",[resolved],now);

  assert.equal(november.counts.resolved,1);
  assert.equal(december.counts.resolved,0);
});

test("Resolution duration retains milliseconds",()=>{
  const report=buildShortageReport("2026-11",[resolved],now);

  assert.equal(report.averageResolutionMs,2554981);
  assert.equal(report.records.resolved[0].supplyDurationMs,2463036);
});

test("No resolved reports means unavailable average",()=>{
  const report=buildShortageReport("2026-12",[],now);

  assert.equal(report.averageResolutionMs,null);
  assert.equal(report.affectedActiveJobOrders,0);
});

test("Terminal jobs are excluded from live shortages",()=>{
  const report=buildShortageReport("2026-12",[
    {...pending,jobStatus:"cancelled"},
    {...pending,id:"4",archivedAt:now}
  ],now);

  assert.equal(report.counts.pending,0);
});

test("Invalid supply history is rejected",()=>{
  assert.throws(()=>buildShortageReport("2026-11",[
    {...supplied,supplyDeduction:"-3.0000"}
  ],now));

  assert.throws(()=>buildShortageReport("2026-11",[
    {...resolved,suppliedAt:null}
  ],now));
});

test("Resolution month follows Philippine midnight",()=>{
  const report=buildShortageReport("2026-12",[
    {...resolved,resolvedAt:"2026-11-30T16:00:00.000Z"}
  ],now);

  assert.equal(report.counts.resolved,1);
});

test("Duplicate report identities are rejected",()=>{
  assert.throws(()=>buildShortageReport("2026-11",[
    pending,pending
  ],now));
});

test("Service uses read-only snapshot and bounded source",async()=>{
  const calls=[];

  const c={
    async query(sql){calls.push(sql);},
    async execute(sql,params){
      assert.match(sql,/LIMIT 20001/);
      assert.match(sql,/material_shortage_report/);
      assert.equal(params[1],"2026-11-30 16:00:00.000");
      return [[pending,supplied]];
    },
    async rollback(){calls.push("rollback");},
    release(){calls.push("release");},
    destroy(){calls.push("destroy");}
  };

  const service=createOwnerInventoryShortageService({
    db:{async getConnection(){return c;}},
    clock:()=>now
  });

  const result=await service.report({month:"2026-12"});

  assert.equal(result.success,true);
  assert.equal(result.data.counts.pending,1);
  assert.equal(result.data.counts.supplied,1);
  assert.ok(calls.some(sql=>sql.includes("READ ONLY")));
  assert.deepEqual(calls.slice(-2),["rollback","release"]);
});

test("Invalid month never accesses database",async()=>{
  let called=false;

  const service=createOwnerInventoryShortageService({
    db:{async getConnection(){called=true;throw Error();}},
    clock:()=>now
  });

  const result=await service.report({month:"2026-13"});

  assert.equal(result.success,false);
  assert.equal(called,false);
});
