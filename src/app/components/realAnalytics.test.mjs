import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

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

const realOverview = await readFile(
  new URL("./RealOwnerOverview.tsx", import.meta.url),
  "utf8"
);

test("Real Owner overview uses the authenticated analytics service", () => {
  assert.match(analytics, /const realMode = mode === "real"/);
  assert.match(analytics, /<RealOwnerOverview key=\{reportMonth\} month=\{reportMonth\}/);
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

test("Overview supports refresh, cancellation and metric selection", () => {
  assert.match(realOverview, /setInterval\(refreshVisible, 30000\)/);
  assert.match(realOverview, /controller\.abort\(\)/);
  assert.match(realOverview, /clearInterval\(timer\)/);
  assert.match(realOverview, /aria-pressed=/);
  assert.match(realOverview, /setSelected\(metric\.key\)/);
  assert.match(realOverview, /setData\(null\)/);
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
  assert.match(metricDrawer, /controller\.abort\(\)/);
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
  assert.match(financialTrend, /controller\.abort\(\)/);
  assert.match(financialTrend, /30000/);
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

test("Executive department highlights use live records", () => {
  assert.match(realOverview, /<OwnerDepartmentHighlights/);
  assert.match(departmentHighlights, /\/api\/owner\/analytics\/departments/);
  assert.match(departmentHighlights, /confirmedStockAlerts/);
  assert.match(departmentHighlights, /unverifiedMaterials/);
  assert.match(departmentHighlights, /controller\.abort\(\)/);
  assert.doesNotMatch(departmentHighlights, /localStorage|useOrders|useMaterials/);
});

test("Executive overview preserves the existing department navigation and drawer", () => {
  assert.match(analytics, /onNavigate=\{setView\}/);
  assert.match(departmentHighlights, /onNavigate\(department\.id\)/);
  assert.match(realOverview, /<OwnerMetricDrawer/);
  assert.doesNotMatch(realOverview, />\s*Selected metric\s*</);
});
