import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { clientInvoiceActionState, clientStatusTone, latestPayment } from "./portalPresentation.mjs";

test("invoice stays available while payment actions follow balance and verification state", () => {
  const decide = options => clientInvoiceActionState({ state: "PARTIAL", remainingBalance: 50, currentPaymentType: "BALANCE_PAYMENT", canSubmitPayment: true, ...options });
  assert.deepEqual(decide({ payments: [] }), { showInvoiceAction: true, showPaymentAction: true, paymentActionLabel: "MAKE PAYMENT" });
  assert.equal(decide({ payments: [{ verificationStatus: "pending" }] }).paymentActionLabel, "VIEW IN ACCOUNTING");
  assert.equal(decide({ payments: [{ id: "1", submittedAt: "2026-01-01T00:00:00Z", verificationStatus: "rejected" }] }).paymentActionLabel, "RESUBMIT PAYMENT");
  assert.equal(decide({ payments: [{ verificationStatus: "rejected" }], canSubmitPayment: false }).paymentActionLabel, "VIEW IN ACCOUNTING");
});

test("completed and paid orders keep invoice history while avoiding redundant payment actions", () => {
  const result = clientInvoiceActionState({ state: "FULLY_PAID", remainingBalance: 0, fulfilled: true, officialReceiptStatus: "issued" });
  assert.equal(result.showInvoiceAction, true);
  assert.equal(result.showPaymentAction, false);
  assert.equal(clientInvoiceActionState({ state: "FULLY_PAID", remainingBalance: 0, fulfilled: true, officialReceiptStatus: "issued", payments: [{ verificationStatus: "pending" }] }).showPaymentAction, true);
});

test("a later verified proof resolves a historical rejection and only unresolved latest rejection is actionable", () => {
  const payments = [
    { id: "12", submittedAt: "2026-02-02T00:00:00Z", verificationStatus: "verified" },
    { id: "11", submittedAt: "2026-02-01T00:00:00Z", verificationStatus: "rejected" },
  ];
  assert.equal(latestPayment(payments).verificationStatus, "verified");
  const result = clientInvoiceActionState({ state: "FULLY_PAID", remainingBalance: 0, fulfilled: true, officialReceiptStatus: "issued", payments });
  assert.equal(result.showPaymentAction, false);
  const unresolved = clientInvoiceActionState({ state: "PARTIAL", remainingBalance: 50, currentPaymentType: "BALANCE_PAYMENT", canSubmitPayment: true, payments: [payments[1]] });
  assert.equal(unresolved.paymentActionLabel, "RESUBMIT PAYMENT");
});

test("unknown balances retain Accounting navigation and fully paid invoices with an unissued receipt retain it", () => {
  assert.deepEqual(clientInvoiceActionState({ state: "PARTIAL", remainingBalance: Number.NaN, fulfilled: true }), {
    showInvoiceAction: true, showPaymentAction: true, paymentActionLabel: "VIEW IN ACCOUNTING",
  });
  assert.equal(clientInvoiceActionState({ state: "FULLY_PAID", remainingBalance: 0, fulfilled: true, officialReceiptStatus: "not_issued" }).paymentActionLabel, "VIEW IN ACCOUNTING");
  assert.equal(clientInvoiceActionState({ state: "FULLY_PAID", remainingBalance: 0, fulfilled: true, officialReceiptStatus: "issued" }).showPaymentAction, false);
});

test("client status badges use semantic tones for the implemented workflow states", () => {
  assert.deepEqual(clientStatusTone("awaitingQuotation"), { bg: "#E2E8F0", fg: "#475569" });
  assert.deepEqual(clientStatusTone("awaitingPaymentVerification"), { bg: "#FEF3C7", fg: "#92400E" });
  assert.deepEqual(clientStatusTone("inProduction"), { bg: "#DBEAFE", fg: "#1D4E8A" });
  assert.deepEqual(clientStatusTone("poReceived"), { bg: "#DCFCE7", fg: "#166534" });
  assert.deepEqual(clientStatusTone("fullPaymentVerified"), { bg: "#D1FAE5", fg: "#047857" });
  assert.deepEqual(clientStatusTone("poRejected"), { bg: "#FEE2E2", fg: "#991B1B" });
  assert.deepEqual(clientStatusTone("balanceDue"), { bg: "#FEF3C7", fg: "#92400E" });
  assert.deepEqual(clientStatusTone("cancelled"), { bg: "#F1F5F9", fg: "#64748B" });
});

test("order details start collapsed and explicit notification targets expand the matching record", async () => {
  const source = await readFile(new URL("../ClientPortal.tsx", import.meta.url), "utf8");
  assert.match(source, /const \[open, setOpen\] = useState\(false\)/);
  assert.match(source, /autoExpand\?: boolean/);
  assert.match(source, /if \(!autoExpand\) return;\s*setOpen\(true\)/);
  assert.match(source, /const \[expandedPO, setExpandedPO\] = useState<string \| null>\(null\)/);
  assert.match(source, /activeOrders\.some\(\(\{ order \}\) => order\.id === current\)/);
});

test("historical invoice and official receipt access remain in the invoice workflow", async () => {
  const source = await readFile(new URL("../ClientPortal.tsx", import.meta.url), "utf8");
  assert.match(source, /onClick=\{\(\) => setShowInvoice\(invoice\)\}>VIEW INVOICE/);
  assert.match(source, /View OR/);
  assert.match(source, /invoiceActionsFor\(inquiry, invoice\)\.showPaymentAction/);
  assert.match(source, /const fulfilled = Boolean\(source\?\.order\.fulfillmentCompletedAt\)/);
  assert.doesNotMatch(source, /source\?\.shipments\.every/);
});

test("Real Company Settings preserve read-only identity and support only the approved future delivery preference", async () => {
  const source = await readFile(new URL("../ClientPortal.tsx", import.meta.url), "utf8");
  assert.match(source, /const displayCompanyName = realMode \? profile\?\.companyName/);
  const preference = await readFile(new URL("./DeliveryPreference.tsx", import.meta.url), "utf8");
  assert.match(source, /realMode \? <DeliveryPreference\/>/);
  assert.match(source, /<DeliveryPreference readOnly\/>/);
  assert.match(preference, /saveProfile\(\{preferredDeliveryMethodId:expected\}\)/);
  assert.match(preference, /Existing quotations, purchase orders, invoices and shipments remain unchanged/);
  assert.match(preference, /Pick-up contacts and notification opt-outs remain unavailable/);
  assert.match(source, /Notification preferences are unavailable for this account/);
  assert.match(source, /saveProfile\(\{ industry, addressLine1: address1, addressLine2: address2, cityProvince, postalCode: zip, phone \}\)/);
  assert.match(source, /Contact Person remains read-only/);
  assert.match(source, /disabled=\{realMode \? !profileDirty \|\| profileSaving \|\| !profile : false\}/);
  assert.match(source, /disabled=\{realMode\} onChange=\{\(e\) => setContactName/);
});

test("authenticated Client data is read from scoped APIs without Demo data adapters", async () => {
  const provider = await readFile(new URL("./data.tsx", import.meta.url), "utf8");
  assert.match(provider, /clientPortalApi\.profile\(signal\)/);
  assert.match(provider, /clientPortalApi\.orders\(\{ page, pageSize: 100, status: 'all', sort: 'submitted-desc' \}, signal\)/);
  assert.doesNotMatch(provider, /from ['"].*demoData/);
});
