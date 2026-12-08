import { DocumentPreviewButton } from "../DocumentViewer";
import { useState, type ReactNode } from "react";
import { templateFields } from './drafts';
import { quotationExpiry } from '../../../../shared/quotationValidity.mjs';
import { quotationVatLabel } from '../../../../shared/quotationPricing.mjs';
import { formatWorkflowDate as formatDate, formatWorkflowTimestamp as timestamp, purchaseOrderFileUploadedAt } from "../../workflowTimestamps.mjs";
import { PurchaseOrderHistory, purchaseOrderStatusLabel, type POHistoryRecord } from "../PurchaseOrderHistory";
import { validDocumentId } from "../../api/salesOrderDocuments.js";
import { ChevronLeft, ChevronRight, Eye, FileText, Search, X } from "lucide-react";
import { sumVerifiedPaymentAmounts } from "../../api/salesOrders.js";
import { useSalesOrderDetail, useSalesOrders, useSalesStockAvailability, type SalesOrderDetail, type SalesOrderFilters, type SalesOrderItem, type SalesOrderRow, type SalesPayment, type SalesStockAvailability } from "../useSalesOrders";
import { useSalesOrderDocuments, type SalesPurchaseOrder, type SalesQuotation } from "../useSalesOrderDocuments";
import { useSalesJobOrders, type SalesJobOrder, type SalesProductionEvent } from "../useSalesJobOrders";
import { useSalesDelivery, type SalesDelivery, type SalesDeliveryReceipt, type SalesShipment } from "../useSalesDelivery";
import { QuotationPreviewModal } from "./QuotationPreviewModal";
import { POViewerModal } from "./OriginalSalesForms";
import { SalesIssuedInvoice } from "./SalesIssuedInvoice";
import { canDecidePurchaseOrder, readyForJobOrder } from "./pipelineModel.mjs";
import type { SalesHistorySnapshot } from "./useSalesHistorySnapshot";

function displayNumber(value: unknown, suffix = "", prefix = "") {
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^-?\d+(?:\.\d+)?$/.test(raw)
    ? `${prefix}${raw.replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1")}${suffix}`
    : "Unavailable";
}

function itemDescription(item: SalesOrderItem) {
  return item.filterName || item.filterTypeCode || "Product specification";
}

type HistoryRecord = Record<string, unknown>;

function records(value: unknown): HistoryRecord[] {
  return Array.isArray(value) ? value.filter(row => row && typeof row === "object" && !Array.isArray(row)) : [];
}

function text(value: unknown) {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function statusLabel(value: unknown, labels: Record<string, string>) {
  return typeof value === "string" && Object.hasOwn(labels, value) ? labels[value] : "Status unavailable";
}

function uniqueRecords(rows: HistoryRecord[], identity: (row: HistoryRecord) => string = row => String(row.id)) {
  const seen = new Set<string>();
  return rows.filter(row => {
    if (row.id == null || row.id === "") return true;
    const key = identity(row);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function requestHistory(detail: SalesOrderDetail) {
  const history = uniqueRecords([
    ...records(detail.revisionRequests).map(row => ({ ...row, kind: "quotation_revision" })),
    ...records(detail.cancellationHistory).map(row => ({ ...row, kind: "cancellation" })),
    ...records(detail.requests),
  ], row => JSON.stringify([row.kind, String(row.id)]));
  const orderedAt = (row: HistoryRecord) => {
    const value = text(row.requestedAt);
    return value && timestamp(value, "") ? Date.parse(value) : -Infinity;
  };
  return history.sort((a, b) => orderedAt(b) - orderedAt(a));
}

export function OrderDetail({ detail, loading, error, retry, onClose, readOnly = true, historySnapshot, backgroundError, embedded = false }: { embedded?: boolean; readOnly?: boolean; historySnapshot?: SalesHistorySnapshot; backgroundError?: string; detail: ReturnType<typeof useSalesOrderDetail>["data"]; loading: boolean; error: string; retry: () => void; onClose: () => void }) {
  const snapshot = readOnly ? historySnapshot : undefined;
  const enabled = Boolean(detail) && !loading && !error && !snapshot;
  const existingDocuments = useSalesOrderDocuments(enabled, detail?.id ?? null);
  const existingProduction = useSalesJobOrders(enabled, detail?.id ?? null);
  const existingDelivery = useSalesDelivery(enabled, detail?.id ?? null);
  const documents = snapshot ? { ...existingDocuments, quotations: snapshot.quotations, purchaseOrder: snapshot.purchaseOrder, quotationsLoading: false, purchaseOrderLoading: false, quotationsError: "", purchaseOrderError: "", refresh: retry } : existingDocuments;
  const production = snapshot ? { ...existingProduction, jobOrders: snapshot.jobOrders, loading: false, error: "", refresh: retry } : existingProduction;
  const delivery = snapshot ? { ...existingDelivery, data: snapshot.delivery, loading: false, error: "", refresh: retry } : existingDelivery;
  const stock = useSalesStockAvailability(Boolean(detail) && !loading && !error, detail?.id ?? null);
  const quotations = Array.isArray(documents.quotations) ? documents.quotations.filter(Boolean) : [];
  const items = Array.isArray(detail?.items) ? detail.items.filter(Boolean) : [];
  const requests = detail ? requestHistory(detail) : [];
  const quotationRequests = requests.filter(request => request.kind === "quotation_revision");
  const quotationStage = ["quotation", "po", "jo", "in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(detail?.stageCode ?? "");
  const purchaseOrderStage = ["po", "jo", "in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(detail?.stageCode ?? "");
  const productionStage = ["jo", "in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(detail?.stageCode ?? "");
  const deliveryStage = ["ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(detail?.stageCode ?? "");
  const invoiceRecords = detail ? records(detail.invoices) : [];
  const paymentRecords = Array.isArray(detail?.payments) ? detail.payments.filter(Boolean) : [];
  const hasInvoice = invoiceRecords.length > 0 || Boolean(documents.issuedInvoice);
  const purchaseOrderValidated = documents.purchaseOrder?.status === "validated";
  const quotationBomExpected = purchaseOrderStage || quotations.some(quotation => ["accepted", "approved"].includes(quotation.status));
  const hasDeliveryRecords = Boolean(delivery.data && (delivery.data.shipments.length || delivery.data.waybills.length || delivery.data.deliveryReceipts.length));
  const deliveryJobExists = production.jobOrders.some(job => ["ready_for_dispatch", "dispatched", "delivered"].includes(job.status));
  const showQuotationHistory = quotations.length > 0 || quotationRequests.length > 0 || (!embedded && quotationStage);
  const showPurchaseOrderHistory = Boolean(documents.purchaseOrder) || (Boolean(documents.purchaseOrder) || (!embedded && (quotationStage || Boolean(detail?.purchaseOrderId) || Boolean(detail?.purchaseOrders?.length))));
  const showInvoiceHistory = hasInvoice || !embedded && (purchaseOrderValidated || ["jo", "in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(detail?.stageCode ?? ""));
  const showProduction = production.jobOrders.length > 0 || !embedded && (hasInvoice || productionStage);
  const showDelivery = hasDeliveryRecords || !embedded && (deliveryJobExists || deliveryStage);
  const showPaymentHistory = paymentRecords.length > 0 || !embedded && (hasInvoice || ["paid", "overdue"].includes(detail?.stageCode ?? ""));
  const showInvoiceIssuance = !readOnly && (hasInvoice || purchaseOrderValidated || documents.invoiceActionLoading || Boolean(documents.invoiceActionError));
  const readinessDataComplete = detail && [detail.purchaseOrders, detail.quotations, detail.invoices, detail.payments]
    .every(records => Array.isArray(records) && records.every(record => record && typeof record === 'object'));
  const downpaymentVerified = Boolean(readinessDataComplete && readyForJobOrder(detail));
  const content = <>
      {loading && <div role="status" className="m-6 rounded-lg bg-slate-100 p-4 text-sm text-slate-600">Loading order details…</div>}
      {detail && backgroundError && <div role="alert" className="m-6 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">Refresh unavailable. Last confirmed order history is shown. <button type="button" className="underline" onClick={retry}>Retry history</button></div>}
      {error && !loading && <div role="alert" className="m-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" onClick={retry} className="ml-3 rounded border border-red-300 px-3 py-1.5 font-semibold">Retry</button></div>}
      {detail && !loading && !error && <div key={detail.id} className={embedded ? "mt-4 space-y-6" : "space-y-6 p-6"}>
        <section className="grid grid-cols-2 gap-4 rounded-lg bg-slate-50 p-4">
          <DetailField label="Client" value={detail.companyName} />
          {detail.archiveReason === "rejected" && <section aria-label="Inquiry rejection" className="col-span-2">
            <DetailField label="Rejected" value={timestamp(detail.archivedAt)} />
            {text(detail.archiveNote) && <p className="whitespace-pre-wrap">{detail.archiveNote}</p>}
          </section>}
          <DetailField label="Order status" value={detail.stageLabel} />
          <DetailField label="Submitted" value={timestamp(detail.submittedAt)} />
          <DetailField label="Payment terms" value={detail.paymentTermLabel} />
          {text(detail.requestedDeliveryDate) && <DetailField label="Requested delivery" value={formatDate(detail.requestedDeliveryDate)} />}
          {text(detail.deliveryMethodLabel) && <DetailField label="Delivery method" value={detail.deliveryMethodLabel} />}
        </section>
        {detail.generalNotes && <section><h3 className="mb-2 font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Order notes</h3><p className="whitespace-pre-wrap text-sm text-slate-700">{detail.generalNotes}</p></section>}
        <section><h3 className="mb-3 font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Product specifications</h3>{items.length ? <div className="space-y-3">{items.map(item => <ItemCard key={item.id} item={item} orderId={detail.id} />)}</div> : <p className="text-sm text-slate-500">No product specifications are available for this order.</p>}</section>
        {detail.archiveReason !== "cancelled" && !["inquiry", "new inquiry", "cancelled"].includes(detail.stageLabel?.trim().toLowerCase() ?? "") && (<StockAvailabilitySection availability={stock.data} loading={stock.loading} error={stock.error} retry={stock.refresh} bomExpected={quotationBomExpected} />)}
        {showQuotationHistory && <QuotationHistory quotations={quotations} requests={quotationRequests} loading={documents.quotationsLoading} error={documents.quotationsError} retry={documents.refresh} client={{ clientName: detail.companyName, contactPerson: detail.contactPerson || "Unavailable" }} />}
        {showPurchaseOrderHistory && <PurchaseOrderSection compact initiallyOpen purchaseOrder={documents.purchaseOrder} quotations={quotations} loading={documents.purchaseOrderLoading} error={documents.purchaseOrderError} retry={documents.refresh} client={{ clientName: detail.companyName, contactPerson: detail.contactPerson || "Unavailable" }} readOnly={readOnly} processPurchaseOrder={documents.processPurchaseOrder} actionLoading={documents.purchaseOrderActionLoading} actionError={documents.purchaseOrderActionError} />}
        {showInvoiceIssuance && <InvoiceIssuanceSection purchaseOrder={documents.purchaseOrder} existingInvoices={detail.invoices} issuedInvoice={documents.issuedInvoice} loading={documents.invoiceActionLoading} error={documents.invoiceActionError} issueInvoice={documents.issueInvoice} />}
        {showInvoiceHistory && <InvoiceHistory detail={detail} />}
        <OtherOrderRequests requests={requests.filter(request => request.kind !== "quotation_revision")} quotations={quotations} purchaseOrder={documents.purchaseOrder} />
        {showProduction && <JobOrderSection jobOrders={production.jobOrders} loading={production.loading} error={production.error} retry={production.refresh} purchaseOrder={documents.purchaseOrder} invoiceIssued={hasInvoice} paymentVerified={downpaymentVerified} createJobOrders={production.createJobOrders} createLoading={production.createLoading} createError={production.createError} defaultDueDate={detail.requestedDeliveryDate} readOnly={readOnly} />}
        {showDelivery && <DeliverySection delivery={delivery.data} loading={delivery.loading} error={delivery.error} retry={delivery.refresh} />}
        {showPaymentHistory && <PaymentSection payments={paymentRecords} invoices={invoiceRecords} />}
      </div>}
  </>;
  if (embedded) return <div aria-label="Associated order information">{content}</div>;
  return <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/50" onClick={onClose}>
    <aside className="h-full w-full max-w-2xl overflow-auto bg-white shadow-2xl" onClick={event => event.stopPropagation()} role="dialog" aria-modal="true" aria-label="Order details">
      <div className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-200 bg-white px-6 py-5">
        <div><p className="font-dm text-xs font-bold uppercase tracking-widest text-red-700">Sales order detail</p><h2 className="mt-1 font-syne text-xl font-bold text-slate-900">{detail?.reference || "Order details"}</h2></div>
        <button type="button" onClick={onClose} aria-label="Close order details" className="rounded p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
      </div>
      {content}
    </aside>
  </div>;
}

const reviewStatuses = {
  pending: "Pending Sales review", approved: "Approved", rejected: "Rejected",
  declined: "Declined", completed: "Completed", processed: "Processed", cancelled: "Cancelled",
};

function RequestEntry({ request, quotations, purchaseOrder }: { request: HistoryRecord; quotations: SalesQuotation[]; purchaseOrder?: SalesPurchaseOrder | null }) {
  const revisionRequest = request.kind === "quotation_revision";
  const cancellation = request.kind === "cancellation";
  const quotation = request.quotationId == null ? undefined : quotations.find(row => row.id === request.quotationId);
  const reference = text(request.quotationDisplayReference) ?? text(request.quotationReference) ?? text(quotation?.reference);
  const revision = displayNumber(request.revisionNumber ?? quotation?.revisionNumber);
  const po = request.purchaseOrderId == null ? undefined :
    [purchaseOrder, ...(purchaseOrder?.submissions ?? [])].find(row => row?.id === request.purchaseOrderId);
  const status = request.resolution ?? request.status;
  const reviewedAt = text(request.decidedAt) ?? text(request.resolvedAt) ?? text(request.reviewedAt);
  const fulfillment = request.fulfilled === true || request.fulfilled === 1 || request.fulfilled === "1" ? "Fulfilled"
    : request.fulfilled === false || request.fulfilled === 0 || request.fulfilled === "0" ? "No fulfillment recorded"
      : "Fulfillment unavailable";
  return <details className="rounded-md border border-slate-200 p-3">
    <summary className="cursor-pointer text-sm text-slate-800">
      <span className="font-semibold">{revisionRequest ? reference ?? "Quotation reference unavailable" : cancellation ? "Cancellation request" : "Order request"}</span>
      {revisionRequest && revision !== "Unavailable" && <span> · Revision {revision}</span>}
      <span className={`ml-2 rounded-full px-2 py-1 text-xs font-medium ${status === "approved" ? "bg-green-50 text-green-800" : status === "rejected" || status === "declined" ? "bg-red-50 text-red-800" : "bg-slate-100 text-slate-700"}`}>
        {statusLabel(status, cancellation ? { ...reviewStatuses, rejected: "Declined" } : reviewStatuses)}
      </span>
      <span className="mt-1 block text-xs text-slate-600">Requested {timestamp(text(request.requestedAt))}</span>
    </summary>
    <div className="mt-3 grid gap-3 sm:grid-cols-2">
      {!revisionRequest && reference && <DetailField label="Quotation" value={reference} />}
      {!revisionRequest && revision !== "Unavailable" && <DetailField label="Revision" value={revision} />}
      {po && <DetailField label="Purchase order" value={po.reference} />}
      <DetailField label="Reviewed" value={timestamp(reviewedAt)} />
      {revisionRequest && <DetailField label="Fulfillment" value={fulfillment} />}
      <DetailField label={revisionRequest || cancellation ? "Client reason" : "Reason"} value={text(request.reason)} />
      <DetailField label="Review note" value={text(request.reviewNote) ?? text(request.response)} />
    </div>
  </details>;
}

function OtherOrderRequests({ requests, quotations, purchaseOrder }: { requests: HistoryRecord[]; quotations: SalesQuotation[]; purchaseOrder: SalesPurchaseOrder | null }) {
  if (!requests.length) return null;
  const label = requests.every(request => request.kind === "cancellation") ? "Cancellation History" : "Order Requests";
  return <details className="rounded-lg border border-slate-200 p-4">
    <summary className="cursor-pointer text-sm font-semibold text-slate-900">{label} <span className="ml-2 text-xs font-normal text-slate-600">{requests.length}</span></summary>
    <div className="mt-3 space-y-2">{requests.map((request, index) =>
      <RequestEntry key={`${text(request.kind) ?? "other"}-${text(request.id) ?? index}`} request={request} quotations={quotations} purchaseOrder={purchaseOrder} />)}</div>
  </details>;
}

function InvoiceHistory({ detail }: { detail: SalesOrderDetail }) {
  const [previewId, setPreviewId] = useState<string | null>(null);
  const invoices = uniqueRecords(records(detail.invoices).filter(invoice => invoice.orderId == null || invoice.orderId === detail.id));
  const invoiceStatuses = { draft: "Draft", issued: "Issued", partially_paid: "Partially paid", paid: "Paid", cancelled: "Cancelled", overdue: "Overdue" };
  return <>
    <details className="rounded-lg border border-slate-200 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">Invoice History <span className="ml-2 text-xs font-normal text-slate-600">{invoices.length} {invoices.length === 1 ? "invoice" : "invoices"}</span></summary>
      {!invoices.length && <p className="mt-3 text-sm text-slate-500">No invoices are available for this order.</p>}
      <div className="mt-3 space-y-2">{invoices.map((invoice, index) => {
        const invoiceId = text(invoice.id);
        const reference = text(invoice.reference);
        return <article key={invoiceId ?? index} className="rounded-md border border-slate-200 p-3">
          <h4 className="text-sm font-semibold text-slate-900">{reference ?? "Invoice reference unavailable"}</h4>
          <div className="mt-2 grid grid-cols-2 gap-3">
            <DetailField label="Status" value={statusLabel(invoice.status, invoiceStatuses)} />
            <DetailField label="Amount" value={displayNumber(invoice.amount, "", "₱")} />
            {invoice.requiredDownpayment != null && <DetailField label="Required downpayment" value={displayNumber(invoice.requiredDownpayment, "", "₱")} />}
            {invoice.verifiedAmount != null && <DetailField label="Verified payments" value={displayNumber(invoice.verifiedAmount, "", "₱")} />}
            {invoice.outstandingAmount != null && <DetailField label="Outstanding amount" value={displayNumber(invoice.outstandingAmount, "", "₱")} />}
            <DetailField label="Invoice date" value={formatDate(text(invoice.issuedOn))} />
            <DetailField label="Issued" value={timestamp(text(invoice.issuedAt))} />
            <DetailField label="Due date" value={formatDate(text(invoice.dueOn))} />
            {text(invoice.paymentTermLabel) && <DetailField label="Payment terms" value={invoice.paymentTermLabel} />}
            {text(invoice.quotationDisplayReference ?? invoice.quotationReference) && <DetailField label="Quotation revision" value={invoice.quotationDisplayReference ?? invoice.quotationReference} />}
            {text(invoice.purchaseOrderReference) && <DetailField label="Purchase order" value={invoice.purchaseOrderReference} />}
          </div>
          {invoiceId && reference && invoice.status !== "draft" && <button type="button" onClick={() => setPreviewId(invoiceId)} className="mt-3 rounded border border-slate-200 px-3 py-1.5 text-xs font-semibold text-blue-700">View invoice {reference}</button>}
        </article>;
      })}</div>
    </details>
    {previewId && <SalesIssuedInvoice detail={detail} invoiceId={previewId} onClose={() => setPreviewId(null)} />}
  </>;
}

function InvoiceIssuanceSection({ purchaseOrder, existingInvoices, issuedInvoice, loading, error, issueInvoice }: { purchaseOrder: SalesPurchaseOrder | null; existingInvoices: unknown[]; issuedInvoice: { reference: string; amount: string | number; requiredDownpayment: string | number } | null; loading: boolean; error: string; issueInvoice: () => Promise<void> }) {
  const invoice = issuedInvoice ?? (existingInvoices[0] as { reference?: string; amount?: string | number; requiredDownpayment?: string | number } | undefined);
  const canIssue = purchaseOrder?.status === "validated" && !invoice;
  return <section aria-label="Invoice issuance">
    <div className="mb-3 flex items-center justify-between"><h3 className="font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Invoice and payment preparation</h3>{invoice && <span className="text-xs font-semibold text-emerald-700">Invoice issued</span>}</div>
    {invoice ? <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950"><div className="grid grid-cols-2 gap-3"><DetailField label="Invoice reference" value={invoice.reference} /><DetailField label="Invoice amount" value={invoice.amount} /><DetailField label="Required downpayment" value={invoice.requiredDownpayment} /></div><p className="mt-3 text-xs text-emerald-800">Issuance does not record payment. Client payment proof remains subject to Accounting verification.</p></div> : <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">{purchaseOrder?.status !== "validated" ? "Validate the purchase order before issuing the invoice." : "No invoice has been issued for this order."}{canIssue && <button type="button" disabled={loading} onClick={() => void issueInvoice()} className="ml-3 rounded bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{loading ? "Issuing…" : "Issue invoice"}</button>}{error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}</div>}
  </section>;
}

function stockStatusLabel(status: SalesStockAvailability["overallStatus"] | SalesStockAvailability["assessments"][number]["status"]) {
  return {
    available: "Available",
    insufficient: "Insufficient stock",
    partially_available: "Partially available",
    unavailable: "Inventory unavailable",
    unmapped: "Product mapping unavailable",
    inventory_unavailable: "Inventory unavailable",
  }[status];
}

function stockQuantity(value: number | string | null | undefined, unit: string | null | undefined) {
  if (value == null || !/^\d+(?:\.\d+)?$/.test(String(value))) return "Unavailable";
  const quantity = String(value).replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
  return `${quantity}${unit ? ` ${unit}` : ""}`;
}

function StockAvailabilitySection({ availability, loading, error, retry, bomExpected }: { availability: SalesStockAvailability | null; loading: boolean; error: string; retry: () => void; bomExpected: boolean }) {
  return <section aria-label="Stock availability">
    <div className="mb-3 flex items-center justify-between gap-3">
      <div><h3 className="font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Stock availability check</h3><p className="mt-1 text-xs text-slate-500">Read-only assessment for the current order; no stock is reserved or changed.</p></div>
    </div>
    {loading && <div role="status" className="rounded-lg bg-slate-100 p-4 text-sm text-slate-600">Checking recorded inventory…</div>}
    {error && !loading && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800"><div>{error}</div><button type="button" onClick={retry} className="mt-3 rounded border border-red-300 px-3 py-1.5 font-semibold">Retry stock check</button></div>}
    {!loading && !error && !availability && <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">Stock availability is unavailable for this order.</div>}
    {!loading && !error && availability && <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
        <div><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Assessment</div><div className="mt-1 text-sm font-semibold text-slate-900">{availability.requirementsAvailable === false && !bomExpected ? "BOM assessment not yet expected" : stockStatusLabel(availability.overallStatus)}</div></div>
        <div className="text-right text-xs text-slate-500">Checked {timestamp(availability.checkedAt)}<div className="mt-1 font-semibold text-slate-700">Transient result · no stock changed</div></div>
      </div>
      {availability.assessments.length > 0 && <div className="overflow-x-auto rounded-lg border border-slate-200"><table className="w-full min-w-[680px] text-left"><thead className="bg-slate-50"><tr>{["Inventory item", "Required", "Available", "Shortage", "Status"].map(label => <th key={label} className="px-3 py-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">{label}</th>)}</tr></thead><tbody>{availability.assessments.map((item, index) => <tr key={`${item.inventoryId ?? item.itemId}-${index}`} className="border-t border-slate-100"><td className="px-3 py-3"><div className="text-sm font-semibold text-slate-800">{item.description}</div><div className="mt-1 text-xs text-slate-500">{item.classification === "finished_good" ? "Finished good" : item.quantityStatus === "provisional_sample" ? "Raw material · Sample" : "Raw material"}</div></td><td className="px-3 py-3 text-sm text-slate-700">{stockQuantity(item.requiredQuantity, item.unit)}</td><td className="px-3 py-3 text-sm text-slate-700">{stockQuantity(item.availableQuantity, item.unit)}</td><td className="px-3 py-3 text-sm text-slate-700">{stockQuantity(item.shortageQuantity, item.unit)}</td><td className="px-3 py-3"><span className={`rounded-full px-2 py-1 text-xs font-semibold ${item.status === "available" ? "bg-emerald-50 text-emerald-700" : item.status === "insufficient" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{stockStatusLabel(item.status)}</span></td></tr>)}</tbody></table></div>}
      {bomExpected && availability.unmappedItems.length > 0 && <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950"><div className="font-semibold">Some products could not be mapped to an approved BOM.</div><ul className="mt-2 list-disc space-y-1 pl-5">{availability.unmappedItems.map(item => <li key={item.itemId}>{item.filterName || item.filterTypeCode || "Product specification"}: {item.reason}</li>)}</ul></div>}
    </div>}
  </section>;
}

function PaymentSection({ payments, invoices }: { payments: SalesPayment[]; invoices: HistoryRecord[] }) {
  const verifiedTotal = sumVerifiedPaymentAmounts(payments);
  return <section>
    <div className="mb-3 flex items-center justify-between"><h3 className="font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Payment history</h3>{payments.length > 0 && <span className="text-xs text-slate-500">{payments.length} payment{payments.length === 1 ? "" : "s"}</span>}</div>
    {payments.length === 0 ? <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">No payment records are available for this order.</p> : <div className="space-y-3"><div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4"><div className="font-dm text-[10px] font-semibold uppercase tracking-wide text-emerald-800">Verified payments total</div><div className="mt-1 text-lg font-bold text-emerald-950">{verifiedTotal}</div><div className="mt-1 text-xs text-emerald-800">Only payments with verification status “verified” and a verified amount are included.</div></div>{payments.map(payment => <PaymentCard key={payment.id} payment={payment} invoiceReference={payment.invoiceId ? text(invoices.find(invoice => invoice.id === payment.invoiceId)?.reference) : undefined} />)}</div>}
  </section>;
}

function PaymentCard({ payment, invoiceReference }: { payment: SalesPayment; invoiceReference?: string }) {
  return <article className="rounded-lg border border-slate-200 p-4">
    <div className="flex items-start justify-between gap-3"><div><h4 className="font-semibold text-slate-900">{payment.paymentType ? statusLabel(payment.paymentType, { DOWNPAYMENT: "Downpayment", BALANCE: "Balance payment", BALANCE_PAYMENT: "Balance payment", FULL: "Full payment", FULL_PAYMENT: "Full payment" }) : "Payment"}</h4><p className="mt-1 text-xs text-slate-500">{invoiceReference ? `Invoice ${invoiceReference}` : "Invoice reference unavailable"}</p></div><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">{statusLabel(payment.verificationStatus, { pending: "Awaiting verification", verified: "Verified", rejected: "Rejected" })}</span></div>
    <div className="mt-4 grid grid-cols-2 gap-3"><DetailField label="Reference" value={payment.referenceNumber} /><DetailField label="Method" value={payment.method} /><DetailField label="Submitted amount" value={payment.submittedAmount} /><DetailField label="Verified amount" value={payment.verifiedAmount} /><DetailField label="Payment date" value={formatDate(payment.paidOn)} /><DetailField label="Submitted" value={timestamp(payment.submittedAt)} /><DetailField label="Reviewed" value={timestamp(payment.reviewedAt)} />{records(payment.files).map((file, index) => <DetailField key={text(file.fileId) ?? index} label="Proof uploaded" value={timestamp(text(file.uploadedAt))} />)}</div>
  </article>;
}

function safeTrackingLink(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : null;
  } catch { return null; }
}

function DeliverySection({ delivery, loading, error, retry }: { delivery: SalesDelivery | null; loading: boolean; error: string; retry: () => void }) {
  return <section>
    <div className="mb-3 flex items-center justify-between"><h3 className="font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Delivery &amp; shipment tracking</h3>{delivery && <span className="text-xs text-slate-500">{delivery.shipments.length} shipment{delivery.shipments.length === 1 ? "" : "s"}</span>}</div>
    {loading && <div role="status" className="rounded-lg bg-slate-100 p-4 text-sm text-slate-600">Loading delivery information…</div>}
    {error && !loading && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" onClick={retry} className="ml-3 rounded border border-red-300 px-3 py-1.5 font-semibold">Retry</button></div>}
    {!loading && !error && delivery && <div className="space-y-4">
      {delivery.shipments.length === 0 ? <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">No shipments are associated with this order.</p> : delivery.shipments.map(shipment => <ShipmentCard key={shipment.id} shipment={shipment} waybills={delivery.waybills.filter(item => item.shipmentId === shipment.id)} receipts={delivery.deliveryReceipts.filter(item => item.shipmentId === shipment.id)} />)}
      {delivery.waybills.length === 0 && <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">No waybill information is available.</p>}
      {delivery.deliveryReceipts.length === 0 && <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">No delivery receipt is available.</p>}
    </div>}
  </section>;
}

function ShipmentCard({ shipment, waybills, receipts }: { shipment: SalesShipment; waybills: SalesDelivery["waybills"]; receipts: SalesDeliveryReceipt[] }) {
  const trackingUrl = safeTrackingLink(shipment.trackingLink);
  return <article className="rounded-lg border border-slate-200 p-4">
    <div className="flex items-start justify-between gap-3"><div><h4 className="font-semibold text-slate-900">Shipment</h4>{text(shipment.jobOrderReference) && <p className="mt-1 text-xs text-slate-500">Job Order {shipment.jobOrderReference}</p>}</div><span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">{statusLabel(shipment.status, { pending: "Pending", in_transit: "In transit", delivered: "Delivered", picked_up: "Picked up", cancelled: "Cancelled" })}</span></div>
    <div className="mt-4 grid grid-cols-2 gap-3"><DetailField label="Delivery method" value={shipment.deliveryMethodLabel || shipment.deliveryMethodCode} /><DetailField label="Tracking reference" value={shipment.trackingReference} /><DetailField label="Recipient" value={shipment.recipientName} /><DetailField label="Recipient phone" value={shipment.recipientPhone} /><DetailField label="Recipient email" value={shipment.recipientEmail} /><DetailField label="Delivery address" value={shipment.deliveryAddress} /><DetailField label="Estimated delivery" value={formatDate(shipment.estimatedDeliveryDate)} /><DetailField label="Expected pickup" value={formatDate(shipment.expectedPickupDate)} /><DetailField label="Dispatched" value={formatDate(shipment.dispatchedAt)} /><DetailField label="Delivered" value={formatDate(shipment.deliveredAt)} /><DetailField label="Fulfillment completed" value={timestamp(shipment.fulfillmentCompletedAt)} /><DetailField label="Driver" value={shipment.driverName} /><DetailField label="Vehicle plate" value={shipment.vehiclePlate} /></div>
    <div className="mt-4 flex flex-wrap gap-3 text-xs">{trackingUrl ? <a href={trackingUrl} target="_blank" rel="noreferrer noopener" className="font-semibold text-blue-700 underline">Open tracking link</a> : <span className="text-slate-500">Tracking link unavailable</span>}</div>
    <WaybillAndReceipts waybills={waybills} receipts={receipts} />
  </article>;
}

function WaybillAndReceipts({ waybills, receipts }: { waybills: SalesDelivery["waybills"]; receipts: SalesDeliveryReceipt[] }) {
  return <div className="mt-4 space-y-3 border-t border-slate-100 pt-3">
    <div><div className="mb-2 font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">Waybill</div>{waybills.length ? waybills.map(waybill => <div key={waybill.id} className="rounded-md bg-slate-50 p-3 text-xs"><DetailField label="Reference" value={waybill.reference} /><DetailField label="Printed" value={timestamp(waybill.printedAt)} /></div>) : <p className="text-xs text-slate-500">No waybill information is available.</p>}</div>
    <div><div className="mb-2 font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">Delivery receipts</div>{receipts.length ? receipts.map(receipt => <ReceiptCard key={receipt.id} receipt={receipt} />) : <p className="text-xs text-slate-500">No delivery receipt is available.</p>}</div>
  </div>;
}

function ReceiptCard({ receipt }: { receipt: SalesDeliveryReceipt }) {
  return <div className="rounded-md bg-slate-50 p-3 text-xs"><div className="grid grid-cols-2 gap-3"><DetailField label="Reference" value={receipt.reference} /><DetailField label="Generated" value={timestamp(receipt.generatedAt)} /><DetailField label="Sent to logistics" value={timestamp(receipt.sentToLogisticsAt)} /><DetailField label="Sent to client" value={timestamp(receipt.sentToClientAt)} /></div><div className="mt-3">{receipt.signedReceipts.length === 0 ? <p className="text-slate-500">No signed receipt submission is available.</p> : receipt.signedReceipts.map(signed => <div key={signed.id} className="mt-2 rounded border border-slate-200 bg-white p-2"><div className="font-semibold text-slate-700">Signed receipt metadata</div><div className="mt-1 grid grid-cols-2 gap-2 text-slate-600"><span>Filename: {signed.originalFilename || "Unavailable"}</span><span>Uploaded: {timestamp(signed.uploadedAt)}</span><span>Submitted: {timestamp(signed.submittedAt)}</span><span>Received: {timestamp(signed.receivedAt)}</span><span>Accepted slot: {signed.acceptedSlot || "Unavailable"}</span><span>Discarded: {timestamp(signed.discardedAt)}</span><span>File state: {signed.fileState || "Unavailable"}</span></div></div>)}</div></div>;
}

function JobOrderSection({ jobOrders, loading, error, retry, purchaseOrder, invoiceIssued, paymentVerified, createJobOrders, createLoading, createError, defaultDueDate, readOnly = true }: { readOnly?: boolean; jobOrders: SalesJobOrder[]; loading: boolean; error: string; retry: () => void; purchaseOrder: SalesPurchaseOrder | null; invoiceIssued: boolean; paymentVerified: boolean; createJobOrders: (productionDueDate: string) => Promise<void>; createLoading: boolean; createError: string; defaultDueDate: string | null }) {
  const [productionDueDate, setProductionDueDate] = useState(defaultDueDate || "");
  const [localError, setLocalError] = useState("");
  const eligible = !readOnly && purchaseOrder?.status === "validated" && invoiceIssued && paymentVerified && jobOrders.length === 0;
  const submit = async () => {
    if (!productionDueDate) { setLocalError("Select a production due date before creating the Job Order."); return; }
    setLocalError("");
    try { await createJobOrders(productionDueDate); } catch { /* hook exposes the API error */ }
  };
  return <section>
    <div className="mb-3 flex items-center justify-between"><h3 className="font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Job Orders &amp; production</h3>{jobOrders.length > 0 && <span className="text-xs text-slate-500">{jobOrders.length} Job Order{jobOrders.length === 1 ? "" : "s"}</span>}</div>
    {loading && <div role="status" className="rounded-lg bg-slate-100 p-4 text-sm text-slate-600">Loading Job Orders…</div>}
    {error && !loading && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" onClick={retry} className="ml-3 rounded border border-red-300 px-3 py-1.5 font-semibold">Retry</button></div>}
    {!loading && !error && jobOrders.length === 0 && <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">No Job Orders are associated with this order.</p>}
    {!loading && !error && purchaseOrder?.status === "validated" && !paymentVerified && jobOrders.length === 0 && <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Awaiting Accounting verification of the required downpayment. Job Order creation remains blocked.</p>}
    {!loading && !error && purchaseOrder?.status === "validated" && !invoiceIssued && jobOrders.length === 0 && <p className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">An issued invoice is required before Job Order creation. Job Order creation remains blocked.</p>}
    {eligible && <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-4"><p className="text-sm font-semibold text-emerald-900">Purchase order validated. Create the Job Order from the preserved inquiry specifications and accepted quotation quantities.</p><div className="mt-3 flex flex-wrap items-end gap-2"><label className="text-xs font-semibold text-emerald-900">Production due date<input type="date" value={productionDueDate} onChange={event => setProductionDueDate(event.target.value)} className="mt-1 block rounded border border-emerald-300 bg-white px-3 py-2 text-xs" /></label><button type="button" disabled={createLoading} onClick={() => void submit()} className="rounded bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{createLoading ? "Creating…" : "Create Job Order"}</button></div>{(localError || createError) && <p role="alert" className="mt-2 text-xs text-red-700">{localError || createError}</p>}<p className="mt-2 text-xs text-emerald-800">Creation deducts the required raw materials in the same transaction and forwards the Job Order to Production. Manufacturing does not start automatically.</p></div>}
    {!loading && !error && jobOrders.length > 0 && <div className="space-y-3">{jobOrders.map(jobOrder => <JobOrderCard key={jobOrder.id} jobOrder={jobOrder} />)}</div>}
  </section>;
}

function JobOrderCard({ jobOrder }: { jobOrder: SalesJobOrder }) {
  const currentStage = text(jobOrder.currentStageLabel) ?? (Number.isInteger(jobOrder.currentStageCursor) ? `Stage ${Number(jobOrder.currentStageCursor) + 1}` : "Unavailable");
  return <article className="rounded-lg border border-slate-200 p-4">
    <div className="flex items-start justify-between gap-3"><div><h4 className="font-semibold text-slate-900">{jobOrder.reference || "Job Order"}</h4><p className="mt-1 text-xs text-slate-500">Quantity {displayNumber(jobOrder.quantity)}</p></div><span className="rounded-full bg-blue-50 px-2 py-1 text-xs font-semibold text-blue-700">{statusLabel(jobOrder.status, { prepared: "Prepared", in_production: "In production", quality_inspection: "Quality inspection", ready_for_dispatch: "Ready for dispatch", dispatched: "Dispatched", delivered: "Delivered", completed: "Completed", cancelled: "Cancelled", paused: "Paused" })}</span></div>
    <div className="mt-4 grid grid-cols-2 gap-3"><DetailField label="Production due" value={formatDate(jobOrder.productionDueDate)} /><DetailField label="Current stage" value={currentStage} /><DetailField label="Materials deducted" value={timestamp(jobOrder.materialsDeductedAt)} /><DetailField label="Completed" value={timestamp(jobOrder.completedAt)} /><DetailField label="Created" value={timestamp(jobOrder.createdAt)} /><DetailField label="BOM lines" value={String(jobOrder.bomLineCount)} /></div>
    <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold"><span className={`rounded-full px-2 py-1 ${jobOrder.paused ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-600"}`}>{jobOrder.paused ? "Paused" : "Not paused"}</span>{jobOrder.paused && <span className="rounded-full bg-amber-50 px-2 py-1 text-amber-800">{jobOrder.pauseReason || "Pause reason unavailable"}</span>}</div>
    <ProductionEvents events={jobOrder.productionEvents} />
  </article>;
}

function ProductionEvents({ events }: { events: SalesProductionEvent[] }) {
  if (events.length === 0) return <div className="mt-4 rounded-md bg-slate-50 p-3 text-xs text-slate-500">No production events are available.</div>;
  return <div className="mt-4"><div className="mb-2 font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">Production events</div><div className="space-y-2">{events.map(event => <div key={event.id} className="rounded-md bg-slate-50 p-3 text-xs"><div className="flex items-center justify-between gap-2"><span className="font-semibold text-slate-800">{statusLabel(event.action, { started: "Stage started", completed: "Stage completed", reverted: "Stage reverted" })}</span><span className="text-slate-500">{timestamp(event.occurredAt)}</span></div><div className="mt-1 text-slate-600">{text(event.stageLabel) ?? (Number.isInteger(event.stagePosition) ? `Stage ${Number(event.stagePosition) + 1}` : "Stage unavailable")}</div>{event.reason && <div className="mt-1 text-slate-500">Reason: {event.reason}</div>}</div>)}</div></div>;
}

const quotationStatuses = {
  draft: "Draft", approved: "Approved", sent: "Sent", accepted: "Accepted", rejected: "Rejected",
  expired: "Expired", superseded: "Superseded", cancelled: "Cancelled",
};

export function QuotationHistory({ quotations, requests = [], loading, error, retry, client }: { quotations: SalesQuotation[]; requests?: HistoryRecord[]; loading: boolean; error: string; retry: () => void; client: { clientName: string; contactPerson: string } }) {
  const versions = Array.isArray(quotations) ? Array.from(new Map(quotations.filter(Boolean).map(quotation =>
    [quotation.id || JSON.stringify([quotation.reference, quotation.revisionNumber]), quotation])).values()) : [];
  versions.sort((left, right) => (right.revisionNumber || 0) - (left.revisionNumber || 0) ||
    (Date.parse(right.issuedOn ?? "") || 0) - (Date.parse(left.issuedOn ?? "") || 0));
  const current = versions.find(quotation => quotation.isLatestRevision);
  return <details className="rounded-lg border border-slate-200 p-4">
    <summary className="cursor-pointer text-sm font-semibold text-slate-900">Quotation History
      {!loading && !error && <span className="ml-2 text-xs font-normal text-slate-600">{versions.length} revision{versions.length === 1 ? "" : "s"}</span>}
      {loading && <span className="ml-2 text-xs font-normal text-slate-600">Loading…</span>}
      {!loading && error && <span className="ml-2 text-xs font-normal text-red-700">Unable to load</span>}
    </summary>
    <div className="mt-3">
    {loading && <div role="status" className="rounded-lg bg-slate-100 p-4 text-sm text-slate-600">Loading quotation history…</div>}
    {error && !loading && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" onClick={retry} className="ml-3 rounded border border-red-300 px-3 py-1.5 font-semibold">Retry</button></div>}
    {!loading && !error && <>
      {versions.length === 0 && <p className="mt-2 text-sm text-slate-500">No quotations are associated with this order.</p>}
      <div className="space-y-2">{versions.map((quotation, index) => {
      const total = displayNumber(quotation.totalAmount, "", "₱");
      return <details key={quotation.id || `${quotation.reference}-${quotation.revisionNumber}`} className="rounded-md border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm text-slate-800">
          <span className="font-semibold" title={quotation.reference}>{quotation.revisionDisplayReference || quotation.reference || "Quotation"}</span>
          {quotation.revisionNumber != null && <span> · Revision {quotation.revisionNumber}</span>}
          {quotation === current && <span className="ml-2 font-semibold text-emerald-700">Current</span>}
          {index === 0 && <span className="ml-2 font-semibold text-emerald-700">{quotation === current ? "· Latest" : "Latest"}</span>}
          <span className="mt-1 block text-xs text-slate-600">
            {statusLabel(quotation.status, quotationStatuses)} · {quotation.issuedOn ? formatDate(quotation.issuedOn) : timestamp(quotation.sentAt)}
            {total !== "Unavailable" && ` · ${total}`}
          </span>
        </summary>
        <div className="mt-3"><QuotationCard quotation={quotation} client={client} /></div>
      </details>;
      })}</div>
    </>}
    {requests.length > 0 && <details className="mt-2 rounded-md border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-slate-800">Quotation Revision Requests <span className="ml-2 text-xs font-normal">{requests.length}</span></summary>
      <div className="mt-2 space-y-2">{requests.map((request, index) =>
        <RequestEntry key={text(request.id) ?? index} request={request} quotations={versions} />)}</div>
    </details>}
    </div>
  </details>;
}

export function QuotationCard({ quotation, client, previewOnly = false, renderPreviewTrigger }: { quotation: SalesQuotation; client: { clientName: string; contactPerson: string }; previewOnly?: boolean; renderPreviewTrigger?: (open: () => void) => ReactNode }) {
  const [preview, setPreview] = useState(false);
  // Normalize display-only collections without modifying the API record/history.
  quotation = { ...quotation,
    lines: Array.isArray(quotation.lines) ? quotation.lines.filter(Boolean) : [],
    discounts: Array.isArray(quotation.discounts) ? quotation.discounts.filter(Boolean) : [],
    addons: Array.isArray(quotation.addons) ? quotation.addons.filter(Boolean) : [],
    costing: Array.isArray(quotation.costing) ? quotation.costing.filter(Boolean) : [],
    files: Array.isArray(quotation.files) ? quotation.files.filter(Boolean) : [],
  };
  const previewDoc = {
    quotationNo: quotation.displayReference || quotation.reference, revisionDisplayReference: quotation.revisionDisplayReference, date: quotation.issuedOn || "Unavailable", validUntil: quotation.validUntil || "Unavailable",
    lineItems: quotation.lines.map(line => ({ no: line.lineNumber, qty: line.quantity, unit: line.unitLabel, description: line.description, subDescription: line.subDescription || undefined, unitPrice: line.unitPrice ?? "Unavailable", lineTotal: line.lineTotal })),
    note: quotation.note || "", noteHighlighted: quotation.noteHighlighted, termsOfPayment: quotation.paymentTermLabel || quotation.paymentTermCode || "Unavailable",
    deliveryMethod: quotation.deliveryMethodLabel,
    packaging: quotation.addons?.filter(addon => addon.kind === 'packaging').map(addon => ({
      materialName: addon.label, qty: Number(addon.quantity), unitPrice: Number(addon.unitPrice), includeInUnit: Boolean(Number(addon.includeInUnitPrice)),
    }))[0],
    shipping: quotation.addons?.filter(addon => addon.kind === 'shipping').map(addon => ({
      label: addon.label, amount: Number(addon.quantity) * Number(addon.unitPrice), includeInUnit: Boolean(Number(addon.includeInUnitPrice)),
    }))[0],
    timeOfDelivery: quotation.timeOfDelivery || "", placeOfDelivery: quotation.placeOfDelivery || "Unavailable", preparedBy: "Unavailable",
    downpaymentPercent: quotation.downpaymentPercent ?? undefined, downpaymentAmount: quotation.downpaymentAmount ?? undefined,
  };
  const previewInquiry = { code: "", ...client, products: [], paymentTerms: previewDoc.termsOfPayment };
  const previewModal = preview && <QuotationPreviewModal inquiry={previewInquiry as any} doc={previewDoc as any} total={quotation.totalAmount} vatLabel={quotationVatLabel(quotation.pricingSummary ?? undefined)} preparedBy="" serverRecord onClose={() => setPreview(false)} />;
  if (previewOnly) return <>{renderPreviewTrigger ? renderPreviewTrigger(() => setPreview(true)) : <button type="button" onClick={() => setPreview(true)} className="mb-3 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-[#1A2B4A]">View Accepted Quotation</button>}{previewModal}</>;
  return <article className="rounded-lg border border-slate-200 p-4">
    <button type="button" onClick={() => setPreview(true)} className="mb-3 rounded border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700">Preview {quotation.revisionDisplayReference || quotation.reference}</button>
    {previewModal}
    <div className="flex items-start justify-between gap-3">
      {quotation.decision && <div className={`mb-2 rounded px-2 py-1 text-xs font-semibold ${quotation.decision === "accepted" ? "bg-green-50 text-green-700" : "bg-red-50 text-red-700"}`}>Client decision: {quotation.decision === "accepted" ? "Accepted" : "Rejected"}{quotation.decisionReason ? ` · ${quotation.decisionReason}` : ""}</div>}
      {quotation.downpaymentValid === false && <div className="mb-2 rounded bg-red-50 px-2 py-1 text-xs font-semibold text-red-700">Mandatory 20% or 50% downpayment is missing or invalid.</div>}
      <div><div className="flex items-center gap-2"><FileText size={15} className="text-slate-500" /><h4 className="font-semibold text-slate-900">{quotation.revisionDisplayReference || quotation.displayReference || quotation.reference}</h4><span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-700">Revision {quotation.revisionNumber}</span></div><p className="mt-1 text-xs text-slate-500">Status: {statusLabel(quotation.status, quotationStatuses)} · {quotation.sent ? "Sent" : "Not sent"}</p></div>
      <div className="text-right text-sm font-semibold text-slate-900">{quotation.totalAmount ?? "Unavailable"}</div>
    </div>
    <div className="mt-4 grid grid-cols-2 gap-3"><DetailField label="Issued" value={formatDate(quotation.issuedOn)} /><DetailField label={quotation.status === "draft" ? "Estimated valid until" : "Valid until"} value={formatDate(quotation.validUntil)} />{quotation.status === "sent" && quotation.isLatestRevision !== false && <DetailField label="Validity" value={quotationExpiry(quotation.validUntil)} />}<DetailField label="Payment terms" value={quotation.paymentTermLabel || quotation.paymentTermCode} /><DetailField label="Created" value={timestamp(quotation.createdAt)} /><DetailField label="Sent" value={timestamp(quotation.sentAt)} />{quotation.decision && <DetailField label="Client decision recorded" value={timestamp(quotation.decidedAt)} />}<DetailField label="Delivery method" value={quotation.deliveryMethodLabel} /><DetailField label="Delivery terms" value={quotation.timeOfDelivery} /><DetailField label="Place of delivery" value={quotation.placeOfDelivery} /><DetailField label="Downpayment rate" value={displayNumber(quotation.downpaymentPercent, "%")} /><DetailField label="Downpayment amount" value={displayNumber(quotation.downpaymentAmount)} /><DetailField label="Stock checked" value={timestamp(quotation.stockCheckedAt)} /></div>
    {quotation.note && <div className={`mt-4 rounded-md p-3 text-sm ${quotation.noteHighlighted ? "border border-amber-200 bg-amber-50 text-amber-950" : "bg-slate-50 text-slate-700"}`}>{quotation.note}</div>}
    <QuotationLines quotation={quotation} />
    {(quotation.discounts.length > 0 || quotation.addons.length > 0 || quotation.costing.length > 0) && <div className="mt-4 space-y-3 text-xs text-slate-600"><div className="font-semibold uppercase tracking-wide text-slate-500">Costing summary</div>{quotation.costing.length > 0 && <div className="space-y-1"><div className="font-semibold text-slate-700">Costing lines</div>{quotation.costing.map(item => <div key={item.id} className="rounded bg-slate-50 p-2">Unit price: {displayNumber(item.calculatedUnitPrice ?? item.unitPrice)} · Labor: {displayNumber(item.laborCost)} · Markup: {displayNumber(item.markupPercent, "%")} · Discount: {displayNumber(item.discountPercent, "%")}</div>)}</div>}{quotation.discounts.length > 0 && <div className="space-y-1"><div className="font-semibold text-slate-700">Discounts</div>{quotation.discounts.map((discount, index) => <div key={`${discount.lineNumber}-${index}`} className="rounded bg-slate-50 p-2">{discount.label}: {displayNumber(discount.percent, "%")}</div>)}</div>}{quotation.addons.length > 0 && <div className="space-y-1"><div className="font-semibold text-slate-700">Add-ons</div>{quotation.addons.map(addon => <div key={addon.id} className="rounded bg-slate-50 p-2">{addon.label} · Qty {addon.quantity} · Unit price {displayNumber(addon.unitPrice)} · {addon.includeInUnitPrice ? "Included in unit price" : "Separate charge"}</div>)}</div>}</div>}
    <MetadataFiles files={quotation.files} label="Quotation files" />
  </article>;
}

function QuotationLines({ quotation }: { quotation: SalesQuotation }) {
  if (quotation.lines.length === 0) return <p className="mt-4 text-xs text-slate-500">No quotation line items are available.</p>;
  return <div className="mt-4"><div className="mb-2 font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">Line items</div><div className="space-y-2">{quotation.lines.map(line => <div key={line.id} className="rounded-md bg-slate-50 p-3 text-xs"><div className="flex justify-between gap-3"><span className="font-semibold text-slate-800">{line.description}</span><span className="text-slate-600">Qty {line.quantity}</span></div>{line.subDescription && <div className="mt-1 text-slate-500">{line.subDescription}</div>}<div className="mt-1 text-slate-500">Unit price: {displayNumber(line.unitPrice, line.unitLabel ? ` ${line.unitLabel}` : "")}</div></div>)}</div></div>;
}

export function PurchaseOrderSection({ purchaseOrder, loading, error, retry, client, processPurchaseOrder, actionLoading, actionError, readOnly = false, compact = false, collapseHistory = false, inlinePreview = false, quotations = [], initiallyOpen = false }: { initiallyOpen?: boolean; inlinePreview?: boolean; compact?: boolean; collapseHistory?: boolean; quotations?: SalesQuotation[]; readOnly?: boolean; purchaseOrder: SalesPurchaseOrder | null; loading: boolean; error: string; retry: () => void; client: { clientName: string; contactPerson: string }; processPurchaseOrder: (purchaseOrderId: string, decision: "validated" | "rejected", reason?: string) => Promise<void>; actionLoading: boolean; actionError: string }) {
  const [preview, setPreview] = useState(false);
  const [historyPreview, setHistoryPreview] = useState<{ submission: POHistoryRecord; file: NonNullable<POHistoryRecord["files"]>[number] } | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [localActionError, setLocalActionError] = useState("");
  const poReference = purchaseOrder?.businessReference || purchaseOrder?.reference;
  const files = purchaseOrder?.files?.filter(file => file && (!file.purchaseOrderId || file.purchaseOrderId === purchaseOrder.id)) ?? [];
  const previewFile = files.find(file => validDocumentId(file.id) && validDocumentId(purchaseOrder?.id) &&
    file.purchaseOrderId === purchaseOrder?.id && (!file.state || file.state === "available"));
  const uploadedAt = purchaseOrderFileUploadedAt(purchaseOrder, previewFile ?? files.find(file => file.purchaseOrderId === purchaseOrder?.id));
  const acceptedQuotation = quotations.find(quotation => quotation.id === purchaseOrder?.acceptedQuotationId);
  const acceptedReference = purchaseOrder?.acceptedQuotationDisplayReference || acceptedQuotation?.revisionDisplayReference;
  const canProcess = !readOnly && !loading && !error && canDecidePurchaseOrder(purchaseOrder, quotations);
  const submitDecision = async (decision: "validated" | "rejected") => {
    if (!purchaseOrder || !canProcess) return;
    if (decision === "rejected" && !rejectionReason.trim()) {
      setLocalActionError("Provide a reason before rejecting this purchase order.");
      return;
    }
    setLocalActionError("");
    try {
      await processPurchaseOrder(purchaseOrder.id, decision, rejectionReason.trim() || undefined);
      setRejectionReason("");
    } catch {
      // The hook exposes the authenticated API error beside the controls.
    }
  };
  const showTopPOView = Boolean(!inlinePreview && purchaseOrder && !loading && !error);
  const details = <>
    {showTopPOView && <button type="button" onClick={() => setPreview(true)} className="mb-3 rounded border border-green-200 px-3 py-1.5 text-xs font-semibold text-green-700">View PO</button>}
    {loading && <div role="status" className="rounded-lg bg-slate-100 p-4 text-sm text-slate-600">Loading purchase-order information…</div>}
    {error && !loading && <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">{error}<button type="button" onClick={retry} className="ml-3 rounded border border-red-300 px-3 py-1.5 font-semibold">Retry</button></div>}
    {!loading && !error && !purchaseOrder && <p className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-500">No purchase order is associated with this order.</p>}
    {!loading && !error && purchaseOrder && <div className="rounded-lg border border-slate-200 p-4"><div className="grid grid-cols-2 gap-3"><DetailField label="Reference" value={poReference} /><DetailField label="Client reference" value={purchaseOrder.clientReference} /><DetailField label="Accepted quotation" value={acceptedReference} /><DetailField label="Uploaded" value={timestamp(uploadedAt)} /><DetailField label="Submitted" value={timestamp(purchaseOrder.submittedAt)} /><DetailField label="Received" value={purchaseOrder.receivedAt ? formatDate(purchaseOrder.receivedAt) : "Not received"} /><DetailField label="Cleared" value={purchaseOrder.clearedAt ? timestamp(purchaseOrder.clearedAt) : "Not cleared"} /><DetailField label="Processing status" value={purchaseOrderStatusLabel(purchaseOrder.status)} /></div><div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold"><span className={`rounded-full px-2 py-1 ${purchaseOrder.received ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{purchaseOrder.received ? "Received" : "Not received"}</span><span className={`rounded-full px-2 py-1 ${purchaseOrder.cleared ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{purchaseOrder.cleared ? "Cleared" : "Not cleared"}</span></div>{canProcess && <div className="mt-4 border-t border-slate-100 pt-4"><p className="text-xs text-slate-500">Review the received purchase-order reference against the accepted quotation. No inventory or Job Order is created by this action.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={actionLoading} onClick={() => void submitDecision("validated")} className="rounded bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{actionLoading ? "Saving…" : "Validate purchase order"}</button><input value={rejectionReason} onChange={event => setRejectionReason(event.target.value)} placeholder="Rejection reason" aria-label="Purchase order rejection reason" className="min-w-[220px] flex-1 rounded border border-slate-200 px-3 py-2 text-xs" /><button type="button" disabled={actionLoading} onClick={() => void submitDecision("rejected")} className="rounded border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 disabled:opacity-50">Reject purchase order</button></div>{(localActionError || actionError) && <p role="alert" className="mt-2 text-xs text-red-700">{localActionError || actionError}</p>}</div>}<MetadataFiles files={files} label="Purchase-order files" inlinePreview={inlinePreview} hidePreviewFileId={showTopPOView ? previewFile?.id : undefined} /></div>}
    {!loading && !error && <PurchaseOrderHistory purchaseOrder={purchaseOrder} scope="sales" compact={compact} collapsible={collapseHistory} onPreview={compact ? (submission, file) => setHistoryPreview({ submission, file }) : undefined} />}
  </>;
  const submissionCount = purchaseOrder?.submissions?.filter(Boolean).length;
  return <section>
    {compact ? <details open={Boolean(purchaseOrder) && !loading && !error} className="rounded-lg border border-slate-200 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-slate-900">Purchase Order &amp; Submission History
        {purchaseOrder && !loading && !error && <span className="mt-1 block text-xs font-normal text-slate-600">
          {[poReference, purchaseOrderStatusLabel(purchaseOrder.status),
            submissionCount == null ? null : `${submissionCount} submission${submissionCount === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}
          {uploadedAt && <span className="block">Uploaded {timestamp(uploadedAt)}</span>}
        </span>}
        {loading && <span className="ml-2 text-xs font-normal text-slate-600">Loading…</span>}
        {!loading && error && <span className="ml-2 text-xs font-normal text-red-700">Unable to load</span>}
      </summary>
      <div className="mt-3">{details}</div>
    </details> : <><h3 className="mb-3 font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Purchase order</h3>{details}</>}
    {preview && purchaseOrder && !loading && !error && <POViewerModal inquiry={{
      ...client, code: poReference, poNumber: poReference,
      poFileName: (previewFile ?? files[0])?.originalFilename || undefined,
      poUploadedAt: uploadedAt || undefined, products: [],
    } as any} secureFile={previewFile} onClose={() => setPreview(false)} />}
    {historyPreview && <POViewerModal inquiry={{
      ...client, code: historyPreview.submission.reference, poNumber: historyPreview.submission.reference,
      poFileName: historyPreview.file.originalFilename || undefined,
      poUploadedAt: purchaseOrderFileUploadedAt(historyPreview.submission, historyPreview.file) ?? undefined,
      products: [],
    } as any} secureFile={historyPreview.file} onClose={() => setHistoryPreview(null)} />}
  </section>;
}

function MetadataFiles({ files, label, inlinePreview = false, hidePreviewFileId }: { hidePreviewFileId?: string; inlinePreview?: boolean; files: { id: string; purchaseOrderId?: string | null; originalFilename?: string | null; mimeType?: string | null; sizeBytes?: string | number | null; state?: string | null; uploadedAt?: string | null }[]; label: string }) {
  files = Array.isArray(files) ? files.filter(Boolean) : [];
  return <div className="mt-4"><div className="mb-2 font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</div>{files.length === 0 ? <p className="text-xs text-slate-500">No file metadata available.</p> : <div className="space-y-2">{files.map((file, index) => <div key={file.id ?? index} className="rounded-md bg-slate-50 p-3 text-xs text-slate-700"><div className="font-semibold">{file.originalFilename || "Unnamed file"}</div><div className="mt-1 text-slate-500">{file.mimeType || "Type unavailable"} · {file.sizeBytes == null ? "Size unavailable" : `${file.sizeBytes} bytes`} · {file.state || "State unavailable"}</div><div className="mt-1 text-slate-500">Uploaded {timestamp(file.uploadedAt)}</div>{(!hidePreviewFileId || file.id !== hidePreviewFileId) && (validDocumentId(file.id) && validDocumentId(file.purchaseOrderId) && (!file.state || file.state === "available") ? <DocumentPreviewButton
    className={inlinePreview ? "mt-3 rounded border border-green-200 bg-white px-3 py-1.5 text-xs font-semibold text-green-700 hover:bg-green-50" : "mt-2 inline-block font-semibold text-blue-700 underline"}
    file={{ source: `/api/documents/sales/purchase-order-files/${encodeURIComponent(file.id)}?purchaseOrderId=${encodeURIComponent(file.purchaseOrderId)}`, filename: file.originalFilename ?? undefined, title: "Purchase Order" }}>
    {inlinePreview ? "View PO" : "View upload"}
  </DocumentPreviewButton> : <div className="mt-2 italic text-slate-500">Preview is unavailable for this document type.</div>)}</div>)}</div>}</div>;
}

const specificationFields = [
  ["od1", "Outside diameter 1 (OD1)"], ["od2", "Outside diameter 2 (OD2)"],
  ["id1", "Inside diameter 1 (ID1)"], ["id2", "Inside diameter 2 (ID2)"],
  ["height", "Height"], ["overallHeight", "Overall Height"], ["length", "Length"],
  ["width", "Width"], ["thickness", "Thickness"], ["depth", "Depth"],
  ["pocketCount", "Pocket Count"], ["diameter", "Diameter"],
  ["clothCuttingWidth", "Cloth Cutting Width"], ["clothCuttingLength", "Cloth Cutting Length"],
  ["springPlateCenterToCenter", "Spring Plate Center to Center"],
  ["springPlateWidth", "Spring Plate Width"], ["springPlateLength", "Spring Plate Length"],
  ["padOd", "Pad Outside Diameter"], ["padId", "Pad Inside Diameter"],
  ["media", "Filter Media"], ["innerCore", "Inner Core"], ["outerCore", "Outer Core"],
  ["oring", "O-Ring"], ["gasket", "Gasket"], ["endCap", "End Cap"],
  ["oemPartNumber", "OEM Part Number", "oem"], ["brand", "Brand"],
  ["filtrationRating", "Filtration Rating"], ["others", "Other Specifications"], ["notes", "Notes"],
] as const;
const numericSpecificationKeys = new Set([
  "od1", "od2", "id1", "id2", "height", "overallHeight", "length", "width", "thickness", "depth",
  "pocketCount", "diameter", "clothCuttingWidth", "clothCuttingLength", "springPlateCenterToCenter",
  "springPlateWidth", "springPlateLength", "padOd", "padId",
]);

function specificationValue(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" ? value.trim() : "";
}

export function ItemCard({ item, orderId }: { item: SalesOrderItem; orderId: string }) {
  const template = templateFields(item.templateSpecifications);
  const primary = item as unknown as Record<string, unknown>;
  const sketchId = item.sketchDocumentId;
  return <details className="rounded-lg border border-slate-200">
    <summary className="cursor-pointer list-inside px-4 py-3 text-sm font-semibold text-slate-900">
      {itemDescription(item)} <span className="font-normal text-slate-500">· Qty {displayNumber(item.quantity)}</span>
    </summary>
    <div className="border-t border-slate-200 p-4">
    <div className="mb-3 text-xs text-slate-500">Quantity: {displayNumber(item.quantity)}</div>
    <div className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
      {item.filterTypeCode && <DetailField label="Filter Type" value={item.filterTypeCode} />}
      {specificationFields.map(([key, label, templateKey]) => {
        const value = specificationValue(primary[key]) || specificationValue(template[templateKey ?? key]);
        if (!value) return null;
        const numeric = numericSpecificationKeys.has(key) ? displayNumber(value) : "Unavailable";
        return <DetailField key={key} label={label} value={numeric === "Unavailable" ? value : numeric} />;
      })}
    </div>
    {sketchId && validDocumentId(orderId) && validDocumentId(item.id) && validDocumentId(sketchId) &&
      <DocumentPreviewButton className="mt-3 inline-block text-xs font-semibold text-blue-700 underline"
        file={{ source: `/api/documents/sales/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(item.id)}/sketches/${encodeURIComponent(sketchId)}`, title: "Engineer Sketch" }}>View engineer sketch</DocumentPreviewButton>}
    </div>
  </details>;
}

function DetailField({ label, value }: { label: string; value: unknown }) {
  // A TypeScript cast does not turn nested API metadata into a React child.
  // Files, submissions and decisions are rendered by their dedicated history sections.
  const text = typeof value === 'string' && value !== '' ? value
    : typeof value === 'number' && Number.isFinite(value) ? value
    : typeof value === 'boolean' ? (value ? 'Yes' : 'No')
    : value != null && typeof value === 'object' ? 'See document history' : 'Unavailable';
  return <div><div className="font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className="mt-1 text-sm text-slate-800">{text}</div></div>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-200/70 bg-white p-4"><div className="font-dm text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</div><div className="mt-2 font-syne text-2xl font-bold text-slate-900">{value}</div></div>;
}
