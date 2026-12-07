import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (path) => fs.readFileSync(new URL(`./${path}`, import.meta.url), "utf8");

test("Employee Directory uses the authenticated employee API in Real Mode without Demo fallback", () => {
  const source = read("UserManagementView.tsx");
  assert.match(source, /useOwnerReadResource/);
  assert.match(source, /listOwnerEmployeeDirectory\(directoryFilters, signal\)/);
  assert.match(read("../api/ownerEmployeeDirectory.ts"), /\/api\/owner\/employees/);
  assert.match(source, /result\?\.items/);
  assert.match(source, /remote\.error/);
  assert.match(source, /remote\.refresh/);
  assert.match(source, /realMode \? \[\] : getEmployeeDirectory\(\)/);
  assert.match(source, /const result = remote\.data/);
  assert.match(source, /useOwnerReadResource/);
  assert.match(source, /count \?\? "—"/);
});

test("Owner employee directory refresh keeps scoped snapshots and pagination", () => {
  const source = read("UserManagementView.tsx");
  assert.match(source, /JSON\.stringify\(directoryFilters\)/);
  assert.match(source, /page, pageSize: workforcePageSize/);
  assert.match(source, /remote\.error && !remote\.loading/);
  assert.doesNotMatch(source, /onClick=\{remote\.refresh\} disabled=\{remote\.loading\}/);
});

test("Employee Directory supports real filtering, pagination, contact fields, and detail presentation", () => {
  const source = read("UserManagementView.tsx");
  for (const marker of ["Filter by department", "Filter by role", "Filter by employment status", "Previous", "Next", "Employee profile", "Employee ID", "Email", "Phone"]) {
    assert.match(source, new RegExp(marker.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")));
  }
  assert.match(source, /page, pageSize: workforcePageSize/);
  assert.match(source, /role: roleFilter/);
  assert.match(source, /department: departmentFilter/);
  assert.match(source, /employee\.employeeId \|\| employee\.id/);
  assert.match(source, /result\?\.summary\?\.total/);
  assert.match(source, /result\?\.summary\?\.active/);
  assert.match(source, /result\?\.total/);
  assert.match(source, /result\?\.pageSize/);
  assert.match(source, /result\?\.page/);
});

test("Employee Directory remains separate from Admin Employee Management and preserves role access", () => {
  const source = read("UserManagementView.tsx");
  assert.match(source, /if \(role === "owner"\) return <EmployeeDirectory \/>/);
  assert.match(source, /if \(role === "admin"\) return <AdminManagementHub \/>/);
  assert.match(source, /function AdminManagementHub/);
  assert.match(source, /<EmployeeManagement \/>/);
  assert.match(source, /<ClientManagement \/>/);
  assert.match(source, /<RolesPermissions \/>/);
  assert.match(read("../role-access.js"), /owner: \[.*users/);
});

test("Owner executive overview uses the authorized Owner analytics API", () => {
  const source = read("RealOwnerOverview.tsx");
  assert.match(source, /\/api\/owner\/analytics\/overview\?month=/);
  assert.match(read("AnalyticsFullView.tsx"), /<RealOwnerExecutiveOverview key=\{reportMonth\}/);
  assert.doesNotMatch(source, /\/api\/sales\//);
});

test("Owner executive metrics use server aggregates and preserve period/live semantics", () => {
  const source = read("RealOwnerOverview.tsx");
  assert.match(source, /periodMetrics: PeriodMetrics/);
  assert.match(source, /liveSnapshot: LiveSnapshot/);
  assert.match(source, /useOwnerReadResource/);
  assert.doesNotMatch(source, /useOrders|useMaterials|localStorage|sessionStorage/);
});
