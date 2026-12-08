import { readCompleteOrderPages } from "../../lib/readCompleteOrderPages.ts";
import { useCallback, useMemo, useRef, useState } from "react";
import { getSalesOrder, listSalesOrders, mapSalesOrder, rejectSalesInquiry, reviewSalesCancellation } from "../../api/salesOrders.js";
import type { SalesOrderDetail, SalesOrderListResult, SalesOrderRow } from "../useSalesOrders";
import type { Inquiry } from "../../store/orders";
import { inquiryDraft } from "./drafts";
import { usePipelineDetails } from "./usePipelineDetails";
import { useSalesReadResource } from "./useSalesReadResource";
import { uncertainWrite } from "./cancellationModel.mjs";
import { useSalesInvoiceGeneration } from "./useSalesInvoiceGeneration";

export type LiveInquiry = Inquiry & { salesRecord: SalesOrderRow; salesDetail?: SalesOrderDetail };

export function originalSalesInquiry(row: SalesOrderRow, detail?: SalesOrderDetail): LiveInquiry {
  const base: Inquiry = detail ? inquiryDraft(detail) : {
    id: String(row.id), code: row.reference, legacyReference: row.legacyReference, clientName: row.companyName,
    contactPerson: row.contactPerson || "Unavailable", paymentTerms: row.paymentTermLabel as Inquiry["paymentTerms"],
    products: [], stage: row.stageCode as Inquiry["stage"], submittedDate: row.submittedAt,
    urgent: row.urgent, generalNotes: row.generalNotes || undefined,
  };
  const requests = (detail?.requests ?? row.pipelineRequests ?? []) as { id: string; kind: string; reason?: string; requestedAt?: string; status: string; resolvedAt?: string }[];
  const pending = requests.find(request => request.kind === "cancellation" && request.status === "pending");
  const status = row.status ?? String(row.stageCode);
  const statusReason = status === "cancelled" || status === "rejected" ? status : undefined;
  const archived = row.archived ?? Boolean(row.archivedAt || statusReason || status === "archived");
  const archiveReason = row.archiveReason === "cancelled" || row.archiveReason === "rejected" ? row.archiveReason : statusReason;
  const history = (detail?.cancellationHistory ?? []) as {reason?: string; requestedAt?: string; resolution?: string; resolvedAt?: string; response?: string}[];
  const approvedCancellation = [...history].reverse().find(request => request.resolution === "approved");
  return {
    ...base, salesRecord: row, salesDetail: detail,
    poNumber: base.poNumber ?? row.businessPurchaseOrderReference ?? row.purchaseOrderReference ?? undefined,
    poSubmissionReference: base.poSubmissionReference ?? row.purchaseOrderReference ?? undefined,
    poLegacyReference: base.poLegacyReference ?? row.legacyPurchaseOrderReference ?? undefined,
    archived, archiveReason: archived ? archiveReason : undefined,
    archiveDate: row.archivedAt || (archiveReason === "cancelled" ? approvedCancellation?.resolvedAt : undefined),
    archiveNote: row.archiveNote || (archiveReason === "cancelled" ? approvedCancellation?.reason : undefined),
    cancellationHistory: history.map(request => ({ reason: request.reason || "Reason unavailable", requestedAt: request.requestedAt || "", requestedBy: "client", resolution: request.resolution === "rejected" ? "declined" : request.resolution as "pending" | "approved" | "declined" | "completed", resolvedAt: request.resolvedAt, response: request.response })),
    fulfillmentCompletedAt: row.fulfillmentCompletedAt || undefined,
    pendingCancellation: pending ? { reason: pending.reason || "Reason unavailable", requestedAt: pending.requestedAt || "Date unavailable", requestedBy: "client" } : undefined,
    revisionRequests: requests.filter(request => ["quotation_revision", "revision"].includes(request.kind)).map(request => ({
      id: String(request.id), note: request.reason || "Revision details unavailable", requestedAt: request.requestedAt || "",
      status: request.status === "pending" ? "pending" : "processed",
    })),
  };
}

export function salesHistoryBucket(record: Inquiry) {
  if (record.archived) return "archive";
  if ((record as Inquiry & { salesRecord?: { latestQuotationStatus?: string } }).salesRecord?.latestQuotationStatus === "expired") return "completed";
  if (!record.fulfillmentCompletedAt && ["inquiry", "quotation", "po"].includes(record.stage)) return "pipeline";
  return "completed";
}

// The original pipeline has no page controls. Read every server page before
// publishing a snapshot so history and column counts never silently truncate.
export function useOriginalSalesAdapter() {
  const invoiceGeneration = useSalesInvoiceGeneration();
  const remote = useSalesReadResource<SalesOrderRow[]>("sales-pipeline",true,async signal=>{
    const rows = await readCompleteOrderPages((page, pageSize) =>
      listSalesOrders({ q: "", status: "all", stage: "all", sort: "submitted-desc", page, pageSize }, signal) as Promise<SalesOrderListResult>,
      signal
    );
    return rows.map(mapSalesOrder);
  });
  const state={rows:remote.data??undefined,loading:remote.loading,error:remote.error};
  const refresh=remote.refresh;
  const details=usePipelineDetails(state.rows,Boolean(state.rows),false);
  const refreshOrder=useCallback(async(id:string)=>{
    const result=await details.refreshOrder(id);
    void refresh();
    return result;
  },[details.refreshOrder,refresh]);
  const records = useMemo(() => (state.rows ?? []).map(row => {
    const detail = details.records[row.id];
    return originalSalesInquiry(detail ? { ...row, ...detail } : row, detail);
  }), [state.rows, details.records]);
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);
  const locks = useRef(new Set<string>());
  const uncertain = useRef(new Set<string>());
  const write = async (inquiry: Inquiry, operation: (detail: SalesOrderDetail) => Promise<unknown>) => {
    if (locks.current.has(inquiry.id)) return false;
    if (uncertain.current.has(inquiry.id)) { setActionError("The previous action could not be confirmed. Check the latest order history before another decision."); return false; }
    locks.current.add(inquiry.id); setBusy(true); setActionError("");
    try {
      const detail = mapSalesOrder(await getSalesOrder(inquiry.id)) as SalesOrderDetail;
      await operation(detail);
      void refreshOrder(inquiry.id);
      return true;
    } catch (cause) {
      if (uncertainWrite(cause)) uncertain.current.add(inquiry.id);
      setActionError(cause instanceof Error ? cause.message : "The action could not be confirmed.");
      void refreshOrder(inquiry.id);
      return false;
    } finally { locks.current.delete(inquiry.id); setBusy(locks.current.size > 0); }
  };
  const reject = (inquiry: Inquiry, reason: string) => write(inquiry, async detail => {
    if (detail.stageCode !== "inquiry" || (detail.archived ?? Boolean(detail.archivedAt)) || !detail.revision) throw new Error("This inquiry is no longer eligible for rejection.");
    if (!reason.trim() || !reason.isWellFormed() || [...reason.trim()].length > 1000) throw new Error("Enter a reason of 1 to 1000 Unicode characters.");
    const result = await rejectSalesInquiry(inquiry.id, reason.trim(), detail.revision);
    if (result.notification?.clientRecipientAvailable === false) setActionError("Rejection saved. No eligible Client portal notification recipient was available.");
  });
  const cancel = (inquiry: Inquiry, decision: "approved" | "declined", reason = "", expectedRequestId?: string) => write(inquiry, async detail => {
    const request = (detail.requests as { id?: string; kind?: string; status?: string }[]).find(row => row.kind === "cancellation" && row.status === "pending");
    if (!request?.id) throw new Error("No pending cancellation request is available for review.");
    if (expectedRequestId && request.id !== expectedRequestId) throw new Error("The pending cancellation request changed. Reopen the current request before deciding.");
    if (decision === "declined" && (!reason.trim() || !reason.isWellFormed() || [...reason.trim()].length > 5000)) throw new Error("Enter a decision reason of 1 to 5000 Unicode characters.");
    await reviewSalesCancellation(inquiry.id, String(request.id), decision, reason.trim());
  });
  return {
    ...state, ...invoiceGeneration, details, refresh, refreshOrder, actionError, busy, reject, cancel,
    inquiries: records.filter(record => salesHistoryBucket(record) === "pipeline"),
    archivedInquiries: records.filter(record => salesHistoryBucket(record) === "archive"),
    completedJOs: records.filter(record => salesHistoryBucket(record) === "completed"),
  };
}

export type OriginalSalesAdapter = ReturnType<typeof useOriginalSalesAdapter>;
