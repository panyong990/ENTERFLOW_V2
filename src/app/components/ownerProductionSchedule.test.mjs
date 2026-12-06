import test from "node:test";
import assert from "node:assert/strict";

import {
  buildOwnerProductionSchedule,
  loadOwnerProductionSchedule
} from "./ownerProductionSchedule.mjs";

const today = "2026-12-05";

function job(id,date,status,extra={}) {
  return {
    id,
    productionDueDate:date,
    status,
    paused:false,
    ...extra
  };
}

test("December uses Monday to Friday workweeks", () => {
  const report = buildOwnerProductionSchedule(
    [],"2026-12","month",today
  );

  assert.deepEqual(
    report.buckets.map(b => [
      b.start.slice(-2),b.end.slice(-2)
    ]),
    [
      ["01","04"],
      ["07","11"],
      ["14","18"],
      ["21","25"],
      ["28","31"]
    ]
  );

  assert.ok(report.buckets.every(b => b.total === 0));
});

test("Calendar status rules and scheduled totals reconcile", () => {
  const report = buildOwnerProductionSchedule([
    job("1","2026-12-04","ready_for_dispatch",{
      completedAt:"2026-12-04T02:00:00Z"
    }),
    job("2","2026-12-04","in_production"),
    job("3","2026-12-09","in_production"),
    job("4","2026-12-11","prepared"),
    job("5","2026-12-10","cancelled"),
    job("6","2026-12-09","in_production",{
      paused:true
    })
  ],"2026-12","month",today);

  assert.equal(report.scheduled,5);
  assert.equal(report.buckets[0].completed,1);
  assert.equal(report.buckets[0].overdue,1);
  assert.equal(report.buckets[1].inProgress,2);
  assert.equal(report.buckets[1].pending,1);
  assert.equal(report.buckets[1].onHold,1);
});

test("Updated official deadline moves JO to its new week", () => {
  const original = job(
    "1","2026-12-11","prepared"
  );

  const before = buildOwnerProductionSchedule(
    [original],"2026-12","month",today
  );

  const after = buildOwnerProductionSchedule([
    {...original,productionDueDate:"2026-12-14"}
  ],"2026-12","month",today);

  assert.equal(before.buckets[1].pending,1);
  assert.equal(after.buckets[1].pending,0);
  assert.equal(after.buckets[2].pending,1);
  assert.equal(after.scheduled,1);
});

test("Weekend and unknown-status JOs remain visible as exceptions", () => {
  const report = buildOwnerProductionSchedule([
    job("1","2026-12-05","prepared"),
    job("2","2026-12-11","ready_for_dispatch")
  ],"2026-12","month",today);

  assert.equal(report.scheduled,2);
  assert.equal(report.chartTotal,0);
  assert.equal(report.exceptions.length,2);
});

test("Year includes twelve months and future deadlines", () => {
  const report = buildOwnerProductionSchedule([
    job("1","2027-01-04","prepared"),
    job("2","2027-12-31","prepared")
  ],"2027-01","year",today);

  assert.equal(report.buckets.length,12);
  assert.equal(report.buckets[0].pending,1);
  assert.equal(report.buckets[11].pending,1);
});

test("Duplicate job orders are rejected", () => {
  const row = job("1","2026-12-11","prepared");

  assert.throws(() =>
    buildOwnerProductionSchedule(
      [row,row],"2026-12","month",today
    ),
    /duplicate/
  );
});

test("Schedule uses existing Calendar API record filters", async () => {
  const calls = [];

  const list = async (filters) => {
    calls.push(filters);

    return {
      items:[job("1","2026-12-11","prepared")],
      total:1,
      page:filters.page
    };
  };

  const report = await loadOwnerProductionSchedule(
    list,"2026-12","month",
    new AbortController().signal
  );

  assert.equal(report.scheduled,1);
  assert.equal(calls.length,1);
  assert.equal(calls[0].status,"all");
  assert.equal(calls[0].dueFrom,"2026-12-01");
  assert.equal(calls[0].dueTo,"2026-12-31");
});


import {test as manualHoldScheduleTest} from "node:test";

manualHoldScheduleTest("CEO counts manual and shortage holds without duplication",async()=>{
  const assert=(await import("node:assert/strict")).default;
  const {buildOwnerProductionSchedule}=await import(
    "./ownerProductionSchedule.mjs"
  );

  const jobs=[
    {
      id:"101",
      status:"in_production",
      productionDueDate:"2026-12-18",
      paused:false,
      manualHold:true
    },
    {
      id:"102",
      status:"in_production",
      productionDueDate:"2026-12-18",
      paused:true,
      manualHold:true
    },
    {
      id:"103",
      status:"in_production",
      productionDueDate:"2026-12-04",
      paused:false,
      manualHold:true
    }
  ];

  const result=buildOwnerProductionSchedule(
    jobs,"2026-12","month","2026-12-05"
  );

  assert.equal(result.scheduled,3);
  assert.equal(result.buckets.reduce((n,r)=>n+r.onHold,0),3);
  assert.equal(result.buckets.reduce((n,r)=>n+r.overdue,0),1);

  const resumed=buildOwnerProductionSchedule(
    [{...jobs[0],manualHold:false}],
    "2026-12","month","2026-12-05"
  );

  assert.equal(resumed.buckets.reduce((n,r)=>n+r.onHold,0),0);
});
