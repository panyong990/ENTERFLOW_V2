import test from "node:test";
import assert from "node:assert/strict";
import {productionTimeliness} from "./ownerProductionTimeliness.mjs";

function check(completedAt,productionDueDate,category="completed"){
  return productionTimeliness(
    {completedAt,productionDueDate},category
  );
}

test("Early completion is on time",()=>{
  assert.equal(check(
    "2026-12-20T08:00:00Z","2026-12-21"
  ).status,"on_time");
});

test("Completion on deadline is on time",()=>{
  assert.equal(check(
    "2026-12-21T15:59:59.999Z","2026-12-21"
  ).status,"on_time");
});

test("Philippine midnight correctly marks late completion",()=>{
  assert.deepEqual(check(
    "2026-12-21T16:00:00Z","2026-12-21"
  ),{
    completedDate:"2026-12-22",
    status:"late"
  });
});

test("Missing completion date is unavailable",()=>{
  assert.equal(check(
    null,"2026-12-21"
  ).status,"unavailable");
});

test("Invalid completion dates are unavailable",()=>{
  assert.equal(check(
    "2026-02-30T08:00:00Z","2026-03-01"
  ).status,"unavailable");
});

test("Missing or invalid deadline is unavailable",()=>{
  for(const due of [null,"2026-02-30"]){
    assert.deepEqual(check(
      "2026-12-21T08:00:00Z",due
    ),{
      completedDate:"2026-12-21",
      status:"unavailable"
    });
  }
});

test("Unfinished jobs have no completion classification",()=>{
  for(const category of ["pending","inProgress","overdue"]){
    assert.equal(check(
      null,"2026-12-21",category
    ).status,"not_completed");
  }
});
