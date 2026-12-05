import { expect, test } from "@playwright/test";

const empty = {
  trackedRawMaterialItems: 0,
  finishedGoods: { recordedItems: 0, totalQuantity: "0" },
  lowStock: { confirmedItems: 0, unverifiedItems: 0, complete: true },
  lowStockAlerts: [],
  topClientsByOrders: { total: 0, items: [] },
  readyForDispatch: { total: "0", items: [] },
  recentActivity: [],
  recentActivityComplete: false
};

const material = { id: "90", name: "Panel media", current: "0", minimum: null, unit: "kg", status: "out-of-stock" };
const job = { id: "91", joNumber: "JO-2026-0091", client: "Fixture client", product: "Filter", totalQuantity: "10", status: "ready_for_dispatch" };
const activity = {
  id: "movement-92", date: "2026-12-04T16:01:00Z", title: "Material consumed", subject: "Panel media",
  kind: "consumption", actorId: null, actorName: null, reference: "JO-2026-0091",
  oldQty: "0.0005", newQty: "0.0001", quantityChange: "-0.0004", unit: "kg", reason: "Used in production"
};
const populated = {
  ...empty, trackedRawMaterialItems: 151,
  finishedGoods: { recordedItems: 1, totalQuantity: "10" },
  lowStock: { confirmedItems: 7, unverifiedItems: 2, complete: false },
  lowStockAlerts: Array.from({ length: 5 }, (_, index) => ({ ...material, id: String(90 + index) })),
  topClientsByOrders: { total: 8, items: Array.from({ length: 5 }, (_, index) => ({
    clientId: String(index), client: "Fixture company " + index, totalOrders: 8 - index
  })) },
  readyForDispatch: { total: "9", items: Array.from({ length: 5 }, (_, index) => ({
    ...job, id: String(91 + index), joNumber: "JO-2026-00" + (91 + index)
  })) },
  recentActivity: [activity, {
    ...activity, id: "movement-93", title: "Stock adjustment", kind: "adjustment",
    oldQty: null, newQty: "118", quantityChange: null, actorId: "9007199254740993", reason: "Correction"
  }, ...Array.from({ length: 4 }, (_, index) => ({
    id: "waybill-" + index, title: "Waybill printed", kind: "dispatch",
    date: activity.date, subject: "JO-2026-009" + index, actorId: null
  }))]
};

const inventory = {
  total: 1, filterOptions: { years: ["2026"], filterTypes: [] },
  items: [{
    item: {
      id: "completed-job:91", source: "completed-job", itemCode: "", itemName: "Fixture filter",
      client: job.client, enterFilPN: "EF-FIXTURE", qtyInStock: null, bufferMin: null,
      quantityStatus: "unknown", thresholdStatus: "unknown", outstandingQuantity: 10,
      fulfillmentStatus: "Awaiting Dispatch", fulfillment: {
        manufactured: "13", delivered: "3", awaitingDispatch: "10", handedOffPending: "0", inTransit: "0"
      }
    },
    recurringOrders: 1, rank: 1, highlighted: false
  }]
};

async function openDashboard(page, state) {
  const requests = [];
  await page.route(url => url.pathname.startsWith("/api/"), async route => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    const ok = data => route.fulfill({ json: { success: true, data } });
    if (path === "/api/auth/me") return ok({
      userId: "19", roleCode: "warehouse", accountType: "employee", displayName: "Warehouse fixture"
    });
    if (path === "/api/warehouse/dashboard") {
      if (state.pending) await state.pending;
      return state.fail
        ? route.fulfill({ status: 503, json: { success: false } })
        : ok(state.data);
    }
    if (path === "/api/inventory") return ok({ materials: [], finishedGoods: [] });
    if (path === "/api/phase2/warehouse/inventory/finished-goods/activity") return ok(inventory);
    if (path === "/api/warehouse/shipments" || path === "/api/stock-requests") return ok([]);
    return route.fulfill({ status: 404, json: { success: false } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Warehouse Dashboard" })).toBeVisible();
  return requests;
}

test.use({ timezoneId: "America/Los_Angeles" });

test("Warehouse previews show full totals, exact activity, and authorized navigation", async ({ page }) => {
  const requests = await openDashboard(page, { data: populated });
  const summary = page.getByRole("region", { name: "Warehouse summary" });
  await expect(summary.getByText("151", { exact: true })).toBeVisible();
  await expect(summary.getByText("10 pcs", { exact: true })).toBeVisible();
  await expect(summary.getByText("1 outstanding product record")).toBeVisible();
  await expect(page.getByText("Showing 5 of 7 confirmed alerts.")).toBeVisible();
  await expect(page.getByText("Showing 5 of 9 ready job orders.")).toBeVisible();
  await expect(page.getByText("Showing 5 of 8 clients.")).toBeVisible();
  await expect(page.getByText("Waybill printed", { exact: true })).toHaveCount(4);
  await expect(page.getByText("Minimum unassessed").first()).toBeVisible();
  await expect(page.getByText("0.0005 → 0.0001 kg · Change −0.0004 kg · Used in production")).toBeVisible();
  await expect(page.getByText(/Dec 5, 2026.*12:01 AM/i).first()).toBeVisible();
  await expect(page.getByText("Recorded quantity 118 kg · Correction")).toBeVisible();
  await expect(page.getByText(/Employee ID 9007199254740993/)).toBeVisible();
  await page.getByRole("button", { name: "Open Finished Goods Inventory" }).click();
  const item = page.getByRole("button", { name: /Fixture filter/ });
  await expect(item.getByText("Awaiting Dispatch")).toBeVisible();
  await expect(item.getByText(/^10(?: pcs)?$/)).toBeVisible();
  await page.getByRole("button", { name: "Dashboard", exact: true }).click();
  await page.getByRole("button", { name: "Open Waybill Scanner" }).click();
  await expect(page.getByRole("heading", { name: /Waybill Scanner/ })).toBeVisible();
  expect(requests.some(path => path.startsWith("/api/sales/") || path.startsWith("/api/phase2/sales/"))).toBe(false);
});

test("Initial load, failure, genuine empty results, and cached refresh failure are distinct", async ({ page }) => {
  let release;
  const state = { data: empty, fail: true, pending: new Promise(resolve => { release = resolve; }) };
  const requests = await openDashboard(page, state);
  await expect(page.getByRole("status").filter({ hasText: "Loading Warehouse records" })).toBeVisible();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
  });
  expect(requests.filter(path => path === "/api/warehouse/dashboard")).toHaveLength(1);
  await expect(page.getByText("No low-stock items.")).toBeHidden();
  release();
  await expect(page.getByRole("alert")).toHaveText("Warehouse data is unavailable.");
  state.fail = false;
  const refresh = page.getByRole("button", { name: "Refresh Dashboard", exact: true });
  const retry = page.getByRole("button", { name: "Retry", exact: true });

  await expect(refresh).toHaveCount(0);
  await expect(retry).toBeVisible();
  await retry.click();
  await expect(page.getByText("0 pcs", { exact: true })).toBeVisible();
  await expect(page.getByText("No low-stock items.")).toBeVisible();
  await expect(page.getByText("No orders with completed production recorded.")).toBeVisible();
  await expect(page.getByText("No job orders are awaiting dispatch preparation.")).toBeVisible();
  await expect(page.getByText("No inventory or dispatch activity recorded yet.")).toBeVisible();
  await expect(refresh).toHaveCount(0);
  await expect(retry).toHaveCount(0);

  state.fail = true;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
  });

  await expect(page.getByRole("alert")).toHaveText("Refresh failed. Showing last confirmed Warehouse records.");
  await expect(page.getByText("0 pcs", { exact: true })).toBeVisible();
  await expect(retry).toBeVisible();

  state.fail = false;
  state.data = populated;
  await retry.click();

  await expect(page.getByText("10 pcs", { exact: true })).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(retry).toHaveCount(0);
  await expect(refresh).toHaveCount(0);
});

const sparse = {
  ...populated,
  lowStock: empty.lowStock,
  lowStockAlerts: [],
  topClientsByOrders: { total: 1, items: populated.topClientsByOrders.items.slice(0, 1) },
  readyForDispatch: { total: "1", items: [job] }
};

for (const [scenario, data] of [["sparse", sparse], ["populated", populated]]) {
  test("Dashboard stacks " + scenario + " columns independently and fits mobile", async ({ page }) => {
    await openDashboard(page, { data });
    await expect(page.getByText("10 pcs", { exact: true })).toBeVisible();
    const summary = page.getByRole("region", { name: "Warehouse summary" });
    await expect(summary).toHaveCSS("grid-template-columns", /^\S+ \S+ \S+ \S+$/);

    const cards = ["Low-Stock Alerts", "Top Clients by Orders", "Ready for Dispatch", "Recent Activity"]
      .map(name => page.getByRole("heading", { name, exact: true }).locator("../.."));
    const boxes = () => Promise.all(cards.map(card => card.boundingBox()));
    const [alerts, clients, dispatch, recent] = await boxes();
    expect(alerts.y).toBe(clients.y);
    expect(alerts.x).toBeLessThan(clients.x);
    expect(dispatch.x).toBe(alerts.x);
    expect(recent.x).toBe(clients.x);
    expect(Math.abs(dispatch.y - recent.y)).toBeGreaterThan(1);
    expect(dispatch.y - alerts.y - alerts.height).toBeCloseTo(24);
    expect(recent.y - clients.y - clients.height).toBeCloseTo(24);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(summary).toHaveCSS("grid-template-columns", /^\S+$/);
    const mobile = await boxes();
    for (const [index, box] of mobile.entries()) {
      expect(box.x).toBe(mobile[0].x);
      if (index > 0) expect(box.y - mobile[index - 1].y - mobile[index - 1].height).toBeCloseTo(24);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    expect(await summary.locator("..").evaluate(main => main.scrollWidth)).toBe(
      await summary.locator("..").evaluate(main => main.clientWidth)
    );
  });
}
