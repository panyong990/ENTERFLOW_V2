import assert from "node:assert/strict";
import test from "node:test";
import { allowedFor, isAllowedWorkspaceRoute } from "../role-access.js";
import {
  activeProductionJob, groupProductionDeadlines, manilaToday, monthlyProductionCounts, previewDayJobs,
  productionDateLabel, productionMonth, productionStatus, readProductionCalendarRecords, shiftProductionMonth
} from "./productionCalendarModel.mjs";

test("Calendar subroute is limited to Production and read-only Operations", () => {
  for (const role of [...Object.keys(allowedFor), "client", "unknown"]) {
    assert.equal(isAllowedWorkspaceRoute(role, "production-calendar"), role === "production" || role === "operations", role);
  }
  assert.equal(isAllowedWorkspaceRoute("operations", "production"), true);
  assert.equal(isAllowedWorkspaceRoute("sales", "production"), false);
  assert.equal(isAllowedWorkspaceRoute("production", "inventory"), false);
});

test("full-month counters use eligible recorded deadlines and count overdue as active", () => {
  const jobs = [
    { status: "prepared", productionDueDate: "2026-12-02" },
    { status: "in_production", paused: true, productionDueDate: "2026-12-11" },
    { status: "ready_for_dispatch", productionDueDate: "2026-12-08", completedAt: "2027-01-02T01:00:00Z" },
    { status: "in_production", productionDueDate: "2026-12-05", allStagesCompleted: true },
    { status: "cancelled", productionDueDate: "2026-12-02" },
    { status: "delivered", productionDueDate: "2026-11-30", completedAt: "2026-12-03T00:00:00Z" },
    { status: "ready_for_dispatch", productionDueDate: "2026-12-12" },
    { status: "prepared", productionDueDate: null }
  ];
  assert.deepEqual(monthlyProductionCounts(jobs, "2026-12-05", productionMonth("2026-12")), {
    scheduled: 5, active: 3, completed: 1, overdue: 1
  });
});

test("monthly grid starts Monday, spans complete weeks, and handles leap-year and year boundaries", () => {
  const february = productionMonth("2024-02");
  assert.equal(february.dueTo, "2024-02-29");
  assert.equal(february.days[0].key, "2024-01-29");
  assert.equal(february.days.at(-1).key, "2024-03-03");
  assert.equal(february.days.length % 7, 0);
  assert.equal(february.days.filter(day => day.inMonth).length, 29);
  assert.equal(productionMonth("2026-12").days.at(-1).key, "2027-01-03");
  assert.equal(productionMonth("2026-08").days.length, 42);
  assert.equal(shiftProductionMonth("2026-12", 1), "2027-01");
  assert.equal(shiftProductionMonth("2027-01", -1), "2026-12");
});

test("Manila civil deadlines remain distinct from actual completion timestamps", () => {
  assert.equal(manilaToday(new Date("2026-12-04T16:00:00Z")), "2026-12-05");
  assert.equal(productionDateLabel("2026-12-04"), "Dec 4, 2026");
  assert.equal(productionDateLabel("2026-12-04T16:00:00Z", true), "Dec 5, 2026");
});

test("same-day jobs keep all matching records, show two events and count the remainder", () => {
  const date = "2026-12-12";
  const jobs = [
    { id: "11", status: "prepared", productionDueDate: date },
    { id: "12", status: "in_production", productionDueDate: date },
    { id: "13", status: "in_production", paused: true, productionDueDate: date },
    { id: "14", status: "ready_for_dispatch", productionDueDate: date, completedAt: "2026-12-05T00:00:00Z" },
    { id: "15", status: "cancelled", productionDueDate: date }
  ];
  const all = groupProductionDeadlines(jobs, "all", "2026-12-05").get(date);
  assert.deepEqual(all, jobs.slice(0, 4));
  assert.deepEqual(previewDayJobs(all), { visible: jobs.slice(0, 2), overflow: 2 });
  assert.deepEqual(groupProductionDeadlines(jobs, "completed", "2026-12-05").get(date), [jobs[3]]);
  assert.deepEqual(groupProductionDeadlines(jobs, "hold", "2026-12-05").get(date), [jobs[2]]);
  assert.equal(productionStatus(jobs[2], "2026-12-13"), "overdue");
  assert.equal(productionStatus({ ...jobs[3], status: "unknown" }, "2026-12-13"), "unknown");
  assert.deepEqual(jobs.map(activeProductionJob), [true, true, true, false, false]);
});

test("calendar pages use the exact month and search query, and deadlines only request active states", async () => {
  const calls = [];
  const controller = new AbortController();
  const jobs = Array.from({ length: 205 }, (_, index) => ({ id: String(index + 1), status: "prepared" }));
  const list = async (filters, signal) => {
    assert.equal(signal, controller.signal);
    calls.push(filters);
    const selected = filters.status === "in_production" ? [] : jobs;
    const offset = (filters.page - 1) * filters.pageSize;
    return { items: selected.slice(offset, offset + filters.pageSize), total: selected.length, page: filters.page };
  };
  assert.deepEqual(await readProductionCalendarRecords(list, { mode: "calendar", month: "2026-12", search: "JO-005" }, controller.signal), jobs);
  assert.deepEqual(calls.map(call => call.page), [1, 2, 3]);
  assert.ok(calls.every(call => call.status === "all" && call.dueFrom === "2026-12-01" && call.dueTo === "2026-12-31" && call.q === "JO-005"));
  calls.length = 0;
  assert.deepEqual(await readProductionCalendarRecords(list, { mode: "deadlines" }, controller.signal), jobs);
  assert.deepEqual(calls.map(call => call.status), ["prepared", "prepared", "prepared", "in_production"]);
  assert.ok(calls.every(call => !("dueFrom" in call) && !("q" in call)));
});

test("pagination rejects incomplete snapshots and cancels before requesting another page", async () => {
  const scope = { mode: "calendar", month: "2026-12" };
  const controller = new AbortController();
  await assert.rejects(readProductionCalendarRecords(async () => ({ items: [], total: 1, page: 1 }), scope, controller.signal), /Incomplete/);
  let called = 0;
  const list = async () => {
    called++;
    controller.abort();
    return { items: Array.from({ length: 100 }, (_, index) => ({ id: String(index + 1) })), total: 101, page: 1 };
  };
  await assert.rejects(readProductionCalendarRecords(list, scope, controller.signal), { name: "AbortError" });
  assert.equal(called, 1);
});


test("manual stage hold is recognized by the shared calendar status",()=>{
  const job={
    status:"in_production",
    productionDueDate:"2026-12-18",
    paused:false,
    manualHold:true
  };

  assert.equal(
    productionStatus(job,"2026-12-05"),
    "hold"
  );

  assert.equal(
    productionStatus({...job,manualHold:false},"2026-12-05"),
    "progress"
  );

  assert.equal(
    productionStatus({...job,manualHold:false,paused:true},"2026-12-05"),
    "hold"
  );

  assert.equal(
    productionStatus({...job,paused:true},"2026-12-05"),
    "hold"
  );
});

test("manual hold does not hide overdue production",()=>{
  assert.equal(productionStatus({
    status:"in_production",
    productionDueDate:"2026-12-04",
    manualHold:true,
    paused:false
  },"2026-12-05"),"overdue");
});

test("manual holds appear in the existing Calendar hold filter",()=>{
  const job={
    id:"101",
    status:"in_production",
    productionDueDate:"2026-12-18",
    manualHold:true,
    paused:false
  };

  const grouped=groupProductionDeadlines(
    [job],"hold","2026-12-05"
  );

  assert.deepEqual(
    grouped.get("2026-12-18"),[job]
  );
});
