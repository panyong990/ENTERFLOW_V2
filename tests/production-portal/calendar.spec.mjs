import { expect, test } from "@playwright/test";

const fixtureJob = (id, status, day, properties = {}) => ({
  id: String(id), reference: `JO-${String(id).padStart(3, "0")}`, status, productionDueDate: `2026-12-${day}`,
  productSummary: "Panel filter", clientName: "Fixture Client", quantity: "12", paused: false,
  stageCoverage: "valid", currentStageLabel: "Assembling", completedAt: null, ...properties
});
const jobs = [
  fixtureJob(501, "prepared", "12", { rush: true }),
  fixtureJob(502, "in_production", "12"),
  fixtureJob(503, "ready_for_dispatch", "12", { completedAt: "2026-12-13T16:00:00.000Z" }),
  fixtureJob(504, "in_production", "12", { paused: true, productSummary: "2 product lines", firstItemName: "Bag filter", itemCount: 2, parts: ["Pleated filter", "Bag filter"] }),
  fixtureJob(505, "cancelled", "12"),
  fixtureJob(506, "prepared", "02"),
  fixtureJob(507, "in_production", "08"),
  fixtureJob(508, "unknown", "15")
];

async function setup(page, role = "production", initialJobs = jobs, dashboard = {}) {
  page.on("pageerror", error => console.error(error));
  const requests = [];
  const state = { jobs: [...initialJobs], delay: null, fail: false, dashboard: {
    recentlyCompleted: [], ...dashboard
  } };
  await page.clock.setFixedTime(new Date("2026-12-05T02:00:00Z"));
  await page.route(url => url.pathname.startsWith("/api/"), async route => {
    const url = new URL(route.request().url());
    const params = url.searchParams;
    const ok = data => route.fulfill({ json: { success: true, data } });
    const path = url.pathname;
    if (path === "/api/auth/me") return ok({ userId: "19", roleCode: role, accountType: "employee", displayName: "Production Fixture" });
    if (path === "/api/production/dashboard") {
      requests.push({ path });
      if (state.dashboard.delay) await state.dashboard.delay;
      if (state.dashboard.fail) return route.fulfill({ status: 503, json: { success: false, message: "Dashboard unavailable" } });
      const { recentlyCompleted } = state.dashboard;
      if (!initialJobs.length) return ok({
        activeJobs: "0", inProgress: "0", overdue: "0", completedThisMonth: "9", previewLimit: 20, items: [], recentlyCompleted
      });
      return ok({ activeJobs: "5", inProgress: "3", overdue: "1", completedThisMonth: "1", previewLimit: 20,
        items: [jobs[0], jobs[5], jobs[6], jobs[1], jobs[3]], recentlyCompleted });
    }
    if (path === "/api/production/job-orders") {
      requests.push({ path, ...Object.fromEntries(params) });
      if (state.delay) await state.delay;
      if (state.fail) return route.fulfill({ status: 503, json: { success: false, message: "Fixture unavailable" } });
      const list = state.jobs.filter(job =>
        ([null, "all", job.status].includes(params.get("status"))) &&
        (!params.has("dueFrom") || (job.productionDueDate >= params.get("dueFrom") && job.productionDueDate <= params.get("dueTo"))) &&
        (!params.has("q") || [job.reference, job.clientName, job.productSummary, ...(job.parts ?? [])]
          .some(value => value.toLowerCase().includes(params.get("q").toLowerCase()))));
      const index = Number(params.get("page") || 1);
      const size = Number(params.get("pageSize") || 100);
      return ok({ items: list.slice((index - 1) * size, index * size), total: list.length, page: index, pageSize: size });
    }
    if (/^\/api\/production\/job-orders\/\d+$/.test(path)) {
      const job = state.jobs.find(record => record.id === path.split("/").at(-1));
      if (job) return ok({ ...job, items: [], stages: [], productionEvents: [] });
    }
    if (path.endsWith("/notifications") || path.endsWith("/orders")) return ok({ items: [], total: 0, page: 1, pageSize: 100 });
    return route.fulfill({ status: 404, json: { success: false, message: "Outside fixture" } });
  });
  await page.goto("/");
  return { requests, state };
}

test("Production Dashboard keeps KPIs and deadline previews without fetching monthly records", async ({ page }) => {
  const { requests } = await setup(page);
  await expect(page.getByRole("heading", { name: "Production Dashboard" })).toBeVisible();
  for (const label of ["Active Job Orders", "In Progress", "Overdue Jobs", "Completed Jobs"]) {
    await expect(page.getByText(label, { exact: true })).toBeVisible();
  }
  await expect(page.getByRole("heading", { name: "Production Overview" })).toBeVisible();
  await expect(page.getByText("Rush", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Overdue (1)", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Upcoming (4)", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly calendar grid" })).toHaveCount(0);
  expect(requests.filter(request => request.path.endsWith("job-orders")).map(request => request.status))
    .toEqual(["prepared", "in_production"]);
  requests.length = 0;
  await page.getByRole("button", { name: "View Calendar" }).click();
  await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
  await expect(page.getByRole("button", { name: /JO-501/ })).toBeVisible();
  expect(requests).toEqual([{
    path: "/api/production/job-orders", status: "all", dueFrom: "2026-12-01", dueTo: "2026-12-31", page: "1", pageSize: "100"
  }]);
});

test("same-day dialog shows all matching jobs with one expanded record and guarded Floor access", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: /\+2 more on Dec 12/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toHaveAccessibleName("Dec 12, 2026");
  await expect(dialog.getByText("4 matching Job Orders")).toBeVisible();
  await expect(dialog.locator("button[aria-expanded=false]")).toHaveCount(4);
  await dialog.getByRole("button", { name: /JO-503/ }).click();
  await expect(dialog.getByText("Completed on")).toBeVisible();
  await expect(dialog.getByText("Dec 14, 2026")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Open Production Floor" })).toHaveCount(0);
  await dialog.getByRole("button", { name: /JO-502/ }).click();
  await expect(dialog.locator("button[aria-expanded=true]")).toHaveCount(1);
  await expect(dialog.getByText("Assembling")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Open Production Floor" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: /\+2 more on Dec 12/ })).toBeFocused();
  await page.getByRole("button", { name: /JO-501/ }).click();
  await expect(dialog.locator("button[aria-expanded=true]")).toHaveCount(1);
  await expect(dialog.getByText("Quantity")).toBeVisible();
  await expect(dialog.getByText("12", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "View all jobs on this date" }).click();
  await expect(dialog.locator("button[aria-expanded=false]")).toHaveCount(4);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Dec 15, 2026", exact: true }).click();
  await expect(dialog).toHaveAccessibleName("Dec 15, 2026");
  await expect(dialog.getByText("1 matching Job Order")).toBeVisible();
  await dialog.getByRole("button", { name: /JO-508.*Status unavailable/ }).click();
  await expect(dialog.getByRole("button", { name: "Open Production Floor" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /JO-501/ }).click();
  await dialog.getByRole("button", { name: "Open Production Floor" }).click();
  await expect(page.getByRole("heading", { name: "Production Floor" }).first()).toBeVisible();
});

test("mobile calendar searches Job Order, client, and saved product names within the month and filters statuses", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  const search = page.getByRole("searchbox", { name: /Search calendar/ });
  await search.fill("JO-503");
  await expect(page.getByRole("button", { name: /JO-503.*Completed/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /JO-501/ })).toHaveCount(0);
  await search.fill("Fixture Client");
  await expect(page.getByRole("button", { name: /\+2 more on Dec 12/ })).toBeVisible();
  await search.fill("Pleated filter");
  await expect(page.getByRole("button", { name: /JO-504.*Bag filter.*On Hold/ })).toBeVisible();
  await page.getByRole("combobox", { name: "Filter production status" }).selectOption("completed");
  await expect(page.getByText("No matching production deadlines this month.")).toBeVisible();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("heading", { name: "January 2027" })).toBeVisible();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page.getByRole("heading", { name: "December 2026" })).toBeVisible();
});

test("Calendar refresh preserves confirmed details, deduplicates polling and replaces removed selection", async ({ page }) => {
  const { requests, state } = await setup(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: /JO-501/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Open Production Floor" })).toBeVisible();
  const monthlyReads = () => requests.filter(request => request.dueFrom).length;
  const before = monthlyReads();
  let refresh;
  state.fail = true;
  state.delay = new Promise(resolve => { refresh = resolve; });
  await page.evaluate(() => {
    for (let i = 0; i < 3; i++) window.dispatchEvent(new Event("focus"));
  });
  await expect.poll(monthlyReads).toBe(before + 1);
  refresh();
  state.delay = null;
  await expect(page.getByText("Showing last available results.")).toBeVisible();
  await expect(dialog.getByRole("button", { name: /JO-501/ })).toBeVisible();
  state.fail = false;
  state.jobs = jobs.filter(job => job.id !== "501");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByRole("button", { name: /JO-501/ })).toHaveCount(0);
  await expect(dialog.getByText("3 matching Job Orders")).toBeVisible();
  await expect(dialog.locator("button[aria-expanded=false]")).toHaveCount(3);
});

test("Sales does not see the Production Calendar route in its sidebar", async ({ page }) => {
  await setup(page, "sales");
  await expect(page.getByRole("button", { name: "Sales & Orders", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Calendar", exact: true })).toHaveCount(0);
});

test("V3 monthly list reuses the calendar, groups deadlines and keeps totals independent of filters", async ({ page }) => {
  const { requests } = await setup(page);
  await page.getByRole("button", { name: "Calendar", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Production Calendar", exact: true, level: 1 })).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "December 2026", level: 2 })).toBeVisible();
  await expect(page.locator("time[datetime='2026-12-05']")).toContainText("Today in Manila, Dec 5, 2026");
  const monthly = page.getByRole("region", { name: "Monthly Job Orders", exact: true });
  const toggle = monthly.getByRole("button", { name: /Monthly Job Orders/ });
  await expect(toggle).toContainText("December 2026 · 7 scheduled orders");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  const reads = () => requests.filter(request => request.dueFrom);
  const initialRequests = reads().length;
  await toggle.click();
  const list = monthly.getByRole("region", { name: "Job Orders grouped by deadline" });
  await expect(list.getByRole("heading").locator("time")).toHaveText(["Dec 2, 2026", "Dec 8, 2026", "Dec 12, 2026", "Dec 15, 2026"]);
  await expect(list.getByRole("heading", { name: /Dec 12, 2026.*4 jobs/ })).toBeVisible();
  const completed = list.getByRole("button", { name: /JO-503/ });
  await completed.click();
  await expect(list.getByText("Dec 14, 2026")).toBeVisible();
  await expect(list.getByRole("button", { name: "Open Production Floor" })).toHaveCount(0);
  const active = list.getByRole("button", { name: /JO-501/ });
  await active.click();
  await expect(completed).toHaveAttribute("aria-expanded", "false");
  await expect(active).toHaveAttribute("aria-expanded", "true");
  await expect(list.getByRole("button", { name: "Open Production Floor" })).toBeVisible();
  expect(reads()).toHaveLength(initialRequests);
  const totals = monthly.locator("dl").first();
  await expect(totals.locator("dd")).toHaveText(["7", "5", "1", "1"]);
  await page.getByRole("combobox", { name: "Filter production status" }).selectOption("completed");
  await expect(toggle).toContainText("1 matching order");
  await expect(list.locator("button[aria-expanded]")).toHaveCount(1);
  await expect(list.locator("button[aria-expanded=true]")).toHaveCount(0);
  expect(reads()).toHaveLength(initialRequests);
  await page.getByRole("combobox", { name: "Filter production status" }).selectOption("all");
  await page.getByRole("searchbox", { name: /Search calendar/ }).fill("Pleated filter");
  await expect(list.getByRole("button", { name: /JO-504/ })).toBeVisible();
  await expect(toggle).toContainText("1 matching order");
  await expect(totals.locator("dd")).toHaveText(["7", "5", "1", "1"]);
  expect(reads().slice(initialRequests).map(request => request.q)).toEqual(["Pleated filter"]);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect.poll(() => reads().slice(initialRequests).map(request => request.q)).toEqual(["Pleated filter", "Pleated filter"]);
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(toggle).toContainText("January 2027 · 0 matching orders");
  await expect(page.locator("time[datetime='2027-01-01']")).toContainText("First day of displayed month, Jan 1, 2027");
  await expect(totals.locator("dd")).toHaveText(["0", "0", "0", "0"]);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("V3 Dashboard shows confirmed empty states and stacks at tablet width", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await setup(page, "production", []);
  await expect(page.getByText("No active Job Orders", { exact: true })).toBeVisible();
  await expect(page.getByText("No upcoming production deadlines", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recently Completed Job Orders" }).getByText("No completed Job Orders", { exact: true })).toBeVisible();
  const overview = page.getByRole("heading", { name: "Production Overview" });
  const deadlines = page.getByRole("heading", { name: "Upcoming Production Deadlines" });
  const desktopOverview = await overview.boundingBox();
  const desktopDeadlines = await deadlines.boundingBox();
  expect(desktopDeadlines.x).toBeGreaterThan(desktopOverview.x + desktopOverview.width);
  expect(Math.abs(desktopDeadlines.y - desktopOverview.y)).toBeLessThan(20);
  await page.setViewportSize({ width: 900, height: 900 });
  await expect.poll(async () => (await deadlines.boundingBox()).y - (await overview.boundingBox()).y).toBeGreaterThan(60);
});

test("V3 Dashboard displays five recent completions in API order without requesting history", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const recentlyCompleted = [
    fixtureJob(612, "delivered", "01", { completedAt: "2026-11-30T16:00:00.123000Z", firstItemName: "Pleated media", itemCount: 2 }),
    fixtureJob(611, "ready_for_dispatch", "01", { completedAt: "2026-11-30T16:00:00.123000Z" }),
    fixtureJob(620, "delivered", "01", { completedAt: "2026-10-12T00:00:00Z" }),
    fixtureJob(615, "ready_for_dispatch", "01", { completedAt: "2026-09-12T00:00:00Z" }),
    fixtureJob(613, "delivered", "01", { completedAt: "2025-12-31T00:00:00Z" })
  ];
  const { requests } = await setup(page, "production", jobs, { recentlyCompleted });
  const section = page.getByRole("region", { name: "Recently Completed Job Orders" });
  const list = section.getByRole("list", { name: "Recent production completions" });
  await expect(list.getByRole("listitem")).toHaveCount(5);
  await expect(list.getByRole("listitem").locator("b")).toHaveText(recentlyCompleted.map(job => job.reference));
  await expect(list.getByRole("listitem").first()).toContainText("Pleated media +1 more");
  await expect(list.getByRole("listitem").first()).toContainText("Quantity 12");
  await expect(list.getByRole("listitem").first()).toContainText("Fixture Client");
  await expect(list.locator("time").first()).toHaveAttribute("datetime", recentlyCompleted[0].completedAt);
  await expect(list.locator("time").first()).toContainText("Dec 1, 2026, 12:00 AM");
  await expect(list.locator("time").last()).toContainText("Dec 31, 2025");
  await expect(list.getByText("Completed", { exact: true })).toHaveCount(5);
  await expect(section.getByRole("button")).toHaveCount(0);
  const recentBox = await section.boundingBox();
  const deadlines = page.getByRole("heading", { name: "Upcoming Production Deadlines" }).locator("xpath=ancestor::section[1]");
  await expect.poll(async () => {
    const box = await deadlines.boundingBox();
    return box.y + box.height;
  }).toBeLessThan(recentBox.y);
  expect(requests.filter(request => request.path.endsWith("dashboard"))).toHaveLength(1);
  await expect.poll(() => requests.filter(request => request.path.endsWith("job-orders")).map(request => request.status))
    .toEqual(["prepared", "in_production"]);
});

test("V3 recent completions distinguish initial loading, unavailable, cached and refreshed data", async ({ page }) => {
  let finishInitialRead;
  const delay = new Promise(resolve => { finishInitialRead = resolve; });
  const { state, requests } = await setup(page, "production", jobs, { delay, fail: true });
  const section = page.getByRole("region", { name: "Recently Completed Job Orders" });
  await expect(section.getByText("Loading recently completed Job Orders…")).toBeVisible();
  finishInitialRead();
  await expect(section.getByText("Recently completed Job Orders are unavailable.")).toBeVisible();
  const result = fixtureJob(611, "ready_for_dispatch", "01", { completedAt: "2026-11-29T16:00:00Z" });
  state.dashboard.fail = false;
  state.dashboard.recentlyCompleted = [result];
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(section.getByText("JO-611")).toBeVisible();

  const reads = () => requests.filter(request => request.path.endsWith("dashboard")).length;
  const before = reads();
  state.dashboard.fail = true;
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
  });
  await expect(section.getByText("Showing last available completions.")).toBeVisible();
  await expect(section.getByText("JO-611")).toBeVisible();
  expect(reads()).toBe(before + 1);

  state.dashboard.fail = false;
  state.dashboard.recentlyCompleted = [];
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(section.getByText("No completed Job Orders", { exact: true })).toBeVisible();
  await expect(section.getByText("Showing last available completions.")).toHaveCount(0);
});

test("Production Floor shows the recorded current stage and final delivery method", async ({ page }) => {
  const floorJobs = [
    fixtureJob(601, "in_production", "12", {
      currentStageCursor: 1, currentStageLabel: "Cutting of Steel Plate", deliveryMethodLabel: "AP Cargo"
    }),
    fixtureJob(602, "prepared", "13", {
      currentStageCursor: 0, currentStageLabel: "Molding", deliveryMethodLabel: null
    })
  ];
  await setup(page, "production", floorJobs);
  await page.getByRole("button", { name: "Production Floor", exact: true }).click();
  const active = page.getByRole("group", { name: /Job order JO-601\./ });
  await expect(active.getByText("Cutting of Steel Plate", { exact: true })).toBeVisible();
  await expect(active.getByText("Spotting", { exact: true })).toHaveCount(0);
  await expect(active.getByText("Final delivery method: AP Cargo", { exact: true })).toBeVisible();
  await expect(active.getByText("Production due: Dec 12, 2026", { exact: true })).toBeVisible();
  await active.press("Enter");
  await expect(active.getByText("Stage 2 of 9", { exact: true })).toBeVisible();
  await expect(active.getByText("11%", { exact: true })).toBeVisible();
  const missing = page.getByRole("group", { name: /Job order JO-602\./ });
  await expect(missing.getByText("Final delivery method: Not specified", { exact: true })).toBeVisible();
  for (const [reference, method] of [["JO-601", "AP Cargo"], ["JO-602", "Not specified"]]) {
    const detailRead = page.waitForResponse(response => new URL(response.url()).pathname === `/api/production/job-orders/${reference.slice(3)}` && response.ok());
    await page.getByRole("button", { name: `View full details for ${reference}` }).click();
    await detailRead;
    const detail = page.getByRole("dialog", { name: `Job details ${reference}` });
    await expect(detail.getByText(`Final delivery method: ${method}`, { exact: true })).toBeVisible();
    await detail.getByRole("button", { name: /close/i }).click();
    await expect(detail).toHaveCount(0);
  }
});
