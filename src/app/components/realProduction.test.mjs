import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = name => fs.readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

test('Production and Operations describe authorized product sketch access without promising file availability', () => {
  for(const file of ['ProductionFloor.tsx','OperationsProductionFloor.tsx']){
    const source=read(file);
    assert.match(source,/Product sketches can be viewed in Job Order details when available/);
    assert.match(source,/ProductionProductSketches/);
    assert.doesNotMatch(source,/Original document and drawing retrieval are unavailable/);
  }
});

test("Real Production retains the original details and stage page with API event history and retry", () => {
  const source = read("ProductionFloor.tsx");
  for (const marker of ["useProductionJobOrders", "latestProductionStageEvent", "remote.retryDetail", "Loading Job Orders", "No matching job orders", "<StageMonitoringPage"]) assert.ok(source.includes(marker), marker);
  const presentation = read("productionJobOrderPresentation.tsx");
  assert.match(presentation, /Production event history/);
  assert.match(presentation, /detail.productionEvents.map/);
  assert.match(read("ProductionRealJobOrders.tsx"), /export \{ ProductionFloor as ProductionRealJobOrders \} from "\.\/ProductionFloor"/);
  assert.doesNotMatch(source, /from "\.\/ProductionRealJobOrders"/);
});

test("Production detail retry re-fetches the selected detail", () => {
  const source = read("useProductionJobOrders.ts");
  assert.match(source, /const retryDetail = useCallback/);
  assert.match(source, /\[enabled, selectedId, detailVersion, refreshOptions\]/);
});


test("Production preserves MAIN history and completion presentation", () => {
  const source=read("ProductionFloor.tsx");

  assert.doesNotMatch(source, /<ProductionEventHistory\b/);
  assert.match(source, /Activity Log/);
  assert.match(
    source,
    /const showCompleteJoButton = i === STAGES\.length - 1 && allStagesCompleted && !joCompleted && !readOnly;/
  );
});


test("CEO schedule distinguishes empty schedules from chart exceptions", async () => {
  const { buildOwnerProductionSchedule } = await import("./ownerProductionSchedule.mjs");
  const { transformSync } = await import("esbuild");
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");

  const source = read("RealOwnerProduction.tsx");

  const expression = source.match(
    /\{report\.chartTotal\s*===\s*0\s*&&\s*\(\s*<p\b[^>]*>[\s\S]*?<\/p>\s*\)\}/
  )?.[0];

  assert.ok(expression, "Actual empty-chart JSX must remain testable");

  const compiled = transformSync(
    "function render(report) { return <>" + expression + "</>; }",
    {
      loader: "tsx",
      jsx: "transform",
      jsxFactory: "React.createElement",
      jsxFragment: "React.Fragment"
    }
  );

  const render = new Function(
    "React",
    compiled.code + "\nreturn render;"
  )(React);

  const emptyMessage =
    "No scheduled job orders in this period.";

  const exceptionMessage =
    "No job orders can be displayed in the chart for this period. Review the schedule exceptions below.";

  const weekend = {
    id: "1",
    productionDueDate: "2026-12-06",
    status: "prepared",
    completedAt: null,
    paused: false,
    manualHold: false
  };

  const weekday = {
    ...weekend,
    id: "2",
    productionDueDate: "2026-12-07"
  };

  const scenarios = [
    {
      name: "genuinely empty",
      jobs: [],
      scheduled: 0,
      chartTotal: 0,
      exceptions: 0,
      expectedMessage: emptyMessage
    },
    {
      name: "exceptions only",
      jobs: [weekend],
      scheduled: 1,
      chartTotal: 0,
      exceptions: 1,
      expectedMessage: exceptionMessage
    },
    {
      name: "ordinary schedule",
      jobs: [weekday],
      scheduled: 1,
      chartTotal: 1,
      exceptions: 0,
      expectedMessage: null
    },
    {
      name: "mixed chart and exceptions",
      jobs: [weekday, weekend],
      scheduled: 2,
      chartTotal: 1,
      exceptions: 1,
      expectedMessage: null
    }
  ];

  for (const scenario of scenarios) {
    const report = buildOwnerProductionSchedule(
      scenario.jobs,
      "2026-12",
      "month",
      "2026-12-06"
    );

    assert.equal(report.scheduled, scenario.scheduled, scenario.name);
    assert.equal(report.chartTotal, scenario.chartTotal, scenario.name);
    assert.equal(report.exceptions.length, scenario.exceptions, scenario.name);

    const html = renderToStaticMarkup(render(report));

    assert.equal(
      html.includes(emptyMessage),
      scenario.expectedMessage === emptyMessage,
      scenario.name
    );

    assert.equal(
      html.includes(exceptionMessage),
      scenario.expectedMessage === exceptionMessage,
      scenario.name
    );
  }
});
