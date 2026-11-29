import { generateSalesInvoice as issuePreparedInvoice } from "../../api/salesOrderDocuments.js";
import { useEffect, useRef, useState } from "react";
import { ArrowRight, Calculator, FileText, CheckCircle2, X, AlertTriangle } from "lucide-react";
import { toast } from "sonner";
import type { Inquiry } from "../../store/orders";
import type { ClientInvoice } from "../../api/clientPortal";
import type { SalesOrderDetail } from "../useSalesOrders";
import { useSalesOrderDetail } from "../useSalesOrders";
import { useSalesOrderDocuments } from "../useSalesOrderDocuments";
import { getSalesOrder, mapSalesOrder, sumVerifiedPaymentAmounts } from "../../api/salesOrders.js";
import { getSalesPurchaseOrder, processSalesPurchaseOrder, reviewSalesQuotationRevision } from "../../api/salesOrderDocuments.js";
import { getReferenceData } from "../../api/referenceData";
import { calculateProductionDeadline } from "../../store/productionDeadline";
import { createSalesJobOrders } from "../../api/salesJobOrders.js";
import { RealQuotationPreparation } from "./RealQuotationPreparation";
import { ModalShell } from "./QuotationModalShell";
import { canDecidePurchaseOrder, canGenerateInvoiceForPurchaseOrder, currentSalesPurchaseOrder, readyForJobOrder } from "./pipelineModel.mjs";
import { uncertainWrite } from "./cancellationModel.mjs";
import type { LiveInquiry, OriginalSalesAdapter } from "./useOriginalSalesAdapter";
import { PurchaseOrderSection, OrderDetail } from "./SalesDocumentSections";
import { QuotationHistoryPanel } from "./QuotationHistoryPanel";
import { SalesIssuedInvoice, SalesInvoicePreparation } from "./SalesIssuedInvoice";

const actionClass = "flex items-center justify-center gap-2 rounded-md px-3 py-2.5 font-dm text-xs font-bold disabled:opacity-40";
// Unknown outcomes survive closing a dialog. Reopening cannot repeat the write.
const unresolvedWrites = new Set<string>();

export function LiveSalesCardActions({ inquiry, adapter, onAction, onReject }: { inquiry: LiveInquiry; adapter: OriginalSalesAdapter; onAction: (action: string) => void; onReject: (reason: string) => void | Promise<void> }) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [revisionBusy, setRevisionBusy] = useState(false);
  const revisionLock = useRef(false);
  const reviewRevision = async (requestId: string) => {
    if (revisionLock.current) return;
    revisionLock.current = true; setRevisionBusy(true);
    try {
      await reviewSalesQuotationRevision(inquiry.id, requestId, {decision:'approved'});
      adapter.refresh();
      toast.success('Revision request approved. Prepare and send the revised quotation.');
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : 'Revision review failed.'); }
    finally { revisionLock.current = false; setRevisionBusy(false); }
  };
    const row = inquiry.salesRecord, detail = inquiry.salesDetail;

  const quotations = (detail?.quotations ?? []) as {
    id?: string;
    totalAmount?: string;
    status?: string;
    reference?: string;
    displayReference?: string;
    isCurrent?: boolean;
    isLatestRevision?: boolean;
  }[];

  const latestQuotation =
    quotations.find(quote => quote.isCurrent || quote.isLatestRevision)
    ?? quotations.at(-1);

  const invoiceAction = adapter.invoiceActions[inquiry.id];
  const invoice = invoiceAction?.invoice ?? detail?.invoices?.[0] as ClientInvoice | undefined;
  const error = adapter.details.errors[inquiry.id];
  // The detail endpoint supplies the current submission, not its historical decisions.
  const currentPO = error ? undefined : currentSalesPurchaseOrder(detail, row.purchaseOrderId);
  const canDecidePO = !invoice && canDecidePurchaseOrder(currentPO, quotations);
  const canGenerateInvoice = canGenerateInvoiceForPurchaseOrder(detail, currentPO);
  const handleInvoice = async () => {
    if (invoice) { onAction("invoice"); return; }
    const purchaseOrderId = currentPO?.id ?? row.purchaseOrderId;
    if (!purchaseOrderId || (!canGenerateInvoice && !invoiceAction?.unconfirmed)) return;

    if (!invoiceAction?.unconfirmed) {
      onAction("prepare-invoice");
      return;
    }

    if (await adapter.issueInvoice(inquiry.id, purchaseOrderId, true)) {
      toast.success("Invoice issued and available in the Client Portal.");
      adapter.refresh();
    }
  };

  const latestRevisionRequest = detail?.revisionRequests?.at(-1);

const approvedRevisionAwaitingQuote = Boolean(
  latestRevisionRequest?.status === "approved" &&
  Number(latestRevisionRequest.fulfilled ?? 0) !== 1
);

  const effectiveStageCode = detail?.stageCode ?? row.stageCode;
  const showQuotationHistory = ["inquiry", "quotation"].includes(row.stageCode) &&
    ["inquiry", "quotation"].includes(effectiveStageCode);

  const canQuote = Boolean(
    detail?.items.length &&
    !row.archivedAt &&
    (
      effectiveStageCode === "inquiry" ||
      (effectiveStageCode === "quotation" &&
        approvedRevisionAwaitingQuote)
    ) &&
    latestQuotation?.status !== "accepted" &&
    !inquiry.pendingCancellation
  );
  return <div className="flex flex-col gap-3">
    {!detail && (error ? <p role="alert" className="text-xs text-red-700">Product details unavailable. {error} <button onClick={adapter.refresh} className="underline">Retry details</button></p> : <p role="status" className="text-xs text-slate-500">Loading product specifications…</p>)}
    <button onClick={() => onAction("history")} className={`${actionClass} self-start border border-red-200 text-red-700`}><FileText size={12} /> View Quotation, PO &amp; Document History</button>
    {!invoice && row.latestQuotationReference && <p className="text-xs text-slate-600">Quotation: {row.latestQuotationReference} · {row.latestQuotationStatus || "Status unavailable"}</p>}
    {!invoice && latestQuotation && <p className="font-syne text-sm font-bold text-slate-900" title={latestQuotation.reference}>Quotation {latestQuotation.displayReference || latestQuotation.reference} · ₱{latestQuotation.totalAmount ?? "Unavailable"}</p>}
    {showQuotationHistory && (!!inquiry.revisionRequests?.length || !!detail?.revisionRequests?.length) && <QuotationHistoryPanel>
    {inquiry.revisionRequests?.map(request => <div key={request.id} className="mt-2"><b>{request.status === "pending" ? "Revision Requested" : "Processed"}</b> · {request.requestedAt || "Date unavailable"}<p className="mt-1 whitespace-pre-wrap">{request.note}</p></div>)}
    {detail?.revisionRequests?.map(request => <div key={request.id} className="text-xs text-slate-600"><p>{request.quotationDisplayReference || request.quotationReference || 'Quotation'} · Revision {request.revisionNumber} · {request.status}</p>{request.status === 'pending' && <button type="button" disabled={revisionBusy || adapter.busy} onClick={() => void reviewRevision(request.id)} className={`${actionClass} border border-amber-300 text-amber-950`}>Approve revision request</button>}</div>)}
    </QuotationHistoryPanel>}
    {!inquiry.pendingCancellation && effectiveStageCode === 'inquiry' && <button disabled={!canQuote} onClick={() => onAction("quotation")} className={`${actionClass} bg-[#1A2B4A] text-white`}><Calculator size={13} />REVIEW &amp; SEND QUOTATION<ArrowRight size={14} /></button>}
    {!inquiry.pendingCancellation && effectiveStageCode === 'quotation' && approvedRevisionAwaitingQuote && <button disabled={!canQuote} onClick={() => onAction("quotation")} className={`${actionClass} bg-[#1A2B4A] text-white`}><Calculator size={13} />PREPARE QUOTATION REVISION<ArrowRight size={14} /></button>}
    {row.stageCode === "po" && !row.archivedAt && !detail?.archivedAt && !inquiry.pendingCancellation && <>
      {canDecidePO && (
        <button type="button"
          onClick={() => onAction("review-po")}
          className={`${actionClass} w-full bg-[#1A2B4A] text-white`}>
          <FileText size={14} /> REVIEW PO <ArrowRight size={14} />
        </button>
      )}
      {currentPO?.status === "rejected" && <p className="text-xs font-semibold text-amber-800">Awaiting PO Resubmission</p>}
      {invoice && <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs"><b>Invoice: {invoice.reference || "Reference unavailable"}</b><p>Amount: ₱{invoice.amount ?? "Unavailable"} · Required downpayment: ₱{invoice.requiredDownpayment ?? "Unavailable"}</p><p>Verified payments: ₱{sumVerifiedPaymentAmounts(detail?.payments ?? [])}</p></div>}
      {(invoice || canGenerateInvoice || invoiceAction?.unconfirmed || invoiceAction?.busy) &&
        <button type="button" disabled={invoiceAction?.busy} aria-busy={invoiceAction?.busy || undefined}
          onClick={() => void handleInvoice()} className={`${actionClass} border border-orange-200 text-orange-800`}>
          {invoice ? "VIEW INVOICE" : invoiceAction?.busy ? (invoiceAction.unconfirmed ? "CHECKING INVOICE STATUS…" : "GENERATING INVOICE…")
            : invoiceAction?.unconfirmed ? "CHECK INVOICE STATUS" : "GENERATE INVOICE"}
        </button>}
      {!error && detail && readyForJobOrder(detail) && (
        <button
          type="button"
          disabled={adapter.busy}
          onClick={() => onAction("jo")}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-white font-dm hover:opacity-90 disabled:opacity-40"
          style={{ backgroundColor: "#C8102E", fontSize: 12, fontWeight: 700, letterSpacing: 0.5 }}
        >
          <FileText size={14} strokeWidth={2.5} />
          GENERATE JO
          <ArrowRight size={14} strokeWidth={2.5} />
        </button>
      )}
      {invoiceAction?.error && !invoice && <p role="alert" className="text-xs text-red-700">{invoiceAction.error}</p>}
    </>}
    {row.stageCode === "inquiry" && !row.archivedAt && <div className="border-t border-slate-100 pt-2">
      {!rejecting ? <button disabled={!detail?.revision || adapter.busy} onClick={() => setRejecting(true)} className={`${actionClass} w-full border-2 border-red-200 text-red-700`}><AlertTriangle size={12} /> REJECT INQUIRY</button> : <div className="space-y-2 rounded-md border border-red-200 bg-red-50 p-3"><label className="text-xs font-bold text-red-900">Reason for rejection (required)<textarea aria-label="Rejection reason" disabled={adapter.busy} value={reason} onChange={event => setReason(event.target.value)} className="mt-2 w-full rounded border border-red-200 bg-white p-2 text-xs" /></label><div className="flex justify-end gap-2"><button disabled={adapter.busy} onClick={() => setRejecting(false)} className="text-xs">Cancel</button><button disabled={adapter.busy || !reason.trim()} onClick={() => void onReject(reason)} className={`${actionClass} bg-red-700 text-white`}>Reject &amp; Notify Client</button></div></div>}
    </div>}
  </div>;
}

export function LiveSalesModal({ inquiry, action, confirmedInvoice, onClose, onSaved, renderJO }: { inquiry: LiveInquiry; action: string; confirmedInvoice?: ClientInvoice; onClose: () => void; onSaved: () => void; renderJO: (inquiry: Inquiry, footer: React.ReactNode, context: { quotationTimeframe?: string; quotationMethod?: string; onDeliveryMethodChange?: (method: string) => void; verifiedAt?: string; onFinalItemsChange?: (items: Record<string, string>[]) => void; onSketchFilesChange?: (files: { inquiryItemId: string; file: File }[]) => void; onOtherFilesChange?: (files: { documentName: string; file: File }[]) => void; busy?: boolean; onChecksChange?: (checks: { poVerified: boolean; specsVerified: boolean; termsVerified: boolean }) => void }) => React.ReactNode }) {
  const remote = useSalesOrderDetail(true, inquiry.id);
  const documents = useSalesOrderDocuments(action !== "history" && action !== "invoice" && Boolean(remote.data) && !remote.loading && !remote.error, inquiry.id);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState("");
  const [finalDeliveryMethod, setFinalDeliveryMethod] = useState("");
  const [deliveryMethods, setDeliveryMethods] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (action !== "jo") return;
    const controller = new AbortController();
    getReferenceData(controller.signal).then(data => { if (!controller.signal.aborted) setDeliveryMethods(data.deliveryMethods); })
      .catch(() => { if (!controller.signal.aborted) setError("Delivery reference data could not be loaded. Reopen this form to retry."); });
    return () => controller.abort();
  }, [action]);
  const [finalItems, setFinalItems] =
    useState<Record<string, string>[]>([]);
  const [sketchFiles, setSketchFiles] = useState<
    { inquiryItemId: string; file: File }[]
  >([]);

  const [joChecks, setJoChecks] = useState({
    poVerified: false,
    specsVerified: false,
    termsVerified: false
  });
  const reviewingPO = ["review-po", "approve", "reject"].includes(action);
  const [rejectPO, setRejectPO] = useState(action === "reject");
  const reviewedPOId = reviewingPO ? inquiry.salesRecord.purchaseOrderId : undefined;
  const writeKey = reviewedPOId ? `${inquiry.id}:review-po:${reviewedPOId}` : `${inquiry.id}:${action}`;
  const [uncertain, setUncertain] = useState(unresolvedWrites.has(writeKey));
  const lock = useRef(false);
  const [otherFiles, setOtherFiles] = useState<
    { documentName: string; file: File }[]
  >([]);
  const close = () => { if (!lock.current) onClose(); };
  const detail = remote.data;
  const write = async (operation: (latest: SalesOrderDetail) => Promise<unknown>) => {
    if (lock.current || uncertain) return;
    lock.current = true; setSaving(true); setError("");
    try {
      const latest = mapSalesOrder(await getSalesOrder(inquiry.id)) as SalesOrderDetail;
      if (latest.archivedAt || latest.requests.some((request: any) => request.kind === "cancellation" && request.status === "pending")) throw new Error("This order is archived or has a pending cancellation. Review its latest state.");
      await operation(latest);
      onSaved(); onClose();
    } catch (cause) {
      if (uncertainWrite(cause)) { unresolvedWrites.add(writeKey); setUncertain(true); }
      setError(cause instanceof Error ? cause.message : "The action could not be confirmed.");
    } finally { lock.current = false; setSaving(false); }
  };
  const checkOutcome = async () => {
    if (lock.current) return;
    lock.current = true; setSaving(true);
    try {
      const latest = await getSalesOrder(inquiry.id) as SalesOrderDetail;
      const po = reviewingPO ? await getSalesPurchaseOrder(inquiry.id) : null;
      const confirmed = action === "prepare-invoice"
        ? latest.invoices.some((invoice: any) =>
            invoice.purchaseOrderId === inquiry.salesRecord.purchaseOrderId &&
            ["issued", "partially_paid", "paid"].includes(invoice.status))
        : action === "jo" ? latest.jobOrders.length > 0
        : po?.id === reviewedPOId && ["rejected", "validated"].includes(po?.status ?? "");
      if (confirmed) { unresolvedWrites.delete(writeKey); onSaved(); onClose(); }
      else setError("No completed result has been confirmed. Submission remains disabled because the original request may still be completing. Check again before proceeding.");
    } catch { setError("The latest state could not be confirmed. Submission remains disabled."); }
    finally { lock.current = false; setSaving(false); }
  };
  const feedback = <>{error && <p role="alert" className="mt-3 text-sm text-red-700">{error}</p>}{uncertain && <div role="alert" className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">The previous write could not be confirmed. Further submission is disabled.<button disabled={saving} onClick={() => void checkOutcome()} className="ml-3 underline">Check latest document state</button></div>}</>;
  if (action === "invoice") {
    const invoice = confirmedInvoice
      ? (detail?.invoices as ClientInvoice[] | undefined)?.find(record => record.id === confirmedInvoice.id) ?? confirmedInvoice
      : detail?.invoices[0] as ClientInvoice | undefined;
    const linkedQuotationAvailable = !confirmedInvoice || detail?.quotations.some(quote => (quote as { id?: string })?.id === invoice?.quotationId);
    if (!remote.loading && !remote.error && detail && invoice && linkedQuotationAvailable) {
      return <SalesIssuedInvoice detail={detail} invoiceId={invoice.id} confirmedInvoice={confirmedInvoice} onClose={close} />;
    }
    return <ModalShell title={invoice ? `Invoice ${invoice.reference}` : "Invoice preview"} subtitle={inquiry.code} onClose={close} size="lg">
      {remote.loading || (!detail && !remote.error)
        ? <p role="status">Loading invoice preview…</p>
        : <div role="alert" className="text-sm text-red-700">
          <p>{confirmedInvoice ? "Invoice issued. Its preview could not be loaded." : "Invoice preview unavailable."}</p>
          {remote.error && <p>{remote.error}</p>}
          <button type="button" onClick={remote.retry} className="mt-2 underline">Retry preview</button>
        </div>}
    </ModalShell>;
  }
  if (remote.loading || remote.error || !detail) return <ModalShell title={action === "jo" ? "Generate Job Order" : "Sales order review"} subtitle={inquiry.code} onClose={close} size="lg">{remote.error ? <p role="alert">{remote.error} <button onClick={remote.retry}>Retry</button></p> : <p role="status">Loading current order details…</p>}</ModalShell>;
  if (action === "prepare-invoice") {
    const expectedPO = detail.purchaseOrders.find(
      (po: any) => po.id === detail.purchaseOrderId
    ) as any;

    const expectedQuote = detail.quotations.find(
      (quote: any) => quote.id === expectedPO?.acceptedQuotationId
    ) as any;

    const existing = (detail.invoices as ClientInvoice[]).find(
      invoice => invoice.purchaseOrderId === detail.purchaseOrderId &&
        ["issued", "partially_paid", "paid"].includes(invoice.status ?? "")
    );

    if (existing && !uncertain) {
      return <SalesIssuedInvoice detail={detail}
        invoiceId={existing.id} onClose={close} />;
    }

    if (!expectedPO || !expectedQuote ||
        !canGenerateInvoiceForPurchaseOrder(detail, expectedPO)) {
      return <ModalShell title="Invoice Preview"
        subtitle={inquiry.code} onClose={close} size="lg">
        <p role="alert">Review the current approved PO before generating an invoice.</p>
      </ModalShell>;
    }

    const send = () => {
      if (uncertain) {
        void checkOutcome();
        return;
      }

      void write(async latest => {
        const po = latest.purchaseOrders.find(
          (record: any) => record.id === latest.purchaseOrderId
        ) as any;

        const quote = latest.quotations.find(
          (record: any) => record.id === po?.acceptedQuotationId
        ) as any;

        if (latest.stageCode !== "po" ||
            !po || po.id !== expectedPO.id ||
            !quote || quote.id !== expectedQuote.id ||
            String(quote.totalAmount) !== String(expectedQuote.totalAmount) ||
            String(quote.downpaymentAmount) !== String(expectedQuote.downpaymentAmount) ||
            !canGenerateInvoiceForPurchaseOrder(latest, po)) {
          throw new Error("The approved PO or quotation changed. Reopen the invoice preview.");
        }

        const result = await issuePreparedInvoice(inquiry.id) as ClientInvoice;

        if (!result?.id ||
            result.orderId !== inquiry.id ||
            result.purchaseOrderId !== po.id ||
            result.quotationId !== quote.id ||
            !["issued", "partially_paid", "paid"].includes(result.status ?? "")) {
          unresolvedWrites.add(writeKey);
          setUncertain(true);
          throw new Error("Invoice issuance could not be confirmed. Check invoice status.");
        }

        toast.success("Invoice sent to client.");
      });
    };

    return <SalesInvoicePreparation
      detail={detail}
      onClose={close}
      onSend={send}
      busy={saving}
      error={error}
      unconfirmed={uncertain}
    />;
  }

  if (action === "quotation") return <RealQuotationPreparation orderId={inquiry.id} detail={detail} onClose={close} onSaved={status => { onSaved(); onClose(); toast.success(status === "sent" ? "Quotation sent and saved." : "Quotation draft saved."); }} />;
  if (action === "history") return <OrderDetail key={inquiry.id} detail={detail} loading={remote.loading} error={remote.error} retry={remote.retry} onClose={close} readOnly />;
  const purchaseOrder = documents.purchaseOrder;
  const loadedPO = !documents.purchaseOrderLoading && !documents.purchaseOrderError &&
    purchaseOrder?.id === detail.purchaseOrderId ? purchaseOrder : null;
  const joQuote = detail.quotations.find(
    (quote: any) => quote.status === "accepted" &&
      detail.invoices.some((invoice: any) =>
        String(invoice.quotationId) === String(quote.id) &&
        String(invoice.purchaseOrderId) === String(detail.purchaseOrderId))
  ) as { id?: string; timeOfDelivery?: string; deliveryMethodLabel?: string; deliveryMethodId?: string } | undefined;

  const joInvoiceIds = new Set(detail.invoices.filter((invoice: any) =>
    String(invoice.quotationId) === String(joQuote?.id) &&
    String(invoice.purchaseOrderId) === String(detail.purchaseOrderId)
  ).map((invoice: any) => String(invoice.id)));
  const joVerifiedAt = detail.payments
    .filter((payment: any) => payment.verificationStatus === "verified" && joInvoiceIds.has(String(payment.invoiceId)))
    .map((payment: any) => payment.reviewedAt ?? payment.verifiedAt)
    .filter((value: unknown): value is string =>
      typeof value === "string" && !Number.isNaN(Date.parse(value)))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0];

  const joInquiry = {
    ...inquiry,
    payments: detail.payments,
    deliveryMethod: joQuote?.deliveryMethodLabel,
    quotationDoc: inquiry.quotationDoc
      ? {
          ...inquiry.quotationDoc,
          deliveryMethod: joQuote?.deliveryMethodLabel,
          timeOfDelivery: joQuote?.timeOfDelivery ?? ""
        }
      : inquiry.quotationDoc
  } as Inquiry;

  const attachmentsReady =
    otherFiles.length <= 5 &&
    sketchFiles.length + otherFiles.length <= 10 &&
    [...sketchFiles, ...otherFiles].reduce(
      (total, entry) => total + entry.file.size, 0
    ) <= 25 * 1024 * 1024;

  const sketchesReady =
    sketchFiles.length === inquiry.products.length &&
    sketchFiles.length <= 5 &&
    sketchFiles.reduce((total, entry) => total + entry.file.size, 0) <= 25 * 1024 * 1024 &&
    inquiry.products.every(product =>
      sketchFiles.filter(entry =>
        entry.inquiryItemId === String(product.id)
      ).length === 1
    );

    const finalMethod = deliveryMethods.find(method => method.name === finalDeliveryMethod);
  const joDeadline = calculateProductionDeadline(joQuote?.timeOfDelivery, finalDeliveryMethod,
    new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Manila" })));
  const joMissingRequirements = [
    !readyForJobOrder(detail) && "Approved PO and verified downpayment",
    !finalMethod && "Configured final delivery method",
    !joDeadline && "Valid production deadline",
    (finalItems.length !== inquiry.products.length ||
      !finalItems.every(item => item.enterFilPN?.trim())) &&
      "Enter-Fil PN for every filter",
    !sketchesReady && "Required sketch for every filter",
    !attachmentsReady && "Combined attachment upload limits",
    !Object.values(joChecks).every(Boolean) &&
      "Completed verification checklist"
  ].filter(Boolean);

  if (action === "jo") return <>{renderJO(joInquiry, <div className="mt-5 border-t border-slate-200 pt-4"><p className="text-sm text-slate-600">Generate from recorded specifications and accepted quotation quantities. Creation automatically deducts the required raw materials from inventory and forwards the Job Order to Production. Manufacturing does not start automatically.</p>
    {joMissingRequirements.length > 0 && (
      <div role="status" className="mt-3 text-xs text-amber-700">
        <strong>Remaining requirements:</strong>
        <ul className="list-disc pl-5 mt-1">
          {joMissingRequirements.map(requirement => (
            <li key={String(requirement)}>{requirement}</li>
          ))}
        </ul>
      </div>
    )}
    <button disabled={saving || uncertain || !readyForJobOrder(detail) || !finalMethod || !joDeadline || finalItems.length !== inquiry.products.length || !finalItems.every(item => item.enterFilPN?.trim()) || !sketchesReady || !attachmentsReady || !Object.values(joChecks).every(Boolean)} onClick={() => void write(async latest => {
    if (!readyForJobOrder(latest)) throw new Error("Job Order prerequisites are no longer satisfied. Refresh the order before continuing.");
    const deadline = calculateProductionDeadline(joQuote?.timeOfDelivery, finalDeliveryMethod,
      new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Manila" })));
    if (!finalMethod || !deadline) throw new Error("Select a valid final delivery method and verify the production deadline.");
    if (!Object.values(joChecks).every(Boolean)) throw new Error("Complete the final verification checklist.");
    if (!sketchesReady) {
      throw new Error("Attach one valid sketch for every filter.");
    }

    if (!attachmentsReady) {
      throw new Error("Combined JO uploads must not exceed 25 MB or ten files.");
    }

    const payload = {
      attachments: otherFiles.map((entry, index) => ({
        fieldName: "attachment_" + index,
        documentName: entry.documentName.trim() || "Other document"
      })),
      productionDueDate: deadline.productionDueDate,
      deliveryMethodId: finalMethod.id,
      ...joChecks,
      finalItems
    };

    const form = new FormData();
    form.append("payload", JSON.stringify(payload));

    for (const entry of sketchFiles) {
      form.append(
        "sketch_" + entry.inquiryItemId,
        entry.file,
        entry.file.name
      );
    }

    otherFiles.forEach((entry, index) => {
      form.append(
        "attachment_" + index,
        entry.file,
        entry.file.name
      );
    });

    return createSalesJobOrders(inquiry.id, form);
  })} className={`${actionClass} mt-4 bg-[#C8102E] text-white`}>{saving ? "Creating..." : "GENERATE JOB ORDER"}</button>{feedback}</div>, { quotationTimeframe: joQuote?.timeOfDelivery, quotationMethod: joQuote?.deliveryMethodLabel, onDeliveryMethodChange: setFinalDeliveryMethod, verifiedAt: joVerifiedAt, onFinalItemsChange: setFinalItems, onSketchFilesChange: setSketchFiles, onOtherFilesChange: setOtherFiles, onChecksChange: setJoChecks, busy: saving || uncertain })}</>;
  const canReview = Boolean(reviewedPOId && loadedPO?.id === reviewedPOId &&
    canDecidePurchaseOrder(loadedPO, detail.quotations) && !detail.invoices[0]);
  const decidePO = (decision: "validated" | "rejected") => {
    if (!canReview || saving || uncertain) return;
    if (decision === "rejected" && !reason.trim()) return;

    void write(latest => {
      if (!reviewedPOId || latest.invoices.length ||
          !canDecidePurchaseOrder(
            currentSalesPurchaseOrder(latest, reviewedPOId),
            latest.quotations
          )) {
        throw new Error("This submission is no longer available for review. Reopen the latest order details.");
      }

      return processSalesPurchaseOrder(inquiry.id, {
        purchaseOrderId: reviewedPOId,
        decision,
        ...(decision === "rejected" ? { reason: reason.trim() } : {})
      });
    });
  };

  return <ModalShell
    title={`Review Purchase Order - ${detail.reference}`}
    subtitle={detail.companyName}
    onClose={close}
    size="lg"
  >
    <PurchaseOrderSection
      inlinePreview
      key={reviewedPOId}
      purchaseOrder={purchaseOrder}
      loading={documents.purchaseOrderLoading}
      error={documents.purchaseOrderError}
      retry={documents.refresh}
      client={{
        clientName: detail.companyName,
        contactPerson: detail.contactPerson || "Unavailable"
      }}
      processPurchaseOrder={async () => {}}
      actionLoading={false}
      actionError=""
      readOnly
      collapseHistory
    />

    {rejectPO && (
      <label className="mt-4 block text-xs font-bold text-red-800">
        Rejection reason (required)
        <textarea
          aria-label="PO rejection reason"
          disabled={saving || uncertain}
          value={reason}
          onChange={event => setReason(event.target.value)}
          className="mt-2 w-full rounded border border-red-200 p-3 text-sm"
        />
      </label>
    )}

    {!canReview && !documents.purchaseOrderLoading &&
      !documents.purchaseOrderError && (
        <p role="status" className="mt-3 text-xs text-slate-600">
          This submission is no longer available for review.
          Reopen the latest order details.
        </p>
      )}

    <div className="mt-5 flex justify-end gap-3 border-t border-slate-200 pt-4">
      {rejectPO ? <>
        <button type="button"
          disabled={saving || uncertain}
          onClick={() => { setRejectPO(false); setReason(""); }}
          className={`${actionClass} border border-slate-300 text-slate-700`}>
          BACK
        </button>
        <button type="button"
          disabled={saving || uncertain || !canReview || !reason.trim()}
          onClick={() => decidePO("rejected")}
          className={`${actionClass} bg-[#C8102E] text-white`}>
          {saving ? "Saving..." : "REJECT PO"}
        </button>
      </> : <>
        <button type="button"
          disabled={saving || uncertain || !canReview}
          onClick={() => setRejectPO(true)}
          className={`${actionClass} border border-red-200 text-red-700`}>
          <X size={14} /> REJECT PO
        </button>
        <button type="button"
          disabled={saving || uncertain || !canReview}
          onClick={() => decidePO("validated")}
          className={`${actionClass} bg-green-600 text-white`}>
          <CheckCircle2 size={14} />
          {saving ? "Saving..." : "APPROVE PO"}
        </button>
      </>}
    </div>
    {feedback}
  </ModalShell>;
}
