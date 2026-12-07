import { useOperationsOrderSection } from "./operations/useOperationsOrderSection";
import { useWarehouseRevalidation } from "./useWarehouseRevalidation";
import { SecureDocumentPreview } from "./SecureDocumentPreview";
import { operationsPurchaseOrderDocumentPath } from "../api/operationsOrders";

import {
  type OperationsOrderNavigationQuery,
  getOperationsOrdersSummary,
  getOperationsOrderDetail,
  type OperationsOrderRow,
  type OperationsOrdersSummary,
  type OperationsOrderDetail
} from "../api/operationsOrders";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FileText, Search, SlidersHorizontal, X, Calculator, ChevronDown, ChevronUp, Info, Upload, Paperclip, Trash2, Factory, CheckCircle2, Maximize2, RotateCcw, AlertTriangle, Eye } from "lucide-react";
import { Toaster, toast } from "sonner";
import { useOrders, unitPrice, quotationTotal, paymentState, verifiedPayments, resolveProductBOM, poNumberForDisplay, poReviewStatus, stageLabel, type Inquiry, type ProductLine, type Quotation, type QuotationLine, type Stage, type FinalizeJOData, type JOSpecs } from "../store/orders";
import { calculateProductionDeadline, DELIVERY_TRANSIT_ESTIMATE_NOTICE, formatDeliveryTransitEstimate, getDeliveryTransitEstimate } from "../store/productionDeadline";
import { useMaterials, type Material, type BOMLine, type CostConfig } from "../store/materials";
import { useNotifications } from "../store/notifications";
import { NotificationBell } from "./NotificationBell";
import { CostEstimationPanel } from "./CostEstimationPanel";
import { QuotationBuilder } from "./QuotationBuilder";
import { StockRequestsModal } from "./StockRequestsModal";
import { useStockRequests } from "../store/stockRequests";
import type { QuotationDoc } from "../store/orders";
import { FILTER_TYPES as FILTER_TYPES_CATALOG, DIMENSION_LABELS as DIMENSION_LABELS_CATALOG, GROUP_TEMPLATES, groupForType } from "../store/filterTemplates";
import { InvoicePreviewModal } from "./InvoicePreviewModal";
import { quotationVatLabel, QuotationPreviewModal } from "./QuotationPreviewModal";
import { useSession } from "../store/session";
import { loadProductSketchAttachment, type ProductSketchAttachment } from "../store/attachments";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { useOriginalSalesAdapter } from "./sales/useOriginalSalesAdapter";
import { ReviewQuotationModal, InquiryDetailsTab, POViewerModal, GenerateJOModal, Field, DetailField } from "./sales/OriginalSalesForms";
import { EngineerSketches } from "./EngineerSketches";
import { readyForJobOrder } from "./sales/pipelineModel.mjs";
import { matchesOriginalSalesStatus } from "./sales/originalSalesStatus.mjs";
import type { LiveInquiry, OriginalSalesAdapter } from "./sales/useOriginalSalesAdapter";
import { isConciseQuotationReference, matchesQuotationReference } from "../quotationReferences.mjs";
import { LiveSalesCardActions, LiveSalesModal } from "./sales/LiveSalesActions";
import { QuotationHistoryPanel } from "./sales/QuotationHistoryPanel";
import { SalesCardStatusLabels } from "./sales/SalesCardStatusLabels";
import { RealSalesStockRequests } from "./sales/RealSalesStockRequests";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

const columns: { id: Stage | "readyForJobOrder"; title: string; tint: string }[] = [
  { id: "inquiry", title: "NEW INQUIRY", tint: "#64748B" },
  { id: "quotation", title: "QUOTATION SENT", tint: "#D97706" },
  { id: "readyForJobOrder", title: "READY FOR JOB ORDER", tint: "#C9A84C" },
];

const isLiveQuotationDraft = (inquiry: Inquiry) => {
  if (!("salesRecord" in inquiry) || inquiry.stage !== "quotation") {
    return false;
  }

  const live = inquiry as LiveInquiry;
  const current = live.salesDetail?.quotations?.find(
    row => (row as { isCurrent?: number | boolean }).isCurrent === 1 ||
           (row as { isCurrent?: number | boolean }).isCurrent === true
  ) as { status?: string } | undefined;

  return (current?.status ?? live.salesRecord.latestQuotationStatus) === "draft";
};

const peso = (n: number) => `₱${n.toLocaleString("en-PH")}`;
const hasPORecord = (inquiry: Inquiry) => Boolean(inquiry.poFileDataUrl || (inquiry.poUploaded && inquiry.poFileName));
const hasPendingRevisionRequest = (inquiry: Pick<Inquiry, 'revisionNote' | 'revisionRequests'>) =>
  Boolean(inquiry.revisionNote || inquiry.revisionRequests?.some((request) => request.status === "pending"));
type OperationsInquiry = Omit<Inquiry, 'paymentTerms'> & {
  paymentTerms?: Inquiry['paymentTerms'];
  operationsRecord: OperationsOrderRow;
};

const isOperationsInquiry = (inquiry: Inquiry | OperationsInquiry): inquiry is OperationsInquiry =>
  'operationsRecord' in inquiry;
const operationsRecordFor = (inquiry: Inquiry | OperationsInquiry) =>
  isOperationsInquiry(inquiry) ? inquiry.operationsRecord : undefined;

const isReadyForJobOrder = (inquiry: Inquiry | OperationsInquiry) => {
  if (isOperationsInquiry(inquiry)) return inquiry.operationsRecord.readyForJobOrder;
  if ("salesRecord" in inquiry) return readyForJobOrder((inquiry as LiveInquiry).salesDetail);
  if (inquiry.stage !== "po" || !hasPORecord(inquiry) || !inquiry.poFileName || !inquiry.poReceived || !inquiry.invoiceNo || !inquiry.invoiceSentAt) return false;
  const state = paymentState(inquiry);
  if (state.invoiceTotal <= 0) return false;
  return state.requiredDownpaymentAmount > 0
    ? state.downpaymentStatus === "COMPLETE"
    : state.state === "FULLY_PAID";
};
const hasCreatedJobOrder = (inquiry: Pick<Inquiry, 'id' | 'joNumber'>, completedJOs: Inquiry[]) =>
  Boolean(inquiry.joNumber)
  || completedJOs.some((job) => job.id === inquiry.id || job.parentInquiryId === inquiry.id);

type SalesOrdersStatusFilter =
  | "all"
  | "newInquiry"
  | "quotationAwaitingPO"
  | "quotationAwaitingDecision"
  | "quotationExpired"
  | "revisionPreparing"
  | "revisionRequested"
  | "poPending"
  | "poApproved"
  | "poRejected"
  | "readyForJobOrder"
  | "invoiceAwaitingPayment"
  | "invoiceDraft"
  | "downpaymentPending"
  | "cancellationRequested";

type SalesWorkspaceSection = "pipeline" | "cancellations" | "cancelled" | "completed";

const salesOrdersStatusOptions: { value: SalesOrdersStatusFilter; label: string }[] = [
  { value: "all", label: "All Statuses" },
  { value: "newInquiry", label: "New Inquiry" },
  { value: "quotationAwaitingPO", label: "Quotation Accepted · Awaiting Client PO" },
  { value: "quotationAwaitingDecision", label: "Quotation Sent · Awaiting Client Decision" },
  { value: "quotationExpired", label: "Quotation Expired" },
  { value: "revisionPreparing", label: "Preparing Revised Quotation" },
  { value: "revisionRequested", label: "Revision Requested" },
  { value: "poPending", label: "PO Pending Sales Review" },
  { value: "poApproved", label: "PO Approved" },
  { value: "poRejected", label: "PO Rejected · Resubmission Required" },
  { value: "readyForJobOrder", label: "Ready for Job Order · Payment Verified" },
  { value: "invoiceAwaitingPayment", label: "Invoice Sent · Awaiting Client Payment" },
  { value: "invoiceDraft", label: "Invoice Draft · Ready for Sales Review" },
  { value: "downpaymentPending", label: "Required Downpayment Pending" },
  { value: "cancellationRequested", label: "Cancellation Requested" },
];

function matchesSalesOrdersStatus(inquiry: Inquiry, status: SalesOrdersStatusFilter): boolean {
  if ("salesRecord" in inquiry) return matchesOriginalSalesStatus((inquiry as LiveInquiry).salesRecord, (inquiry as LiveInquiry).salesDetail, status);
  switch (status) {
    case "all":
      return true;
    case "newInquiry":
      return inquiry.stage === "inquiry";
    case "quotationAwaitingDecision":
    case "quotationAwaitingPO":
      return inquiry.stage === "quotation" && !hasPORecord(inquiry) && !hasPendingRevisionRequest(inquiry);
    case "revisionRequested":
      return inquiry.stage === "quotation" && hasPendingRevisionRequest(inquiry);
    case "poPending":
      return inquiry.stage === "po" && hasPORecord(inquiry) && poReviewStatus(inquiry) === "Pending Sales Review";
    case "poApproved":
      return inquiry.stage === "po" && hasPORecord(inquiry) && poReviewStatus(inquiry) === "Approved";
    case "poRejected":
      return inquiry.stage === "po" && hasPORecord(inquiry) && poReviewStatus(inquiry) === "Rejected";
    case "readyForJobOrder":
      return isReadyForJobOrder(inquiry);
    case "invoiceAwaitingPayment":
      return inquiry.stage === "po" && Boolean(inquiry.poReceived) && !isReadyForJobOrder(inquiry)
        && !!inquiry.invoiceNo && !!inquiry.invoiceSentAt;
    case "invoiceDraft":
      return inquiry.stage === "po" && Boolean(inquiry.poReceived) && !isReadyForJobOrder(inquiry)
        && hasPORecord(inquiry) && !!inquiry.poFileName && !!inquiry.invoiceNo && !inquiry.invoiceSentAt;
    case "downpaymentPending": {
      if (inquiry.stage !== "po" || !inquiry.poReceived || isReadyForJobOrder(inquiry)) return false;
      const payment = paymentState(inquiry);
      return payment.requiredDownpaymentAmount > 0 && payment.downpaymentStatus !== "COMPLETE";
    }
    case "quotationExpired":
    case "revisionPreparing":
      return false;
    case "cancellationRequested":
      return Boolean(inquiry.pendingCancellation);
  }
}

function OperationsSalesMonitoring({
  inquiries,
  completedJOs,
  unavailable,
  liveSummary,
  liveMode = false,
  retry
}: {
  inquiries: Inquiry[];
  completedJOs: Inquiry[];
  unavailable?: string;
  liveSummary?: OperationsOrdersSummary;
  liveMode?: boolean;
  retry?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [dateRange, setDateRange] = useState("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [followUpStatus, setFollowUpStatus] = useState("all");
  const [draftDateRange, setDraftDateRange] = useState("all");
  const [draftFromDate, setDraftFromDate] = useState("");
  const [draftToDate, setDraftToDate] = useState("");
  const [draftFollowUpStatus, setDraftFollowUpStatus] = useState("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);


  const session = useSession();
  const sessionKey = JSON.stringify([
    session.userId,
    session.role,
    session.mode
  ]);

  const [debouncedQuery, setDebouncedQuery] = useState(query);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setDebouncedQuery(query.trim()),
      300
    );

    return () => window.clearTimeout(timer);
  }, [query]);

  const navigationQuery = {
    pageSize: 10,
    q: debouncedQuery,
    dateRange: dateRange as OperationsOrderNavigationQuery["dateRange"],
    fromDate,
    toDate,
    followUpStatus: followUpStatus as OperationsOrderNavigationQuery["followUpStatus"]
  };

  const inquirySection = useOperationsOrderSection(
    sessionKey,
    { ...navigationQuery, section: "inquiry" },
    true,
    liveMode
  );

  const quotationSection = useOperationsOrderSection(
    sessionKey,
    { ...navigationQuery, section: "quotation" },
    true,
    liveMode
  );

  const readySection = useOperationsOrderSection(
    sessionKey,
    { ...navigationQuery, section: "ready" },
    true,
    liveMode
  );

  const jobsSection = useOperationsOrderSection(
    sessionKey,
    { ...navigationQuery, section: "jobs" },
    false,
    liveMode
  );

  const sections = {
    inquiry: inquirySection,
    quotation: quotationSection,
    readyForJobOrder: readySection
  };

  const liveRecords = useMemo(() =>
    [
      ...inquirySection.rows,
      ...quotationSection.rows,
      ...readySection.rows,
      ...jobsSection.rows
    ].map((row): OperationsInquiry => ({
      id: row.id,
      code: row.reference,
      clientName: row.companyName,
      contactPerson: row.contactPerson ?? "",
      stage: row.stageCode as Stage,
      submittedDate: row.submittedAt?.slice(0, 10) ?? "",
      poNumber: row.purchaseOrderReferences || undefined,
      products: [],
      operationsRecord: row
    } satisfies OperationsInquiry)),
    [
      inquirySection.rows,
      quotationSection.rows,
      readySection.rows,
      jobsSection.rows
    ]
  );

  const monitoringRecords = useMemo(() => liveMode ? liveRecords : [...inquiries, ...completedJOs], [completedJOs, inquiries, liveMode, liveRecords]);
  const inquiryIds = useMemo(() => new Set(inquiries.map((inquiry) => inquiry.id)), [inquiries]);
  const completedJOIds = useMemo(() => new Set(completedJOs.map((job) => job.id)), [completedJOs]);

  const toDateValue = (value?: string) => {
    if (!value) return null;
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
  };

  const visibleInquiries = useMemo(() => {
    if (liveMode) return monitoringRecords;

    const needle = query.trim().toLowerCase();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    let rangeStart: Date | null = null;
    let rangeEnd: Date | null = null;

    if (dateRange === "today") {
      rangeStart = today;
      rangeEnd = new Date(today);
      rangeEnd.setHours(23, 59, 59, 999);
    } else if (dateRange === "last7Days" || dateRange === "last30Days") {
      rangeStart = new Date(today);
      rangeStart.setDate(rangeStart.getDate() - (dateRange === "last7Days" ? 6 : 29));
      rangeEnd = new Date(today);
      rangeEnd.setHours(23, 59, 59, 999);
    } else if (dateRange === "custom") {
      rangeStart = fromDate ? new Date(`${fromDate}T00:00:00`) : null;
      rangeEnd = toDate ? new Date(`${toDate}T23:59:59.999`) : null;
    }

    return [...monitoringRecords]
      .filter((inquiry) => {
        const operational = operationsRecordFor(inquiry);

        const matchesQuery = operational
          ? !needle || [
              operational.reference,
              operational.companyName,
              operational.contactPerson,
              operational.productNames,
              operational.purchaseOrderReferences,
              operational.jobOrderReferences
            ].some(value =>
              String(value ?? "").toLowerCase().includes(needle)
            )
          : "salesRecord" in inquiry && isConciseQuotationReference(needle)
          ? matchesQuotationReference((inquiry as LiveInquiry).salesDetail?.quotations ?? (inquiry as LiveInquiry).salesRecord.searchQuotations, needle)
          : !needle || matchesQuotationReference((inquiry as LiveInquiry).salesDetail?.quotations ?? (inquiry as LiveInquiry).salesRecord.searchQuotations, needle) || [
          inquiry.code,
          inquiry.legacyReference,
        inquiry.poLegacyReference,
        inquiry.poSubmissionReference,
          inquiry.clientName,
          inquiry.contactPerson,
          inquiry.poNumber,
          inquiry.poFileName,
          inquiry.joNumber,
          inquiry.joSketch,
          inquiry.signedQuotationFile,
          inquiry.joSpecs?.oem,
          ...Object.values(inquiry.joSpecs ?? {}).filter((value): value is string => typeof value === "string"),
          inquiry.quotationDoc?.quotationNo,
          inquiry.revisionNote,
          ...(inquiry.revisionRequests?.map((request) => request.note) ?? []),
          ...(inquiry.quotationDoc?.lineItems.flatMap((line) => [line.description, line.subDescription].filter((value): value is string => Boolean(value))) ?? []),
          ...inquiry.products.flatMap((product) =>
            Object.values(product)
              .filter((value): value is string | number => typeof value === "string" || typeof value === "number")
              .map(String)
          ),
        ].some((value) => value?.toLowerCase().includes(needle));

        const inquiryDate = toDateValue(inquiry.submittedDate);
        const matchesDate = dateRange === "all" || Boolean(
          inquiryDate
          && (!rangeStart || inquiryDate >= rangeStart)
          && (!rangeEnd || inquiryDate <= rangeEnd)
        );
        const matchesFollowUpStatus = operational
          ? followUpStatus === "all"
            || (followUpStatus === "revisionRequested"
                && inquiry.stage === "quotation"
                && operational.pendingRevision)
            || (followUpStatus === "awaitingQuotation"
                && inquiry.stage === "inquiry")
            || (inquiry.stage === "po" && (
                (followUpStatus === "poPending"
                  && operational.latestPOStatus === "pending")
                || (followUpStatus === "poRejected"
                  && operational.latestPOStatus === "rejected")
                || (followUpStatus === "poReceived"
                  && operational.latestPOStatus === "validated")
            ))
          : followUpStatus === "all"
          || (followUpStatus === "revisionRequested" && inquiry.stage === "quotation" && hasPendingRevisionRequest(inquiry))
          || (followUpStatus === "awaitingQuotation" && inquiry.stage === "inquiry")
          || (inquiry.stage === "po" && (
            (followUpStatus === "poPending" && poReviewStatus(inquiry) === "Pending Sales Review")
            || (followUpStatus === "poRejected" && poReviewStatus(inquiry) === "Rejected")
            || (followUpStatus === "poReceived" && poReviewStatus(inquiry) === "Approved")
          ));

        return matchesQuery && matchesDate && matchesFollowUpStatus;
      })
      .sort((a, b) => {
        const aDate = new Date(a.submittedDate || a.quotationDoc?.date || a.poUploadedAt || 0).getTime();
        const bDate = new Date(b.submittedDate || b.quotationDoc?.date || b.poUploadedAt || 0).getTime();
        return bDate - aDate;
      });
  }, [dateRange, followUpStatus, fromDate, monitoringRecords, query, toDate, liveMode]);


  useEffect(() => {
    setSelectedId(null);
  }, [sessionKey, debouncedQuery, dateRange, fromDate, toDate, followUpStatus]);

  const applyFilters = () => {
    setDateRange(draftDateRange);
    setFromDate(draftFromDate);
    setToDate(draftToDate);
    setFollowUpStatus(draftFollowUpStatus);
    setFiltersOpen(false);
  };
  const resetFilters = () => {
    setDateRange("all");
    setFromDate("");
    setToDate("");
    setFollowUpStatus("all");
    setDraftDateRange("all");
    setDraftFromDate("");
    setDraftToDate("");
    setDraftFollowUpStatus("all");
  };
  const activeFilterCount = Number(dateRange !== "all") + Number(followUpStatus !== "all");
  const selectedInquiry = useMemo(() => {
    if (!selectedId) return null;
    const normalized = selectedId.trim();
    return (
      monitoringRecords.find((inquiry) => inquiry.id === normalized)
      ?? monitoringRecords.find((inquiry) => [inquiry.code, inquiry.legacyReference].some(reference => reference?.toLowerCase() === normalized.toLowerCase()))
      ?? visibleInquiries.find((inquiry) => inquiry.id === normalized)
      ?? visibleInquiries.find((inquiry) => [inquiry.code, inquiry.legacyReference].some(reference => reference?.toLowerCase() === normalized.toLowerCase()))
      ?? null
    );
  }, [monitoringRecords, selectedId, visibleInquiries]);

  const filteredSummary = useMemo(() => {
    const activeInquiries = visibleInquiries.filter((inquiry) => inquiryIds.has(inquiry.id));
    const awaitingQuotation = visibleInquiries.filter((inquiry) => inquiry.stage === "inquiry");
    const quotationSent = visibleInquiries.filter((inquiry) => !hasCreatedJobOrder(inquiry, completedJOs) && (inquiry.stage === "quotation" || (inquiry.stage === "po" && !isReadyForJobOrder(inquiry))));
    const readyForJobOrder = visibleInquiries.filter((inquiry) => !hasCreatedJobOrder(inquiry, completedJOs) && isReadyForJobOrder(inquiry));
    const jobOrders = visibleInquiries.filter((inquiry) => completedJOIds.has(inquiry.id));
    return { activeInquiries: activeInquiries.length, awaitingQuotation: awaitingQuotation.length, quotationSent: quotationSent.length, readyForJobOrder: readyForJobOrder.length, jobOrders: jobOrders.length };
  }, [completedJOIds, completedJOs, inquiryIds, visibleInquiries]);

  const summary = liveSummary ?? filteredSummary;

  const cardsForColumn = (columnId: "inquiry" | "quotation" | "readyForJobOrder") => {
    if (liveMode) {
      const column = columnId === "readyForJobOrder"
        ? "ready" : columnId;

      return visibleInquiries.filter(inquiry =>
        operationsRecordFor(inquiry)?.pipelineColumn === column
      );
    }

    const withoutJobOrders = visibleInquiries.filter((inquiry) => !hasCreatedJobOrder(inquiry, completedJOs));
    if (columnId === "readyForJobOrder") return withoutJobOrders.filter((inquiry) => isReadyForJobOrder(inquiry));
    if (columnId === "quotation") return withoutJobOrders.filter((inquiry) => inquiry.stage === "quotation" || (inquiry.stage === "po" && !isReadyForJobOrder(inquiry)));
    return withoutJobOrders.filter((inquiry) => inquiry.stage === "inquiry");
  };

  const quoteAmountFor = (inquiry: Inquiry | OperationsInquiry) => {
    if (isOperationsInquiry(inquiry)) return null;
    if (!inquiry.quotationDoc && !inquiry.quotation) return null;
    const documentTotal = inquiry.quotationDoc?.lineItems.reduce((sum, line) => sum + line.unitPrice * line.qty, 0);
    const total = inquiry.quotationDoc?.total ?? documentTotal ?? quotationTotal(inquiry);
    return total > 0 ? peso(total) : null;
  };

  return (
    <div className="flex-1 h-full overflow-auto" style={{ backgroundColor: "#F4F6F9" }}>
      <header className="bg-white border-b border-slate-200/70 px-8 py-5 flex items-center justify-between sticky top-0 z-10">
        <div>
          <h1 className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>
            Sales &amp; Orders
          </h1>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>
            Monitor customer inquiries, quotations, and order progress.
          </p>
        </div>

      </header>

      <div className="px-8 py-6">
        {unavailable && retry && (
  <button
    type="button"
    onClick={retry}
    className="mb-3 rounded-md border border-slate-300 px-3 py-2 text-sm font-bold"
  >
    Retry
  </button>
)}
{unavailable && <p role="status" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">{unavailable}</p>}
        <div className="grid grid-cols-5 gap-4">
          <SummaryCard label="Total Active Inquiries" value={unavailable ? "Unavailable" : summary.activeInquiries} accent="#1A2B4A" />
          <SummaryCard label="Awaiting Quotation" value={unavailable ? "Unavailable" : summary.awaitingQuotation} accent="#D97706" />
          <SummaryCard label="Quotation Sent" value={unavailable ? "Unavailable" : summary.quotationSent} accent="#2563EB" />
          <SummaryCard label="Ready for Job Order" value={unavailable ? "Unavailable" : summary.readyForJobOrder} accent="#059669" />
          <SummaryCard label="Job Orders" value={unavailable ? "Unavailable" : summary.jobOrders} accent="#7C3AED" />
        </div>

      </div>

      <div className="px-8 pb-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-[240px] flex-1 items-center gap-2">
              <label className="relative min-w-0 flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#94A3B8" }} />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search inquiry, PO, JO, client, or product"
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-2.5 font-dm" style={{ fontSize: 13 }}
                />
              </label>
              <Popover
                open={filtersOpen}
                onOpenChange={(open) => {
                  if (open) {
                    setDraftDateRange(dateRange);
                    setDraftFromDate(fromDate);
                    setDraftToDate(toDate);
                    setDraftFollowUpStatus(followUpStatus);
                  }
                  setFiltersOpen(open);
                }}
              >
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    aria-label={activeFilterCount ? `Open filters, ${activeFilterCount} active` : "Open filters"}
                    aria-haspopup="dialog"
                    aria-expanded={filtersOpen}
                    aria-pressed={activeFilterCount > 0}
                    className={`relative inline-flex h-10 shrink-0 items-center justify-center rounded-lg border px-3 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300 ${
                      activeFilterCount
                        ? "border-red-200 bg-red-50 text-red-700"
                        : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    <SlidersHorizontal size={16} aria-hidden="true" />
                    {activeFilterCount > 0 && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-red-600" aria-hidden="true" />}
                  </button>
                </PopoverTrigger>
                <PopoverContent aria-label="Sales order filters" align="end" sideOffset={6} className="data-[state=closed]:hidden w-[min(20rem,calc(100vw-2rem))] rounded-xl border-slate-200 bg-white p-4 shadow-lg">
                  <div className="space-y-3">
                    <label className="block font-dm text-xs font-semibold text-slate-600">
                      Inquiry Date Range
                      <select
                        value={draftDateRange}
                        onChange={(event) => setDraftDateRange(event.target.value)}
                        aria-label="Inquiry Date Range"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-700 outline-none focus:border-red-300 focus:ring-4 focus:ring-red-50"
                      >
                        <option value="all">All Dates</option>
                        <option value="today">Today</option>
                        <option value="last7Days">Last 7 Days</option>
                        <option value="last30Days">Last 30 Days</option>
                        <option value="custom">Custom Date Range</option>
                      </select>
                    </label>
                    {draftDateRange === "custom" && <div>
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
                        <input
                          type="date"
                          value={draftFromDate}
                          onChange={(event) => setDraftFromDate(event.target.value)}
                          aria-label="Filter from date"
                          className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 font-dm text-xs text-slate-700 outline-none focus:border-red-300 focus:ring-4 focus:ring-red-50"
                        />
                        <span className="font-dm text-xs text-slate-500">to</span>
                        <input
                          type="date"
                          value={draftToDate}
                          onChange={(event) => setDraftToDate(event.target.value)}
                          aria-label="Filter to date"
                          className="min-w-0 rounded-lg border border-slate-200 bg-white px-2 py-2 font-dm text-xs text-slate-700 outline-none focus:border-red-300 focus:ring-4 focus:ring-red-50"
                        />
                      </div>
                    </div>}
                    <label className="block font-dm text-xs font-semibold text-slate-600">
                      Follow-up Status
                      <select
                        value={draftFollowUpStatus}
                        onChange={(event) => setDraftFollowUpStatus(event.target.value)}
                        aria-label="Follow-up Status"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm font-normal text-slate-700 outline-none focus:border-red-300 focus:ring-4 focus:ring-red-50"
                      >
                        <option value="all">All Pipeline Records</option>
                        <option value="revisionRequested">Revision Requested</option>
                        <option value="awaitingQuotation">Awaiting Quotation</option>
                        <option value="poPending">Pending PO Review</option>
                        <option value="poRejected">PO Rejected · Resubmission Required</option>
                        <option value="poReceived">PO Approved</option>
                      </select>
                    </label>
                    <div className="flex justify-between gap-2 border-t border-slate-100 pt-3">
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="rounded-lg border border-slate-200 px-3 py-2 font-dm text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                      >
                        Reset
                      </button>
                      <button
                        type="button"
                        onClick={applyFilters}
                        className="rounded-lg bg-red-700 px-3 py-2 font-dm text-xs font-semibold text-white transition-colors hover:bg-red-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-300"
                      >
                        Apply Filters
                      </button>
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            </div>

          </div>
        </div>
      </div>

      <div className="px-8 pb-8">
        <div className="grid grid-cols-3 gap-6">
          {([
            { id: "inquiry", title: "New Inquiry", tint: "#64748B" },
            { id: "quotation", title: "Quotation Sent", tint: "#D97706" },
            { id: "readyForJobOrder", title: "Ready for Job Order", tint: "#C9A84C" },
          ] as const).map((column) => {
            const records = cardsForColumn(column.id);
            const section = sections[column.id];
            return (
              <div key={column.id} className="rounded-xl border border-slate-200 bg-white shadow-sm" style={liveMode ? { height: 560, display: "flex", flexDirection: "column", minHeight: 0 } : { minHeight: 560 }}>
                <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4 rounded-t-xl">
                  <div className="flex items-center gap-2">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: column.tint }} />
                    <h3 className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A", letterSpacing: 0.6 }}>{column.title}</h3>
                  </div>
                  <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>{liveMode ? (section.total ?? (section.error ? "Unavailable" : "...")) : (unavailable ? "Unavailable" : records.length)}</span>
                </div>

                <div
                  className={liveMode
                    ? "flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4"
                    : "flex flex-col gap-3 p-4"}
                  aria-label={column.title + " records"}
                  aria-busy={liveMode && section.loading}
                  tabIndex={liveMode ? 0 : undefined}
                  onScroll={event => {
                    if (!liveMode || section.error) return;
                    const element = event.currentTarget;

                    if (
                      element.scrollHeight -
                      element.scrollTop -
                      element.clientHeight < 100
                    ) {
                      section.loadMore();
                    }
                  }}
                >
                  {records.length === 0 ? (
                    <div className="flex min-h-[180px] items-center justify-center font-dm" style={{ fontSize: 12, color: "#94A3B8" }}>{liveMode ? (section.loading ? "Loading records..." : section.error ? "Records unavailable." : "No items") : (unavailable || "No items")}</div>
                  ) : (
                    records.map((inquiry) => {
                      const selected = selectedId === inquiry.id;
                      const productTotal = inquiry.products.reduce((sum, product) => sum + product.qty, 0);
                      const stageLabelValue =
                        liveMode && operationsRecordFor(inquiry)?.readyForJobOrder
                          ? "Ready for Job Order"
                          : stageLabel[inquiry.stage] ?? "Open";
                      const quotationAmount = quoteAmountFor(inquiry);
                      return (
                        <div
                          key={inquiry.id}
                          onClick={() => setSelectedId(inquiry.id)}
                          onKeyDown={(event) => {
                            if ((event.key === "Enter" || event.key === " ") && !event.repeat) {
                              event.preventDefault();
                              setSelectedId(inquiry.id);
                            }
                          }}
                          role="button"
                          tabIndex={0}
                          className="w-full shrink-0 cursor-pointer rounded-xl border p-3 text-left transition hover:border-slate-300"
                          style={{
                            backgroundColor: selected ? "#F8FAFC" : "#FFFFFF",
                            borderColor: selected ? "#C8102E" : "#E2E8F0",
                            boxShadow: selected ? "inset 0 0 0 1px rgba(200,16,46,.15)" : "none",
                          }}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="font-mono-jb" style={{ fontSize: 12, fontWeight: 700, color: "#1A2B4A" }}>{inquiry.code}</div>
                              <div className="mt-1 font-dm" style={{ fontSize: 12, fontWeight: 700, color: "#0F172A" }}>{inquiry.clientName}</div>
                            </div>
                            {selected && (
                              <span className="rounded-full bg-red-50 px-2 py-0.5 font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#C8102E" }}>Selected</span>
                            )}
                          </div>

                          <div className="mt-2 flex items-center justify-between text-xs font-dm">
                            <span style={{ color: "#64748B" }}>Contact</span>
                            <span style={{ color: "#0F172A", fontWeight: 600 }}>{inquiry.contactPerson || "—"}</span>
                          </div>

                          <div className="mt-2 flex items-center justify-between text-xs font-dm">
                            <span style={{ color: "#64748B" }}>Products</span>
                            <span style={{ color: "#0F172A", fontWeight: 600 }}>{liveMode
  ? `${operationsRecordFor(inquiry)?.totalQuantity ?? 0} pcs`
  : `${productTotal} pcs`}</span>
                          </div>

                          <div className="mt-2 flex items-center justify-between text-xs font-dm">
                            <span style={{ color: "#64748B" }}>Date</span>
                            <span style={{ color: "#0F172A", fontWeight: 600 }}>{inquiry.submittedDate || inquiry.quotationDoc?.date || "—"}</span>
                          </div>

                          {quotationAmount && (
                            <div className="mt-2 flex items-center justify-between text-xs font-dm">
                              <span style={{ color: "#64748B" }}>Quotation</span>
                              <span style={{ color: "#0F172A", fontWeight: 700 }}>{quotationAmount}</span>
                            </div>
                          )}

                          {inquiry.urgent && (
                            <div className="mt-2 inline-flex items-center gap-1 rounded-full bg-rose-50 px-2 py-0.5 font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#991B1B" }}>
                              <AlertTriangle size={11} /> Rush
                            </div>
                          )}

                          {poNumberForDisplay(inquiry) && (
                            <div className="mt-2 flex items-center justify-between text-xs font-dm">
                              <span style={{ color: "#64748B" }}>PO</span>
                              <span style={{ color: "#0F172A", fontWeight: 600 }}>{poNumberForDisplay(inquiry)}</span>
                            </div>
                          )}

                          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                            <span className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#475569", letterSpacing: 0.4, textTransform: "uppercase" }}>{stageLabelValue}</span>
                            <button
                              type="button"
                              onClick={(event) => {
                                event.stopPropagation();
                                setSelectedId(inquiry.id);
                              }}
                              className="font-dm rounded-md px-2 py-1 text-white"
                              style={{ backgroundColor: "#C8102E", fontSize: 11, fontWeight: 700 }}
                            >
                              View Details
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                  {liveMode && section.error && (
                    <div role="alert" className="shrink-0 rounded-lg border border-red-200 p-3 text-xs text-red-700">
                      {section.error}
                      <button
                        type="button"
                        onClick={section.retry}
                        className="ml-2 font-bold underline"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                  {liveMode && section.loading && records.length > 0 && (
                    <p role="status" className="shrink-0 py-2 text-center text-xs text-slate-500">
                      Loading records...
                    </p>
                  )}
                  {liveMode && section.hasMore && !section.error && (
                    <button
                      type="button"
                      disabled={section.loading}
                      onClick={section.loadMore}
                      className="shrink-0 rounded-lg border border-slate-200 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {section.loading ? "Loading..." : "Load more"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {liveMode && (
  <section className="mx-8 mb-6 rounded-xl border border-slate-200 bg-white p-4">
    <h3 className="font-syne font-bold text-slate-900">
      Orders with Job Orders
    </h3>
    <div className="mt-3 divide-y divide-slate-100" aria-busy={jobsSection.loading}>
      {jobsSection.error && (
        <div role="alert" className="py-4 text-sm text-red-700">
          {jobsSection.error}
          <button type="button" onClick={jobsSection.retry} className="ml-3 font-bold underline">
            Retry
          </button>
        </div>
      )}
      {jobsSection.loading && (
        <p role="status" className="py-4 text-sm text-slate-500">Loading orders...</p>
      )}
      {!jobsSection.loading && !jobsSection.error && jobsSection.total === 0 && (
        <p className="py-4 text-sm text-slate-500">No matching orders with Job Orders.</p>
      )}
      {visibleInquiries
        .filter(row => operationsRecordFor(row)?.hasJobOrder)
        .map(row => (
          <div key={row.id} className="flex items-center justify-between gap-4 py-3">
            <div>
              <div className="font-mono-jb text-sm font-bold">
                {operationsRecordFor(row)?.jobOrderReferences || row.code}
              </div>
              <div className="text-xs text-slate-500">
                Inquiry: {row.code}
              </div>
              <div className="font-dm text-sm text-slate-600">
                {row.clientName} - {stageLabel[row.stage] ?? row.stage}
              </div>
            </div>
            <button
              type="button"
              className="rounded-md bg-[#C8102E] px-3 py-2 text-xs font-bold text-white"
              onClick={() => setSelectedId(row.id)}
            >
              View Details
            </button>
          </div>
        ))}
    </div>
    {jobsSection.total !== null && jobsSection.total > 0 && (
      <OperationsJobsPagination section={jobsSection} />
    )}
  </section>
)}

{selectedInquiry && (
        liveMode
  ? <RestrictedOperationsDetail
      key={selectedInquiry.id}
      inquiryId={selectedInquiry.id}
      readyForJobOrder={operationsRecordFor(selectedInquiry)?.readyForJobOrder === true}
      onClose={() => setSelectedId(null)}
    />
  : !isOperationsInquiry(selectedInquiry) && <OperationsDetailDrawer
      inquiry={selectedInquiry}
      onClose={() => setSelectedId(null)}
      completedJOs={completedJOs}
    />
      )}
    </div>
  );
}

function SummaryCard({ label, value, accent }: { label: string; value: number | string; accent: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div className="font-dm" style={{ fontSize: 12, fontWeight: 700, color: "#64748B" }}>{label}</div>
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: accent }} />
      </div>
      <div className="mt-3 font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A" }}>{value}</div>
    </div>
  );
}

function SalesWorkspaceRecords({
  section,
  pending,
  cancelled,
  completed,
  onApprove,
  onDecline,
  unavailable,
  busy,
  onView,
}: {
  unavailable?: string;
  busy?: boolean;
  onView?: (inquiry: Inquiry) => void;
  section: Exclude<SalesWorkspaceSection, "pipeline">;
  pending: Inquiry[];
  cancelled: Inquiry[];
  completed: Inquiry[];
  onApprove: (inquiry: Inquiry) => void;
  onDecline: (inquiry: Inquiry) => void;
}) {
  const title = section === "cancellations" ? "Cancellation Requests" : section === "cancelled" ? "Cancelled" : "Completed";
  const rows = section === "cancellations" ? pending : section === "cancelled" ? cancelled : completed;

  return (
    <section className="px-8 py-6" aria-labelledby={`sales-${section}-title`}>
      <div className="mb-4 flex items-end justify-between gap-3">
        <div>
          <h2 id={`sales-${section}-title`} className="font-syne" style={{ fontSize: 22, fontWeight: 800, color: "#0F172A" }}>{title}</h2>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>
            {section === "cancellations" ? "Review pending Client requests before they are archived." : section === "cancelled" ? "Historical cancellations retained outside the active pipeline." : "Completed job orders and downstream order history."}
          </p>
        </div>
        <span className="rounded-full border border-slate-200 bg-white px-3 py-1.5 font-dm" style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>{unavailable ? "Unavailable" : `${rows.length} records`}</span>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center font-dm" style={{ fontSize: 13, color: "#64748B" }}>{unavailable || `No ${title.toLowerCase()} records.`}</div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((inquiry) => {
            const pendingRequest = inquiry.pendingCancellation;
            const latestHistory = inquiry.cancellationHistory?.[inquiry.cancellationHistory.length - 1];
            return (
              <article key={inquiry.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <div className="flex items-start justify-between gap-3">
                  <span className="font-mono-jb" style={{ fontSize: 12, fontWeight: 700, color: "#1A2B4A" }}>{inquiry.code}</span>
                  <span className="rounded-full px-2 py-1 font-dm" style={{ fontSize: 10, fontWeight: 800, color: section === "cancellations" ? "#92400E" : section === "cancelled" ? "#991B1B" : "#166534", backgroundColor: section === "cancellations" ? "#FEF3C7" : section === "cancelled" ? "#FEE2E2" : "#DCFCE7" }}>
                    {section === "cancellations" ? "Pending" : section === "cancelled" ? "Cancelled" : "Completed"}
                  </span>
                </div>
                <div className="mt-2 font-dm" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{inquiry.clientName}</div>
                <div className="mt-1 font-dm" style={{ fontSize: 12, color: "#64748B" }}>{inquiry.submittedDate} · {"salesRecord" in inquiry && !(inquiry as LiveInquiry).salesDetail ? "Product details unavailable" : `${inquiry.products.length} product(s)`}</div>
                {onView && <button className="mt-3 text-xs font-bold text-red-700" onClick={() => onView(inquiry)}>View documents &amp; history</button>}
                {inquiry.poNumber && <div className="mt-2 font-mono-jb" style={{ fontSize: 11, color: "#475569" }}>PO: {inquiry.poNumber}</div>}
                {section === "cancellations" && pendingRequest && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm" style={{ fontSize: 12, color: "#78350F" }}>
                    <div><strong>Reason:</strong> {pendingRequest.reason}</div>
                    <div className="mt-1">Requested {pendingRequest.requestedAt} · by {pendingRequest.requestedBy === "client" ? "Client" : "Management"}</div>
                  </div>
                )}
                {section === "cancelled" && (
                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 font-dm" style={{ fontSize: 12, color: "#475569" }}>
                    <div><strong>Reason:</strong> {inquiry.archiveNote ?? latestHistory?.reason ?? "Not recorded"}</div>
                    <div className="mt-1">Cancelled {inquiry.archiveDate ?? "Date unavailable"} · {inquiry.cancellationType === "direct" ? "Direct Client cancellation" : "Sales-approved request"}</div>
                    {latestHistory?.resolvedAt && <div className="mt-1">Resolution: {latestHistory.resolution} · {latestHistory.resolvedAt}</div>}
                  </div>
                )}
                {section === "completed" && (
                  <div className="mt-3 font-dm" style={{ fontSize: 12, color: "#475569" }}>
                    <div>Stage: {stageLabel[inquiry.stage]}</div>
                    {inquiry.joNumber && <div className="mt-1">JO: {inquiry.joNumber}</div>}
                    {inquiry.deliveredDate && <div className="mt-1">Delivered: {inquiry.deliveredDate}</div>}
                  </div>
                )}
                {section === "cancellations" && (
                  <div className="mt-3 flex gap-2">
                    <button type="button" disabled={busy} onClick={() => onApprove(inquiry)} className="flex-1 rounded-md bg-emerald-600 px-3 py-2 font-dm text-white" style={{ fontSize: 12, fontWeight: 700 }}>Approve</button>
                    <button type="button" disabled={busy} onClick={() => onDecline(inquiry)} className="flex-1 rounded-md border border-red-200 px-3 py-2 font-dm text-red-700" style={{ fontSize: 12, fontWeight: 700 }}>Reject</button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function openProductSketch(sketch: ProductSketchAttachment) {
  try {
    const [metadata, encodedData] = sketch.dataUrl.split(",", 2);
    const mimeType = /^data:([^;]+)/i.exec(metadata)?.[1] ?? "application/octet-stream";
    const binary = atob(encodedData);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const objectUrl = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
    window.open(objectUrl, "_blank", "noopener,noreferrer");
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
  } catch (cause) {
    console.error("[EnterFlow] Could not open the client-uploaded product sketch.");
    toast.error("Could not open the attachment", {
      description: cause instanceof Error ? cause.message : "The saved file is invalid.",
    });
  }
}

function OperationsProductSketch(props: { inquiryId: string; productId: string; product: ProductLine }) {
  const session = useSession();
  if (session.mode === "real") return session.role === "sales" ? <EngineerSketches orderId={props.inquiryId} itemId={props.productId} scope="sales" /> : <p>Engineer sketches unavailable for this role.</p>;
  return <DemoProductSketch {...props} />;
}

function DemoProductSketch({ inquiryId, productId, product }: { inquiryId: string; productId: string; product: ProductLine }) {
  const [sketch, setSketch] = useState<ProductSketchAttachment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    void loadProductSketchAttachment(inquiryId, productId)
      .then((attachment) => {
        if (!active) return;
        setSketch(attachment);
        setLoading(false);
      })
      .catch((cause: unknown) => {
        console.error("[EnterFlow] Could not load product sketch for inquiry.");
        if (!active) return;
        setError(cause instanceof Error ? cause.message : "Unknown attachment error");
        setLoading(false);
      });
    return () => { active = false; };
  }, [inquiryId, productId]);

  const isImage = sketch?.dataUrl.startsWith("data:image/") ?? false;

  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
      <div className="font-syne" style={{ fontSize: 12, fontWeight: 700, color: "#0F172A" }}>Engineer Sketch / Drawing</div>
      {loading ? (
        <div className="mt-2 font-dm" style={{ fontSize: 12, color: "#64748B" }}>Loading sketch…</div>
      ) : error ? (
        <div role="alert" className="mt-2 font-dm" style={{ fontSize: 12, color: "#B91C1C" }}>Sketch could not be loaded: {error}</div>
      ) : sketch ? (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
          {isImage ? (
            <img
              src={sketch.dataUrl}
              alt={`${product.type} client sketch`}
              className="mx-auto max-h-56 w-full rounded-md object-contain"
            />
          ) : (
            <div className="flex items-center gap-3 rounded-md border border-dashed border-slate-300 bg-white px-3 py-4">
              <div style={{ width: 42, height: 52, backgroundColor: "#F8FAFC", border: "1.5px solid #CBD5E1", borderRadius: 6, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>📄</div>
              <div className="font-mono-jb break-all" style={{ fontSize: 11, color: "#0F172A" }}>{sketch.fileName}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => openProductSketch(sketch)}
            className="mt-3 rounded-md px-3 py-2 font-dm"
            style={{ backgroundColor: "#C8102E", color: "#FFFFFF", fontSize: 11, fontWeight: 700 }}
          >
            View Attachment
          </button>
        </div>
      ) : product.sketchFileName ? (
        <div role="alert" className="mt-2 font-dm" style={{ fontSize: 12, color: "#B91C1C" }}>
          Sketch file unavailable: {product.sketchFileName}
        </div>
      ) : (
        <div className="mt-2 font-dm" style={{ fontSize: 12, color: "#64748B" }}>No sketch attached</div>
      )}
    </div>
  );
}

function OperationsDetailDrawer({ inquiry, onClose, completedJOs }: { inquiry: Inquiry; onClose: () => void; completedJOs: Inquiry[] }) {
  const [expandedProducts, setExpandedProducts] = useState<Record<string, boolean>>({});
  const [showQuotation, setShowQuotation] = useState(false);
  const [showPO, setShowPO] = useState(false);
  const joRecord = completedJOs.find((job) => job.parentInquiryId === inquiry.id || job.id === inquiry.id || (inquiry.joNumber && job.joNumber === inquiry.joNumber)) ?? null;
  const isJobOrderRecord = completedJOs.some((job) => job.id === inquiry.id);
  const quotationDoc = inquiry.quotationDoc;
  const quotationUnavailable = Boolean(quotationDoc) && (
    !quotationDoc?.quotationNo
    || !Array.isArray(quotationDoc.lineItems)
    || quotationDoc.lineItems.length === 0
  );
  const quotationTotalForPreview = quotationDoc?.total
    ?? quotationDoc?.lineItems.reduce((sum, line) => sum + line.unitPrice * line.qty, 0)
    ?? 0;

  const toggleProduct = (productId: string) => {
    setExpandedProducts((prev) => ({ ...prev, [productId]: !prev[productId] }));
  };

  const totalQty = inquiry.products.reduce((sum, product) => sum + product.qty, 0);

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]" aria-modal="true" role="dialog">
      <div className="flex h-full w-[540px] flex-col border-l border-slate-200 bg-white shadow-2xl" style={{ maxWidth: "92vw" }}>
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <div className="font-dm" style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: "#64748B", textTransform: "uppercase" }}>Operations Monitor</div>
            <h3 className="font-syne mt-1" style={{ fontSize: 20, fontWeight: 800, color: "#0F172A" }}>
              {inquiry.stage === "inquiry"
                ? "Inquiry Details"
                : isReadyForJobOrder(inquiry)
                  ? "Ready for Job Order Details"
                  : isJobOrderRecord
                    ? "Job Order Details"
                    : inquiry.stage === "quotation" || inquiry.quotationDoc
                    ? "Quotation Details"
                    : "Job Order Details"}
            </h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close details" className="rounded-full border border-slate-200 bg-slate-50 p-2" style={{ color: "#475569" }}>
            <X size={16} />
          </button>
        </div>

        <div className="flex-1 overflow-auto bg-slate-50 p-5">
          <div className="rounded-xl border border-slate-200 overflow-hidden" style={{ backgroundColor: "white" }}>
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between" style={{ backgroundColor: "#F8FAFC" }}>
              <div className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>📩 Client Submission</div>
              <span className="font-mono-jb" style={{ fontSize: 11, color: "#64748B" }}>{inquiry.code} · submitted {inquiry.submittedDate}</span>
            </div>
            <div className="grid grid-cols-4 gap-4 p-5">
              <DetailField label="Company">{inquiry.clientName}</DetailField>
              <DetailField label="Contact Person">{inquiry.contactPerson}</DetailField>
              <DetailField label="Payment Terms">{inquiry.paymentTerms}</DetailField>
              <DetailField label="Total Qty">{totalQty} pcs across {inquiry.products.length} product{inquiry.products.length === 1 ? "" : "s"}</DetailField>
            </div>
            {hasPORecord(inquiry) && (
              <div className="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-3">
                <div>
                  <div className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Client Purchase Order</div>
                  <div className="mt-1 font-mono-jb" style={{ fontSize: 12, color: "#0F172A" }}>{poNumberForDisplay(inquiry) ?? inquiry.code}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPO(true)}
                  className="shrink-0 rounded-md border border-green-200 px-3 py-2 font-dm"
                  style={{ fontSize: 11, color: "#15803D", fontWeight: 700 }}
                >
                  View PO
                </button>
              </div>
            )}
            {inquiry.generalNotes && (
              <div className="px-5 pb-5">
                <div className="font-dm mb-1" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>General Notes from Client</div>
                <div className="rounded-md p-3 font-dm" style={{ fontSize: 13, color: "#0F172A", backgroundColor: "#FFFBEB", border: "1px solid #FDE68A", lineHeight: 1.5 }}>
                  {inquiry.generalNotes}
                </div>
              </div>
            )}
          </div>

          <div className="mt-5 rounded-xl border border-slate-200 overflow-hidden bg-white">
            <div className="px-5 py-3 border-b border-slate-200" style={{ backgroundColor: "#F8FAFC" }}>
              <div className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Generated Quotation</div>
            </div>
            <div className="flex items-center justify-between gap-4 p-4">
              {quotationDoc && !quotationUnavailable ? (
                <>
                  <div className="flex min-w-0 items-center gap-3">
                    <FileText size={24} aria-hidden style={{ color: "#C8102E", flexShrink: 0 }} />
                    <div className="min-w-0">
                      <div className="font-dm truncate" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>
                        Quotation {quotationDoc.quotationNo}
                      </div>
                      <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>
                        {quotationDoc.date ? `Generated ${quotationDoc.date}` : "Generation date unavailable"}
                      </div>
                      <div className="font-dm mt-1" style={{ fontSize: 10, color: "#64748B" }}>
                        Saved quotation document · no separate PDF filename is recorded
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowQuotation(true)}
                    className="shrink-0 rounded-md px-4 py-2.5 font-dm text-white"
                    style={{ backgroundColor: "#C8102E", fontSize: 12, fontWeight: 700 }}
                  >
                    View Quotation
                  </button>
                </>
              ) : (
                <div className="font-dm" role={quotationUnavailable ? "alert" : undefined} style={{ fontSize: 12, color: quotationUnavailable ? "#B91C1C" : "#64748B" }}>
                  {quotationUnavailable
                    ? "Quotation record exists, but its document content is unavailable."
                    : inquiry.quotation
                      ? "Quotation has not been generated as a client-facing document yet."
                      : "No quotation has been generated for this inquiry yet."}
                </div>
              )}
            </div>
          </div>

          <div className="mt-5 rounded-xl border border-slate-200 overflow-hidden" style={{ backgroundColor: "white" }}>
            <div className="px-5 py-3 border-b border-slate-200" style={{ backgroundColor: "#F8FAFC" }}>
              <div className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Product Specifications · {inquiry.products.length} item{inquiry.products.length === 1 ? "" : "s"}</div>
            </div>
            <div className="divide-y divide-slate-200">
              {inquiry.products.map((product, index) => {
                const expanded = !!expandedProducts[product.id];
                const sketchInquiryId = inquiry.parentInquiryId
                  ?? inquiry.reorderSourceInquiryId
                  ?? inquiry.replacementParentId
                  ?? inquiry.id;
                const sketchProductId = inquiry.replacementParentId && product.id.endsWith("-r")
                  ? product.id.slice(0, -2)
                  : product.id;
                const additionalSpecs: [string, string | undefined][] = [
                  ["Filter Name", product.filterName],
                  ["Overall Height", product.overallHeight],
                  ["Length", product.length],
                  ["Width", product.width],
                  ["Thickness", product.thickness],
                  ["Depth", product.depth],
                  ["Pocket Count", product.pocketCount],
                  ["Diameter", product.diameter],
                  ["Cloth Cutting Width", product.clothCuttingWidth],
                  ["Cloth Cutting Length", product.clothCuttingLength],
                  ["Spring Plate Center to Center", product.springPlateCenterToCenter],
                  ["Spring Plate Width", product.springPlateWidth],
                  ["Spring Plate Length", product.springPlateLength],
                  ["Pad OD", product.padOd],
                  ["Pad ID", product.padId],
                  ["Filtration Rating", product.filtrationRating],
                ];
                return (
                  <div key={product.id} className="bg-white">
                    <button
                      type="button"
                      onClick={() => toggleProduct(product.id)}
                      className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left"
                      style={{ backgroundColor: expanded ? "#F8FAFC" : "#FFFFFF" }}
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>#{index + 1} · {product.filterName || product.type}</span>
                        <span className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>Qty {product.qty}</span>
                      </div>
                      <span className="inline-flex items-center gap-2 text-slate-500">
                        {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                      </span>
                    </button>
                    {expanded && (
                      <div className="border-t border-slate-200 bg-slate-50 p-4">
                        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
                          <table className="w-full">
                            <thead style={{ backgroundColor: "#F4F6F9" }}>
                              <tr>
                                {['#', 'Type', 'OD1/OD2', 'ID1/ID2', 'H', 'Media', 'Inner / Outer', 'O-Ring / Gasket', 'OEM', 'Qty', 'Line Notes'].map((header) => (
                                  <th key={header} className="font-dm text-left px-3 py-2" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{header}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              <tr className="border-t border-slate-200 align-top">
                                <td className="px-3 py-2.5 font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>#{index + 1}</td>
                                <td className="px-3 py-2.5 font-dm" style={{ fontSize: 13, color: "#0F172A", fontWeight: 600 }}>{product.type}</td>
                                <td className="px-3 py-2.5 font-mono-jb" style={{ fontSize: 11, color: "#475569" }}>{product.od1 || "—"} / {product.od2 || "—"}</td>
                                <td className="px-3 py-2.5 font-mono-jb" style={{ fontSize: 11, color: "#475569" }}>{product.id1 || "—"} / {product.id2 || "—"}</td>
                                <td className="px-3 py-2.5 font-mono-jb" style={{ fontSize: 11, color: "#475569" }}>{product.height || "—"}</td>
                                <td className="px-3 py-2.5 font-dm" style={{ fontSize: 12, color: "#475569" }}>{product.media || "—"}</td>
                                <td className="px-3 py-2.5 font-dm" style={{ fontSize: 12, color: "#475569" }}>{product.innerCore || "—"} / {product.outerCore || "—"}</td>
                                <td className="px-3 py-2.5 font-dm" style={{ fontSize: 12, color: "#475569" }}>{product.oring || "—"} / {product.gasket || "—"}</td>
                                <td className="px-3 py-2.5 font-mono-jb" style={{ fontSize: 11, color: "#475569" }}>{product.oem || "—"}</td>
                                <td className="px-3 py-2.5 font-syne" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{product.qty}</td>
                                <td className="px-3 py-2.5 font-dm" style={{ fontSize: 12, color: "#475569" }}>{product.notes || "—"}</td>
                              </tr>
                            </tbody>
                          </table>
                        </div>

                        {additionalSpecs.some(([, value]) => value) && (
                          <div className="mt-3 grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-3">
                            {additionalSpecs.filter(([, value]) => value).map(([label, value]) => (
                              <DetailField key={label} label={label}>{value}</DetailField>
                            ))}
                          </div>
                        )}

                        {inquiry.joSpecs && Object.entries(inquiry.joSpecs).some(([, value]) => value) && (
                          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                            <div className="mb-3 font-syne" style={{ fontSize: 12, fontWeight: 700, color: "#0F172A" }}>Job Order Specifications</div>
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                              {Object.entries(inquiry.joSpecs).filter(([, value]) => value).map(([key, value]) => (
                                <DetailField key={key} label={key.replace(/([A-Z])/g, " $1").replace(/^./, (letter) => letter.toUpperCase())}>{value}</DetailField>
                              ))}
                            </div>
                          </div>
                        )}

                        <OperationsProductSketch key={`${inquiry.id}:${product.id}`} inquiryId={sketchInquiryId} productId={sketchProductId} product={product} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {inquiry.stage !== "inquiry"
            && inquiry.stage !== "quotation"
            && (isReadyForJobOrder(inquiry) || isJobOrderRecord) && (
            <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
              <h4 className="font-syne" style={{ fontSize: 14, fontWeight: 800, color: "#0F172A" }}>Job Order Status</h4>
              {!joRecord ? (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <div className="font-dm" style={{ fontSize: 13, fontWeight: 700, color: "#92400E" }}>Awaiting JO Creation</div>
                  <div className="mt-1 font-dm" style={{ fontSize: 12, color: "#92400E" }}>This order is ready for Job Order creation, but no Job Order has been generated yet.</div>
                </div>
              ) : (
                <div className="mt-3 space-y-2">
                  <FieldRow label="JO Number" value={joRecord.joNumber || "—"} />
                  <FieldRow label="Created" value={joRecord.joCompletedAt || joRecord.submittedDate || "—"} />
                  <FieldRow label="Current Status" value={stageLabel[joRecord.stage] || "Open"} />
                  <div className="mt-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <div className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>Generated Job Order document</div>
                    {!joRecord.joSketch && !joRecord.signedQuotationFile ? (
                      <div className="mt-2 font-dm" style={{ fontSize: 12, color: "#64748B" }}>The Job Order record exists, but the generated document is unavailable.</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          if (joRecord.joSketch) window.open(joRecord.joSketch, "_blank", "noopener,noreferrer");
                        }}
                        className="mt-2 rounded-md px-3 py-2 font-dm"
                        style={{ backgroundColor: "#C8102E", color: "#FFFFFF", fontSize: 12, fontWeight: 700 }}
                      >
                        View Full Job Order
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      {showQuotation && quotationDoc && !quotationUnavailable && (
        <QuotationPreviewModal
          inquiry={inquiry}
          doc={quotationDoc}
          vatLabel={quotationVatLabel(inquiry)}
          total={quotationTotalForPreview}
          preparedBy={quotationDoc.preparedBy || "Enter-Fil"}
          onClose={() => setShowQuotation(false)}
        />
      )}
      {showPO && <POViewerModal inquiry={inquiry} onClose={() => setShowPO(false)} />}
    </div>
  );
}

function FieldRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>{label}</div>
      <div className="mt-1 font-dm" style={{ fontSize: 12, color: "#0F172A", fontWeight: 600 }}>{value || "—"}</div>
    </div>
  );
}

function productDetails(product: ProductLine) {
  const parts = [product.filterName || product.type, product.media, product.oem, product.od1 && `OD ${product.od1}`, product.id1 && `ID ${product.id1}`, product.height && `H ${product.height}`].filter(Boolean);
  return parts.join(" · ") || "Standard specification";
}

export function SalesOrders({ targetInquiryId, targetStockRequestId }: { targetInquiryId?: string; targetStockRequestId?: string } = {}) {
  const session = useSession();
  if (session.mode === "real" && session.role === "sales") return <ApiSalesOrders targetInquiryId={targetInquiryId} targetStockRequestId={targetStockRequestId} />;
  if (session.mode === "real" && session.role === "operations") {
    return <ApiOperationsSalesMonitoring />;
  }
  if (session.mode === "real") return <OperationsSalesMonitoring inquiries={[]} completedJOs={[]} unavailable="Sales monitoring is unavailable for this role." />;
  return <DemoSalesOrders targetInquiryId={targetInquiryId} targetStockRequestId={targetStockRequestId} />;
}


function OperationsJobsPagination({
  section
}: {
  section: ReturnType<typeof useOperationsOrderSection>;
}) {
  const total = section.total ?? 0;
  const pageCount = Math.max(
    1,
    Math.ceil(total / section.pageSize)
  );

  const pages = [...new Set([
    1,
    section.page - 1,
    section.page,
    section.page + 1,
    pageCount
  ])].filter(page => page >= 1 && page <= pageCount)
    .sort((a, b) => a - b);

  const buttonClass =
    "rounded-md border border-slate-200 px-3 py-1.5 text-xs font-semibold disabled:opacity-40";

  return (
    <nav
      aria-label="Orders with Job Orders pagination"
      className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4"
    >
      <span className="text-xs text-slate-500">
        Showing {total ? (section.page - 1) * section.pageSize + 1 : 0}
        {" - "}
        {Math.min(section.page * section.pageSize, total)}
        {" of "}{total} orders
      </span>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          className={buttonClass}
          disabled={section.loading || section.page <= 1}
          onClick={() => section.goToPage(section.page - 1)}
        >
          Previous
        </button>
        {pages.map((page, index) => (
          <Fragment key={page}>
            {index > 0 && page - pages[index - 1] > 1 && (
              <span className="px-1 text-xs text-slate-400">...</span>
            )}
            <button
              type="button"
              aria-current={page === section.page ? "page" : undefined}
              className={buttonClass + (page === section.page
                ? " bg-[#1A2B4A] text-white"
                : " bg-white text-slate-700")}
              disabled={section.loading || page === section.page}
              onClick={() => section.goToPage(page)}
            >
              {page}
            </button>
          </Fragment>
        ))}
        <button
          type="button"
          className={buttonClass}
          disabled={section.loading || section.page >= pageCount}
          onClick={() => section.goToPage(section.page + 1)}
        >
          Next
        </button>
      </div>
    </nav>
  );
}

function ApiOperationsSalesMonitoring() {
  const session = useSession();
  const key = JSON.stringify([session.userId, session.role]);

  const [state, setState] = useState<{
    key: string;
    summary?: OperationsOrdersSummary;
    loading: boolean;
    error?: string;
  }>({ key: "", loading: true });

  const revalidation = useWarehouseRevalidation({
    enabled: session.mode === "real" && session.role === "operations",
    scopeKey: key,
    refresh: async (signal, { commit }) => {
      const summary = await getOperationsOrdersSummary(signal);
      return commit(() => setState({
        key,
        summary,
        loading: false
      }));
    },
    onError: () => setState(previous => ({
      key,
      summary: previous.key === key ? previous.summary : undefined,
      loading: false,
      error: "Unable to load sales summary."
    }))
  });

  const current = state.key === key
    ? state
    : { key, summary: undefined, loading: true, error: undefined };
  const retry = () => {
    setState(previous => ({
      key,
      summary: previous.key === key ? previous.summary : undefined,
      loading: previous.key !== key || !previous.summary
    }));
    void revalidation.request(true);
  };

  return <OperationsSalesMonitoring
    liveMode
    inquiries={[]}
    completedJOs={[]}
    liveSummary={current.summary}
    unavailable={
      current.loading
        ? "Loading sales summary..."
        : current.error
    }
    retry={current.error ? retry : undefined}
  />;
}

function RestrictedOperationsDetail({
  inquiryId,
  readyForJobOrder,
  onClose
}: {
  inquiryId: string;
  readyForJobOrder: boolean;
  onClose: () => void;
}) {
  const [detail, setDetail] =
    useState<OperationsOrderDetail | null>(null);

  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [openPurchaseOrder, setOpenPurchaseOrder] =
    useState<string | null>(null);
  const [expandedProducts, setExpandedProducts] =
    useState<Record<string, boolean>>({});

  useEffect(() => {
    const controller = new AbortController();

    setDetail(null);
    setError("");

    getOperationsOrderDetail(inquiryId, controller.signal)
      .then(value => {
        if (!controller.signal.aborted) setDetail(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError("Unable to load this order.");
        }
      });

    return () => controller.abort();
  }, [inquiryId, attempt]);

  const field = (label: string, value: unknown) => (
    <div className="flex justify-between gap-4 py-1 text-sm">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-medium text-slate-900">
        {value === null || value === undefined || value === ""
          ? "Not recorded"
          : String(value)}
      </span>
    </div>
  );

  const readableStatus = (value: string) => {
    const labels: Record<string, string> = {
      prepared: "Prepared",
      in_production: "In Production",
      ready_for_dispatch: "Ready for Dispatch",
      quality_inspection: "Quality Inspection",
      delivered: "Delivered",
      accepted: "Accepted",
      validated: "Validated",
      pending: "Pending Review",
      draft: "Draft",
      rejected: "Rejected",
      cancelled: "Cancelled",
      superseded: "Superseded"
    };

    return labels[value] ??
      value.replace(/_/g, " ").replace(
        /\b\w/g, letter => letter.toUpperCase()
      );
  };

  const date = (value?: string | null) =>
    value ? value.slice(0, 10) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/25 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Operations order details"
    >
      <div className="flex h-full w-[540px] max-w-[92vw] flex-col bg-white shadow-2xl">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <div className="text-xs font-bold text-slate-500">
              Operations Monitor - Read Only
            </div>
            <h2 className="font-syne text-xl font-bold">
              {!detail
                ? "Order Details"
                : detail.stageCode === "inquiry"
                  ? "Inquiry Details"
                  : readyForJobOrder
                    ? "Ready for Job Order Details"
                    : detail.jobOrders.length
                      ? "Job Order Details"
                      : "Quotation Details"}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close details"
            onClick={onClose}
            className="rounded-full border border-slate-200 bg-slate-50 p-2 text-slate-600"
          >
            <X size={20} />
          </button>
        </header>

        <div className="flex-1 space-y-5 overflow-auto bg-slate-50 p-5">
          {error ? (
            <div role="alert">
              <p className="text-sm text-red-700">{error}</p>
              <button
                type="button"
                className="mt-3 rounded border px-3 py-2 text-sm"
                onClick={() => setAttempt(value => value + 1)}
              >
                Retry
              </button>
            </div>
          ) : !detail ? (
            <p role="status">Loading order details...</p>
          ) : (
            <>
              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="mb-2 font-bold">Client Submission</h3>
                {field("Inquiry", detail.reference)}
                {field("Company", detail.companyName)}
                {field("Total quantity",
                  `${detail.items.reduce((sum,item) => sum + Number(item.quantity),0)} pcs across ${detail.items.length} product(s)`
                )}
                {field("Contact", detail.contactPerson)}
                {field("Stage",
                  readyForJobOrder && detail.stageCode === "po"
                    ? "Ready for Job Order"
                    : stageLabel[detail.stageCode as Stage] ?? detail.stageCode
                )}
                {field("Requested delivery", date(detail.requestedDeliveryDate))}
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
                <h3 className="border-b border-slate-200 bg-slate-50 px-5 py-3 font-syne text-sm font-bold">
                  Product Specifications ({detail.items.length})
                </h3>
                {detail.items.length === 0 && (
                  <p className="text-sm text-slate-500">No product lines recorded.</p>
                )}
                {detail.items.map((item, index) => (
                  <div key={item.id} className="border-b border-slate-200 last:border-0">
                    <button
                      type="button"
                      aria-expanded={!!expandedProducts[item.id]}
                      onClick={() => setExpandedProducts(previous => ({
                        ...previous,
                        [item.id]: !previous[item.id]
                      }))}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left text-sm font-bold hover:bg-slate-50"
                    >
                      <span>
                        #{index + 1} -
                      {item.filterName || item.filterTypeCode || "Product"}
                      {" - "}{item.quantity} pcs
                    </span>
                      {expandedProducts[item.id]
                        ? <ChevronUp size={16} />
                        : <ChevronDown size={16} />}
                    </button>
                    {expandedProducts[item.id] && (
                    <div className="border-t border-slate-200 bg-slate-50 p-4">
                      {field("Type", item.filterTypeCode)}
                      {field("OD1 (mm)", item.od1)}
                      {field("OD2 (mm)", item.od2)}
                      {field("ID1 (mm)", item.id1)}
                      {field("ID2 (mm)", item.id2)}
                      {field("Height (mm)", item.height)}
                      {field("Overall height (mm)", item.overallHeight)}
                      {field("Media", item.media)}
                      {field("Inner core", item.innerCore)}
                      {field("Outer core", item.outerCore)}
                      {field("O-ring", item.oring)}
                      {field("Gasket", item.gasket)}
                      {field("Filtration rating", item.filtrationRating)}
                    </div>
                  )}
                  </div>
                ))}
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="mb-2 font-bold">Quotation Status</h3>
                {detail.quotations.length === 0 && (
                  <p className="text-sm text-slate-500">No quotation recorded.</p>
                )}
                {detail.quotations
                  .filter(quote => quote.isCurrent)
                  .map(quote => (
                    <div key={quote.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="mb-2 text-xs font-bold uppercase text-slate-500">
                        Current Quotation
                      </div>
                      {field("Reference", quote.reference)}
                      {field("Revision", quote.revisionNumber)}
                      {field("Status", readableStatus(quote.status))}
                    </div>
                  ))}
                {detail.quotations.length > 0 &&
                  !detail.quotations.some(quote => quote.isCurrent) && (
                    <p className="text-sm text-slate-500">
                      No current quotation recorded.
                    </p>
                )}
                {detail.quotations.some(quote => !quote.isCurrent) && (
                  <details className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                    <summary className="cursor-pointer text-sm font-semibold">
                      Quotation History
                    </summary>
                    {detail.quotations
                      .filter(quote => !quote.isCurrent)
                      .slice()
                      .sort((a,b) => b.revisionNumber-a.revisionNumber)
                      .map(quote => (
                        <div key={quote.id} className="border-t border-slate-200 py-3">
                          {field("Reference", quote.reference)}
                          {field("Revision", quote.revisionNumber)}
                          {field("Status", readableStatus(quote.status))}
                        </div>
                      ))}
                  </details>
                )}
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="mb-2 font-bold">Purchase Orders</h3>
                {detail.purchaseOrders.length === 0 && (
                  <p className="text-sm text-slate-500">No PO recorded.</p>
                )}
                {detail.purchaseOrders.map(po => (
                  <div key={po.id} className="border-b py-2 last:border-0">
                    {field("Reference", po.reference)}
                    {field("Validation", readableStatus(po.status))}
                  {po.documentId && /^[1-9]\d*$/.test(po.documentId) ? (
                    <div className="mt-3">
                      <button
                        type="button"
                        aria-expanded={openPurchaseOrder === po.id}
                        onClick={() => setOpenPurchaseOrder(
                          previous => previous === po.id ? null : po.id
                        )}
                        className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-700 hover:bg-blue-100"
                      >
                        {openPurchaseOrder === po.id
                          ? "Close PO Preview"
                          : "View Purchase Order"}
                      </button>
                      {openPurchaseOrder === po.id && (
                        <div className="mt-3 rounded-lg border border-slate-200 bg-white">
                          <SecureDocumentPreview
                            key={`${inquiryId}-${po.id}-${po.documentId}`}
                            path={operationsPurchaseOrderDocumentPath(
                              inquiryId,
                              po.id,
                              po.documentId
                            )}
                            label={`Purchase Order ${po.reference}`}
                          />
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-slate-500">
                      No available PO document recorded.
                    </p>
                  )}
                    {field("Received", date(po.receivedAt))}
                    {field("Cleared", date(po.clearedAt))}
                  </div>
                ))}
              </section>

              <section className="overflow-hidden rounded-xl border border-slate-200 bg-white p-4">
                <h3 className="mb-2 font-bold">Job Orders</h3>
                {detail.jobOrders.length === 0 && (
                  readyForJobOrder ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                      <div className="font-bold">Awaiting JO Creation</div>
                      This order is ready, but no Job Order has been generated yet.
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">No job order recorded.</p>
                  )
                )}
                {detail.jobOrders.map(job => (
                  <div key={job.id} className="border-b py-2 last:border-0">
                    {field("Reference", job.reference)}
                    {field("Status", readableStatus(job.status))}
                    {field("Created", date(job.createdOn))}
                    {field("Due date", date(job.dueDate))}
                  </div>
                ))}
              </section>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function ApiSalesOrders({ targetInquiryId, targetStockRequestId }: { targetInquiryId?: string; targetStockRequestId?: string }) {
  const live = useOriginalSalesAdapter();
  return <OriginalSalesOrders targetInquiryId={targetInquiryId} targetStockRequestId={targetStockRequestId} live={live} />;
}

function DemoSalesOrders({ targetInquiryId, targetStockRequestId }: { targetInquiryId?: string; targetStockRequestId?: string }) {
  const orders = useOrders();
  const materials = useMaterials();
  const stock = useStockRequests();
  const notifications = useNotifications();
  const session = useSession();
  if (session.role === "operations") return <OperationsSalesMonitoring inquiries={orders.inquiries} completedJOs={orders.completedJOs} />;
  return <OriginalSalesOrders targetInquiryId={targetInquiryId} targetStockRequestId={targetStockRequestId} demo={{ orders, materials, stockRequests: stock.requests, pushNotif: notifications.push }} />;
}

type DemoSalesAdapter = {
  orders: ReturnType<typeof useOrders>;
  materials: ReturnType<typeof useMaterials>;
  stockRequests: ReturnType<typeof useStockRequests>["requests"];
  pushNotif: ReturnType<typeof useNotifications>["push"];
};

export function OriginalSalesOrders({ targetInquiryId, targetStockRequestId, demo, live }: { targetInquiryId?: string; targetStockRequestId?: string; demo?: DemoSalesAdapter; live?: OriginalSalesAdapter }) {
  const inquiries = live?.inquiries ?? demo!.orders.inquiries;
  const archivedInquiries = live?.archivedInquiries ?? demo!.orders.archivedInquiries;
  const completedJOs = live?.completedJOs ?? demo!.orders.completedJOs;
  const stockRequests = demo?.stockRequests ?? [];
  const isNewClient = (name: string) => demo?.orders.isNewClient(name) ?? false;
  const session = useSession();
  const [liveAction, setLiveAction] = useState<{ inquiry: LiveInquiry; action: string } | null>(null);
  const detailFailures = Object.keys(live?.details.errors ?? {});
  const loadingDetails = live?.details.loading && live.rows?.some(row => !live.details.records[row.id] && !live.details.errors[row.id]);
  const liveMessage = live?.loading ? "Loading Sales orders…" : live?.error
    || (detailFailures.length ? "Some order details could not be updated." : loadingDetails ? "Checking product details and order prerequisites…" : undefined);
  const [query, setQuery] = useState("");
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [viewQuoteId, setViewQuoteId] = useState<string | null>(null);
  const [historicalQuoteToView, setHistoricalQuoteToView] = useState<{ inquiry: Inquiry; doc: QuotationDoc } | null>(null);
  const [poViewId, setPoViewId] = useState<string | null>(null);
  const [generateId, setGenerateId] = useState<string | null>(null);
  const [generateJoId, setGenerateJoId] = useState<string | null>(null);
  const [viewInvoiceId, setViewInvoiceId] = useState<string | null>(null);
  const [approvePOId, setApprovePOId] = useState<string | null>(null);
  const [rejectPOId, setRejectPOId] = useState<string | null>(null);
  const [poRejectionReason, setPORejectionReason] = useState("");
  const [showNewInquiry, setShowNewInquiry] = useState(false);
  const [showStockRequests, setShowStockRequests] = useState(false);
  const [statusFilter, setStatusFilter] = useState<SalesOrdersStatusFilter>("all");
  const [workspaceSection, setWorkspaceSection] = useState<SalesWorkspaceSection>("pipeline");
  const [expandedCards, setExpandedCards] = useState<{ quotation: string | null; readyForJobOrder: string | null }>({
    quotation: null,
    readyForJobOrder: null,
  });

  const filtered = useMemo(
    () => inquiries.filter((i) => {
      const needle = query.trim().toLowerCase();
      const matchesSearch = "salesRecord" in i && isConciseQuotationReference(needle)
        ? matchesQuotationReference((i as LiveInquiry).salesDetail?.quotations ?? (i as LiveInquiry).salesRecord.searchQuotations, needle)
        : !needle
        || i.code.toLowerCase().includes(needle)
        || matchesQuotationReference((i as LiveInquiry).salesDetail?.quotations ?? (i as LiveInquiry).salesRecord.searchQuotations, needle)
        || Boolean(i.legacyReference?.toLowerCase().includes(needle))
        || Boolean(i.poNumber?.toLowerCase().includes(needle))
        || Boolean(i.poLegacyReference?.toLowerCase().includes(needle))
        || Boolean(i.poSubmissionReference?.toLowerCase().includes(needle))
        || i.clientName.toLowerCase().includes(needle)
        || Boolean(i.revisionNote?.toLowerCase().includes(needle))
        || Boolean(i.revisionRequests?.some((request) => request.note.toLowerCase().includes(needle)));
      return matchesSearch && matchesSalesOrdersStatus(i, statusFilter);
    }),
    [inquiries, query, statusFilter]
  );

  const appliedLiveTarget = useRef<string | null>(null);
  useEffect(() => {
    if (!targetInquiryId) { appliedLiveTarget.current = null; return; }
    if (live && appliedLiveTarget.current === targetInquiryId) return;
    const target = inquiries.find((inquiry) => inquiry.id === targetInquiryId);
    if (!target) return;
    if (live) appliedLiveTarget.current = targetInquiryId;
    setQuery(target.code);
    setExpandedCards((current) => ({ ...current, quotation: target.id }));
  }, [inquiries, targetInquiryId]);

  useEffect(() => {
    if (targetStockRequestId) setShowStockRequests(true);
  }, [targetStockRequestId]);

  const salesStockRequestCount = stockRequests.filter((request) => request.status === "responded" || request.status === "updated").length;
  const pendingCancellationRecords = inquiries.filter((inquiry) => Boolean(inquiry.pendingCancellation));
  const cancelledRecords = archivedInquiries.filter((inquiry) => inquiry.archiveReason === "cancelled");
  const rejectedRecords = archivedInquiries.filter((inquiry) => inquiry.archiveReason === "rejected");

  const reviewing = inquiries.find((i) => i.id === reviewId);
  const viewing = inquiries.find((i) => i.id === viewQuoteId);
  const poViewing = inquiries.find((i) => i.id === poViewId);
  const generating = inquiries.find((i) => i.id === generateId);
  const generatingJO = inquiries.find((i) => i.id === generateJoId);
  const viewingInvoice = inquiries.find((i) => i.id === viewInvoiceId);
  const approvingPO = inquiries.find((i) => i.id === approvePOId);
  const rejectingPO = inquiries.find((i) => i.id === rejectPOId);

  const approvePurchaseOrder = (inquiry: Inquiry) => {
    if (live) { setLiveAction({ inquiry: inquiry as LiveInquiry, action: "approve" }); return; }
    if (!demo!.orders.reviewPO(inquiry.id, "Approved", session.name)) {
      toast.error("This PO is no longer awaiting review");
      setApprovePOId(null);
      return;
    }
    demo!.pushNotif({
      dept: "sales",
      title: `Purchase Order approved: ${inquiry.code}`,
      body: `${inquiry.clientName} · ${poNumberForDisplay(inquiry) ?? inquiry.code}`,
      link: "sales",
      clientLink: "orders",
      clientName: inquiry.clientName,
      recipients: ["client"],
    });
    toast.success("Purchase Order approved", { description: `${inquiry.code} · client notified` });
    setApprovePOId(null);
  };

  const rejectPurchaseOrder = () => {
    if (!rejectingPO) return;
    const reason = poRejectionReason.trim();
    if (!reason) {
      toast.error("Enter a reason for rejecting this PO");
      return;
    }
    if (!demo!.orders.reviewPO(rejectingPO.id, "Rejected", session.name, reason)) {
      toast.error("This PO is no longer awaiting review");
      setRejectPOId(null);
      return;
    }
    demo!.pushNotif({
      dept: "sales",
      title: `Purchase Order rejected: ${rejectingPO.code}`,
      body: `${rejectingPO.clientName} · ${poNumberForDisplay(rejectingPO) ?? rejectingPO.code} · Reason: ${reason}`,
      link: "sales",
      clientLink: "orders",
      clientName: rejectingPO.clientName,
      recipients: ["client"],
    });
    toast.success("Purchase Order rejected", { description: `${rejectingPO.code} · client notified` });
    setRejectPOId(null);
    setPORejectionReason("");
  };

  const sendInvoiceToClient = (invoice: Inquiry, closePreview: () => void) => {
    if (!demo!.orders.sendInvoice(invoice.id)) return;
    const invoicePayment = paymentState(invoice);
    const downpaymentPercent = invoice.quotationDoc?.downpaymentPercent ?? invoice.downpaymentPercent ?? 0;
    demo!.pushNotif({ dept: "payments", title: `INVOICE RECEIVED: ${invoice.invoiceNo}`, body: `${invoice.clientName} · ${peso(invoice.invoiceAmount ?? 0)}${downpaymentPercent > 0 ? ` · DOWNPAYMENT REQUIRED ${peso(invoicePayment.requiredDownpaymentAmount)}` : ""}`, link: "accounting", clientName: invoice.clientName, recipients: ["owner", "accounting", "operations", "client"] });
    toast.success("Invoice sent to client", { description: `${invoice.invoiceNo} · client portal updated` });
    closePreview();
  };

  return (
    <div className="flex-1 h-full overflow-auto" style={{ backgroundColor: "#F4F6F9" }}>
      <Toaster position="bottom-right" richColors />

      <header className="bg-white border-b border-slate-200/70 px-8 py-5 flex items-center justify-between sticky top-0 z-10">
        <div>
          <h1 className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>
            Sales &amp; Orders
          </h1>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>
            Pipeline overview · Inquiry → Quotation → PO → JO
          </p>
        </div>

        <div className="flex items-center gap-3">
          {workspaceSection === "pipeline" && <>
            <div className="relative">
              <Search size={16} aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#94A3B8" }} />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search inquiries..."
                className="font-dm pl-9 pr-4 py-2.5 rounded-lg border border-slate-200 outline-none focus:border-slate-400 w-64"
                style={{ fontSize: 13, backgroundColor: "#F4F6F9" }}
              />
            </div>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as SalesOrdersStatusFilter)}
              aria-label="Filter Sales & Orders by status"
              className="font-dm rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-700 outline-none focus:border-slate-400"
            >
              {salesOrdersStatusOptions.map((option) => (
                <option key={option.value} value={option.value} hidden={!live && ["quotationAwaitingDecision", "quotationExpired", "revisionPreparing"].includes(option.value)}>{!live && option.value === "quotationAwaitingPO" ? "Quotation Sent · Awaiting Client PO" : option.label}</option>
              ))}
            </select>
          </>}
          <button onClick={() => setShowStockRequests(true)} className="flex items-center gap-2 px-4 py-2.5 rounded-lg" style={{ backgroundColor: "#1A2B4A" }}>
            <span className="font-dm text-white/75" style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.5, textTransform: "uppercase" }}>Stock Requests</span>
            <span className="font-syne text-white px-1.5 py-0.5 rounded-full" style={{ backgroundColor: "rgba(255,255,255,.16)", fontSize: 12, fontWeight: 800 }}>{live ? "View" : salesStockRequestCount}</span>
          </button>
          {!live && session.role !== "sales" && (
            <button
              onClick={() => setShowNewInquiry(true)}
              className="flex items-center gap-2 px-4 py-2.5 rounded-lg text-white font-dm hover:opacity-90"
              style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}
            >
              <ArrowRight size={15} strokeWidth={2.5} /> New Inquiry
            </button>
          )}
          <NotificationBell />
        </div>
      </header>

      {liveMessage && <div role={live?.error ? "alert" : "status"} className="mx-8 mt-5 rounded-lg border border-slate-200 bg-white p-4 text-sm">{liveMessage}{live?.error && <button onClick={live.refresh} className="ml-3 underline">Retry Sales records</button>}{!live?.error && detailFailures.length > 0 && <button type="button" onClick={() => { for (const id of detailFailures) void live?.refreshOrder(id); }} className="ml-3 underline">Retry affected orders</button>}</div>}
      {live?.actionError && <p role="alert" className="mx-8 mt-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm">{live.actionError}</p>}
      <nav className="px-8 pt-5" aria-label="Sales & Orders sections">
        <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-2">
          {([
            ["pipeline", "Active Pipeline"],
            ["cancellations", `Cancellation Requests${pendingCancellationRecords.length ? ` (${pendingCancellationRecords.length})` : ""}`],
            ["cancelled", `Cancelled${cancelledRecords.length ? ` (${cancelledRecords.length})` : ""}`],
            ["completed", `Completed${completedJOs.length ? ` (${completedJOs.length})` : ""}`],
          ] as [SalesWorkspaceSection, string][]).map(([section, label]) => (
            <button
              key={section}
              type="button"
              onClick={() => setWorkspaceSection(section)}
              className="rounded-lg px-4 py-2.5 font-dm transition-colors"
              style={{ fontSize: 12, fontWeight: 700, color: workspaceSection === section ? "#FFFFFF" : "#475569", backgroundColor: workspaceSection === section ? "#1A2B4A" : "#F8FAFC" }}
            >
              {label}
            </button>
          ))}
        </div>
      </nav>

      {workspaceSection !== "pipeline" && (
        <SalesWorkspaceRecords
          section={workspaceSection}
          unavailable={!live?.rows ? liveMessage : undefined}
          busy={live?.busy}
          onView={live ? (inquiry) => setLiveAction({ inquiry: inquiry as LiveInquiry, action: "history" }) : undefined}
          pending={pendingCancellationRecords}
          cancelled={cancelledRecords}
          completed={completedJOs}
          onApprove={(inquiry) => {
            if (live) { void live.cancel(inquiry, "approved"); return; }
            demo!.orders.approveCancellation(inquiry.id);
            demo!.pushNotif({ dept: "sales", title: `Cancellation accepted: ${inquiry.code}`, body: `${inquiry.clientName} · order archived as cancelled`, link: "orders", clientName: inquiry.clientName, recipients: ["client"] });
            toast.success("Cancellation accepted", { description: `${inquiry.code} archived as cancelled` });
          }}
          onDecline={(inquiry) => {
            if (live) { void live.cancel(inquiry, "declined"); return; }
            demo!.orders.declineCancellation(inquiry.id);
            demo!.pushNotif({ dept: "sales", title: `Cancellation declined: ${inquiry.code}`, body: `${inquiry.clientName} · cancellation request declined`, link: "orders", clientName: inquiry.clientName, recipients: ["client"] });
            toast.info("Cancellation declined", { description: `${inquiry.code} returned to the active pipeline` });
          }}
        />
      )}

      {workspaceSection === "pipeline" && <div className="px-8 pt-6">
        <div className="flex items-start gap-2 rounded-lg px-4 py-3" style={{ backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
          <Info size={16} style={{ color: "#1D4ED8", marginTop: 2 }} />
          <span className="font-dm" style={{ fontSize: 13, color: "#1E3A8A" }}>
            {live ? "Sales records update when you return to this tab." : "New inquiries appear automatically when clients submit through the Client Portal."}
          </span>
        </div>
      </div>}

      {workspaceSection === "pipeline" && <div className="px-8 pt-4 pb-0">
        {rejectedRecords.length > 0 && (
          <details className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <summary className="px-5 py-3 flex items-center gap-2 cursor-pointer font-dm select-none" style={{ fontSize: 13, fontWeight: 600, color: "#64748B" }}>
              🚫 Rejected Inquiries ({rejectedRecords.length})
            </summary>
            <div className="border-t border-slate-200 p-4 grid grid-cols-3 gap-3">
              {rejectedRecords.map(i => (
                <div key={i.id} className="rounded-lg border border-slate-200 p-3 flex flex-col gap-1" style={{ backgroundColor: "#FAFBFC" }}>
                  <div className="flex items-center gap-2">
                    <span className="font-mono-jb" style={{ fontSize: 11, color: "#1A2B4A", fontWeight: 600 }}>{i.code}</span>
                    <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 700, backgroundColor: i.archiveReason === "rejected" ? "#FEE2E2" : "#E2E8F0", color: i.archiveReason === "rejected" ? "#C8102E" : "#64748B" }}>
                      {i.archiveReason === "rejected" ? "Rejected" : "Cancelled"} · {i.archiveDate}
                    </span>
                  </div>
                  <div className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#0F172A" }}>{i.clientName}</div>
                  <div className="font-dm" style={{ fontSize: 11, color: "#94A3B8" }}>{i.submittedDate} · {i.paymentTerms}</div>
                  {i.archiveReason==='rejected'&&i.archiveNote&&<p className="whitespace-pre-wrap">Rejection reason: {i.archiveNote}</p>}
                  {i.cancellationHistory?.map((request, index) => (
                    <div key={`${request.requestedAt}-${index}`} className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>
                      Cancellation {request.resolution} · requested {request.requestedAt}
                      {request.resolvedAt ? ` · resolved ${request.resolvedAt}` : ""}
                      <div style={{ color: "#475569" }}>Reason: {request.reason}</div>
                    </div>
                  ))}
                  {i.archiveReason === "cancelled" && !i.cancellationHistory?.length && i.archiveNote && (
                    <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>Cancellation reason: {i.archiveNote}</div>
                  )}
                </div>
              ))}
            </div>
          </details>
        )}
      </div>}

      {workspaceSection === "pipeline" && <div className="px-8 py-6">
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 items-start">
          {columns.map((col) => {
            /* Part 4B will provide the payment-verified source for the ready-for-job-order column. */
            const isCollapsibleColumn = col.id === "quotation" || col.id === "readyForJobOrder";
             const colCards = col.id === "readyForJobOrder"
               ? filtered.filter((c) =>
                   !c.pendingCancellation && isReadyForJobOrder(c))
               : filtered.filter((c) => {
                   if (c.pendingCancellation) return false;

                   if (col.id === "quotation") {
                     return (
                       (c.stage === "quotation" && !isLiveQuotationDraft(c)) ||
                       (c.stage === "po" && !isReadyForJobOrder(c))
                     );
                   }

                   return c.stage === col.id ||
                     (col.id === "inquiry" && isLiveQuotationDraft(c));
                 });
            return (
              <div key={col.id} className="rounded-xl border border-slate-200/70 flex flex-col bg-white min-w-0 min-h-0" style={{ maxHeight: 560 }}>
                <div className="px-5 py-4 border-b border-slate-200/70 flex items-center justify-between rounded-t-xl shrink-0" style={{ backgroundColor: "#F4F6F9" }}>
                  <div className="flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: col.tint }} aria-hidden />
                    <h3 className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A", letterSpacing: 0.6 }}>{col.title}</h3>
                  </div>
                  <span className="font-dm px-2 py-0.5 rounded-full bg-white border border-slate-200" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>
                    {live?.loading ? "Loading…" : live?.error && !live.rows ? "Unavailable" : colCards.length}
                  </span>
                </div>

                <div className="flex-1 min-h-0 p-4 flex flex-col gap-3 overflow-y-auto [&>*]:shrink-0" tabIndex={0} aria-label={col.title + " records"} style={{ scrollbarWidth: "thin", scrollbarGutter: "stable" }}>
                  {colCards.length === 0 && (
                    <div className="min-h-[100px] flex items-center justify-center font-dm" style={{ fontSize: 12, color: "#94A3B8" }}>No items</div>
                  )}

                  {colCards.map((c) => (
                    <InquiryCard
                      key={c.id}
                      inquiry={c}
                      isNew={isNewClient(c.clientName)}
                      live={live}
                      onLiveAction={action => setLiveAction({ inquiry: c as LiveInquiry, action })}
                      isReadyForJobOrder={col.id === "readyForJobOrder"}
                      collapsible={isCollapsibleColumn}
                      expanded={!isCollapsibleColumn || ((col.id === "quotation" || col.id === "readyForJobOrder") && expandedCards[col.id] === c.id)}
                      onToggle={() => {
                        if (!isCollapsibleColumn) return;
                        const columnId = col.id === "quotation" ? "quotation" : "readyForJobOrder";
                        setExpandedCards((current) => ({
                          ...current,
                          [columnId]: current[columnId] === c.id ? null : c.id,
                        }));
                      }}
                      onReview={() => setReviewId(c.id)}
                      onViewQuote={() => setViewQuoteId(c.id)}
                      onViewHistoricalQuote={(doc) => setHistoricalQuoteToView({ inquiry: c, doc })}
                      onViewPO={() => setPoViewId(c.id)}
                      onApprovePO={() => setApprovePOId(c.id)}
                      onRejectPO={() => { setRejectPOId(c.id); setPORejectionReason(""); }}
                      onGenerateJO={() => {
                        const existingJO = completedJOs.find((job) => job.id === c.id || job.parentInquiryId === c.id);
                        if (c.joNumber || existingJO) {
                          toast.info("Job Order already exists", { description: existingJO?.joNumber ?? c.joNumber });
                          return;
                        }
                        setGenerateJoId(c.id);
                      }}
                      onGenerateInvoice={() => {
                        const invoiceNo = demo!.orders.generateInvoice(c.id);
                        if (invoiceNo) {
                          setGenerateId(c.id);
                          toast.success("Invoice builder opened", { description: `${invoiceNo} · review before sending` });
                        }
                      }}
                      onViewInvoice={() => setViewInvoiceId(c.id)}
                      onReject={async (reason) => {
                        if (live) { if (await live.reject(c, reason)) toast.success("Inquiry rejected and archived."); return; }
                        if (!(await demo!.orders.rejectInquiry(c.id, reason))) {toast.error('This inquiry could not be rejected. Refresh its state.');return;}
                        demo!.pushNotif({
                          dept: "sales",
                          title: `Inquiry rejected: ${c.code}`,
                          body: `${c.clientName} · Reason: ${reason}`,
                          link: "sales",
                          clientLink: "orders",
                          clientName: c.clientName,
                          recipients: ["sales", "client"],
                        });
                        toast.info("Inquiry rejected", { description: `${c.code} archived · client notified with reason` });
                      }}
                      onAcceptCancel={() => {
                        if (live) { void live.cancel(c, "approved"); return; }
                        demo!.orders.approveCancellation(c.id);
                        demo!.pushNotif({
                          dept: "sales",
                          title: `Cancellation accepted: ${c.code}`,
                          body: `${c.clientName} · order archived as cancelled`,
                          link: "orders",
                          clientName: c.clientName,
                          recipients: ["client"],
                        });
                        toast.success("Cancellation accepted", { description: `${c.code} archived · client notified` });
                      }}
                      onDeclineCancel={() => {
                        if (live) { void live.cancel(c, "declined"); return; }
                        demo!.orders.declineCancellation(c.id);
                        demo!.pushNotif({
                          dept: "sales",
                          title: `Cancellation declined: ${c.code}`,
                          body: `${c.clientName} · please reach out via email to discuss`,
                          link: "orders",
                          clientName: c.clientName,
                          recipients: ["client"],
                        });
                        toast.info("Cancellation declined", { description: `Contact ${c.clientName} via email to discuss` });
                      }}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>}

      {reviewing && (
        <ReviewQuotationModal
          inquiry={reviewing}
          onClose={() => setReviewId(null)}
          onSubmit={(q, bomData, quotationDoc) => {
            demo!.orders.sendQuotation(reviewing.id, q);
            if (bomData) {
              demo!.orders.setBillOfMaterials(reviewing.id, bomData.bom, bomData.costConfig, bomData.unitPrice, bomData.total);
            }
            if (reviewing.products.length > 1) {
              demo!.orders.setProductsCosting(reviewing.id, {
                boms: reviewing.products.map((_, i) => i === (bomData as any)?.productIndex ? bomData?.bom ?? null : reviewing.productsBillOfMaterials?.[i] ?? null),
                configs: reviewing.products.map((_, i) => i === (bomData as any)?.productIndex ? bomData?.costConfig ?? null : reviewing.productsCostConfig?.[i] ?? null),
                unitPrices: reviewing.products.map((_, i) => i === (bomData as any)?.productIndex ? bomData?.unitPrice ?? null : reviewing.productsUnitPrice?.[i] ?? null),
                totals: reviewing.products.map((_, i) => i === (bomData as any)?.productIndex ? bomData?.total ?? null : reviewing.productsQuotedTotal?.[i] ?? null),
              });
            }
            if (quotationDoc) {
              demo!.orders.setQuotationDoc(reviewing.id, quotationDoc);
              demo!.orders.updateInquiry(reviewing.id, {
                downpaymentPercent: quotationDoc.downpaymentPercent,
                downpaymentAmount: quotationDoc.downpaymentAmount,
                downpaymentConfirmed: quotationDoc.downpaymentPercent ? false : undefined,
              });
            }
            const isRevisionResponse = hasPendingRevisionRequest(reviewing);
            /* Keep the prior quote version and mark each pending request as processed with this response. */
            if (isRevisionResponse) {
              const previousVersions = reviewing.quotationHistory ?? [];
              const archivedDoc = reviewing.quotationDoc;
              const newHistory = archivedDoc ? [...previousVersions, archivedDoc] : previousVersions;
              const processedAt = new Date().toISOString();
              const priorRequests = reviewing.revisionRequests ?? (reviewing.revisionNote
                ? [{
                  id: `legacy-revision-${reviewing.id}`,
                  note: reviewing.revisionNote,
                  requestedAt: "",
                  quotationNo: reviewing.quotationDoc?.quotationNo,
                  status: "pending" as const,
                }]
                : []);
              demo!.orders.updateInquiry(reviewing.id, {
                quotationHistory: newHistory,
                revisionNote: undefined,
                revisionRequests: priorRequests.map((request) => request.status === "pending"
                  ? { ...request, status: "processed", processedAt, responseQuotationNo: quotationDoc?.quotationNo }
                  : request),
              });
              demo!.pushNotif({
                dept: "sales",
                title: `📝 Revised quotation sent to ${reviewing.clientName}`,
                body: `${reviewing.code} · v${newHistory.length + 1}${quotationDoc ? ` · ${quotationDoc.quotationNo}` : ""}`,
                link: "orders",
                clientLink: "orders",
                clientName: reviewing.clientName,
                inquiryId: reviewing.id,
                recipients: ["client"],
              });
            }
            demo!.pushNotif({
              dept: "sales",
              title: `Quotation sent: ${quotationDoc?.quotationNo ?? reviewing.code}`,
              body: `${reviewing.clientName} · awaiting PO · ${q.leadTimeDays} day lead time${bomData ? ` · ₱${bomData.unitPrice.toFixed(2)}/unit` : ""}`,
              link: "sales",
              clientLink: "orders",
              clientName: reviewing.clientName,
              inquiryId: reviewing.id,
              recipients: isRevisionResponse
                ? ["owner", "operations", "sales"]
                : ["owner", "operations", "sales", "client"],
            });
            setReviewId(null);
            toast.success(isRevisionResponse ? "Revised quotation sent" : "Quotation sent to client", { description: `${reviewing.clientName} notified in portal${quotationDoc ? ` · ${quotationDoc.quotationNo}` : ""}` });
          }}
        />
      )}

      {historicalQuoteToView && (
        <QuotationPreviewModal
          inquiry={historicalQuoteToView.inquiry}
          doc={historicalQuoteToView.doc}
          vatLabel={quotationVatLabel(historicalQuoteToView.inquiry)}
          total={historicalQuoteToView.doc.total ?? historicalQuoteToView.doc.lineItems.reduce((sum, line) => sum + line.unitPrice * line.qty, 0)}
          preparedBy={historicalQuoteToView.doc.preparedBy || "Enter-Fil"}
          onClose={() => setHistoricalQuoteToView(null)}
        />
      )}

      {viewing?.quotationDoc && (
        <QuotationPreviewModal
          inquiry={viewing}
          doc={viewing.quotationDoc}
          vatLabel={quotationVatLabel(viewing)}
          total={viewing.quotationDoc.total ?? viewing.quotationDoc.lineItems.reduce((sum, line) => sum + line.unitPrice * line.qty, 0)}
          preparedBy={viewing.quotationDoc.preparedBy || "Enter-Fil"}
          onClose={() => setViewQuoteId(null)}
        />
      )}

      {poViewing && (
        <POViewerModal inquiry={poViewing} onClose={() => setPoViewId(null)} />
      )}
      <AlertDialog open={Boolean(approvingPO)} onOpenChange={(open) => { if (!open) setApprovePOId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-syne text-[#1A2B4A]">APPROVE PURCHASE ORDER?</AlertDialogTitle>
            <AlertDialogDescription className="font-dm text-slate-600">
              Approve the latest PO from {approvingPO?.clientName ?? "this client"}? Existing invoice, payment verification, and Job Order requirements will remain in place.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="font-dm">CANCEL</AlertDialogCancel>
            <AlertDialogAction className="font-dm bg-[#16A34A] hover:bg-[#15803D]" onClick={(event) => {
              event.preventDefault();
              if (approvingPO) approvePurchaseOrder(approvingPO);
            }}>APPROVE PO</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {rejectingPO && (
        <ModalShell
          title={`Reject Purchase Order · ${rejectingPO.code}`}
          subtitle={`${rejectingPO.clientName} · ${poNumberForDisplay(rejectingPO) ?? rejectingPO.code}`}
          onClose={() => { setRejectPOId(null); setPORejectionReason(""); }}
        >
          <label className="font-dm mb-2 block" htmlFor="po-rejection-reason" style={{ fontSize: 11, fontWeight: 700, color: "#475569", textTransform: "uppercase" }}>
            Rejection reason (required)
          </label>
          <textarea
            id="po-rejection-reason"
            value={poRejectionReason}
            onChange={(event) => setPORejectionReason(event.target.value)}
            rows={4}
            className="form-input"
            placeholder="Explain what needs to be corrected in the revised PO."
            required
          />
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => { setRejectPOId(null); setPORejectionReason(""); }} className="rounded-md border border-slate-300 px-4 py-2 font-dm text-slate-700" style={{ fontSize: 12, fontWeight: 700 }}>CANCEL</button>
            <button type="button" disabled={!poRejectionReason.trim()} onClick={rejectPurchaseOrder} className="rounded-md px-4 py-2 font-dm text-white disabled:opacity-40" style={{ backgroundColor: "#C8102E", fontSize: 12, fontWeight: 700 }}>REJECT PO</button>
          </div>
        </ModalShell>
      )}

      {generating && (
        <InvoicePreviewModal
          inquiry={generating}
          onClose={() => setGenerateId(null)}
          canSend={!!generating.invoiceNo && !generating.invoiceSentAt}
          onSend={() => sendInvoiceToClient(generating, () => setGenerateId(null))}
        />
      )}
      {showStockRequests && (live ? <RealSalesStockRequests rows={live.rows ?? []} initialRequestId={targetStockRequestId} onClose={() => setShowStockRequests(false)} /> : <StockRequestsModal mode="sales" initialRequestId={targetStockRequestId} onClose={() => setShowStockRequests(false)} />)}
      {liveAction && live && <LiveSalesModal key={`${liveAction.inquiry.id}-${liveAction.action}`} inquiry={liveAction.inquiry} action={liveAction.action} confirmedInvoice={live.invoiceActions[liveAction.inquiry.id]?.invoice} onClose={() => setLiveAction(null)} onSaved={() => void live.refreshOrder(liveAction.inquiry.id)} renderJO={(inquiry, footer, context) => <GenerateJOModal inquiry={inquiry} real={{ footer, ...context }} onClose={() => setLiveAction(null)} onConfirm={() => {}} />} />}
      {generatingJO && (
        <GenerateJOModal
          inquiry={generatingJO}
          onClose={() => setGenerateJoId(null)}
          onConfirm={(data) => {
            const jobOrders = Array.isArray(data) ? data : [data];
            const materialRequirements = jobOrders.map((job, index) => ({
              joNumber: job.joNumber,
              quantity: generatingJO.products[index]?.qty ?? 0,
              bom: resolveProductBOM(generatingJO, index),
              alreadyDeducted: completedJOs.some((existingJO) =>
                existingJO.joNumber === job.joNumber && existingJO.inventoryDeducted
              ),
            }));
            const validationResults = demo!.materials.validateGeneratedJOs(materialRequirements);
            const validationWarnings = validationResults
              .filter((result) => result.status !== "ready" && result.status !== "already-deducted")
              .map((result) => {
                const detail = result.details?.join("; ");
                if (result.status === "no-bom") return `${result.joNumber}: no BOM is associated with this product; inventory was not deducted`;
                return `${result.joNumber}: ${result.status}${detail ? ` — ${detail}` : ""}`;
              });
            if (validationWarnings.length > 0) {
              toast.error("Cannot generate Job Order: inventory requirements could not be met", {
                description: validationWarnings.join(" · "),
                duration: 10000,
              });
              return;
            }

            const createdIds = demo!.orders.finalizeProductJOs(generatingJO.id, jobOrders);
            if (createdIds.length === 0) {
              toast.info("Job Order already exists", { description: `${generatingJO.code} has already been submitted to Production` });
              setGenerateJoId(null);
              return;
            }
            const deductionResults = demo!.materials.deductForGeneratedJOs(materialRequirements);
            deductionResults.forEach((result) => {
              if (result.status === "deducted" || result.status === "already-deducted") {
                demo!.orders.markInventoryDeducted(result.joNumber);
              }
            });
            const deductionWarnings = deductionResults
              .filter((result) => result.status !== "deducted" && result.status !== "already-deducted")
              .map((result) => {
                const detail = result.details?.join("; ");
                if (result.status === "no-bom") return `${result.joNumber}: no BOM is associated with this product; inventory was not deducted`;
                return `${result.joNumber}: ${result.status}${detail ? ` — ${detail}` : ""}`;
              });
            if (deductionWarnings.length > 0) {
              toast.error("Inventory deduction was not completed for all Job Orders", {
                description: deductionWarnings.join(" · "),
                duration: 10000,
              });
            }
            const joNumbers = jobOrders.map((job) => job.joNumber);
            demo!.pushNotif({
              dept: "production",
              title: `Job Order created: ${joNumbers.join(", ")}`,
              body: `${generatingJO.clientName} · ${generatingJO.code} · ${generatingJO.products.reduce((sum, product) => sum + product.qty, 0)} pcs · submitted to Production`,
              link: "production",
              recipients: ["owner", "operations", "production"],
            });
            toast.success("JOB ORDER CREATED", { description: `${joNumbers.join(", ")} has been created and submitted to Production.` });
            setGenerateJoId(null);
          }}
        />
      )}
      {viewingInvoice && (
        <InvoicePreviewModal
          inquiry={viewingInvoice}
          onClose={() => setViewInvoiceId(null)}
          canSend={!!viewingInvoice.invoiceNo && !viewingInvoice.invoiceSentAt}
          onSend={() => sendInvoiceToClient(viewingInvoice, () => setViewInvoiceId(null))}
        />
      )}
      {showNewInquiry && (
        <ManagementNewInquiryModal
          onClose={() => setShowNewInquiry(false)}
          onSubmit={(data) => {
            const code = demo!.orders.addInquiry(data);
            setShowNewInquiry(false);
            toast.success(`${code} created`, { description: `Inquiry for ${data.clientName} added to pipeline` });
          }}
        />
      )}
    </div>
  );
}

/* ---- Inquiry Card with collapsible product list ---- */
function InquiryCard({ inquiry, isNew, isReadyForJobOrder, collapsible, expanded, onToggle, onReview, onViewQuote, onViewHistoricalQuote, onViewPO, onApprovePO, onRejectPO, onGenerateJO, onGenerateInvoice, onViewInvoice, onReject, onAcceptCancel, onDeclineCancel, live, onLiveAction }: {
  live?: OriginalSalesAdapter; onLiveAction?: (action: string) => void;
  inquiry: Inquiry; isNew: boolean; isReadyForJobOrder: boolean; collapsible: boolean; expanded: boolean; onToggle: () => void; onReview: () => void; onViewQuote: () => void; onViewHistoricalQuote: (doc: QuotationDoc) => void; onViewPO: () => void; onApprovePO: () => void; onRejectPO: () => void; onGenerateJO: () => void; onGenerateInvoice: () => void; onViewInvoice: () => void; onReject: (reason: string) => void; onAcceptCancel: () => void; onDeclineCancel: () => void;
}) {
  const cardElement=useRef<HTMLElement|null>(null);
  const watchOrder=live?.details.watchOrder;
  const detailScope=live?.details.scope;
  useEffect(()=>{
    if(!watchOrder||!cardElement.current)return;
    let release:(()=>void)|undefined;
    const observe=new IntersectionObserver(entries=>{
      if(entries.some(entry=>entry.isIntersecting)){if(!release)release=watchOrder(inquiry.id);}
      else {release?.();release=undefined;}
    },{rootMargin:'100px'});
    observe.observe(cardElement.current);
    return()=>{observe.disconnect();release?.();};
  },[watchOrder,inquiry.id,detailScope]);
  const [open, setOpen] = useState(false);
  const [confirmReject, setConfirmReject] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const demoRejectionLock=useRef(false);
  const [demoRejecting,setDemoRejecting]=useState(false);
  const total = live ? 0 : quotationTotal(inquiry);
  const payment = paymentState(inquiry);
  const verifiedPaymentRecords = verifiedPayments(inquiry);
  const latestVerifiedPayment = verifiedPaymentRecords[verifiedPaymentRecords.length - 1];
  const verifiedTypeLabel = latestVerifiedPayment?.paymentType === "DOWNPAYMENT" ? "DOWNPAYMENT"
    : latestVerifiedPayment?.paymentType === "BALANCE_PAYMENT" ? "BALANCE PAYMENT"
    : latestVerifiedPayment?.paymentType === "FULL_PAYMENT" ? "FULL PAYMENT"
    : payment.requiredDownpaymentAmount > 0 ? "DOWNPAYMENT" : "FULL PAYMENT";
  const isDownpaymentPending = inquiry.stage === "po" && inquiry.poReceived && !isReadyForJobOrder
    && payment.requiredDownpaymentAmount > 0 && payment.downpaymentStatus !== "COMPLETE";
  const isAwaitingClientPayment = inquiry.stage === "po" && inquiry.poReceived && !isReadyForJobOrder
    && !!inquiry.invoiceNo && !!inquiry.invoiceSentAt;
  const isGenerateInvoicePending = inquiry.stage === "po" && inquiry.poReceived && !inquiry.invoiceNo;
  const isExpandedContentVisible = !collapsible || expanded;
  const poStatus = inquiry.stage === "po" && hasPORecord(inquiry) ? poReviewStatus(inquiry) : undefined;
  const showRevisionBadge = hasPendingRevisionRequest(inquiry)
    && !(isExpandedContentVisible && inquiry.stage === "quotation" && !hasPORecord(inquiry));
  const showPaymentVerifiedBadge = isReadyForJobOrder
    && !isExpandedContentVisible;
  const showPOStatusBadge = inquiry.stage === "po" && hasPORecord(inquiry)
    && !(isExpandedContentVisible && (poStatus === "Approved" || poStatus === "Rejected"));
  const showInvoiceAwaitingPaymentBadge = isAwaitingClientPayment
    && !(isExpandedContentVisible && hasPORecord(inquiry) && inquiry.poFileName);
  const showQuotationAwaitingPOBadge = inquiry.stage === "quotation" && !hasPORecord(inquiry)
    && !hasPendingRevisionRequest(inquiry) && !isExpandedContentVisible;
  const showDownpaymentPendingBadge = isDownpaymentPending
    && !(isExpandedContentVisible && hasPORecord(inquiry) && inquiry.poFileName
      && (inquiry.downpaymentPercent ?? 0) > 0 && payment.downpaymentStatus !== "COMPLETE");
  const hasVisibleStatusBadges = !inquiry.pendingCancellation && (
    showRevisionBadge || showPaymentVerifiedBadge || showPOStatusBadge
    || showInvoiceAwaitingPaymentBadge || showQuotationAwaitingPOBadge || showDownpaymentPendingBadge
  );
  const cardBorderColor = inquiry.pendingCancellation ? "#FBBF24"
    : inquiry.urgent ? "#FECACA"
    : isReadyForJobOrder ? "#BBF7D0"
    : isDownpaymentPending || isGenerateInvoicePending ? "#FDBA74"
    : isAwaitingClientPayment ? "#FDE68A"
    : inquiry.stage === "po" && inquiry.poReceived ? "#BBF7D0"
    : "#E2E8F0";

  return (
    <article
      ref={cardElement}
      onClick={(event) => {
        if (!collapsible || (event.target instanceof Element && event.target.closest("button, a, input, textarea, select"))) return;
        onToggle();
      }}
      className={`rounded-lg border bg-white p-5 hover:shadow-sm transition-all ${collapsible ? "cursor-pointer" : ""}`}
      style={{ borderColor: cardBorderColor, borderWidth: inquiry.pendingCancellation ? 2 : 1 }}
    >
      {/* Pending cancellation banner */}
      {inquiry.pendingCancellation && (
        <div className="rounded-md p-3 mb-3" style={{ backgroundColor: "#FFFBEB", border: "1.5px solid #FDE68A" }}>
          <div className="flex items-center gap-2 mb-1">
            <span style={{ fontSize: 14 }}>⏳</span>
            <span className="font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#92400E", letterSpacing: 0.4, textTransform: "uppercase" }}>Cancellation Requested by {inquiry.pendingCancellation.requestedBy === "client" ? "Client" : "Management"}</span>
          </div>
          <div className="font-dm mb-2" style={{ fontSize: 12, color: "#92400E" }}>Reason: <span style={{ fontWeight: 600 }}>{inquiry.pendingCancellation.reason}</span></div>
          <div className="font-dm mb-2" style={{ fontSize: 11, color: "#B45309" }}>Requested {inquiry.pendingCancellation.requestedAt}</div>
          <div className="flex items-center gap-2">
            <button onClick={onAcceptCancel} className="font-dm flex items-center gap-1 px-2.5 py-1.5 rounded-md text-white" style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#C8102E" }}>
              <CheckCircle2 size={11} /> Accept Cancel
            </button>
            <button onClick={onDeclineCancel} className="font-dm flex items-center gap-1 px-2.5 py-1.5 rounded-md border" style={{ fontSize: 11, fontWeight: 700, color: "#475569", borderColor: "#CBD5E1" }}>
              <X size={11} /> Decline
            </button>
            <span className="font-dm ml-auto" style={{ fontSize: 10, color: "#92400E", fontStyle: "italic" }}>If decline, contact client via email</span>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between mb-3 gap-2">
        <span className="font-mono-jb" style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}>{inquiry.code}</span>
        <div className="flex items-center gap-2">
          {inquiry.urgent && (
            <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.4, backgroundColor: "#FEE2E2", color: "#C8102E" }}>🚨 RUSH</span>
          )}
          {isNew && inquiry.stage === "inquiry" && (
            <span className="font-syne px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.5, backgroundColor: "#FFEDD5", color: "#9A3412" }}>
              NEW CLIENT
            </span>
          )}
          {total > 0 && (
            <span className="font-syne" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>₱{total.toLocaleString("en-PH")}</span>
          )}
          {collapsible && (
            <button
              type="button"
              onClick={onToggle}
              className="flex items-center justify-center rounded-full p-1 hover:bg-slate-100"
              style={{ color: "#64748B" }}
              aria-label={expanded ? "Collapse order details" : "Expand order details"}
              aria-expanded={expanded}
            >
              {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
          )}
        </div>
      </div>

      <div className="font-dm mb-1.5" style={{ fontSize: 14, fontWeight: 600, color: "#0F172A" }}>{inquiry.clientName}</div>
      <div className="font-dm mb-2" style={{ fontSize: 12, color: "#64748B" }}>{inquiry.contactPerson} · {inquiry.paymentTerms}</div>
      <div className={`flex flex-col items-start gap-2 ${!collapsible || expanded ? "mb-4" : ""}`}>
        {collapsible && !expanded ? (
          <span className="font-dm px-2.5 py-1 rounded-full flex items-center gap-1" style={{ fontSize: 11, fontWeight: 700, color: "#92400E", backgroundColor: "#FEF3C7" }}>
            {live && !(inquiry as LiveInquiry).salesDetail ? live.details.errors[inquiry.id] ? "Product details unavailable" : `${(inquiry as LiveInquiry).salesRecord.itemCount ?? "Unavailable"} product(s)` : `${inquiry.products.length} ${inquiry.products.length === 1 ? "product" : "products"}`}
          </span>
        ) : (
          <button
            onClick={() => setOpen((v) => !v)}
            className="font-dm px-2.5 py-1 rounded-full flex items-center gap-1"
            style={{ fontSize: 11, fontWeight: 700, color: "#92400E", backgroundColor: "#FEF3C7" }}
          >
            {live && !(inquiry as LiveInquiry).salesDetail ? live.details.errors[inquiry.id] ? "Product details unavailable" : `${(inquiry as LiveInquiry).salesRecord.itemCount ?? "Unavailable"} product(s)` : `${inquiry.products.length} ${inquiry.products.length === 1 ? "product" : "products"}`}
            {open ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        )}
        {live ? <SalesCardStatusLabels inquiry={inquiry as LiveInquiry} unavailable={Boolean(live.details.errors[inquiry.id])} /> : hasVisibleStatusBadges && (
          <div className="flex flex-col items-start gap-1.5">
            {showRevisionBadge && (
              <span className="font-dm px-2.5 py-1 rounded-full" style={{ fontSize: 10, fontWeight: 800, color: "#92400E", backgroundColor: "#FEF3C7" }}>
                REVISION REQUESTED
              </span>
            )}
            {showPaymentVerifiedBadge && (
              <span className="font-dm px-2 py-1 rounded-full" style={{ fontSize: 10, fontWeight: 700, color: "#15803D", backgroundColor: "#F0FDF4" }}>PAYMENT VERIFIED</span>
            )}
            {showPOStatusBadge && (
              <span className="font-dm px-2 py-1 rounded-full" style={{
                fontSize: 10,
                fontWeight: 700,
                color: poStatus === "Approved" ? "#166534" : poStatus === "Rejected" ? "#991B1B" : "#1D4ED8",
                backgroundColor: poStatus === "Approved" ? "#DCFCE7" : poStatus === "Rejected" ? "#FEE2E2" : "#DBEAFE",
              }}>PO {poStatus?.toUpperCase()}</span>
            )}
            {showInvoiceAwaitingPaymentBadge && (
              <span className="font-dm px-2 py-1 rounded-full" style={{ fontSize: 10, fontWeight: 700, color: "#92400E", backgroundColor: "#FFFBEB" }}>INVOICE SENT · AWAITING CLIENT PAYMENT</span>
            )}
            {showQuotationAwaitingPOBadge && (
              <span className="font-dm px-2 py-1 rounded-full" style={{ fontSize: 10, fontWeight: 700, color: "#92400E", backgroundColor: "#FFFBEB" }}>
                QUOTATION SENT · AWAITING CLIENT PO
              </span>
            )}
            {showDownpaymentPendingBadge && (
              <span className="font-dm px-2 py-1 rounded-full" style={{ fontSize: 10, fontWeight: 700, color: "#C2410C", backgroundColor: "#FFF7ED" }}>REQUIRED DOWNPAYMENT PENDING</span>
            )}
          </div>
        )}
      </div>
      <div
        className={`grid transition-[grid-template-rows] duration-200 ease-in-out ${!collapsible || expanded ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}
        inert={collapsible && !expanded ? "" : undefined}
      >
        <div className="min-h-0 overflow-hidden">
          <div className={collapsible ? "pt-2" : ""}>
      {inquiry.urgent && inquiry.dueDate && (
        <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 600, color: "#C8102E" }}>⏰ Required by: {inquiry.dueDate}</div>
      )}

      <div className="flex flex-col items-start mb-4 gap-2">
        {((inquiry.stage === "quotation" || inquiry.stage === "po") && (inquiry.quotationDoc || inquiry.quotation))
          || (inquiry.stage === "po" && hasPORecord(inquiry) && inquiry.poFileName) ? (
          <div className="flex flex-wrap items-center gap-2">
            {!live && (inquiry.stage === "quotation" || inquiry.stage === "po") && inquiry.quotationDoc && (
              <button onClick={onViewQuote} className="font-dm flex items-center gap-1 px-2.5 py-1.5 rounded-md hover:bg-red-50" style={{ fontSize: 11, fontWeight: 600, color: "#C8102E", border: "1px solid #FECACA" }}>
                <FileText size={12} /> View Quotation
              </button>
            )}
            {!live && inquiry.stage === "po" && hasPORecord(inquiry) && inquiry.poFileName && (
              <button onClick={onViewPO} className="font-dm flex items-center gap-1 px-2.5 py-1.5 rounded-md hover:bg-green-50" style={{ fontSize: 11, color: "#16A34A", fontWeight: 700, border: "1px solid #BBF7D0" }} title="View client-submitted PO">
                <Eye size={11} /> View PO
              </button>
            )}
          </div>
        ) : null}
      </div>

      {open && (
        <div className="rounded-md mb-4 p-2.5 flex flex-col gap-1.5" style={{ backgroundColor: "#F8FAFC" }}>
          {inquiry.products.map((p, i) => (
            <div key={p.id} className="font-dm flex items-start justify-between gap-2" style={{ fontSize: 12 }}>
              <span style={{ color: "#0F172A" }}>
                <span style={{ fontWeight: 700 }}>#{i + 1} {p.filterName || p.type}</span>
                {p.oem && <span style={{ color: "#64748B" }}> · {p.oem}</span>}
              </span>
              <span style={{ color: "#475569", fontWeight: 600, whiteSpace: "nowrap" }}>×{p.qty}</span>
            </div>
          ))}
        </div>
      )}

      {live ? <LiveSalesCardActions inquiry={inquiry as LiveInquiry} adapter={live} onAction={onLiveAction!} onReject={onReject} /> : <>
      {(inquiry.stage === "inquiry" || inquiry.stage === "quotation")
        && ((inquiry.revisionRequests?.length ?? 0) > 0 || inquiry.revisionNote || (inquiry.quotationHistory?.length ?? 0) > 0) && (
        <div className="mb-4"><QuotationHistoryPanel>
          {(inquiry.revisionRequests?.length
            ? inquiry.revisionRequests
            : inquiry.revisionNote
              ? [{ id: "legacy-revision", note: inquiry.revisionNote, requestedAt: "", quotationNo: inquiry.quotationDoc?.quotationNo, status: "pending" as const }]
              : []
          ).map((request, index) => (
            <div key={request.id} className={index ? "mt-2 border-t border-amber-200 pt-2" : ""}>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-dm" style={{ fontSize: 11, color: "#78350F" }}>
                <span style={{ fontWeight: 800 }}>Request #{index + 1} · {request.status === "pending" ? "Revision Requested" : "Processed"}</span>
                <span>{request.requestedAt ? new Date(request.requestedAt).toLocaleString() : "Date unavailable"}</span>
                <span>Quotation: {request.quotationNo ?? "Current quotation"}</span>
                {request.processedAt && <span>Processed {new Date(request.processedAt).toLocaleString()}</span>}
                {request.responseQuotationNo && <span>Response: {request.responseQuotationNo}</span>}
              </div>
              <div className="mt-1 font-dm" style={{ fontSize: 12, color: "#0F172A" }}>{request.note}</div>
            </div>
          ))}
          {!!inquiry.quotationHistory?.length && (
            <div className="mt-3 border-t border-amber-200 pt-2">
              <div className="mb-2 font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#78350F" }}>Previous Quotation Documents</div>
              <div className="flex flex-wrap gap-2">
                {inquiry.quotationHistory.map((doc, index) => {
                  const isAvailable = Boolean(
                    doc
                    && typeof doc.quotationNo === "string"
                    && doc.quotationNo.trim()
                    && Array.isArray(doc.lineItems)
                  );
                  return (
                    <button
                      key={`${doc?.quotationNo ?? "unavailable"}-${doc?.date ?? ""}-${index}`}
                      type="button"
                      disabled={!isAvailable}
                      onClick={() => {
                        if (isAvailable) onViewHistoricalQuote(doc);
                      }}
                      className="rounded border border-amber-300 bg-white px-2.5 py-1.5 font-dm hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-60"
                      style={{ fontSize: 11, fontWeight: 700, color: "#78350F" }}
                      title={isAvailable ? `Open previous quotation version ${index + 1}` : "This previous quotation document is unavailable"}
                    >
                      {isAvailable ? `View ${doc.quotationNo} · Version ${index + 1}` : `Previous quotation version ${index + 1} unavailable`}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </QuotationHistoryPanel></div>
      )}

      {!inquiry.archived && inquiry.stage === "inquiry" && (
        <button
          onClick={onReview}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-white font-dm hover:opacity-90"
          style={{ backgroundColor: "#1A2B4A", fontSize: 12, fontWeight: 700, letterSpacing: 0.4 }}
        >
          <Calculator size={13} /> REVIEW &amp; SEND QUOTATION <ArrowRight size={14} />
        </button>
      )}
      {!inquiry.pendingCancellation && inquiry.stage === "quotation" && hasPendingRevisionRequest(inquiry) && (
        <button
          onClick={onReview}
          className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-white font-dm hover:opacity-90 mb-2"
          style={{ backgroundColor: "#D97706", fontSize: 12, fontWeight: 700, letterSpacing: 0.4 }}
          title={`Client note: ${inquiry.revisionNote ?? inquiry.revisionRequests?.find((request) => request.status === "pending")?.note ?? ""}`}
        >
          📝 Review Revision Request →
        </button>
      )}
      {!inquiry.pendingCancellation && inquiry.stage === "quotation" && !hasPORecord(inquiry) && (
        <div className="w-full rounded-md px-3 py-2 font-dm text-center" style={{ backgroundColor: "#FFFBEB", border: "1px solid #FDE68A", fontSize: 11, fontWeight: 700, color: "#92400E" }}>
          {hasPendingRevisionRequest(inquiry) ? "REVISION REQUESTED · AWAITING SALES REVIEW" : "QUOTATION SENT · AWAITING CLIENT PO"}
        </div>
      )}
      {!inquiry.pendingCancellation && inquiry.stage === "po" && hasPORecord(inquiry) && poReviewStatus(inquiry) === "Pending Sales Review" && (
        <div className="flex gap-2">
          <button onClick={onApprovePO} className="flex-1 flex items-center justify-center gap-2 rounded-md px-3 py-2 font-dm text-white hover:opacity-90" style={{ backgroundColor: "#16A34A", fontSize: 12, fontWeight: 700 }}>
            <CheckCircle2 size={13} /> APPROVE PO
          </button>
          <button onClick={onRejectPO} className="flex-1 flex items-center justify-center gap-2 rounded-md border border-red-200 px-3 py-2 font-dm hover:bg-red-50" style={{ color: "#C8102E", fontSize: 12, fontWeight: 700 }}>
            <X size={13} /> REJECT PO
          </button>
        </div>
      )}
      {!inquiry.pendingCancellation && inquiry.stage === "po" && hasPORecord(inquiry) && poReviewStatus(inquiry) === "Rejected" && (
        <div className="w-full mb-3 rounded-md px-3 py-2.5" style={{ backgroundColor: "#FEF2F2", border: "1.5px solid #FECACA", color: "#991B1B", fontSize: 12, fontWeight: 800, letterSpacing: 0.4 }}>
          PO REJECTED · RESUBMISSION REQUIRED
        </div>
      )}
      {!inquiry.pendingCancellation && inquiry.stage === "po" && hasPORecord(inquiry) && poReviewStatus(inquiry) === "Approved" && (
        <div className="w-full mb-3 rounded-md px-3 py-2.5" style={{ backgroundColor: "#F0FDF4", border: "1.5px solid #86EFAC", color: "#15803D", fontSize: 12, fontWeight: 800, letterSpacing: 0.4 }}>
          ✓ PO APPROVED
        </div>
      )}
      {(inquiry.poSubmissions?.length ?? 0) > 0 && (
        <div className="mt-3 rounded-md border border-slate-200 bg-slate-50 p-3">
          <div className="font-dm mb-2" style={{ fontSize: 10, fontWeight: 800, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>PO Submission History</div>
          <div className="flex flex-col gap-2">
            {inquiry.poSubmissions?.map((submission, index) => (
              <div key={submission.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 font-dm" style={{ fontSize: 11, color: "#475569" }}>
                <span style={{ fontWeight: 700 }}>#{index + 1}{index === (inquiry.poSubmissions?.length ?? 0) - 1 ? " · Latest" : ""} · {submission.poNumber} · {submission.fileName}</span>
                <span>{new Date(submission.submittedAt).toLocaleString()}</span>
                <span className="rounded-full px-2 py-0.5" style={{
                  backgroundColor: submission.status === "Approved" ? "#DCFCE7" : submission.status === "Rejected" ? "#FEE2E2" : "#DBEAFE",
                  color: submission.status === "Approved" ? "#166534" : submission.status === "Rejected" ? "#991B1B" : "#1D4ED8",
                  fontSize: 10,
                  fontWeight: 800,
                }}>{submission.status}</span>
                {submission.fileDataUrl && (
                  <a href={submission.fileDataUrl} target="_blank" rel="noreferrer" download={submission.fileName} className="font-dm underline" style={{ color: "#1A2B4A", fontWeight: 700 }}>View / Download</a>
                )}
                {submission.rejectionReason && <span className="w-full" style={{ color: "#991B1B" }}>Reason: {submission.rejectionReason}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
      {isReadyForJobOrder && !inquiry.pendingCancellation && (
        <div className="flex flex-col gap-3">
          <div className="rounded-md p-3.5" style={{ backgroundColor: "#F0FDF4", border: "1.5px solid #86EFAC" }}>
            <div className="font-dm flex items-center gap-1.5" style={{ fontSize: 11, fontWeight: 800, color: "#15803D", letterSpacing: 0.4 }}>
              ✓ PAYMENT VERIFIED
            </div>
            <div className="font-dm mt-1" style={{ fontSize: 11, color: "#166534" }}>
              Invoice: <strong>{inquiry.invoiceNo}</strong>
            </div>
            <div className="font-dm mt-1" style={{ fontSize: 11, color: "#166534" }}>
              Payment: <strong>{verifiedTypeLabel}</strong> · Verified: <strong>{peso(payment.totalVerifiedPayments)}</strong>
            </div>
            <div className="font-dm mt-1" style={{ fontSize: 11, color: "#166534" }}>
              Remaining Balance: <strong>{peso(payment.remainingInvoiceBalance)}</strong>
            </div>
          </div>
        </div>
      )}
      {!inquiry.pendingCancellation && inquiry.stage === "po" && !isReadyForJobOrder && hasPORecord(inquiry) && inquiry.poFileName && inquiry.poReceived && (
        <>
          {/* ── Downpayment Banner ── */}
          {(inquiry.downpaymentPercent ?? 0) > 0 && (
            <div className="mb-2 rounded-md p-3" style={{ backgroundColor: payment.downpaymentStatus === "COMPLETE" ? "#F0FDF4" : "#FFF7ED", border: `1.5px solid ${payment.downpaymentStatus === "COMPLETE" ? "#86EFAC" : "#FDBA74"}` }}>
              <div className="font-dm flex items-center gap-1.5 mb-1" style={{ fontSize: 11, fontWeight: 800, color: payment.downpaymentStatus === "COMPLETE" ? "#15803D" : "#C2410C", letterSpacing: 0.4, textTransform: "uppercase" }}>
                {payment.downpaymentStatus === "COMPLETE" ? "✅ Required Downpayment Verified" : "⏳ Required Downpayment Pending"}
              </div>
              <div className="font-dm" style={{ fontSize: 12, color: payment.downpaymentStatus === "COMPLETE" ? "#166534" : "#9A3412" }}>
                {inquiry.downpaymentPercent}% of total
                {inquiry.downpaymentAmount ? ` = ₱${inquiry.downpaymentAmount.toLocaleString("en-PH")}` : ""}
              </div>
              {payment.verifiedDownpaymentAmount > 0 && payment.downpaymentStatus !== "COMPLETE" && (
                <div className="font-dm mt-1" style={{ fontSize: 10, color: "#C2410C" }}>
                  Verified so far: {peso(payment.verifiedDownpaymentAmount)} · Remaining: {peso(payment.remainingDownpayment)}
                </div>
              )}
              {payment.downpaymentStatus === "COMPLETE" && (
                <div className="font-dm mt-1" style={{ fontSize: 10, color: "#64748B" }}>
                  Accounting verification complete · balance may remain payable
                </div>
              )}
            </div>
          )}
          {inquiry.invoiceNo ? (
            <div className="rounded-md mt-3 p-3.5" style={{ backgroundColor: "#F0FDF4", border: "1.5px solid #86EFAC" }}>
              {!!inquiry.invoiceNo && !!inquiry.invoiceSentAt && (
                <div className="font-dm flex items-center gap-1.5" style={{ fontSize: 11, fontWeight: 800, color: "#15803D", letterSpacing: 0.4 }}>
                  ✓ INVOICE SENT
                </div>
              )}
              <div className="font-dm flex items-center gap-1.5" style={{ fontSize: 11, fontWeight: 800, color: "#15803D", letterSpacing: 0.4 }}>
                ✓ INVOICE GENERATED
              </div>
              <div className="font-mono-jb mt-1" style={{ fontSize: 12, fontWeight: 700, color: "#166534" }}>{inquiry.invoiceNo}</div>
              <div className="font-syne" style={{ fontSize: 15, fontWeight: 800, color: "#0F172A" }}>{peso(inquiry.invoiceAmount ?? total)}</div>
              {!!inquiry.invoiceNo && !!inquiry.invoiceSentAt ? (
                <div className="font-dm mt-1" style={{ fontSize: 10, fontWeight: 700, color: "#92400E", letterSpacing: 0.35 }}>INVOICE SENT · AWAITING CLIENT PAYMENT</div>
              ) : (
                <>
                  <div className="font-dm mt-1" style={{ fontSize: 10, fontWeight: 700, color: "#92400E", letterSpacing: 0.35 }}>DRAFT — NOT SENT</div>
                  <div className="font-dm mt-1" style={{ fontSize: 10, fontWeight: 700, color: "#166534", letterSpacing: 0.35 }}>READY FOR SALES REVIEW</div>
                </>
              )}
              <button onClick={onViewInvoice} className="w-full mt-2 rounded-md px-3 py-2 font-dm" style={{ backgroundColor: "#FFFFFF", border: "1px solid #86EFAC", color: "#166534", fontSize: 11, fontWeight: 800 }}>VIEW INVOICE</button>
            </div>
          ) : inquiry.poStatus === "Approved" ? (
            <button
              onClick={onGenerateInvoice}
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-md text-white font-dm hover:opacity-90"
              style={{ backgroundColor: "#D97706", fontSize: 12, fontWeight: 700, letterSpacing: 0.5 }}
            >
              <FileText size={14} strokeWidth={2.5} /> GENERATE INVOICE <ArrowRight size={14} strokeWidth={2.5} />
            </button>
          ) : null}
        </>
      )}

      {/* Reject inquiry — only on New Inquiry stage. Prominent red button with warning icon. */}
      {!inquiry.pendingCancellation && inquiry.stage === "inquiry" && (
        <div className="mt-2 pt-2 border-t border-slate-100">
          {!confirmReject ? (
            <button
              onClick={() => setConfirmReject(true)}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md font-dm border-2 hover:bg-red-50 transition-colors"
              style={{ fontSize: 11, fontWeight: 700, color: "#C8102E", borderColor: "#FECACA", backgroundColor: "#FFFFFF", letterSpacing: 0.4 }}
            >
              <AlertTriangle size={12} strokeWidth={2.5} /> REJECT INQUIRY
            </button>
          ) : (
            <div className="rounded-md p-2.5 flex flex-col gap-2" style={{ backgroundColor: "#FEF2F2", border: "1.5px solid #FECACA" }}>
              <div className="flex items-center gap-1.5">
                <AlertTriangle size={12} style={{ color: "#C8102E" }} />
                <span className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#991B1B" }}>Reason for rejection (required)</span>
              </div>
              <textarea
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Specs cannot be produced · client unreachable · price negotiation failed"
                rows={2}
                className="font-dm px-2 py-1.5 rounded border border-red-200 outline-none focus:border-red-400 bg-white resize-none"
                style={{ fontSize: 11, color: "#0F172A" }}
              />
              <div className="flex items-center justify-end gap-2">
                <button onClick={() => { setConfirmReject(false); setRejectReason(""); }} className="font-dm px-2 py-1 rounded hover:bg-white" style={{ fontSize: 11, color: "#64748B" }}>Cancel</button>
                <button
                  onClick={async () => {
                    if(demoRejectionLock.current)return;
                    if (!rejectReason.trim() || !rejectReason.isWellFormed() || [...rejectReason.trim()].length>1000) { toast.error('Enter a reason of 1 to 1000 Unicode characters.'); return; }
                    demoRejectionLock.current=true;setDemoRejecting(true);
                    try {await onReject(rejectReason.trim());}
                    finally {demoRejectionLock.current=false;setDemoRejecting(false);}
                  }}
                  disabled={demoRejecting || !rejectReason.trim()}
                  className="font-dm px-2.5 py-1 rounded text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1"
                  style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#C8102E" }}
                >
                  <AlertTriangle size={10} /> Reject &amp; Notify Client
                </button>
              </div>
            </div>
          )}
        </div>
      )}
      </>}
          </div>
        </div>
      </div>
    </article>
  );
}

/* ---- Review & Send Quotation Modal (with Raw Materials Plan) ---- */
function ManagementNewInquiryModal({ onClose, onSubmit }: {
  onClose: () => void;
  onSubmit: (data: { clientName: string; contactPerson: string; paymentTerms: "15-Day Terms" | "30-Day Terms"; generalNotes: string; products: ProductLine[]; urgent?: boolean; dueDate?: string; inquirySketch?: string }) => void;
}) {
  const [clientName, setClientName] = useState("");
  const [contactPerson, setContactPerson] = useState("");
  const [paymentTerms, setPaymentTerms] = useState<"15-Day Terms" | "30-Day Terms">("30-Day Terms");
  const [generalNotes, setGeneralNotes] = useState("");
  /* Section A3/A4 — type code from FILTER_TYPES catalogue + filterName + dynamic dimensions */
  const [filterType, setFilterType] = useState("AIRFIL");
  const [filterName, setFilterName] = useState("");
  const [dims, setDims] = useState<Record<string, string>>({});
  const [media, setMedia] = useState("");
  const [innerCore, setInnerCore] = useState("");
  const [oem, setOem] = useState("");
  const [qty, setQty] = useState(10);
  const [sketchFile, setSketchFile] = useState<string | null>(null);
  const [isRush, setIsRush] = useState(false);
  const [rushDate, setRushDate] = useState("");

  const group = groupForType(filterType);
  const dimensionList = GROUP_TEMPLATES[group].dimensions;

  const submit = () => {
    if (!clientName.trim()) { toast.error("Client name required"); return; }
    if (!contactPerson.trim()) { toast.error("Contact person required"); return; }
    if (filterName.trim().length < 3) { toast.error("Filter name (≥3 characters) required"); return; }
    if (qty < 10) { toast.error("Minimum order quantity is 10 pcs"); return; }
    if (isRush && !rushDate.trim()) { toast.error("Required delivery date needed for rush order"); return; }
    const product: ProductLine = { id: "p1", type: filterType, filterName: filterName.trim(), ...dims, media, innerCore, oem, qty };
    onSubmit({
      clientName, contactPerson, paymentTerms, generalNotes,
      products: [product],
      urgent: isRush,
      dueDate: isRush ? rushDate : undefined,
      inquirySketch: sketchFile ?? undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.6)" }} onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-2xl flex flex-col" style={{ boxShadow: "0 24px 48px rgba(0,0,0,0.3)", maxHeight: "90vh" }} onClick={e => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between" style={{ backgroundColor: "#1A2B4A" }}>
          <div>
            <h3 className="font-syne" style={{ fontSize: 18, fontWeight: 700, color: "white" }}>+ New Inquiry</h3>
            <p className="font-dm mt-0.5" style={{ fontSize: 12, color: "rgba(255,255,255,0.6)" }}>Create a new inquiry on behalf of a client — will appear in the pipeline immediately</p>
          </div>
          <button onClick={onClose} className="w-8 h-8 rounded-md flex items-center justify-center hover:bg-white/10"><X size={16} style={{ color: "white" }} /></button>
        </div>

        <div className="p-6 overflow-auto flex flex-col gap-5">
          {/* Client Info */}
          <div>
            <div className="font-dm mb-3" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.6, textTransform: "uppercase" }}>Client Information</div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Client / Company Name *">
                <input value={clientName} onChange={e => setClientName(e.target.value)} placeholder="e.g. B.E. Aerospace" className="form-input" />
              </Field>
              <Field label="Contact Person *">
                <input value={contactPerson} onChange={e => setContactPerson(e.target.value)} placeholder="Full name" className="form-input" />
              </Field>
              <Field label="Payment Terms">
                <select value={paymentTerms} onChange={e => setPaymentTerms(e.target.value as any)} className="form-input">
                  <option>15-Day Terms</option><option>30-Day Terms</option>
                </select>
              </Field>
              <Field label="General Notes">
                <input value={generalNotes} onChange={e => setGeneralNotes(e.target.value)} placeholder="Optional" className="form-input" />
              </Field>
            </div>
          </div>

          {/* Product Spec — Section A3 catalogue + Section A4 dynamic dimensions */}
          <div>
            <div className="font-dm mb-3" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.6, textTransform: "uppercase" }}>Product Specification</div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Filter Type *">
                <select value={filterType} onChange={(e) => { setFilterType(e.target.value); setDims({}); }} className="form-input">
                  {Object.values(FILTER_TYPES_CATALOG).map((t) => (
                    <option key={t.code} value={t.code}>{t.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="Filter Name * (min 3 chars)">
                <input value={filterName} onChange={(e) => setFilterName(e.target.value)} placeholder="e.g. Air/Oil Separator Filter" className="form-input" />
              </Field>
              <Field label="OEM Reference / Part No.">
                <input value={oem} onChange={e => setOem(e.target.value)} placeholder="e.g. KF-OS.107.65.252" className="form-input" />
              </Field>
              {dimensionList.map((d, i) => (
                <Field key={d} label={`${DIMENSION_LABELS_CATALOG[d]}${i === 0 ? " *" : ""}`}>
                  <input
                    value={dims[d] ?? ""}
                    onChange={(e) => setDims((prev) => ({ ...prev, [d]: e.target.value }))}
                    type="number"
                    className="form-input"
                  />
                </Field>
              ))}
              <Field label="Filter Media"><input value={media} onChange={e => setMedia(e.target.value)} placeholder="e.g. Microglass Fiber" className="form-input" /></Field>
              <Field label="Inner Core"><input value={innerCore} onChange={e => setInnerCore(e.target.value)} placeholder="e.g. Expanded Metal Perfo 2mm" className="form-input" /></Field>
              <div className="flex flex-col gap-1.5">
                <label className="font-dm" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Quantity (min 10)</label>
                <input value={qty} onChange={e => setQty(Number(e.target.value))} type="number" min={10} className="form-input" />
              </div>
            </div>
          </div>

          {/* Sketch Upload */}
          <div className="rounded-lg p-4" style={{ backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
            <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 700, color: "#1E3A8A", letterSpacing: 0.5, textTransform: "uppercase" }}>📎 Attach Design Sketch (Optional)</div>
            <p className="font-dm mb-2" style={{ fontSize: 11, color: "#1E40AF" }}>For clients who provide engineer drawings — helps quotation accuracy</p>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="file"
                accept=".jpg,.jpeg,.png,.pdf"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) setSketchFile(f.name);
                  e.currentTarget.value = "";
                }}
              />
              {sketchFile ? (
                <span className="font-dm flex items-center gap-2 px-4 py-2 rounded-md" style={{ fontSize: 12, color: "#16A34A", fontWeight: 600, backgroundColor: "white", border: "1.5px solid #BBF7D0" }}>
                  ✅ {sketchFile}
                  <button onClick={(e) => { e.preventDefault(); setSketchFile(null); }} className="ml-2 text-red-500 hover:text-red-700">✕</button>
                </span>
              ) : (
                <span className="flex items-center gap-2 px-4 py-2 rounded-md font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#1D4ED8", border: "1.5px dashed #93C5FD", cursor: "pointer" }}>
                  📁 Upload sketch or drawing (JPG, PNG, PDF)
                </span>
              )}
            </label>
          </div>

          {/* Rush / Urgent toggle */}
          <div className="rounded-lg p-4" style={{ backgroundColor: isRush ? "#FEF2F2" : "#F8FAFC", border: isRush ? "1.5px solid #FECACA" : "1px solid #E2E8F0" }}>
            <label className="flex items-center gap-3 cursor-pointer" onClick={() => setIsRush(r => !r)}>
              <div className="w-10 h-6 rounded-full transition-colors flex items-center px-1" style={{ backgroundColor: isRush ? "#C8102E" : "#CBD5E1" }}>
                <div className="w-4 h-4 bg-white rounded-full shadow transition-transform" style={{ transform: isRush ? "translateX(16px)" : "translateX(0)" }} />
              </div>
              <div>
                <div className="font-dm" style={{ fontSize: 13, fontWeight: 700, color: isRush ? "#C8102E" : "#0F172A" }}>🚨 Mark as Rush / Urgent Order</div>
                <div className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>Flags this order for priority production scheduling</div>
              </div>
            </label>
            {isRush ? (
              <div className="mt-3">
                <label className="font-dm" style={{ fontSize: 11, fontWeight: 600, color: "#991B1B" }}>Required Delivery Date *</label>
                <input
                  value={rushDate} onChange={e => setRushDate(e.target.value)}
                  placeholder="e.g. May 5, 2026"
                  className="form-input mt-1.5"
                  style={{ width: "100%", borderColor: "#FECACA" }}
                />
              </div>
            ) : (
              <div className="mt-3 rounded-md p-2.5 font-dm" style={{ fontSize: 11, color: "#64748B", backgroundColor: "white", border: "1px solid #E2E8F0" }}>
                No client-requested delivery date is recorded unless one is entered for a rush order.
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
          <button onClick={onClose} className="font-dm px-4 py-2 rounded-md hover:bg-slate-100" style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>Cancel</button>
          <button onClick={submit} className="flex items-center gap-2 px-5 py-2.5 rounded-md text-white font-dm hover:opacity-90" style={{ backgroundColor: isRush ? "#991B1B" : "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}>
            <ArrowRight size={14} strokeWidth={2.5} /> {isRush ? "🚨 Create Rush Inquiry" : "Create Inquiry"}
          </button>
        </div>
      </div>
    </div>
  );
}
import { ModalShell } from "./sales/QuotationModalShell";
