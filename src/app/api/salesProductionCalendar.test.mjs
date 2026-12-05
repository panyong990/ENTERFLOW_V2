import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { transformSync } from "esbuild";

const require = createRequire(import.meta.url);

function loadAdapter() {
  const source = readFileSync(new URL("./salesProductionCalendar.js", import.meta.url), "utf8");
  const compiled = transformSync(source, { loader: "js", format: "cjs" });
  const module = new Module(new URL("./salesProductionCalendar.fixture.cjs", import.meta.url).pathname);
  module.paths = require.resolve.paths("react");
  module.require = request => request === "./client" ? {
    api: (path, options) => ({ path, options }),
    queryString: values => new URLSearchParams(Object.entries(values).map(([key, value]) => [key, String(value)])).toString()
  } : require(request);
  module._compile(compiled.code, "salesProductionCalendar.fixture.cjs");
  return module.exports;
}

test("Sales calendar adapter uses the narrow authenticated endpoint and carries month paging", () => {
  const { salesProductionCalendarPath, listSalesProductionCalendarJobs } = loadAdapter();
  const signal = new AbortController().signal;
  const filters = { dueFrom: "2026-12-01", dueTo: "2026-12-31", page: 1, pageSize: 100 };
  assert.equal(salesProductionCalendarPath(filters), "/api/sales/production-calendar?dueFrom=2026-12-01&dueTo=2026-12-31&page=1&pageSize=100");
  assert.deepEqual(listSalesProductionCalendarJobs(filters, signal), {
    path: salesProductionCalendarPath(filters), options: { signal }
  });
});
