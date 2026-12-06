import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { notificationListState, notificationListSummary } from "../notificationModel.mjs";

const read = name =>
  fs.readFileSync(new URL(`./${name}`,import.meta.url),"utf8");

test("General Notifications Center preserves its original interface", () => {
  const source = read("NotificationsCenter.tsx");

  for (const section of [
    "Notifications","Mark all read","Clear read",
    "Search notifications","Department:","Status:",
    "OfficialReceiptPreviewModal"
  ]) {
    assert.ok(source.includes(section),section);
  }

  assert.match(source,/session\.mode === "real"/);
  assert.match(source,/Real notifications are unavailable/);
  assert.match(source,/realMode && \(!available \|\| loading \|\| error\)/);
  assert.match(source,/Reset filters/);
  assert.match(source,/History totals cover all loaded notifications/);
  assert.match(source,/error && <button/);
  assert.doesNotMatch(source,/Refresh notifications/);
});

test("notification history distinguishes empty, filtered, and visible records", () => {
  assert.equal(notificationListState(0, 0), "empty-history");
  assert.equal(notificationListState(37, 0), "filtered-empty");
  assert.equal(notificationListState(37, 12), "records");
  assert.equal(notificationListSummary(0, 37), "Showing 0 of 37 notifications");
});

test("Unsupported Real notification operations remain protected", () => {
  const source = read("NotificationsCenter.tsx");

  for (const operation of [
    "Clear read notifications",
    "Notification replies",
    "Hide notification"
  ]) {
    assert.ok(source.includes(`unavailable("${operation}")`));
  }

  assert.match(source,/const isUrgent = !realMode/);
  assert.match(source,/disabled=\{realMode\} onClick/);
});

test("Sales retains its existing authenticated notification endpoint", () => {
  const provider = read("../store/notifications.tsx");

  assert.match(provider,/session\.role === 'sales'/);
  assert.match(provider,/\/api\/sales\/notifications\?status=all&sort=created-desc&page=\$\{page\}&pageSize=100/);
  assert.match(provider,/if \(records\.length >= result\.total\)/);
});

test("Approved employee roles use authenticated account-scoped notification state", () => {
  const provider = read("../store/notifications.tsx");

  assert.match(provider,/new Set<Role>\(\[\s*"production", "warehouse", "operations", "owner"\s*\]\)/);
  assert.match(provider,/ScopedNotificationsProvider key=\{scope\}/);
  assert.match(provider,/realMode && role !== session\.role/);
  assert.match(provider,/\/api\/phase2\/notifications\?/);
  assert.match(provider,/if \(mode !== "demo"/);
});

test("Mark-read uses server-confirmed results and preserves the Real mutation guard", () => {
  const provider = read("../store/notifications.tsx");

  assert.match(provider,/\/api\/phase2\/notifications\/\$\{encodeURIComponent\(id\)\}\/read/);
  assert.match(provider,/method:"PATCH"/);
  assert.match(provider,/result\.isRead !== true/);
  assert.match(provider,/createRealReadOnlyProvider/);
  assert.match(provider,/\["unreadFor", "isReadFor", "refresh", "markRead", "markAllRead"\]/);
});

test("Notification Bell refreshes and permits only approved Real read actions", () => {
  const source = read("NotificationBell.tsx");

  assert.match(source,/if \(!open && available && !marking\) refresh/);
  assert.match(source,/session\.mode !== 'real' \|\| canMarkRead/);
  assert.match(source,/!canMarkRead \|\| marking \|\| loading/);
  assert.match(source,/countAvailable && unreadCount > 0/);
  assert.match(source,/Notifications are unavailable for this role/);
});

test("Sales notifications remain route-authorized without a permanent sidebar item", async () => {
  const sidebar = read("Sidebar.tsx");
  const routes = await fs.promises.readFile(new URL("./notificationRoutes.ts", import.meta.url), "utf8");
  assert.doesNotMatch(sidebar, /role === "sales" && mode === "real"/);
  assert.match(await fs.promises.readFile(new URL("../role-access.js", import.meta.url), "utf8"), /sales: \["dashboard", "sales", "clients", "notifications"\]/);
  assert.match(routes, /allowedFor\[role\]\.includes\(route\)/);
});

test("Real dashboard refresh remains automatic with retry shown only after a failure", () => {
  const dashboard = read("Dashboard.tsx");
  assert.doesNotMatch(dashboard, /Refresh Dashboard|Refresh dashboard/);
  assert.match(dashboard, /liveError && <button/);
  assert.match(dashboard, /summary\.error \? <div role="alert"[\s\S]*?Retry dashboard/);
  assert.match(dashboard, /const revalidation = useWarehouseRevalidation\(/);
  assert.match(dashboard, /scopeKey: `\$\{role\}:\$\{userId\}`/);
});
