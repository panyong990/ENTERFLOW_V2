import test from "node:test";
import assert from "node:assert/strict";
import { buildOperationsSummaryCsv } from "./operationsSummaryExport.mjs";

const time = new Date("2026-12-06T00:00:00Z");

const data = {
  metrics: {
    activeOrders: 12,
    productionJobs: 5,
    inventoryAlerts: 3,
    activeDeliveries: 2
  },
  inventory: {
    complete: false,
    unverifiedItems: 4
  },
  issues: {
    openComplete: true,
    resolvedComplete: false
  }
};

test("exports authorized operational metrics exactly", () => {
  const csv = buildOperationsSummaryCsv(data, time);

  assert.ok(csv.includes('"Active orders","12"'));
  assert.ok(csv.includes('"Production job orders","5"'));
  assert.ok(csv.includes('"Inventory alerts","3"'));
  assert.ok(csv.includes('"Active deliveries","2"'));
  assert.ok(csv.includes(time.toISOString()));
});

test("preserves incomplete inventory and issue coverage", () => {
  const csv = buildOperationsSummaryCsv(data, time);

  assert.ok(csv.includes('"Inventory coverage","Partial"'));
  assert.ok(csv.includes('"Unverified inventory items","4"'));
  assert.ok(csv.includes('"Open issue coverage","Complete"'));
  assert.ok(csv.includes('"Recently resolved issue coverage","Partial"'));
});

test("distinguishes zero from missing and invalid data", () => {
  const csv = buildOperationsSummaryCsv({
    metrics: {
      activeOrders: 0,
      productionJobs: null,
      inventoryAlerts: -1
    }
  }, time);

  assert.ok(csv.includes('"Active orders","0"'));
  assert.ok(csv.includes('"Production job orders","Unavailable"'));
  assert.ok(csv.includes('"Inventory alerts","Unavailable"'));
  assert.ok(csv.includes('"Active deliveries","Unavailable"'));
});

test("rejects unavailable operational snapshots", () => {
  assert.throws(() => buildOperationsSummaryCsv(null, time));
  assert.throws(() => buildOperationsSummaryCsv({}, time));
});

test("does not expose unrelated financial or customer fields", () => {
  const csv = buildOperationsSummaryCsv({
    ...data,
    revenue: 999999,
    password: "PRIVATE_SECRET",
    customerName: "=UNSAFE_FORMULA",
    metrics: {
      ...data.metrics,
      profit: 555555
    }
  }, time);

  for (const value of [
    "999999", "PRIVATE_SECRET", "UNSAFE_FORMULA", "555555"
  ]) {
    assert.ok(!csv.includes(value));
  }
});

test("does not export malformed metric strings as formulas", () => {
  const csv = buildOperationsSummaryCsv({
    metrics: {
      activeOrders: "=1+1",
      productionJobs: Infinity,
      inventoryAlerts: 1.5
    }
  }, time);

  assert.ok(!csv.includes("=1+1"));
  assert.ok(csv.includes('"Active orders","Unavailable"'));
});