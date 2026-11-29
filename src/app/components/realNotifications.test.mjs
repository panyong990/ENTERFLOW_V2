import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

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

  assert.match(source,/if \(!open && canMarkRead && !marking\) refresh/);
  assert.match(source,/session\.mode !== 'real' \|\| canMarkRead/);
  assert.match(source,/!canMarkRead \|\| marking \|\| loading/);
});