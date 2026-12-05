import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = name => fs.readFileSync(
  new URL("./" + name, import.meta.url),
  "utf8"
);

test("Operations production and dashboard use dedicated authenticated reads", () => {
  const workspace = read("RealRoleWorkspace.tsx");
  const dashboard = read("Dashboard.tsx");
  const hook = read("operations/useOperationsDashboard.ts");

  assert.match(workspace, /route === "production" && role === "operations"\) return <OperationsProductionFloor \/>/);
  assert.match(read("OperationsProductionFloor.tsx"), /useProductionJobOrders/);
  assert.match(dashboard, /useOperationsDashboard\(realMode && role === 'operations'\)/);
  assert.match(dashboard, /operationsDashboard\.data\?\.metrics/);
  assert.match(hook, /getOperationsDashboard\(controller\.signal\)/);
  assert.match(hook, /request\.current\?\.abort\(\)/);
});

test("Operations dashboard distinguishes unavailable records from actual results and supports Retry", () => {
  const dashboard = read("Dashboard.tsx");
  const hook = read("operations/useOperationsDashboard.ts");

  assert.match(dashboard, /operationsDashboard\.loading/);
  assert.match(dashboard, /operationsDashboard\.error/);
  assert.match(dashboard, /onClick=\{operationsDashboard\.refresh\}/);
  assert.match(dashboard, /unavailable=\{realMode && !operationsDashboard\.data\}/);
  assert.match(dashboard, /operationsDashboard\.data\.issues\.openComplete/);
  assert.match(dashboard, /operationsDashboard\.data\.issues\.resolvedComplete/);
  assert.match(hook, /data: enabled && state\.key === key \? state\.data : null/);
  assert.match(hook, /if \(!controller\.signal\.aborted\)/);
});
