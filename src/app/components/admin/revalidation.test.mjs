import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
const directory = read("./useDirectory.ts");
const registrations = read("./RegistrationRequests.tsx");
const clients = read("../ClientManagement.tsx");
const employees = read("../EmployeeManagement.tsx");
const dashboard = read("../AdminDashboard.tsx");
const roles = read("../RolesPermissions.tsx");

test("Admin directory refresh is scoped, cancellable, visible-only, and protects open forms", () => {
  assert.match(directory, /minIntervalMs:\s*15_000/);
  assert.match(directory, /setInterval\(update,\s*60_000\)/);
  assert.match(directory, /isVisible:\s*visible/);
  assert.match(directory, /latest\.current\.scope !== scope/);
  assert.match(directory, /\{ signal \}/);
  assert.match(directory, /snapshot\?\.scope === scope/);
  assert.match(directory, /enterflow:admin-changed/);
  assert.match(clients, /isProtected:\(\)=>mutation\.current\|\|saving\|\|Boolean\(selected\|\|editing\|\|resetting\)/);
  assert.match(employees, /isProtected:\(\)=>mutation\.current\|\|saving\|\|Boolean\(selected\|\|editing\|\|showAdd\|\|resetting\)/);
  assert.match(clients, /remote\.data\?\.items\.map\(row=>accountFromRow\(row,'client'\)\)\?\?\[\]/);
  assert.match(employees, /remote\.data\?\.items\.map\(row=>accountFromRow\(row,'employee'\)\)\?\?\[\]/);
});

test("Admin registration review preserves same-page snapshots and protects confirmations", () => {
  assert.match(registrations, /snapshot\?\.scope===scope/);
  assert.match(registrations, /isProtected:\(\)=>Boolean\(protectedState\.current\.selected\|\|protectedState\.current\.busy\|\|locked\.current\)/);
  assert.match(registrations, /setInterval\(update,60_000\)/);
  const load = registrations.slice(registrations.indexOf("const load="), registrations.indexOf("useEffect(()=>{", registrations.indexOf("const load=")));
  assert.match(load, /api<List>/);
  assert.doesNotMatch(load, /method:'POST'|approve|reject/);
  assert.match(registrations, /Check latest application state/);
});

test("Admin dashboard and role matrix refresh without expanding role access or mutating records", () => {
  for (const source of [dashboard, roles]) {
    assert.match(source, /minIntervalMs:\s*15_000/);
    assert.match(source, /setInterval\(update,\s*60_000\)/);
    assert.match(source, /isVisible:\s*visible/);
    assert.match(source, /context\.commit/);
  }
  assert.match(roles, /role!=='admin'/);
  assert.match(roles, /if \(role !== "admin"\) return <Unauthorized \/>/);
  assert.match(clients, /if \(role !== "admin"\) return <Unauthorized \/>/);
  assert.match(employees, /if \(role !== "admin"\) return <Unauthorized \/>/);
});
