import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const component = await readFile(
  new URL("./RealOwnerPayments.tsx", import.meta.url),
  "utf8"
);
const ownerReadResource = await readFile(
  new URL("./owner/useOwnerReadResource.ts", import.meta.url),
  "utf8"
);

const main = await readFile(
  new URL("./AnalyticsFullView.tsx", import.meta.url),
  "utf8"
);

test("Real Owner Payments uses the shared reporting month", () => {
  assert.match(
    main,
    /const realPayments = realMode && role === "owner" && view === "payments"/
  );

  assert.match(
    main,
    /<RealOwnerPayments key=\{reportMonth\} month=\{reportMonth\}/
  );
});

test("Payments uses authenticated requests and cancels stale requests", () => {
  assert.match(component, /api<Report>/);
  assert.match(component, /\/api\/owner\/analytics\/payments/);
  assert.match(component, /useOwnerReadResource/);
  assert.match(component, /\{ signal \}/);
  assert.match(component, /report\.period\.month !== month/);
});

test("Payments presents company-wide summary independently from records", () => {
  assert.match(component, /report\.monthlySummary\.previousUnpaidBalance/);
  assert.match(component, /report\.overallPosition\.totalBilled/);
  assert.match(component, /report\.overallPosition\.totalPaid/);
  assert.match(component, /report\.overallPosition\.remainingBalance/);
});

test("Payments supports record pagination and client filtering", () => {
  assert.match(component, /query\.set\("clientId", clientId\)/);
  assert.match(component, /inspectClient\(row\)/);
  assert.match(component, /Clear client filter/);
  assert.match(component, /pageSize: String\(pageSize\)/);
});

test("Unavailable payments are not replaced with fabricated totals", () => {
  assert.match(component, /result\?\.scopeKey === scopeKey/);
  assert.match(component, /result\?\.scopeKey === scopeKey &&/);
  assert.match(component, /Showing the last successfully loaded company totals/);
  assert.match(component, /could not be loaded or verified/);
  assert.match(component, /percentage === null/);
});

test("Original Payments implementation remains outside the Real Owner view", () => {
  assert.match(
    main,
    /view === "payments" && !realPayments/
  );
});

function evaluatePaymentSnapshot({
  result,
  failure = null,
  requestKey,
  scopeKey,
  month,
  loading = false
}) {

  const start = component.indexOf('  const error =');
  const end = component.indexOf('  function chooseSection', start);

  assert.ok(start >= 0 && end > start);

  const evaluate = new Function(
    'result',
    'failure',
    'requestKey',
    'scopeKey',
    'month',
    'resource',
    component.slice(start,end) +
      '\nreturn {error,current,report,busy};'
  );

  return evaluate(
    result,failure,requestKey,scopeKey,month,{loading}
  );
}

const snapshotReport = {
  period:{month:'2026-12'},
  overallPosition:{remainingBalance:'1000.00'},
  records:{items:[{invoiceId:'1'}]}
};

const snapshotResult = {
  key:'scope-1',
  scopeKey:'scope-1',
  report:snapshotReport
};

test('Background refresh retains records in the same scope',()=>{
  const state = evaluatePaymentSnapshot({
    result:snapshotResult,
    requestKey:'scope-1',
    scopeKey:'scope-1',
    month:'2026-12',
    loading:true
  });

  assert.equal(state.current,snapshotReport);
  assert.equal(state.report,snapshotReport);
  assert.equal(state.busy,true);
});

test('Failed refresh retains verified totals with an error',()=>{
  const state = evaluatePaymentSnapshot({
    result:snapshotResult,
    failure:{
      key:'scope-1',
      message:'Refresh failed'
    },
    requestKey:'scope-1',
    scopeKey:'scope-1',
    month:'2026-12'
  });

  assert.equal(state.report,snapshotReport);
  assert.equal(state.error,'Refresh failed');
  assert.equal(state.busy,false);
});

test('Different search scope never displays previous records',()=>{
  const state = evaluatePaymentSnapshot({
    result:snapshotResult,
    requestKey:'request-2',
    scopeKey:'scope-2',
    month:'2026-12'
  });

  assert.equal(state.current,null);
  assert.equal(state.report,null);
});

test('Different reporting month never displays previous totals',()=>{
  const state = evaluatePaymentSnapshot({
    result:snapshotResult,
    requestKey:'request-2',
    scopeKey:'november-scope',
    month:'2026-11'
  });

  assert.equal(state.current,null);
  assert.equal(state.report,null);
});

test('Initial request failure never fabricates financial data',()=>{
  const state = evaluatePaymentSnapshot({
    result:null,
    failure:{
      key:'request-1',
      message:'Unavailable'
    },
    requestKey:'request-1',
    scopeKey:'scope-1',
    month:'2026-12'
  });

  assert.equal(state.report,null);
  assert.equal(state.current,null);
  assert.equal(state.error,'Unavailable');
});

test('Automatic refresh respects browser visibility and cleanup',()=>{
  assert.match(ownerReadResource, /minIntervalMs: 15_000/);
  assert.match(ownerReadResource, /setInterval\(revalidate, 60_000\)/);
  assert.match(ownerReadResource, /document\.visibilityState === "visible"/);
  assert.match(ownerReadResource, /window\.clearInterval\(timer\)/);
  assert.match(ownerReadResource, /document\.removeEventListener\("visibilitychange"/);
});
