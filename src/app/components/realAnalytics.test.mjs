import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRevalidationController } from "../lib/revalidationController.mjs";

const analytics = await readFile(new URL("./AnalyticsFullView.tsx", import.meta.url), "utf8");
const workspace = await readFile(new URL("./RealRoleWorkspace.tsx", import.meta.url), "utf8");
const orders = await readFile(new URL("../store/orders.tsx", import.meta.url), "utf8");
const materials = await readFile(new URL("../store/materials.tsx", import.meta.url), "utf8");

test("Real Mode routes to the complete Analytics interface", () => {
  assert.match(workspace, /route === "analytics"\) return <AnalyticsFullView \/>/);
  for (const section of ["Revenue", "Sales", "Production", "Inventory", "Logistics", "Payments", "Reports"]) assert.match(analytics, new RegExp(`label: "${section}"`));
  assert.match(analytics, /role="tablist"/);
  assert.match(analytics, /Reporting Period/);
});

const executive = await readFile(new URL("./RealOwnerExecutiveOverview.tsx",import.meta.url),"utf8");
const realOverview = await readFile(
  new URL("./RealOwnerOverview.tsx", import.meta.url),
  "utf8"
);
const ownerReadResource = await readFile(
  new URL("./owner/useOwnerReadResource.ts", import.meta.url),
  "utf8"
);

test("Real Owner overview uses the authenticated analytics service", () => {
  assert.match(analytics, /const realMode = mode === "real"/);
  assert.match(analytics, /<RealOwnerExecutiveOverview key=\{reportMonth\} month=\{reportMonth\}/);
  assert.match(analytics, /view === "all" && !realMode/);
  assert.match(realOverview, /\/api\/owner\/analytics\/overview\?month=/);
  assert.doesNotMatch(realOverview, /useOrders|useMaterials|localStorage|sessionStorage/);
  assert.match(analytics, /Live reporting data is unavailable from the authenticated APIs/);
  assert.match(analytics, /Report export is unavailable/);
  assert.match(orders, /realMode \? \[\] :/);
  assert.match(materials, /realMode \? \[\] :/);
});

test("Real overview separates period and live metrics", () => {
  assert.match(realOverview, /periodMetrics: PeriodMetrics/);
  assert.match(realOverview, /liveSnapshot: LiveSnapshot/);
  assert.match(realOverview, /independent of the reporting month/);
  assert.match(realOverview, /if \(!data\) return "—"/);
  assert.match(realOverview, /result\.period\.month !== month/);
});

test("Owner reads use visible-only scheduled revalidation and cancellation", () => {
  assert.match(realOverview, /useOwnerReadResource/);
  assert.match(ownerReadResource, /minIntervalMs: 15_000/);
  assert.match(ownerReadResource, /setInterval\(revalidate, 60_000\)/);
  assert.match(ownerReadResource, /window\.addEventListener\("focus", onFocus\)/);
  assert.match(ownerReadResource, /document\.addEventListener\("visibilitychange", onVisibilityChange\)/);
  assert.match(ownerReadResource, /document\.visibilityState === "visible"/);
  assert.match(ownerReadResource, /controller\.dispose\(\)/);
  assert.match(ownerReadResource, /const revalidate = \(\) => void \(controller\.pending \? controller\.resume\(\) : controller\.request\(\)\)/);
  assert.doesNotMatch(ownerReadResource, /setInterval\([^,]+,\s*30000\)/);
});

test("Owner controller coalesces visible requests and suppresses hidden requests", async () => {
  let visible = false;
  let calls = 0;
  let finish;
  const controller = createRevalidationController({
    minIntervalMs: 15_000,
    isVisible: () => visible,
    refresh: async () => {
      calls += 1;
      await new Promise(resolve => { finish = resolve; });
    }
  });

  assert.equal(await controller.request({ force: true }), false);
  assert.equal(calls, 0);

  visible = true;
  const first = controller.request();
  const second = controller.request();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);

  finish();
  await Promise.all([first, second]);
  assert.equal(calls, 1);
  controller.dispose();
});

test("Overview preserves selection and exposes contextual recovery", () => {
  assert.match(realOverview, /aria-pressed=/);
  assert.match(realOverview, /setSelected\(metric\.key\)/);
  assert.match(realOverview, /overview\.refresh/);
  assert.match(realOverview, /enabled=\{!drawerOpen\}/);
  assert.doesNotMatch(realOverview, />Refresh</);
  assert.doesNotMatch(realOverview, /setData\(null\)/);
});


test("Demo analytics behavior remains backed by Demo stores", () => {
  assert.match(analytics, /displayedValue = mode === "real" \? liveValue \?\? "—" : value/);
  assert.match(analytics, /downloadCsv\(`enter-flow-\$\{report\}/);
  assert.doesNotMatch(analytics, /localStorage|sessionStorage|indexedDB/);
});

const metricDrawer = await readFile(
  new URL("./OwnerMetricDrawer.tsx", import.meta.url),
  "utf8"
);

test("Owner metric drawer uses actual supporting records", () => {
  assert.match(realOverview, /<OwnerMetricDrawer/);
  assert.match(realOverview, /setDrawerOpen\(true\)/);
  assert.match(metricDrawer, /\/api\/owner\/analytics\/details\?/);
  assert.match(metricDrawer, /result\.metric !== metric/);
  assert.match(metricDrawer, /result\.period\.month !== month/);
  assert.match(metricDrawer, /useOwnerReadResource/);
  assert.match(metricDrawer, /resource\.refresh/);
  assert.doesNotMatch(metricDrawer, /useOrders|useMaterials|localStorage/);
});

test("Metric drawer supports modal dismissal and server pagination", () => {
  assert.match(metricDrawer, /showModal\(\)/);
  assert.match(metricDrawer, /onClose=\{onClose\}/);
  assert.match(metricDrawer, /page: String\(page\)/);
  assert.match(metricDrawer, /pageSize: String\(pageSize\)/);
  assert.match(metricDrawer, /No matching records/);
  assert.match(metricDrawer, /role="alert"/);
});

const financialTrend = await readFile(
  new URL("./OwnerFinancialTrend.tsx", import.meta.url),
  "utf8"
);

test("Owner historical chart uses authenticated trends", () => {
  assert.match(realOverview, /<OwnerFinancialTrend/);
  assert.match(financialTrend, /\/api\/owner\/analytics\/trends\?/);
  assert.match(financialTrend, /<BarChart/);
  assert.match(financialTrend, /result\.months !== Number\(range\)/);
  assert.match(financialTrend, /useOwnerReadResource/);
  assert.match(financialTrend, /trend\.refresh/);
  assert.doesNotMatch(financialTrend, /30000/);
  assert.doesNotMatch(financialTrend, /useOrders|useMaterials|localStorage/);
});

test("Historical drill-down preserves the dashboard reporting period", () => {
  assert.match(realOverview, /setDrawerMonth\(targetMonth\)/);
  assert.match(realOverview, /month=\{drawerMonth\}/);
  assert.match(financialTrend, /onOpen\(metric, targetMonth\)/);
  assert.match(financialTrend, /onOpen\(item\.key, bucket\.month\)/);
  assert.match(financialTrend, /previous === 0n/);
  assert.match(financialTrend, /BigInt/);
});

const departmentHighlights = await readFile(
  new URL("./OwnerDepartmentHighlights.tsx", import.meta.url),
  "utf8"
);
const ownerRevenue = await readFile(
  new URL("./RealOwnerRevenue.tsx", import.meta.url),
  "utf8"
);
const ownerClients = await readFile(
  new URL("./Clients.tsx", import.meta.url),
  "utf8"
);
const ownerClientHistory = await readFile(
  new URL("./OwnerClientHistory.tsx", import.meta.url),
  "utf8"
);
const ownerComparison = await readFile(
  new URL("./OwnerRevenueComparison.tsx", import.meta.url),
  "utf8"
);

test("Executive department highlights use live records", () => {
  assert.match(realOverview, /<OwnerDepartmentHighlights/);
  assert.match(departmentHighlights, /\/api\/owner\/analytics\/departments/);
  assert.match(departmentHighlights, /confirmedStockAlerts/);
  assert.match(departmentHighlights, /unverifiedMaterials/);
  assert.match(departmentHighlights, /useOwnerReadResource/);
  assert.match(departmentHighlights, /departmentResource\.refresh/);
  assert.doesNotMatch(departmentHighlights, /localStorage|useOrders|useMaterials/);
});

test("Executive overview preserves the existing department navigation and drawer", () => {
  assert.match(analytics, /onNavigate=\{department=>\{.*setView\(department\)/);
  assert.match(departmentHighlights, /onNavigate\(department\.id\)/);
  assert.match(realOverview, /<OwnerMetricDrawer/);
  assert.doesNotMatch(realOverview, />\s*Selected metric\s*</);
});

test("Owner revenue revalidates the current report scope without resetting controls", () => {
  assert.match(ownerRevenue, /useOwnerReadResource/);
  assert.match(ownerRevenue, /month, range, clientId, search, page, pageSize/);
  assert.match(ownerRevenue, /setSearchDraft/);
  assert.match(ownerRevenue, /setPage\(1\)/);
  assert.match(ownerRevenue, /BigInt/);
  assert.match(ownerRevenue, /resource\.refresh/);
  assert.doesNotMatch(ownerRevenue, /setInterval|setRevision/);
});

test("Owner client records refresh only in the Owner branch and preserve opened scopes", () => {
  assert.match(ownerClients, /ownerReal,\s*signal => listOwnerClients\(filters, signal\)/);
  assert.match(ownerClients, /JSON\.stringify\(\["owner-client-detail", selected\?\.id \?\? null\]\)/);
  assert.match(ownerClients, /ownerReal \? ownerRemote : salesRemote/);
  assert.match(ownerClientHistory, /useOwnerReadResource/);
  assert.match(ownerClientHistory, /setDraft/);
  assert.match(ownerClientHistory, /setQuery/);
  assert.match(ownerClientHistory, /setPage/);
  assert.match(ownerClientHistory, /enabled=\{enabled && expanded\}/);
  assert.match(ownerClientHistory, /setExpanded\(event\.currentTarget\.open\)/);
  assert.doesNotMatch(ownerClientHistory, /useSalesWorkspaceData/);
  assert.match(ownerClients, /readOnly=\{realMode\}/);
});

test("Owner comparison retains report-period drafts and refreshes only the current comparison", () => {
  assert.match(ownerComparison, /useOwnerReadResource/);
  assert.match(ownerComparison, /const key=JSON\.stringify\(\[\s*base,target,mode,customDay\s*\]\)/);
  assert.match(ownerComparison, /setCutoffDraft/);
  assert.match(ownerComparison, /query\.set\("cutoffDay",customDay\)/);
  assert.match(ownerComparison, /debounceMs: customDay===null \? 0 : 250/);
  assert.match(ownerComparison, /resource\.refresh/);
  assert.doesNotMatch(ownerComparison, /setResult\(null\)/);
});
