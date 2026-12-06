import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createRequire, Module } from "node:module";
import { resolve } from "node:path";
import { build } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const read = (name) => fs.readFileSync(new URL(`./${name}`, import.meta.url), "utf8");

test("Accounting preserves the full ledger and invoice UI while isolating Real Mode financial data", () => {
  const source = read("Accounting.tsx");
  assert.match(source, /Payments Ledger/);
  assert.match(source, /Paid & Closed History/);
  assert.match(source, /Invoice No\./);
  assert.match(source, /Paid & Closed History/);
  assert.match(source, /Payment Ledger/);
  assert.match(source, /useSession/);
  assert.match(source, /mode === "real"/);
  assert.match(source, /realMode \? remote.rows : invoiceInquiries.map\(inquiryToInvoice\)/);
  assert.match(source, /<AccountingLedger key=\{JSON.stringify\(\[mode, userId, role\]\)\}/);
  assert.doesNotMatch(source, /<RealAccounting|<RealPaymentProofQueue/);
  for (const label of ["DOWNPAYMENT / PAYMENT SETUP", "ACTIVE PAYMENT CYCLE", "FULFILLMENT COMPLETED", "Client Payment Submissions", "Record Payment", "DELIVERY &amp; PAYMENT CYCLE"]) assert.ok(source.includes(label), label);
  for (const field of [
    'totalInvoices',
    'totalBilled',
    'pendingCollection',
    'paidAndClosed',
    'pendingInvoices'
  ]) {
    assert.ok(source.includes('remote.summary?.' + field), field);
  }
  assert.ok(!source.includes('Refresh records</button>'));
  assert.match(source, /SIGNED DR \{r\.signedDeliveryReceiptStatus/);
  assert.match(read("KPICard.tsx"), /mode === "real" \? "—"/);
});

test('pending proof status takes precedence over previously verified downpayment totals', () => {
  const source = read("Accounting.tsx");
  const statusLogic = source.slice(source.indexOf('export function downpaymentDisplayStatus'), source.indexOf('function KPI'));
  const pendingPrecedence = statusLogic.indexOf('if (status === "Awaiting Verification" || status === "Paid") return status;');
  const verifiedThreshold = statusLogic.indexOf('moneyAtLeast(row.verifiedDownpaymentAmount, row.requiredDownpayment)');
  assert.ok(pendingPrecedence >= 0, 'pending verification must be returned before a satisfied downpayment can display Verified');
  assert.ok(verifiedThreshold > pendingPrecedence, 'the approved downpayment threshold must be checked after pending proof status');
});

test("Accounting preserves restricted Real Mode mutations and exposes reminder and receipt APIs", () => {
  const source = read("Accounting.tsx");
  for (const operation of [
    "Receipt updates",
    "Payment recording",
    "Account clearing",
  ]) {
    assert.match(source, new RegExp(`unavailableFinancialOperation\\("${operation.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&")}"\\)`));
  }
  assert.match(source, /sendAccountingPaymentReminders/);
  assert.match(source, /issueAccountingOfficialReceipt/);
  assert.match(source, /disabled=\{realMode\} title=\{realMode \? "Official Receipt issuance is unavailable/);
  assert.match(source, /This operation has no authenticated financial API/);
  assert.match(source, /<fieldset disabled=\{realMode\}/);
  assert.match(source, /disabled=\{realMode \|\| remaining > 0\}/);
  assert.match(source, /View Paid & Closed History/);
  assert.match(source, /Read-only history of fully cleared invoices/);
  assert.match(source, /disabled=\{realMode \|\| remaining > 0\}/);
  assert.match(source, /all payments are verified and the balance is zero/);
  assert.match(source, /view === "active" && !realMode/);
});

test('Payments Ledger section filters do not expand fulfillment invoices and each section has independent pagination', () => {
  const source = read("Accounting.tsx");
  assert.match(source, /useState<LedgerSectionFilter>\("all"\)/);
  assert.match(source, /useState<Set<string>>\(\(\) => new Set\(\)\)/);
  for (const label of ['"All"', '"Downpayment"', '"Active Payment Cycle"', '"Fulfillment Completed"']) assert.ok(source.includes(label), label);
  assert.doesNotMatch(source, /fulfillmentExpanded|setFulfillmentExpanded/);
  assert.match(source, /aria-expanded=\{isOpen\}/);
  assert.match(source, /const LEDGER_PAGE_SIZE = 5/);
  assert.match(source, /paginateLedgerRecords\(filteredDownpaymentRows, sectionPages\.downpayment\)/);
  assert.match(source, /paginateLedgerRecords\(filteredActiveCycleRows, sectionPages\["active-cycle"\]\)/);
  assert.match(source, /paginateLedgerRecords\(filteredFulfillmentRows, sectionPages\.fulfillment\)/);
  assert.match(source, /key: "fulfillment",\s+label: "FULFILLMENT COMPLETED/);
  assert.match(source, /<RecordPagination disabled=\{remote.loading\|\|remote.busy\}/);
  assert.match(source, /<table className=\{realMode \?/);
  assert.match(source, /aria-controls=\{`invoice-details-\$\{r\.id\}`\}/);
  assert.match(source, /matchesSearch\(r\) && inDateRange\(r\)/);
  assert.match(read('accounting/useAccountingLedgerNavigation.ts'), /section:'fulfillment',status:'ALL'/);
  assert.match(source, /setSectionPages\(p=>\(\{\.\.\.p,\[section.key\]:page\}\)\)/);
});

test("Real Accounting reads invoices and payments from the backend APIs", () => {
  const source = read("RealAccounting.tsx");
  assert.match(read("Accounting.tsx"), /useRealAccounting\(realMode,/);
  assert.doesNotMatch(source, /<section|<table|<aside|export function RealAccounting/);
  for (const marker of ["listAccountingInvoices", "listAccountingPayments", "getAccountingInvoice", "getAccountingPayment", "paymentProofQueue", "documentWorkflowApi.verifyPayment", "documentWorkflowApi.rejectPayment"]) {
    assert.match(source, new RegExp(marker.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\\\$&")), marker);
  }
  for (const marker of ["Loading Accounting records", "Retry", "remote.proofError", "remote.reviewError"]) assert.ok(read("Accounting.tsx").includes(marker), marker);
});

test("the accounting dashboard KPI component masks Real Mode financial metrics", () => {
  const source = read("KPICard.tsx");
  assert.match(source, /mode === "real" \? "—"/);
  assert.match(source, /Live metric unavailable/);
});

// Compile only the Accounting adapter/fixture in memory; this is not an app build.
const require = createRequire(import.meta.url);

const summary = {
  totalInvoices: 2,
  totalBilled: '154831.04',
  pendingCollection: '100000.00',
  paidAndClosed: '54831.04',
  pendingInvoices: 1
};

const pdfWorkerFixture = {
  name: 'accounting-pdf-worker-fixture',
  setup(build) {
    build.onResolve(
      { filter: /pdf\.worker\.min\.mjs\?url$/ },
      () => ({
        path: 'pdf-worker',
        namespace: 'pdf-worker-fixture'
      })
    );
    build.onLoad(
      { filter: /.*/, namespace: 'pdf-worker-fixture' },
      () => ({
        contents: "export default '/fixture-pdf-worker.mjs';"
      })
    );
  }
};
async function fixture(contents, plugins = []) {
  const filename = resolve('accounting-regression-fixture.cjs');
  const result = await build({ stdin: { contents, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external', jsx: 'automatic', define: { 'import.meta.env.DEV': 'true' }, plugins: [pdfWorkerFixture, ...plugins] });
  const compiled = new Module(filename);
  compiled.paths = require.resolve.paths('react');
  compiled._compile(result.outputFiles[0].text, filename);
  return compiled.exports;
}
const adapter = await fixture("export * from './src/app/components/RealAccounting.tsx'; export {enableRealRequests} from './src/app/api/client.ts';");
const invoice = { id: 'invoice-real', orderId: 'order-real', orderReference: 'ORDER-BACKEND', companyName: 'Backend Client', reference: 'SI-BACKEND', issuedOn: '2026-11-01', amount: '9007199254740993.25', requiredDownpayment: '15.50', paymentTermCode: 'NET_30', dueOn: '2026-12-01', paymentCycleStartedAt: null, fulfillmentStatus:'completed', fulfillmentCompletedAt:'2026-12-01T00:00:00.000Z', deliveryReceiptStatus:'generated', signedDeliveryReceiptStatus:'received', sentAt: null, verifiedAmount: '15.50' };
const payment = { id: 'payment-real', orderId: invoice.orderId, invoiceId: invoice.id, paymentType: 'DOWNPAYMENT', submittedAmount: '15.50', verifiedAmount: null, method: null, referenceNumber: null, rejectionReason: null, verificationStatus: 'pending', paidOn: null, submittedAt: '2026-11-19T00:00:00Z', reviewedAt: null, proofFileId: 'file-real' };
const proof = { ...payment, fileId: payment.proofFileId, companyName: invoice.companyName, orderReference: invoice.orderReference, invoiceReference: invoice.reference };
const dashboard = { period:{today:'2026-12-04',monthStart:'2026-12-01',monthEndExclusive:'2027-01-01',timeZone:'Asia/Manila'},totalInvoices:1,totalBilled:'100.00',pendingCollection:'80.00',paidAndClosed:'0.00',pendingInvoiceCount:1,fulfillmentCompletedCount:0,totalReceivables:'80.00',collectedThisMonth:'20.00',overdueAmount:'0.00',partialPaymentsCount:1,overdueCount:0,collectedPaymentCount:1,upcomingDueDates:[],partialPayments:[] };

test('Accounting uses the business PO reference and retains the exact approved submission', () => {
  const source = {...invoice, purchaseOrderId:'16', purchaseOrderReference:'PO-016', businessPurchaseOrderReference:'PO-015', legacyPurchaseOrderReference:'PO-b0effe61-c2b5-4402-8b91-b88fa2bab855'};
  const row = adapter.accountingInvoiceRow(source, [payment]);
  assert.equal(row.po, 'PO-015');
  assert.equal(row.backend.invoice.purchaseOrderId, '16');
  assert.equal(row.backend.invoice.legacyPurchaseOrderReference, source.legacyPurchaseOrderReference);
  assert.equal(row.id, invoice.id);
});

test('API projection retains backend values without deriving balances, percentages, fulfillment, or settlement', () => {
  const row = adapter.accountingInvoiceRow({ ...invoice, fulfillmentStatus: 'unavailable' }, [payment, { ...payment, id: 'wrong-invoice', invoiceId: 'another' }, { ...payment, id: 'wrong-order', orderId: 'another' }]);
  assert.deepEqual(row.paymentRecords.map(item => item.id), [payment.id]);
  assert.notEqual(row.backend.invoice, invoice);
  assert.equal(row.backend.invoice.fulfillmentStatus, 'unavailable');
  assert.equal(row.backend.payments[0], payment);
  assert.equal(row.status, 'unavailable');
  assert.equal(row.fulfillmentCompleted, null);
  assert.equal(row.paymentState.state, 'UNAVAILABLE');
  for (const field of ['remainingInvoiceBalance', 'remainingDownpayment', 'verifiedDownpaymentAmount']) assert.ok(Number.isNaN(row.paymentState[field]), field);
  assert.ok(Number.isNaN(row.downpaymentPercent));
  assert.equal(row.paymentCycleStartedAt, undefined);
  assert.equal(row.deliveredDate, undefined);
  assert.equal(row.po, '—');
  assert.equal(row.item, 'Unavailable');
  assert.equal(adapter.accountingMoney(invoice.amount), '₱9,007,199,254,740,993.25');
  assert.equal(adapter.accountingMoney(null), '—');
  assert.equal(adapter.accountingMoney(Number.NaN), '—');
  assert.equal(adapter.accountingMoney('0.00'), '₱0.00');
  assert.equal(row.paymentRecords[0].paymentDate, '');
  assert.match(row.paymentRecords[0].receiptDataUrl, /payment-files\/file-real\?paymentId=payment-real$/);
  const verified = adapter.accountingInvoiceRow({ ...invoice, verifiedAmount: invoice.amount }, [{ ...payment, verificationStatus: 'verified', verifiedAmount: invoice.amount }]);
  assert.equal(verified.status, 'unavailable', 'even an equal verified amount is not a clearing contract');
});

test('an unpaid invoice exposes authoritative ledger fields and an exact outstanding balance', () => {
  const record = { ...invoice, itemNames:'Air Filter', status:'issued', latestProofStatus:null, hasPendingProof: false,
    issuedOn:'2026-11-28T00:00:00.000Z', paymentTermLabel:'30-Day Terms', requiredDownpayment:'77415.52',
    amount:'154831.04', outstandingAmount:'154831.04', verifiedAmount:'0.00', verifiedDownpaymentAmount:'0.00' };
  const row = adapter.accountingInvoiceRow(record, []);
  assert.deepEqual([row.client,row.item,row.date,row.payment,row.paymentType], ['Backend Client','Air Filter','Nov 28, 2026','30-Day Terms','No payment proof submitted']);
  assert.equal(adapter.accountingMoney(row.backend.invoice.outstandingAmount), '₱154,831.04');
  assert.equal(adapter.accountingMoney(row.backend.invoice.requiredDownpayment), '₱77,415.52');
  assert.equal(adapter.accountingMoney(row.backend.invoice.verifiedAmount), '₱0.00');
  assert.deepEqual(row.paymentRecords, []);
});

test('record loading joins proof and payment invoices outside the bounded lists', async () => {
  const originalFetch = globalThis.fetch;
  const paths = [];
  adapter.enableRealRequests(true);
  globalThis.fetch = async path => {
    paths.push(path);
    const data = path.endsWith('/ledger-summary') ? summary
      : path.includes('/invoices?') || path.includes('/payments?') ? []
      : path.endsWith('/payment-proof-queue') ? [proof]
      : path.endsWith('/dashboard') ? dashboard
      : path.endsWith(`/payments/${payment.id}`) ? payment
      : path.endsWith(`/invoices/${invoice.id}`) ? invoice : assert.fail(path);
    return Response.json({ success: true, data });
  };
  try {
    const records = await adapter.loadAccountingRecords(new AbortController().signal);
    assert.deepEqual(records.invoices, [invoice]);
    assert.deepEqual(records.payments, [payment]);
    assert.deepEqual(records.proofs, [proof]);
    assert.equal(paths.length, 6);
    assert.deepEqual(records.summary, summary);
    assert.equal(records.summaryError, '');
  } finally { globalThis.fetch = originalFetch; adapter.enableRealRequests(false); }
});

test('a failed proof queue preserves invoice/payment reads but exposes review unavailability', async () => {
  const originalFetch = globalThis.fetch;
  adapter.enableRealRequests(true);
  globalThis.fetch = async path => path.endsWith('/payment-proof-queue')
    ? Response.json({ success: false, message: 'Proof review offline' }, { status: 503 })
    : Response.json({ success: true, data: path.endsWith('/ledger-summary') ? summary : path.includes('/invoices?') ? [invoice] : [payment] });
  try {
    const records = await adapter.loadAccountingRecords(new AbortController().signal);
    assert.deepEqual(records.invoices, [invoice]);
    assert.deepEqual(records.payments, [payment]);
    assert.deepEqual(records.proofs, []);
    assert.equal(records.proofError, 'Proof review offline');
    assert.deepEqual(records.summary, summary);
  } finally { globalThis.fetch = originalFetch; adapter.enableRealRequests(false); }
});

// A small hook host exercises async effects and action locks without a browser or
// extra dependencies. The service and document API clients remain the real code.
function hookHost() {
  const slots = [];
  let cursor = 0, dirty = true, enabled = true, current;
  const effects = [];
  const changed = (old, next) => !old || next.some((value, index) => !Object.is(old[index], value));
  const hooks = {
    useState(initial) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], update => { const next = typeof update === 'function' ? update(slots[index]) : update; if (!Object.is(slots[index], next)) { slots[index] = next; dirty = true; } }];
    },
    useRef(initial) { const index = cursor++; return slots[index] ??= { current: initial }; },
    useMemo(fn, deps) { const index = cursor++; if (changed(slots[index]?.deps, deps)) slots[index] = { deps, value: fn() }; return slots[index].value; },
    useCallback(fn, deps) { return hooks.useMemo(() => fn, deps); },
    useEffect(fn, deps) {
      const index = cursor++;
      if (changed(slots[index]?.deps, deps)) effects.push(() => { slots[index]?.cleanup?.(); slots[index] = { deps, cleanup: fn() }; });
    },
  };
  return {
    hooks,
    get value() { return current; },
    setEnabled(value) { enabled = value; dirty = true; },
    async settle(service) {
      for (let i = 0; i < 12; i++) {
        if (dirty) { dirty = false; cursor = 0; current = service.useRealAccounting(enabled); while (effects.length) effects.shift()(); }
        await new Promise(resolve => setImmediate(resolve));
      }
    },
    unmount() { slots.forEach(slot => slot?.cleanup?.()); },
  };
}

test('backend proof reviews lock duplicate submissions, reload authoritative records, and block uncertain retries', async () => {
  const host = hookHost();
  globalThis.__accountingHooks = host.hooks;
  const service = await fixture("export * from './src/app/components/RealAccounting.tsx'; export {enableRealRequests} from './src/app/api/client.ts';", [{ name: 'accounting-hook-host', setup(build) {
    build.onResolve({ filter: /^react$/ }, () => ({ path: 'hooks', namespace: 'hook-host' }));
    build.onLoad({ filter: /.*/, namespace: 'hook-host' }, () => ({ contents: ['useCallback', 'useEffect', 'useMemo', 'useRef', 'useState'].map(name => `export const ${name} = (...args) => globalThis.__accountingHooks.${name}(...args);`).join('\n') }));
  } }]);
  const originalFetch = globalThis.fetch;
  let reviewed = false, release, rejectNext = false, posts = [];
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const testWindow = new EventTarget();
  const testDocument = new EventTarget();
  testWindow.setInterval=()=>1;
  testWindow.clearInterval=()=>{};
  testDocument.visibilityState = 'visible';
  globalThis.window = testWindow;
  globalThis.document = testDocument;
  let summaryReads = 0;
  service.enableRealRequests(true);
  globalThis.fetch = async (path, options) => {
    if (options.method === 'POST') {
      posts.push({ path, body: JSON.parse(options.body) });
      if (rejectNext) throw new Error('connection lost');
      await new Promise(resolve => { release = resolve; });
      reviewed = true;
      return Response.json({ success: true, data: { paymentId: payment.id, verificationStatus: 'verified' } });
    }
    if (path.endsWith('/ledger-summary')) {
      summaryReads++;
      return Response.json({ success: true, data: summary });
    }
    const data = path.includes('/invoices?') ? [{ ...invoice, verifiedAmount: reviewed ? '7.25' : '0.00' }]
      : path.includes('/payments?') ? [{ ...payment, verificationStatus: reviewed ? 'verified' : 'pending', verifiedAmount: reviewed ? '7.25' : null }]
      : [{ ...proof, verificationStatus: reviewed ? 'verified' : 'pending' }];
    return Response.json({ success: true, data });
  };
  try {
    host.setEnabled(false); await host.settle(service);
    assert.equal(host.value.rows.length, 0);
    assert.equal(host.value.canReview(payment.id), false);
    host.setEnabled(true); await host.settle(service);
    assert.equal(host.value.error, '', 'Accounting records must load before proof review is available');
    assert.deepEqual(host.value.summary, summary);

    const beforeFocus = summaryReads;

    testWindow.dispatchEvent(new Event('focus'));
    testWindow.dispatchEvent(new Event('focus'));

    await host.settle(service);
    assert.equal(summaryReads, beforeFocus + 1);

    testDocument.visibilityState = 'hidden';
    testDocument.dispatchEvent(new Event('visibilitychange'));

    await host.settle(service);
    assert.equal(summaryReads, beforeFocus + 1);

    testDocument.visibilityState = 'visible';
    testDocument.dispatchEvent(new Event('visibilitychange'));

    await host.settle(service);
    assert.equal(summaryReads, beforeFocus + 2);
    assert.equal(host.value.canReview(payment.id), true);
    assert.equal(await host.value.reviewPayment(payment.id, 'reject', '  '), false);
    const pending = host.value.reviewPayment(payment.id, 'verify');
    const beforeMutationFocus = summaryReads;

    testWindow.dispatchEvent(new Event('focus'));
    await host.settle(service);

    assert.equal(summaryReads, beforeMutationFocus,
      'Focus must not interrupt an active payment review');
    assert.equal(await host.value.reviewPayment(payment.id, 'verify'), false);
    release(); assert.equal(await pending, true);
    assert.equal(await host.value.reviewPayment(payment.id, 'verify'), false, 'stale callbacks stay locked until fresh records arrive');
    await host.settle(service);
    assert.equal(summaryReads, beforeMutationFocus + 1,
      'Successful verification must reload the ledger summary');
    assert.equal(host.value.rows[0].backend.invoice.verifiedAmount, '7.25');
    assert.equal(host.value.rows[0].status, 'unavailable');
    assert.equal(host.value.canReview(payment.id), false);
    assert.equal(posts.length, 1);
    assert.match(posts[0].path, /\/payments\/payment-real\/verify$/);
    reviewed = false; host.value.refresh(); await host.settle(service);
    rejectNext = true;
    assert.equal(await host.value.reviewPayment(payment.id, 'reject', '  Receipt mismatch  '), false);
    await host.settle(service);
    assert.match(host.value.reviewError, /Refresh records before another review/);
    assert.equal(host.value.canReview(payment.id), false);
    assert.equal(await host.value.reviewPayment(payment.id, 'reject', 'Receipt mismatch'), false);
    assert.equal(posts.length, 2);
    assert.match(posts[1].path, /\/payments\/payment-real\/reject$/);
    assert.deepEqual(posts[1].body, { reason: 'Receipt mismatch' });
    host.value.refresh(); await host.settle(service);
    assert.equal(host.value.canReview(payment.id), true);
  } finally {
    host.unmount();
    globalThis.fetch = originalFetch;
    service.enableRealRequests(false);
    delete globalThis.__accountingHooks;

    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;

    if (previousDocument === undefined) delete globalThis.document;
    else globalThis.document = previousDocument;
  }
});

test('original Accounting rows and expanded details render Real records without duplicate API panels', async () => {
  const row = adapter.accountingInvoiceRow(invoice, [payment, { ...payment, id: 'verified-payment', verificationStatus: 'verified', verifiedAmount: '12.30' }]);
  const unpaid = adapter.accountingInvoiceRow({ ...invoice, id:'unpaid', reference:'INV-existing', purchaseOrderId:'2',
    businessPurchaseOrderReference:'PO-001', itemNames:'Air Filter', status:'issued', hasPendingProof:false, latestProofStatus:null,
    requiredDownpayment:'77415.52', amount:'154831.04', outstandingAmount:'154831.04', verifiedAmount:'0.00', verifiedDownpaymentAmount:'0.00' }, []);
  const invoice5Proof = { ...payment, id:'pending-invoice-5', invoiceId:'invoice-5', orderId:'order-5', paymentType:'BALANCE_PAYMENT' };
  const invoice5 = adapter.accountingInvoiceRow({ ...invoice, id:'invoice-5', orderId:'order-5', orderReference:'ORDER-005',
    reference:'INV-005', status:'partially_paid', paymentTermCode:'NET15', amount:'3000000.00', requiredDownpayment:'539890.43',
    verifiedAmount:'539890.43', verifiedDownpaymentAmount:'539890.43', outstandingAmount:'2460109.57', dueOn:'2026-12-19',
    paymentCycleStartedAt:'2026-12-04', signedDeliveryReceiptStatus:'received',
    signedDeliveryReceiptReceivedAt:'2026-12-04T10:00:00.000Z', fulfillmentStatus:'completed', hasPendingProof:true }, [invoice5Proof]);
  globalThis.__accountingRegression = { rows: [row, unpaid, invoice5], summary, summaryError: '', uncertain: false, loading: false, error: '', proofError: '', reviewError: '', busy: false, refresh() {}, canReview() { return true; }, reviewPayment() {} };
  const ui = await fixture("export {Accounting, downpaymentDisplayStatus, hasBackendPaymentCycle, reminderEmptyState, paginateLedgerRecords, isEligibleReminder} from './src/app/components/Accounting.tsx';", [{ name: 'accounting-only-dependencies', setup(build) {
    build.onResolve({ filter: /RealAccounting$|store\/session$|store\/orders$|store\/notifications$|NotificationBell$|OfficialReceiptPreviewModal$/ }, args => ({ path: args.path, namespace: 'accounting-fixture' }));
    build.onLoad({ filter: /.*/, namespace: 'accounting-fixture' }, args => {
      if (args.path.endsWith('RealAccounting')) return { contents: "export const useRealAccounting = () => globalThis.__accountingRegression; export const accountingInvoicePreview = () => {throw Error('Fixture requires an explicit preview click')}; export const accountingMoney = value => value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value)) ? '—' : '₱' + value;" };
      if (args.path.endsWith('store/session')) return { contents: "export const useSession = () => ({mode:'real', name:'Accounting'});" };
      if (args.path.endsWith('store/notifications')) return { contents: "export const useNotifications = () => ({push(){throw new Error('Real mode must not emit demo notifications')}});" };
      if (args.path.endsWith('store/orders')) return { contents: "export const useOrders = () => ({inquiriesByStage:()=>[], byClient:()=>{throw new Error('Real mode must not read demo client receipts')}}); export const paymentDaysRemaining=()=>undefined; export const formatMoney=v=>Number.isFinite(v)?String(v):'INVALID'; export const toMoneyCents=()=>{throw new Error('Real mode must not calculate finances')}; export const fromMoneyCents=toMoneyCents; export const paymentState=toMoneyCents; export const paymentRecords=toMoneyCents; export const hasValidSignedDeliveryReceipt=toMoneyCents; export const paymentSubmissionAllowance=toMoneyCents; export const poNumberForDisplay=toMoneyCents;" };
      return { contents: args.path.endsWith('NotificationBell') ? 'export const NotificationBell=()=>null;' : 'export const OfficialReceiptPreviewModal=()=>null;' };
    });
  } }]);
  try {
    for (const value of [0, '0', false]) assert.equal(adapter.normalizeHasPendingProof(value), false, `${String(value)} means no pending proof`);
    for (const value of [1, '1', true, undefined, null, 2, 'pending']) assert.equal(adapter.normalizeHasPendingProof(value), true, `${String(value)} fails closed as pending`);
    const markup = renderToStaticMarkup(React.createElement(ui.Accounting));

    for (const amount of [
      '154831.04',
      '100000.00',
      '54831.04'
    ]) {
      assert.ok(markup.includes(amount),
        'Missing ledger summary: ' + amount);
    }

    assert.ok(!markup.includes('Refresh records'));

    const accountingSource = read('Accounting.tsx');

    for (const marker of [
      'VERIFY PAYMENT',
      'Reject Payment',
      'handleVerifyClientPayment(r, p)',
      'handleRejectClientPayment(r, p)',
      'remote.reviewPayment(payment.id, "verify")',
      'remote.reviewPayment(paymentToReject.payment.id, "reject", rejectionReason)',
      'disabled={realMode && !remote.canReview(p.id)}',
      'disabled={realMode ? !remote.canReview(p.id)',
      'disabled={!rejectionReason.trim() || (realMode && !remote.canReview(paymentToReject.payment.id))}'
    ]) {
      assert.ok(accountingSource.includes(marker),
        'Missing payment review safeguard: ' + marker);
    }
    assert.ok(read('Accounting.tsx').includes('FULFILLMENT UNAVAILABLE'),
      'Expanded invoice details must retain the unavailable fulfillment state');
    const renderingFailures = [];

    for (const marker of ['SI-BACKEND', 'Backend Client', 'ORDER-BACKEND', '₱9007199254740993.25', '₱12.30', 'DOWNPAYMENT / PAYMENT SETUP', 'ACTIVE PAYMENT CYCLE', 'Client Payment Submissions', 'Payment Ledger', 'View Invoice', 'Awaiting Verification']) if (!markup.includes(marker)) {
      renderingFailures.push('Missing expected content: ' + marker);
    }

    for (const forbidden of ['Issued invoices', 'Payment records</h2>', 'Record detail', 'Invoice records', 'NaN', 'INVALID', 'FULLY PAID', '₱0.00', 'Record Payment', 'Issue Official Receipt', 'Mark Cleared']) if (markup.includes(forbidden)) {
      renderingFailures.push('Unexpected content: ' + forbidden);
    }
    assert.equal(unpaid.item, 'Air Filter');
    assert.equal(unpaid.backend.invoice.itemNames, 'Air Filter');
    assert.equal(unpaid.backend.invoice.outstandingAmount, '154831.04');
    assert.equal(unpaid.backend.invoice.requiredDownpayment, '77415.52');
    assert.equal(unpaid.backend.invoice.verifiedAmount, '0.00');
    assert.equal(unpaid.paymentRecords.length, 0);

    const unpaidRows = markup.split('</tr>')
      .map(fragment => fragment.slice(fragment.lastIndexOf('<tr')))
      .filter(fragment => fragment.includes('INV-existing'));

    assert.equal(unpaidRows.length, 1,
      'Expected exactly one unpaid invoice table row');

    const unpaidRow = unpaidRows[0];

    for (const marker of [
      'INV-existing',
      'PO-001',
      'Backend Client',
      '154831.04',
      'No payment proof submitted',
      'Awaiting Downpayment',
      'View Invoice'
    ]) {
      if (!unpaidRow.includes(marker)) {
        renderingFailures.push('Unpaid invoice row missing: ' + marker);
      }
    }

    if (unpaidRow.includes('Awaiting Verification') ||
        unpaidRow.includes('FULLY PAID')) {
      renderingFailures.push('Unpaid invoice has an incorrect payment status');
    }

    assert.deepEqual(renderingFailures, [],
      'Accounting rendering mismatches:\n' + renderingFailures.join('\n'));
    const balanceProof = { ...payment, id: 'balance-pending', invoiceId: 'invoice-real', paymentType: 'BALANCE_PAYMENT', verificationStatus: 'pending' };
    const verifiedDownpayment = adapter.accountingInvoiceRow({ ...invoice, status: 'issued', requiredDownpayment: '20.00', verifiedDownpaymentAmount: '20.00', verifiedAmount: '20.00', outstandingAmount: '80.00', hasPendingProof: true }, [balanceProof]);
    assert.equal(ui.downpaymentDisplayStatus(verifiedDownpayment), 'Awaiting Verification');
    assert.equal(ui.hasBackendPaymentCycle(invoice5), true);
    assert.equal(invoice5.fulfillmentCompleted, true);
    assert.ok(!markup.includes('accounting-fulfillment-payment-cycle'));
    assert.ok(markup.includes('aria-controls="invoice-details-invoice-5"'));
    assert.ok(markup.includes('aria-expanded="false"'));
    assert.ok(read('Accounting.tsx').includes('label: "FULFILLMENT COMPLETED'), 'the fulfillment section remains in the ledger');
    assert.ok(markup.includes('INV-005'), 'the invoice reference remains visible while collapsed');
    assert.ok(!markup.includes('Payment Cycle Started</div>'), 'fulfillment details are collapsed by default');
    for (const label of ['All', 'Downpayment', 'Active Payment Cycle', 'Fulfillment Completed']) assert.ok(markup.includes(`>${label}</button>`), label);
    const records = Array.from({ length: 12 }, (_, index) => `record-${index + 1}`);
    assert.deepEqual(ui.paginateLedgerRecords(records, 1), { records: records.slice(0, 5), page: 1, pageCount: 3, start: 1, end: 5, total: 12 });
    assert.deepEqual(ui.paginateLedgerRecords(records, 3), { records: records.slice(10), page: 3, pageCount: 3, start: 11, end: 12, total: 12 });
    assert.equal(ui.paginateLedgerRecords(records, 99).page, 3);
    assert.deepEqual(ui.paginateLedgerRecords([], 4), { records: [], page: 1, pageCount: 1, start: 0, end: 0, total: 0 });
    for (const value of [0, '0', false, 1, '1', true, undefined, null, 2, 'pending']) {
      const mapped = adapter.accountingInvoiceRow({ ...invoice, id: `proof-${String(value)}`, status: 'partially_paid',
        paymentTermCode: 'NET15', dueOn: '2026-12-19', paymentCycleStartedAt: '2026-12-04',
        outstandingAmount: '2460109.57', latestProofStatus: 'verified', hasPendingProof: value }, [
        { ...payment, id: `verified-${String(value)}`, invoiceId: `proof-${String(value)}`, orderId: invoice.orderId,
          paymentType: 'BALANCE_PAYMENT', verificationStatus: 'verified', verifiedAmount: '1.00' },
      ]);
      const expectedPending = ![0, '0', false].includes(value);
      assert.equal(mapped.backend.invoice.hasPendingProof, expectedPending, `${String(value)} is normalized at the mapping boundary`);
      assert.equal(ui.downpaymentDisplayStatus(mapped) === 'Awaiting Verification', expectedPending, `${String(value)} controls ledger classification`);
      assert.equal(ui.isEligibleReminder(mapped), !expectedPending, `${String(value)} controls reminder eligibility`);
    }
    const paidWithStaleFlag = adapter.accountingInvoiceRow({ ...invoice, id: 'paid-proof', status: 'paid', hasPendingProof: true }, []);
    assert.doesNotMatch(ui.reminderEmptyState([paidWithStaleFlag], [], []), /awaiting review/,
      'fully paid invoices do not contribute to the blocked-invoice count');
    assert.equal(ui.reminderEmptyState([invoice5], [], []), '1 invoice has a payment proof awaiting review. Reminders are blocked until pending proofs are reviewed.');
  } finally { delete globalThis.__accountingRegression; }
});

test('Demo retains the original ledger backed by the existing Demo order fixtures', async () => {
  const demo = await fixture("export {Accounting} from './src/app/components/Accounting.tsx'; export {OrdersProvider} from './src/app/store/orders.tsx'; export {NotificationsProvider} from './src/app/store/notifications.tsx'; export {SessionProvider} from './src/app/store/session.tsx';");
  const child = React.createElement(demo.SessionProvider, { role: 'accounting', name: 'Demo Accountant', mode: 'demo' },
    React.createElement(demo.NotificationsProvider, { mode: 'demo' },
      React.createElement(demo.OrdersProvider, { mode: 'demo' }, React.createElement(demo.Accounting))));
  const markup = renderToStaticMarkup(child);
  for (const marker of ['Payments Ledger', 'B.E. Aerospace', 'DOWNPAYMENT / PAYMENT SETUP', 'ACTIVE PAYMENT CYCLE', 'View Paid &amp; Closed History', 'Send Payment Reminders']) assert.ok(markup.includes(marker), marker);
  assert.ok(!markup.includes('Accounting records are unavailable'));
  assert.ok(!markup.includes('FULFILLMENT UNAVAILABLE'));
  assert.ok(!markup.includes('<fieldset disabled=""'));
});
