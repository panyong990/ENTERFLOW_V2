import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { allowedFor, frontendModulesForRole, hasMatchingDatabaseModules, isAllowedWorkspaceRoute, landingFor, resolveWorkspaceRoute, roleConfigurationWarnings } from "./role-access.js";

test("Admin comparison uses frontend navigation and preserves backend configuration warnings", () => {
  const roles = [...Object.keys(allowedFor), "client"].map(code => ({
    code,
    label: code === "client" ? "Client" : code[0].toUpperCase() + code.slice(1),
    permissions: { dashboard: ["read"] },
  }));
  assert.deepEqual(frontendModulesForRole("client"), ["client"]);
  assert.deepEqual(frontendModulesForRole("sales"), allowedFor.sales);
  assert.equal(frontendModulesForRole("unsupported"), null);
  assert.deepEqual(roleConfigurationWarnings(roles), []);
  assert.deepEqual(roleConfigurationWarnings(roles.filter(role => role.code !== "owner"), ["Missing database role: owner"]), ["Missing database role: owner"]);
  const invalid = roleConfigurationWarnings([...roles, { code: "unexpected", label: "Unexpected", permissions: [] }]);
  assert.ok(invalid.some(message => message.includes("No frontend navigation mapping")));
  assert.ok(invalid.some(message => message.includes("permission metadata is invalid")));
});

test("Admin page reads backend actions while deriving module display from frontend navigation", async () => {
  const page = await readFile(new URL("./components/RolesPermissions.tsx", import.meta.url), "utf8");
  assert.match(page, /frontendModulesForRole\(staffRole\)/);
  assert.match(page, /source\?\.permissions/);
  assert.match(page, /Client uses a separate portal/);
  assert.doesNotMatch(page, /hasMatchingDatabaseModules/);
  assert.doesNotMatch(page, /Backend role response does not include module lists/);
});

test("Operations cannot access client management, rejection history or Settings", () => {
  for (const role of ["operations"]) {
    const databaseModules = [...allowedFor[role]].reverse();
    const routesBefore = [...allowedFor[role]];
    const modulesBefore = [...databaseModules];
    assert.equal(hasMatchingDatabaseModules(role, databaseModules), true);
    assert.equal(isAllowedWorkspaceRoute(role, "inquiry-rejections"), false);
    assert.equal(isAllowedWorkspaceRoute(role, "clients"), false);
    assert.equal(isAllowedWorkspaceRoute(role, "settings"), false);
    assert.equal(resolveWorkspaceRoute(role, "settings"), "dashboard");
    assert.equal(hasMatchingDatabaseModules(role, [...databaseModules, "settings"]), false);
    assert.equal(frontendModulesForRole(role).includes("settings"), false);
    assert.equal(resolveWorkspaceRoute(role, "clients"), "dashboard");
    assert.equal(hasMatchingDatabaseModules(role, [...databaseModules, "clients"]), false);
    for (const route of ["dashboard", "sales", "production", "inventory", "waybill", "logistics", "notifications"]) {
      assert.equal(isAllowedWorkspaceRoute(role, route), true);
    }
    assert.deepEqual(allowedFor[role], routesBefore);
    assert.deepEqual(databaseModules, modulesBefore);
    for (const missing of databaseModules) {
      assert.equal(hasMatchingDatabaseModules(role, databaseModules.filter(code => code !== missing)), false, `${role}: missing ${missing}`);
    }
    assert.equal(hasMatchingDatabaseModules(role, [...databaseModules, "unexpected-module"]), false);
    assert.equal(hasMatchingDatabaseModules(role, [...databaseModules, "inquiry-rejections"]), false, "unexpected database registration remains detectable");
  }
});

test("Owner restores MAIN navigation and stale rejection links resolve to Analytics", () => {
  assert.equal(landingFor.owner, "analytics");
  assert.deepEqual(allowedFor.owner, ["analytics", "clients", "users", "notifications", "settings"]);
  assert.equal(isAllowedWorkspaceRoute("owner", "inquiry-rejections"), false);
  assert.equal(resolveWorkspaceRoute("owner", "inquiry-rejections"), "analytics");
  assert.equal(resolveWorkspaceRoute("operations", "inquiry-rejections"), "dashboard");
  for (const route of allowedFor.owner) {
    assert.equal(resolveWorkspaceRoute("owner", route), route);
    assert.equal(isAllowedWorkspaceRoute("owner", route), true);
  }
});

test("other roles retain exact module comparisons and the existing Logistics subroute exception", () => {
  for (const role of Object.keys(allowedFor).filter(role => !["owner", "operations"].includes(role))) {
    const databaseModules = [...allowedFor[role]].reverse();
    assert.equal(hasMatchingDatabaseModules(role, databaseModules), true, role);
    for (const missing of databaseModules) {
      assert.equal(hasMatchingDatabaseModules(role, databaseModules.filter(code => code !== missing)), false, `${role}: missing ${missing}`);
    }
    assert.equal(hasMatchingDatabaseModules(role, [...databaseModules, "inquiry-rejections"]), false, role);
    assert.equal(isAllowedWorkspaceRoute(role, "inquiry-rejections"), false, role);
  }
  assert.equal(hasMatchingDatabaseModules("logistics", [...allowedFor.logistics, "logistics-active-jobs"]), true);
  assert.equal(hasMatchingDatabaseModules("logistics", ["logistics-active-jobs"]), false);
  assert.equal(hasMatchingDatabaseModules("unknown", []), false);
});

test("Sales Manager lands on the existing dashboard and keeps its configured navigation", () => {
  assert.equal(landingFor.sales, "dashboard");
  assert.deepEqual(allowedFor.sales, ["dashboard", "sales", "clients", "notifications"]);
});

test("real employee shell route checks allow only role-mapped destinations", () => {
  assert.equal(isAllowedWorkspaceRoute("sales", "sales"), true);
  assert.equal(isAllowedWorkspaceRoute("sales", "clients"), true);
  assert.equal(isAllowedWorkspaceRoute("sales", "employee-management"), false);
  assert.equal(isAllowedWorkspaceRoute("production", "sales"), false);
  assert.equal(isAllowedWorkspaceRoute("warehouse", "inventory-finished"), true);
  assert.equal(isAllowedWorkspaceRoute("logistics", "logistics-active-jobs"), true);
  assert.equal(isAllowedWorkspaceRoute("sales", "logistics-active-jobs"), false);
  assert.equal(isAllowedWorkspaceRoute("unknown", "dashboard"), false);
});

test("each defined employee role maps to existing role-specific Demo workspace implementations", async () => {
  assert.deepEqual(Object.keys(allowedFor).sort(), ["accounting", "admin", "logistics", "operations", "owner", "production", "sales", "warehouse"]);
  for (const role of ["owner", "operations", "sales", "accounting", "production", "warehouse", "logistics"]) {
    assert.ok(allowedFor[role].includes(landingFor[role]), `${role} landing must be allowed`);
    assert.equal(allowedFor[role].includes("employee-management"), false, `${role} must not inherit Admin employee management`);
  }
  assert.equal(Object.hasOwn(allowedFor, "sales_staff"), false, "Sales Staff has no separate backend role definition in this project");
  const workspace = await readFile(new URL("./components/RealRoleWorkspace.tsx", import.meta.url), "utf8");
  for (const screen of ["AnalyticsFullView", "Dashboard", "SalesOrders", "OperationsProductionFloor", "ProductionFloor", "Inventory", "WaybillScanner", "WaybillMonitoring", "Logistics", "OperationsLogistics", "Accounting", "DeliveryReceipts", "Clients", "NotificationsCenter", "UserManagementView", "Settings"]) {
    const moduleName=screen==='OperationsLogistics'?'Logistics':screen;
    assert.ok(workspace.includes(`const ${screen} = lazy(() => import("./${moduleName}").then(module => ({ default: module.${screen} })))`), `${screen} must lazily reuse the same original module/export`);
  }
  assert.match(workspace, /role === "operations"/);
});

test("Admin navigation remains unchanged", () => {
  assert.equal(landingFor.admin, "dashboard");
  assert.deepEqual(allowedFor.admin, ["dashboard", "clients", "employee-management", "roles"]);
});

test("real employee shell mounts existing stores in isolated real mode", async () => {
  const source = await readFile(new URL("./components/RealEmployeeShell.tsx", import.meta.url), "utf8");
  const app = await readFile(new URL("./App.tsx", import.meta.url), "utf8");
  assert.match(source, /OrdersProvider mode="real"/);
  assert.match(source, /MaterialsProvider mode="real"/);
  assert.match(source, /NotificationsProvider mode="real"/);
  assert.match(source, /StockRequestsProvider mode="real"/);
  assert.match(source, /RealRoleWorkspace/);
  assert.match(source, /!isAllowedWorkspaceRoute\(role, active\)/);
  assert.match(source, /mode="real"/);
  assert.match(app, /if\(identity\.roleCode!==['"]admin['"]\)return <Suspense fallback=\{<WorkspaceLoading \/>\}>\s*<RealEmployeeShell/);
  assert.match(app, /if\(demo\) return .*DemoApp/);
});
