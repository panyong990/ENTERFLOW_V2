import { MeasurementInput } from './client/MeasurementInput';
import { isCompleteMeasurement, invalidMeasurementField, normalizeProductMeasurements } from './client/measurementValidation.mjs';
import { IndustryInput } from "./PhilippineLocationFields";
import { normalizePhilippinePhone, phoneError, registeredRepresentativeError, registeredRepresentativeName, registrationEntryError } from "../lib/registrationPolicy.mjs";
import { CompanyAddressFields, changedCompanyAddress, companyAddressDraft, validateCompanyAddressDraft, type CompanyAddress } from "./CompanyAddressFields";
import { resolveOrderWorkflow } from '../../../shared/orderWorkflowStatus.mjs';
import ClientReceiptViewer, { type ClientReceiptPreview } from "./ClientReceiptViewer";
import { quotationExpiry } from '../../../shared/quotationValidity.mjs';
import { quotationDecimal, quotationMoney } from '../../../shared/quotationPricing.mjs';
import { DocumentPreviewButton } from "./DocumentViewer";
import { formatWorkflowDate, formatWorkflowTimestamp } from "../workflowTimestamps.mjs";
import { isConciseQuotationReference, matchesQuotationReference } from "../quotationReferences.mjs";
import { PurchaseOrderHistory, purchaseOrderStatusLabel } from "./PurchaseOrderHistory";
import { CompanySettingsSection } from "./client/CompanySettingsSection";
import {DeliveryPreference} from './client/DeliveryPreference';
import { liveTrackerProjection, trackerProgress, trackerTone } from "./client/statusTracker";
import { clientInvoiceActionState, clientStatusTone, latestPayment } from "./client/portalPresentation.mjs";
import { copyTrackingLink, inspectTrackingLink, trackingAvailability } from "./client/trackingLink.mjs";
import { clientPaymentSection } from "./client/paymentSection.mjs";
import { Fragment, Suspense, lazy, useEffect, useRef, useState } from "react";
import {
  ClipboardList, MapPin, Truck, CreditCard, Upload, CheckCircle2, Circle,
  Building2, User as UserIcon, Info, Camera, Send, Plus, Trash2, ChevronDown,
  ChevronUp, Pencil, FileCheck, File as FileIcon, FileText, Image as ImageIcon, Copy, X, Settings, ExternalLink, RotateCcw, Printer,
} from "lucide-react";
import { Toaster, toast } from "sonner";
import {
  hasValidSignedDeliveryReceipt,
  paymentDaysRemaining,
  paymentSubmissionAllowance,
  unitPrice,
  quotationTotal,
  paymentRecords,
  paymentState,
  exactDownpaymentValidationMessage,
  invoiceTotal,
  poNumberForDisplay,
  primaryOrderReference,
  currentOrderDocumentReference,
  orderDocumentReferences,
  orderProductSummary,
  poReviewStatus,
  stageLabel,
  fromMoneyCents,
  toMoneyCents,
  type Inquiry,
  type PaymentStateSummary,
  type ProductLine,
  type QuotationDoc,
  type ReplacementRequest,
  type PaymentType,
} from "./client/model";
import { useOrders, useNotifications, useSettings, useClientData, useProductSketchLoader, NotificationBell, NotificationsCenter, InvoicePreviewModal } from "./client/workspace";
import { useOptionalClientData, unavailable } from "./client/data";
import { readFileAsDataUrl } from "../store/attachments";
import { ApiError } from "../api/client";
import { getReferenceData } from "../api/referenceData";
import { changeClientPassword, passwordValidation } from "./client/password";
import { clientPortalApi, type ClientInquiryInput, type InquirySketchInput, type ClientOrder } from "../api/clientPortal";
import { recoveryKey, retainRecoveryKey } from "../api/inquiryRecovery";
import { EngineerSketchSection } from "./EngineerSketches";
import { displayNumber, product, type ClientView } from "./client/adapters";
import { invoiceAvailable } from "./client/model";
import { MAX_INQUIRY_PRODUCTS, inquirySubmissionValidationMessage, validateClientInquiryDraft, validateInquirySketchFile } from "./client/inquiryValidation.mjs";
import { JOTemplateModal, type JOTemplateData } from "./JOTemplateModal";
import { quotationVatLabel, QuotationPreviewModal } from "./client/QuotationPreviewModal";
import { OfficialReceiptPreviewModal } from "./OfficialReceiptPreviewModal";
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
import { FILTER_TYPES as FILTER_TYPE_CATALOG, GROUP_DISPLAY, GROUP_TEMPLATES, DIMENSION_LABELS, groupForType, labelForType, type DimensionKey } from "../store/filterTemplates";

type Tab = "orders" | "status" | "logistics" | "accounting" | "notifications" | "settings";
type ClientDeliveryStatus = "PENDING DELIVERY" | "IN TRANSIT" | "DELIVERED";

const tabs: { id: Tab; label: string; icon: any }[] = [
  { id: "orders", label: "Orders", icon: ClipboardList },
  { id: "status", label: "Status", icon: MapPin },
  { id: "logistics", label: "Logistics", icon: Truck },
  { id: "accounting", label: "Accounting", icon: CreditCard },
  { id: "settings", label: "Settings", icon: Settings },
];

const isClientDestination = (id: string): id is Tab =>
  id === "notifications" || tabs.some((tab) => tab.id === id);

const hasPORecord = (inquiry: Inquiry) => Boolean(inquiry.poFileDataUrl || (inquiry.poUploaded && inquiry.poFileName));
const hasPendingRevisionRequest = (inquiry: Inquiry) =>
  Boolean(inquiry.revisionNote || inquiry.revisionRequests?.some((request) => request.status === "pending"));

type ClientOrderStatusId =
  | "unavailable"
  | "quotationAccepted"
  | "quotationRejected"
  | "cancellationRequested"
  | "cancelled"
  | "awaitingQuotation"
  | "quotationSent"
  | "revisionRequested"
  | "revisionPreparing"
  | "quotationExpired"
  | "jobOrder"
  | "inProduction"
  | "readyForDispatch"
  | "outForDelivery"
  | "delivered"
  | "balanceDue"
  | "awaitingPOVerification"
  | "poReceived"
  | "poRejected"
  | "invoiceSent"
  | "awaitingPaymentVerification"
  | "fullPaymentVerified"
  | "downpaymentVerified";

type ClientOrderStatus = {
  id: ClientOrderStatusId;
  label: string;
  bg: string;
  fg: string;
  message: string;
};

const rawClientOrderStatus = (
  inquiry: Inquiry
): ClientOrderStatus => {
  return resolveOrderWorkflow(inquiry, {
    poReviewStatus,
    fallbackPaymentStatus: (inquiry: Inquiry) => {
  const payment = paymentState(inquiry);
  const invoiceSent = invoiceAvailable(inquiry);
  if (invoiceSent && payment.invoiceTotal > 0 && payment.state === "FULLY_PAID") {
    return {
      id: "fullPaymentVerified",
      label: "FULL PAYMENT VERIFIED",
      bg: "#DCFCE7",
      fg: "#15803D",
      message: "Full payment verified — order is ready to proceed to production.",
    };
  }
  if (invoiceSent && payment.requiredDownpaymentAmount > 0 && payment.downpaymentStatus === "COMPLETE") {
    return {
      id: "downpaymentVerified",
      label: "DOWNPAYMENT VERIFIED",
      bg: "#DCFCE7",
      fg: "#166534",
      message: "Required downpayment verified — order is ready to proceed to production.",
    };
  }
  const submittedPayments = paymentRecords(inquiry);
  if (invoiceSent && submittedPayments.some((paymentRecord) => paymentRecord.verificationStatus === "pending")) {
    return {
      id: "awaitingPaymentVerification",
      label: "AWAITING PAYMENT VERIFICATION",
      bg: "#DBEAFE",
      fg: "#1D4ED8",
      message: "Payment submitted — awaiting verification.",
    };
  }
  if (invoiceSent) {
    return {
      id: "invoiceSent",
      label: "INVOICE ISSUED",
      bg: "#FEF3C7",
      fg: "#B45309",
      message: "Invoice issued — awaiting required payment.",
    };
  }

      return null;
    }
  }) as ClientOrderStatus;
};


const clientOrderStatus = (inquiry: Inquiry): ClientOrderStatus => {
  const status = rawClientOrderStatus(inquiry);
  return { ...status, ...clientStatusTone(status.id) };
};

function invoiceActionsFor(inquiry: Inquiry, invoice: Inquiry) {
  const source = (inquiry as ClientView).source;
  const fulfilled = Boolean(source?.order.fulfillmentCompletedAt);
  const payment = paymentState(invoice);
  const payments = paymentRecords(invoice);
  const allowance = paymentSubmissionAllowance(invoice);
  return clientInvoiceActionState({
    state: payment.state,
    remainingBalance: payment.remainingInvoiceBalance,
    currentPaymentType: payment.currentPaymentType,
    payments,
    fulfilled,
    canSubmitPayment: allowance.paymentType !== null,
    officialReceiptStatus: (invoice as ClientView).sourceInvoice?.officialReceiptStatus,
  });
}

function Shell({ active, onChange, children, clientName, onLogout }: {
  active: Tab; onChange: (t: Tab, inquiryId?: string) => void; children: React.ReactNode; clientName: string; onLogout?: () => void;
}) {
  return (
    <div className="size-full flex flex-col font-dm" style={{ backgroundColor: "#F4F6F9" }}>
      <Toaster position="bottom-right" richColors />

      {/* Header */}
      <header className="bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-y-2 px-4 py-3 sm:flex-nowrap sm:px-8 sm:py-0" style={{ minHeight: 64 }}>
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden style={{ fontSize: 22, color: "#C8102E", fontWeight: 800 }}>▲</span>
          <div>
            <div className="font-syne" style={{ fontSize: 16, fontWeight: 800, color: "#0F172A", lineHeight: 1 }}>ENTER-FIL</div>
            <div className="font-dm" style={{ fontSize: 11, color: "#64748B", letterSpacing: 0.4 }}>Industrial Products</div>
          </div>
        </div>
        <div className="flex max-w-full flex-wrap items-center justify-end gap-2 sm:gap-4">
          <span className="font-dm max-w-full break-words" style={{ fontSize: 13, color: "#0F172A" }}>
            Welcome, <span style={{ fontWeight: 600 }}>{clientName}</span>
          </span>
          <NotificationBell role="client" clientName={clientName} onNavigate={(id, inquiryId) => isClientDestination(id) && onChange(id, inquiryId)} />
          <button onClick={onLogout} className="font-dm" style={{ fontSize: 13, color: "#C8102E", fontWeight: 600 }}>Logout</button>
        </div>
      </header>

      {/* Tabs */}
      <nav className="bg-white border-b border-slate-200 px-4 sm:px-8 flex flex-wrap gap-1">
        {tabs.map((t) => {
          const isActive = active === t.id;
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => onChange(t.id)}
              className="flex items-center gap-2 px-3 py-4 font-dm transition-colors sm:px-4"
              style={{
                fontSize: 13, fontWeight: 600,
                color: isActive ? "#C8102E" : "#64748B",
                borderBottom: isActive ? "3px solid #C8102E" : "3px solid transparent",
                marginBottom: -1,
              }}
            >
              <Icon size={15} />
              {t.label}
            </button>
          );
        })}
      </nav>

      <div className="flex-1 overflow-auto">{children}</div>
    </div>
  );
}

/* ---------- Orders Tab ---------- */
const peso = (n: number) => `₱${n.toLocaleString("en-PH")}`;
const formatMoneyAmount = (amount: number) => amount.toLocaleString("en-PH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const blankProduct = (id: string): ProductLine => ({
  id, type: "AIRFIL", filterName: "",
  od1: "", od2: "", id1: "", id2: "", height: "", overallHeight: "",
  length: "", width: "", thickness: "", depth: "", pocketCount: "",
  diameter: "", clothCuttingWidth: "", clothCuttingLength: "",
  springPlateCenterToCenter: "", springPlateWidth: "", springPlateLength: "",
  padOd: "", padId: "",
  media: "", innerCore: "", outerCore: "", oring: "", gasket: "", oem: "",
  qty: 10, notes: "",
});

/* Icon hint per filter type code — purely decorative */
const FILTER_TYPE_ICON: Record<string, string> = {
  OILSEP: "⚙️", WATSEP: "💧", SOLFIL: "🧪", HYDFIL: "🛢️",
  AIRFIL: "💨", OILFIL: "🛢️", FUELFIL: "⛽", COALFIL: "🌫️",
  SEPFIL: "🔀", PRIFIL: "🟦", PREFIL: "🟢", ACTIFIL: "⚫",
  SECFIL: "👜", HEPFIL: "🛡️", BAGFIL: "🏭", PADFIL: "⚪",
};

/* All 16 filter types ordered by group, used by the Step-1 picker grid. The user picks one type — the group is derived internally. */
const FILTER_TYPE_LIST = Object.values(FILTER_TYPE_CATALOG);

const reorderFilterTypeCode = (type: string) => FILTER_TYPE_LIST.find((filterType) =>
  filterType.code.toLowerCase() === type.toLowerCase()
  || filterType.label.toLowerCase() === type.toLowerCase()
)?.code ?? type;

const FILTRATION_RATINGS = [
  { value: "1-micron",   label: "1 micron",   desc: "Ultra-fine · pharmaceutical grade" },
  { value: "5-micron",   label: "5 micron",   desc: "Fine · standard industrial" },
  { value: "10-micron",  label: "10 micron",  desc: "Medium · most common" },
  { value: "25-micron",  label: "25 micron",  desc: "Coarse · heavy particulates" },
  { value: "50-micron",  label: "50 micron",  desc: "Very coarse · pre-filter" },
  { value: "custom",     label: "Custom / Other", desc: "Specify in notes" },
];

const isCancelledClientOrder = (row: { status?: string | null; stageLabel?: string | null; archiveReason?: string | null }) =>
  row.status != null
    ? row.status.trim().toLowerCase() === "cancelled"
    : row.archiveReason === "cancelled" || row.stageLabel?.trim().toLowerCase() === "cancelled";

function OrdersTab({ clientName, onSubmitted, onPayInvoice, targetInquiryId, onTargetHandled }: { clientName: string; onSubmitted: () => void; onPayInvoice: (inquiryId: string) => void; targetInquiryId?: string; onTargetHandled?: () => void }) {
  const { realMode, loading, error, refresh, refreshOrder, orderSummaries, bundles } = useClientData();
  const loadProductSketchAttachment = useProductSketchLoader();
  const [reorderSource, setReorderSource] = useState<Inquiry>();
  const [reorderQuantities, setReorderQuantities] = useState<Record<string, number>>();
  const { real, demo, uploadPO, byClient } = useOrders();
  const { submitPurchaseOrder, requestCancellation } = real;
  const projectedOrders = byClient(clientName).filter(inquiry =>
    !isCancelledClientOrder(realMode ? (inquiry as ClientView).source.order : inquiry) &&
    (!realMode || !(inquiry as ClientView).source.specificationsUnavailable)
  );
  const rejectedOrders=projectedOrders.filter(inquiry=>inquiry.archived&&inquiry.archiveReason==='rejected');
  const { push: pushNotif } = useNotifications();
  /* Keep released invoices available here after their order advances beyond the active stages. */
  const myOrders = projectedOrders.filter((i) =>
    (realMode && !(i.archived && i.archiveReason === "rejected"))
    || (!i.archived && (
      i.stage === "inquiry"
      || i.stage === "quotation"
      || i.stage === "po"
      || invoiceAvailable(i)
    ))
  );
  const [orderSearch, setOrderSearch] = useState("");
  const [orderStatusFilter, setOrderStatusFilter] = useState<ClientOrderStatusId | "all">("all");
  const requestedTargetReads = useRef(new Set<string>());
  const [targetReadVersion, setTargetReadVersion] = useState(0);
  const [targetReadFailed, setTargetReadFailed] = useState<string | null>(null);
  const [orderSortOrder, setOrderSortOrder] = useState<"newest" | "oldest">("newest");
  const normalizedOrderSearch = orderSearch.trim().toLowerCase();
  const hydratedIds = new Set(bundles.filter(bundle => !bundle.specificationsUnavailable).map(bundle => bundle.order.id));
  const pendingOrders = realMode ? (orderSummaries ?? []).filter(row => !hydratedIds.has(row.id) && !isCancelledClientOrder(row)) : [];
  const pendingActiveOrders = pendingOrders.filter(row => !(row.archivedAt && row.archiveReason === 'rejected'));
  const hasOrderRows = myOrders.length > 0 || pendingActiveOrders.length > 0;
  const detailsPending = realMode && (loading || pendingOrders.length > 0 || (!bundles.length && Boolean(error)));
  useEffect(() => {
    if (!targetInquiryId) return;
    if (realMode && (
      (orderSummaries ?? []).some(row => row.id === targetInquiryId && isCancelledClientOrder(row)) ||
      bundles.some(bundle => bundle.order.id === targetInquiryId && isCancelledClientOrder(bundle.order))
    )) {
      onTargetHandled?.();
      return;
    }
    const target = myOrders.find((inquiry) => inquiry.id === targetInquiryId);
    if (!target) {
      if (loading) return;
      if (!requestedTargetReads.current.has(targetInquiryId)) {
        requestedTargetReads.current.add(targetInquiryId);
        void refreshOrder(targetInquiryId).then(available => {
          if (!available) setTargetReadFailed(targetInquiryId);
          setTargetReadVersion(value => value + 1);
        });
        return;
      }
      if (targetReadFailed === targetInquiryId) onTargetHandled?.();
      return;
    }
    setOrderSearch(target.code);
    setOrderStatusFilter("all");
  }, [byClient, clientName, loading, myOrders, onTargetHandled, refreshOrder, targetInquiryId, targetReadFailed, targetReadVersion]);
  const visibleOrders = myOrders.filter((inquiry) => {
    const matchesStatus = orderStatusFilter === "all" || clientOrderStatus(inquiry).id === orderStatusFilter;
    const searchableValues = [
      inquiry.code,
      inquiry.legacyReference,
        inquiry.poLegacyReference,
        inquiry.poSubmissionReference,
      inquiry.clientName,
      inquiry.contactPerson,
      inquiry.paymentTerms,
      inquiry.poNumber,
      inquiry.poFileName,
      inquiry.invoiceNo,
      inquiry.generalNotes,
      ...inquiry.products.flatMap((product) => [product.type, product.filterName, product.oem]),
      ...("source" in inquiry ? (inquiry as ClientView).source.purchaseOrder?.submissions?.flatMap(po => [po.reference,po.legacyReference]) ?? [] : []),
    ];
    const matchesSearch = matchesClientOrderSearch(inquiry, normalizedOrderSearch, searchableValues);
    return matchesStatus && matchesSearch;
  }).sort((left, right) => {
    const leftDate = Date.parse(left.submittedDate);
    const rightDate = Date.parse(right.submittedDate);
    const leftSubmittedAt = Number.isNaN(leftDate) ? 0 : leftDate;
    const rightSubmittedAt = Number.isNaN(rightDate) ? 0 : rightDate;
    return orderSortOrder === "newest"
      ? rightSubmittedAt - leftSubmittedAt
      : leftSubmittedAt - rightSubmittedAt;
  });
  const [poForId, setPoForId] = useState<string | null>(null);
  const visibleOrderRows: { id: string; date: number; inquiry?: Inquiry; summary?: ClientOrder }[] = [
    ...visibleOrders.map(inquiry => ({ id: inquiry.id, date: Date.parse(inquiry.submittedDate) || 0, inquiry })),
    ...pendingActiveOrders.filter(row => !normalizedOrderSearch || [row.reference, row.legacyReference, row.contactPerson, row.paymentTermLabel, clientName]
      .some(value => value?.toLowerCase().includes(normalizedOrderSearch)))
      .map(summary => ({ id: summary.id, date: Date.parse(summary.submittedAt ?? '') || 0, summary })),
  ].sort((a, b) => orderSortOrder === 'newest' ? b.date - a.date : a.date - b.date);
  const [showWizard, setShowWizard] = useState(false);
  const [showJobs, setShowJobs] = useState(false);
  const [showCreateOptions, setShowCreateOptions] = useState(false);
  const [showTransactions, setShowTransactions] = useState(false);
  const poForInquiry = poForId ? myOrders.find((inquiry) => inquiry.id === poForId) : undefined;

  const createReorderInquiry = async (source: Inquiry, quantities: Record<string, number>): Promise<boolean> => {
    if (realMode) { setReorderSource(source); setReorderQuantities(quantities); setShowWizard(true); return true; }
    try {
      const productsWithSketches = await Promise.all(source.products.map(async (product, index) => {
        const sketch = await loadProductSketchAttachment(source.id, product.id);
        let sketchFile: File | undefined;
        if (sketch) {
          const response = await fetch(sketch.dataUrl);
          if (!response.ok) throw new Error(`Could not read sketch ${sketch.fileName}`);
          const blob = await response.blob();
          sketchFile = new File([blob], sketch.fileName, { type: blob.type });
        }
        const type = reorderFilterTypeCode(product.type);
        return {
          product: {
            ...product,
            id: `p${index + 1}`,
            type,
            filterName: product.filterName?.trim() || labelForType(type),
            qty: quantities[product.id],
            sketchFileName: sketchFile?.name,
          },
          sketchFile,
          hadSketchName: Boolean(product.sketchFileName),
          previousSketchName: product.sketchFileName,
        };
      }));
      const unavailableSketches = productsWithSketches
        .filter(({ sketchFile, hadSketchName }) => hadSketchName && !sketchFile)
        .map(({ previousSketchName }) => previousSketchName ?? "Sketch");
      const products = productsWithSketches.map(({ product }) => product);
      const productSketches: Record<string, File> = {};
      productsWithSketches.forEach(({ product, sketchFile }) => {
        if (sketchFile) productSketches[product.id] = sketchFile;
      });
      const inquiryData = {
        clientName: source.clientName,
        contactPerson: source.contactPerson,
        paymentTerms: source.paymentTerms,
        generalNotes: `Reorder of ${source.joNumber ?? source.code}`,
        products,
        inquirySketch: products.map((product) => product.sketchFileName).filter(Boolean).join(", ") || undefined,
      };
      const code = Object.keys(productSketches).length
        ? await demo!.addInquiryWithProductSketches(inquiryData, productSketches)
        : demo!.addInquiry(inquiryData);
      pushNotif({
        dept: "sales",
        title: `🔁 Reorder from ${clientName}`,
        body: `${code} · based on ${source.joNumber ?? source.code} · ${products.reduce((total, product) => total + product.qty, 0)} pcs total · awaiting validation`,
        link: "sales",
        recipients: ["owner", "operations", "sales"],
      });
      toast.success("Reorder inquiry created", {
        description: `${code} · Sent to Sales for normal review.`,
      });
      if (unavailableSketches.length) {
        toast.warning("Some previous sketches could not be reused", {
          description: `${unavailableSketches.join(", ")} were unavailable and were not attached.`,
        });
      }
      onSubmitted();
      return true;
    } catch (error) {
      console.error("[EnterFlow] Could not create reorder inquiry.");
      toast.error("Could not create the reorder inquiry", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
      return false;
    }
  };

  return (
    <div className="px-8 py-8 flex flex-col gap-4"><section aria-label="Rejected inquiries">{rejectedOrders.map(inquiry=><article key={inquiry.id} className="rounded border p-4"><b>{inquiry.code} ? Rejected ? {inquiry.archiveDate}</b><p className="whitespace-pre-wrap">{inquiry.archiveNote}</p></article>)}{pendingOrders.filter(row => row.archivedAt && row.archiveReason === 'rejected').map(row => <article key={row.id} className="rounded border p-4"><b>{row.reference} ? Rejected ? {formatWorkflowTimestamp(row.archivedAt)}</b><p className="whitespace-pre-wrap">{row.archiveNote}</p><p role="status">{error ? 'Order details unavailable. Retry to load them.' : 'Loading order details?'}</p></article>)}</section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-syne" style={{ fontSize: 26, fontWeight: 800, color: "#0F172A" }}>My Orders</h2>
          <p className="font-dm mt-0.5" style={{ fontSize: 13, color: "#64748B" }}>Inquiries, quotations, POs, and issued invoices · create a new inquiry or reorder a previous Job Order.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowCreateOptions(true)}
            className="font-dm flex items-center gap-2 px-5 py-3 rounded-md text-white hover:opacity-90 shadow-sm"
            style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}
          >
            <Plus size={16} strokeWidth={3} /> Create Order
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button disabled={detailsPending} onClick={() => setShowTransactions(true)} className="font-dm flex items-center gap-2 px-4 py-2 rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50" style={{ fontSize: 12, fontWeight: 700, color: "#1A2B4A" }}>
          <ClipboardList size={14} /> View Transaction History
        </button>
      </div>



      {realMode && loading && <div role="status">Loading authenticated orders…</div>}
      {realMode && error && <div role="alert">{error} <button onClick={refresh}>Retry</button></div>}
      {!hasOrderRows && !loading && !error && (
        <div className="bg-white rounded-xl border border-slate-200/70 p-10 text-center font-dm" style={{ fontSize: 13, color: "#64748B" }}>
          No active orders yet — click <strong>Create Order</strong> to submit your first inquiry.
        </div>
      )}
      {hasOrderRows && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200/70 bg-white p-3">
          <input
            type="search"
            value={orderSearch}
            onChange={(event) => setOrderSearch(event.target.value)}
            placeholder="Search My Orders..."
            aria-label="Search My Orders"
            className="font-dm min-w-[220px] flex-1 rounded-md border border-slate-200 px-3 py-2 outline-none focus:border-slate-400"
            style={{ fontSize: 12, color: "#0F172A" }}
          />
          <select
            value={orderStatusFilter}
            onChange={(event) => setOrderStatusFilter(event.target.value as ClientOrderStatusId | "all")}
            aria-label="Filter My Orders by status"
            disabled={detailsPending}
            className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400"
            style={{ fontSize: 12, color: "#475569" }}
          >
            <option value="all">All Statuses</option>
            <option value="cancellationRequested">Cancellation Requested</option>
            <option value="cancelled">Cancelled</option>
            <option value="awaitingQuotation">Awaiting Quotation</option>
            <option value="quotationSent">Quotation Received · Awaiting Review</option>
            <option value="quotationAccepted">Quotation Accepted</option>
            <option value="quotationRejected">Quotation Rejected</option>
            <option value="quotationExpired">Quotation Expired</option>
            <option value="revisionPreparing">Preparing Revised Quotation</option>
            <option value="revisionRequested">Revision Requested</option>
            <option value="awaitingPOVerification">Purchase Order Submitted</option>
            <option value="poReceived">Purchase Order Approved</option>
            <option value="poRejected">Purchase Order Rejected</option>
            <option value="awaitingPaymentVerification">Awaiting Payment Verification</option>
            <option value="downpaymentVerified">Downpayment Verified</option>
            <option value="invoiceSent">Invoice Issued · Awaiting Downpayment</option>
            <option value="jobOrder">Job Order Created</option>
            <option value="inProduction">In Production</option>
            <option value="readyForDispatch">Ready for Dispatch</option>
            <option value="outForDelivery">Out for Delivery</option>
            <option value="delivered">Delivered</option>
            <option value="balanceDue">Delivered · Balance Due</option>
            <option value="fullPaymentVerified">Full Payment Verified</option>
          </select>
          <select
            value={orderSortOrder}
            onChange={(event) => setOrderSortOrder(event.target.value as "newest" | "oldest")}
            aria-label="Sort My Orders by submission date"
            className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400"
            style={{ fontSize: 12, color: "#475569" }}
          >
            <option value="newest">Newest First</option>
            <option value="oldest">Oldest First</option>
          </select>
        </div>
      )}
      {detailsPending && hasOrderRows && <p role="status" className="font-dm text-sm text-slate-500">{error ? 'Retry order details to complete status, product and document search results.' : 'Status, product and document search results are still loading.'} Order references are available now.</p>}
      {hasOrderRows && visibleOrderRows.length === 0 && !detailsPending && (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center font-dm" style={{ fontSize: 13, color: "#64748B" }}>
          No orders match your search or status filter.
        </div>
      )}
      {visibleOrderRows.map(({ inquiry: inq, summary }) => summary ? (
        <article key={summary.id} aria-label={`Order overview ${summary.reference}`} className="rounded-xl border border-slate-200/70 bg-white px-5 py-3 shadow-sm">
          <b className="font-dm text-sm text-slate-900">{summary.reference}</b>
          <p className="inline-block ml-3 font-dm text-xs text-slate-600">{summary.itemCount == null ? 'Product count unavailable' : `${summary.itemCount} product${summary.itemCount === 1 ? '' : 's'}`}</p>
          <p className="font-dm text-xs text-slate-500">{formatWorkflowTimestamp(summary.submittedAt)}</p>
          <p role="status" className="mt-2 font-dm text-xs text-slate-600">{error ? 'Order details unavailable. Retry to load them.' : 'Loading order details…'}</p>
        </article>
      ) : inq && (
        <ClientOrderCard
          key={inq.id}
          inquiry={inq}
          autoExpand={Boolean(targetInquiryId && (targetInquiryId === inq.id || ("source" in inq && (inq as ClientView).orderId === targetInquiryId)))}
          onTargetHandled={onTargetHandled}
          onPayInvoice={(invoiceId) => onPayInvoice(invoiceId ?? inq.id)}
          onUploadPO={() => setPoForId(inq.id)}
          onCancel={(reason, termsAcknowledged) => {
            if (realMode) return requestCancellation((inq as ClientView).orderId, { reason, termsAcknowledged });
            const isVerifiedPO = inq.stage === "po" && inq.poReceived && poReviewStatus(inq) === "Approved";
            if (isVerifiedPO) demo!.requestCancellation(inq.id, reason, "client");
            else demo!.cancelInquiry(inq.id, reason);
            pushNotif({
              dept: "sales",
              title: isVerifiedPO ? `🚨 Cancellation request from ${clientName}` : `Client cancellation: ${inq.code}`,
              body: isVerifiedPO ? `${inq.code} · Reason: ${reason} · awaiting your accept/decline` : `${clientName} cancelled ${inq.code} directly · Reason: ${reason}`,
              link: "sales",
              recipients: ["owner", "operations", "sales"],
            });
            toast.info(isVerifiedPO ? "Cancellation request sent" : "Order cancelled", { description: isVerifiedPO ? "Enter-Fil will accept or decline soon. You'll be notified." : "The cancelled record remains available in your order history." });
          }}
        />
      ))}

      {showCreateOptions && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.6)" }} onClick={() => setShowCreateOptions(false)}>
          <div className="w-full max-w-lg overflow-hidden rounded-xl bg-white shadow-xl" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-start justify-between border-b border-slate-200 px-5 py-4 sm:px-6">
              <div>
                <h2 className="font-syne text-lg font-extrabold text-slate-900">Create Order</h2>
                <p className="font-dm mt-1 text-xs text-slate-500">Choose how you would like to start your inquiry.</p>
              </div>
              <button onClick={() => setShowCreateOptions(false)} className="flex h-8 w-8 items-center justify-center rounded-md text-slate-500 hover:bg-slate-100" aria-label="Close create order options"><X size={16} /></button>
            </div>
            <div className="flex flex-col gap-3 p-5 sm:p-6">
              <button
                onClick={() => { setShowCreateOptions(false); setShowWizard(true); }}
                className="flex min-h-20 items-center gap-4 rounded-lg border border-slate-200 p-4 text-left transition-colors hover:border-[#C8102E] hover:bg-red-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2B4A]"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#C8102E]"><Plus size={20} strokeWidth={2.5} /></span>
                <span>
                  <span className="block font-syne text-sm font-extrabold text-slate-900">New Order</span>
                  <span className="font-dm mt-1 block text-xs leading-5 text-slate-600">Start a new inquiry with the existing order form.</span>
                </span>
              </button>
              <button
                onClick={() => { setShowCreateOptions(false); setShowJobs(true); }}
                className="flex min-h-20 items-center gap-4 rounded-lg border border-slate-200 p-4 text-left transition-colors hover:border-[#1A2B4A] hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2B4A]"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#1A2B4A]"><RotateCcw size={18} /></span>
                <span>
                  <span className="block font-syne text-sm font-extrabold text-slate-900">Reorder</span>
                  <span className="font-dm mt-1 block text-xs leading-5 text-slate-600">Choose a previous Job Order and update quantities for a new inquiry.</span>
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showWizard && (
        <NewOrderWizardModal
          reorderSource={reorderSource} reorderQuantities={reorderQuantities}
          clientName={clientName}
          onClose={() => { setShowWizard(false); setReorderSource(undefined); setReorderQuantities(undefined); }}
          onSubmitted={() => { setShowWizard(false); onSubmitted(); }}
        />
      )}

      {poForId && (
        <POUploadOverlay
          isResubmission={Boolean(poForInquiry && poReviewStatus(poForInquiry) === "Rejected")}
          onClose={() => setPoForId(null)}
          onSubmit={async ({ fileName, fileDataUrl, poNumber, file }) => {
            if (realMode) {
              try { await submitPurchaseOrder(poForId, file); setPoForId(null); toast.success("Purchase Order submitted", { description: "Sales will review the uploaded PO document." }); return true; }
              catch (cause) { toast.error(cause instanceof Error ? cause.message : "Purchase-order submission failed."); return false; }
            }
            const inquiry = poForInquiry;
            if (!inquiry || !uploadPO(inquiry.id, fileName, fileDataUrl, poNumber)) {
              toast.error("This order is not currently eligible for a PO submission");
              return false;
            }
            const revised = poReviewStatus(inquiry) === "Rejected";
            pushNotif({
              dept: "sales",
              title: revised ? `Revised Purchase Order submitted: ${inquiry.code}` : `Purchase Order submitted: ${inquiry.code}`,
              body: `${clientName} · ${poNumber} · awaiting Sales review`,
              link: "sales",
              recipients: ["owner", "operations", "sales"],
            });
            pushNotif({
              dept: "sales",
              title: "Purchase Order received",
              body: `${inquiry.code} · ${poNumber} · awaiting Sales review`,
              link: "orders",
              clientLink: "orders",
              clientName,
              recipients: ["client"],
            });
            setPoForId(null);
            toast.success(revised ? "Revised Purchase Order submitted" : "Purchase Order submitted", { description: "Sales has been notified and your PO is awaiting review." });
            return true;
          }}
        />
      )}
      {showJobs && (
        <ClientTableModal title="Select a Job Order to Reorder" onClose={() => setShowJobs(false)}>
          <JobOrdersTab
            clientName={clientName}
            detailsPending={detailsPending}
            onContinueReorder={async (inquiry, quantities) => {
              const created = await createReorderInquiry(inquiry, quantities);
              if (created) setShowJobs(false);
              return created;
            }}
          />
        </ClientTableModal>
      )}
      {showTransactions && (
        <ClientTableModal title="Transaction History" onClose={() => setShowTransactions(false)} contentClassName="max-w-[1200px]">
          <TransactionsTab clientName={clientName} />
        </ClientTableModal>
      )}
    </div>
  );
}

/* ─────────── JobOrdersTab — paid/delivered JOs derived from store with reorder support ─────────── */
function ClientTableModal({ title, onClose, children, contentClassName = "max-w-6xl" }: { title: string; onClose: () => void; children: React.ReactNode; contentClassName?: string }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.55)" }} onClick={onClose}>
      <div className={`bg-white rounded-xl w-full ${contentClassName} max-h-[90vh] overflow-auto`} onClick={(e) => e.stopPropagation()}>
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between">
          <h3 className="font-syne" style={{ fontSize: 18, fontWeight: 800, color: "#0F172A" }}>{title}</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-md hover:bg-slate-100 flex items-center justify-center" aria-label="Close"><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function JobOrdersTab({ clientName, detailsPending, onContinueReorder }: {
  clientName: string;
  detailsPending: boolean;
  onContinueReorder: (inquiry: Inquiry, quantities: Record<string, number>) => Promise<boolean>;
}) {
  const { realMode, error, refresh, refreshOrder } = useClientData();
  const { byClient } = useOrders("jobs");
  /* Derived: this client's JOs that have reached production (jo or beyond). */
  const jobOrders = byClient(clientName).filter((i) => !i.archived && (i.stage === "jo" || i.stage === "in_production" || i.stage === "quality_inspection" || i.stage === "ready_for_dispatch" || i.stage === "dispatched" || i.stage === "delivered" || i.stage === "paid"));
  const [reorderInquiry, setReorderInquiry] = useState<Inquiry | null>(null);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [isSubmittingReorder, setIsSubmittingReorder] = useState(false);
  const historyUnavailable = realMode && (detailsPending || Boolean(error));
  const specificationsReady = (inquiry: Inquiry) => {
    if (!realMode) return inquiry.products.length > 0;
    const { source } = inquiry as ClientView;
    return !source.specificationsUnavailable && !source.errors.includes('order')
      && source.order.items.length > 0 && source.order.items.length === source.order.itemCount;
  };
  const currentSelection = reorderInquiry && jobOrders.find(inquiry => inquiry.id === reorderInquiry.id);
  const selectionReady = !historyUnavailable && Boolean(currentSelection && specificationsReady(currentSelection)
    && (!realMode || JSON.stringify((currentSelection as ClientView).source.order.items)
      === JSON.stringify((reorderInquiry as ClientView).source.order.items)));

  const openReorder = (inquiry: Inquiry) => {
    if (historyUnavailable || !specificationsReady(inquiry)) return;
    const reorder = realMode ? { ...inquiry, products: (inquiry as ClientView).source.order.items.map(product) } : inquiry;
    setReorderInquiry(reorder);
    setQuantities(Object.fromEntries(reorder.products.map((product) => [product.id, String(product.qty)])));
  };
  const quantitiesAreValid = reorderInquiry !== null && reorderInquiry.products.length > 0
    && reorderInquiry.products.every((product) => {
      const quantity = Number(quantities[product.id]);
      return Number.isInteger(quantity) && quantity >= 10;
    });
  const continueReorder = async () => {
    if (!selectionReady) return;
    if (!reorderInquiry || !quantitiesAreValid || isSubmittingReorder) {
      toast.error("Enter a whole-number quantity of at least 10 for each product");
      return;
    }
    setIsSubmittingReorder(true);
    try {
      const created = await onContinueReorder(reorderInquiry, Object.fromEntries(
        reorderInquiry.products.map((product) => [product.id, Number(quantities[product.id])]),
      ));
      if (created) setReorderInquiry(null);
    } finally {
      setIsSubmittingReorder(false);
    }
  };

  return (
    <div className="px-4 py-6 flex flex-col gap-4 sm:px-8 sm:py-8">
      <div>
        <h1 className="font-syne" style={{ fontSize: 26, fontWeight: 800, color: "#0F172A" }}>My Job Orders</h1>
        <p className="font-dm mt-0.5" style={{ fontSize: 13, color: "#64748B" }}>Select a previous Job Order to review its product details and set reorder quantities.</p>
      </div>
      {historyUnavailable && <div role={error ? 'alert' : 'status'} className="font-dm text-sm text-slate-600">
        {error ? 'Job Order history is unavailable. Retry to load the complete history.' : 'Loading complete Job Order history…'}
        {error && <button onClick={refresh} className="ml-3 underline">Retry Job Orders</button>}
      </div>}
      {!historyUnavailable && <div className="overflow-hidden rounded-xl border border-slate-200/70 bg-white" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
        <div className="overflow-x-auto">
        <table className="w-full min-w-[720px]">
          <thead style={{ backgroundColor: "#F4F6F9" }}>
            <tr>
              {["Job Order", "Date", "Item", "Qty", "Status", ""].map((h) => (
                <th key={h} className="font-dm text-left px-4 py-3" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {jobOrders.length === 0 && (
              <tr><td colSpan={6} className="px-6 py-8 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>No job orders yet.</td></tr>
            )}
            {jobOrders.map((inq) => {
              const item = realMode ? "Job-to-product association unavailable" : inq.products.map((product) => product.filterName || labelForType(product.type)).join(", ");
              const qty = realMode ? (inq as ClientView).sourceJob?.quantity ?? "Unavailable" : inq.products.reduce((s, p) => s + p.qty, 0);
              return (
                <tr key={inq.id} className="border-t border-slate-200/70 hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono-jb" style={{ fontSize: 11, fontWeight: 700, color: "#1A2B4A" }}>{inq.joNumber ?? inq.code}</td>
                  <td className="px-4 py-3 font-dm" style={{ fontSize: 12, color: "#475569" }}>{inq.deliveredDate ?? inq.submittedDate}</td>
                  <td className="px-4 py-3 font-dm" style={{ fontSize: 12, color: "#0F172A" }}>{item}</td>
                  <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: "#475569" }}>{qty} pcs</td>
                  <td className="px-4 py-3"><span className="font-dm px-2.5 py-1 rounded-full" style={{ fontSize: 10, fontWeight: 700, backgroundColor: "#DCFCE7", color: "#15803D" }}>{inq.stage}</span></td>
                  <td className="px-4 py-3">
                    <button disabled={!specificationsReady(inq)} onClick={() => openReorder(inq)} className="flex items-center gap-1 px-3 py-1.5 rounded-md font-dm text-white hover:opacity-90 disabled:opacity-40" style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#C8102E", letterSpacing: 0.3 }}>
                      <RotateCcw size={12} /> Reorder
                    </button>
                    {!specificationsReady(inq) && <p role="status">Product specifications unavailable. <button onClick={() => void refreshOrder((inq as ClientView).orderId)} className="underline">Retry product specifications</button></p>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      </div>}
      {reorderInquiry && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.6)" }} onClick={() => { if (!isSubmittingReorder) setReorderInquiry(null); }}>
          <div className="bg-white rounded-xl w-full max-w-2xl overflow-hidden" style={{ boxShadow: "0 24px 48px rgba(0,0,0,0.3)", maxHeight: "90vh" }} onClick={(event) => event.stopPropagation()}>
            <div className="px-4 py-4 flex items-start justify-between sm:px-6 sm:py-5" style={{ backgroundColor: "#1A2B4A" }}>
              <div>
                <h2 className="font-syne text-white" style={{ fontSize: 18, fontWeight: 700 }}>Confirm Reorder Quantities</h2>
                <p className="font-dm text-white/70 mt-1" style={{ fontSize: 12 }}>Job Order {reorderInquiry.joNumber ?? reorderInquiry.code}</p>
              </div>
              <button onClick={() => setReorderInquiry(null)} disabled={isSubmittingReorder} className="w-8 h-8 rounded-md hover:bg-white/10 flex items-center justify-center text-white disabled:opacity-50" aria-label="Close"><X size={16} /></button>
            </div>
            <div className="p-4 overflow-auto flex flex-col gap-4 sm:p-6" style={{ maxHeight: "calc(90vh - 150px)" }}>
              {!selectionReady && <div role="alert">
                {historyUnavailable ? 'Reorder is unavailable until the complete Job Order history is confirmed.' : 'The selected Job Order or its product specifications changed or are unavailable. Close and select the Job Order again.'}
                {error && <button onClick={refresh} className="ml-3 underline">Retry selected Job Order</button>}
                {!historyUnavailable && currentSelection && !specificationsReady(currentSelection) && <button onClick={() => void refreshOrder((currentSelection as ClientView).orderId)} className="ml-3 underline">Retry selected specifications</button>}
              </div>}
              {reorderInquiry.products.map((product, index) => {
                const dimensions = GROUP_TEMPLATES[groupForType(product.type)].dimensions
                  .map((dimension) => `${DIMENSION_LABELS[dimension]}: ${product[dimension] || "—"}`)
                  .join(" · ");
                const optionalComponents = [
                  product.media && `Media: ${product.media}`,
                  product.innerCore && `Inner core: ${product.innerCore}`,
                  product.outerCore && `Outer core: ${product.outerCore}`,
                  product.oring && `O-ring: ${product.oring}`,
                  product.gasket && `Gasket: ${product.gasket}`,
                  product.oem && `OEM: ${product.oem}`,
                  product.filtrationRating && `Filtration: ${product.filtrationRating}`,
                  product.notes,
                ].filter(Boolean).join(" · ");
                return (
                  <div key={product.id} className="rounded-lg p-4 flex flex-col gap-3" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                    <div>
                      <div className="font-syne" style={{ fontSize: 14, fontWeight: 800, color: "#1A2B4A" }}>
                        {product.filterName || labelForType(product.type)}{reorderInquiry.products.length > 1 ? ` · Filter #${index + 1}` : ""}
                      </div>
                      <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>{labelForType(product.type)} · {dimensions}</div>
                      {optionalComponents && <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>{optionalComponents}</div>}
                    </div>
                    <label className="font-dm flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3" style={{ fontSize: 12, fontWeight: 700, color: "#334155" }}>
                      <span className="sm:min-w-32">Quantity (original: {product.qty})</span>
                      <input
                        type="number"
                        min={10}
                        step={1}
                        value={quantities[product.id] ?? ""}
                        onChange={(event) => setQuantities((previous) => ({ ...previous, [product.id]: event.target.value }))}
                        className="w-full max-w-36 font-syne px-3 py-2 rounded-md border border-slate-300 outline-none focus:border-slate-500 bg-white"
                        style={{ fontSize: 18, fontWeight: 800, color: "#0F172A" }}
                        aria-label={`Quantity for ${product.filterName || labelForType(product.type)}`}
                      />
                      <span style={{ fontWeight: 400, color: "#64748B" }}>pcs · minimum 10</span>
                    </label>
                    {quantities[product.id] !== undefined
                      && (!Number.isInteger(Number(quantities[product.id])) || Number(quantities[product.id]) < 10)
                      && <div className="font-dm" style={{ fontSize: 11, color: "#C8102E" }}>Enter a whole number of at least 10 pcs.</div>}
                  </div>
                );
              })}
            </div>
            <div className="px-4 py-4 border-t border-slate-200 flex flex-col-reverse justify-end gap-2 sm:flex-row sm:px-6">
              <button onClick={() => setReorderInquiry(null)} disabled={isSubmittingReorder} className="font-dm px-4 py-2.5 rounded-md border border-slate-200 hover:bg-slate-50 disabled:opacity-50" style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>Cancel</button>
              <button onClick={continueReorder} disabled={!selectionReady || !quantitiesAreValid || isSubmittingReorder} className="font-dm px-5 py-2.5 rounded-md text-white hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed" style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700 }}>{isSubmittingReorder ? "Creating Inquiry..." : "Confirm Reorder"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─────────── TransactionsTab — client-scoped delivered and invoiced orders ─────────── */
function TransactionsTab({ clientName }: { clientName: string }) {
  const { byClient } = useOrders("invoices");
  const [liveReceiptPreview, setLiveReceiptPreview] =
    useState<ClientReceiptPreview | null>(null);
  const [receiptToView, setReceiptToView] = useState<NonNullable<Inquiry["officialReceipt"]> | null>(null);
  const clientInquiries = byClient(clientName).filter((inquiry) => !inquiry.archived);
  const allOrders = Array.from(new Map(
    clientInquiries
      .filter((inquiry) => (
        ["delivered", "paid"].includes(inquiry.stage)
        || invoiceAvailable(inquiry)
        || paymentState(inquiry).state === "FULLY_PAID"
        || inquiry.officialReceipt?.invoiceId === inquiry.id
      ))
      .map((inquiry) => [inquiry.invoiceNo?.trim().toUpperCase() || inquiry.id, inquiry] as const),
  ).values());

  return (
    <div className="px-4 py-4 sm:px-6 sm:py-5">
      <div className="overflow-x-auto rounded-xl border border-slate-200/70 bg-white" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
        <table className="w-full min-w-[1100px] table-fixed text-[12px]">
          <colgroup>
            <col style={{ width: "9%" }} /><col style={{ width: "13%" }} /><col style={{ width: "18%" }} />
            <col style={{ width: "10%" }} /><col style={{ width: "12%" }} /><col style={{ width: "13%" }} /><col style={{ width: "25%" }} />
          </colgroup>
          <thead style={{ backgroundColor: "#F4F6F9" }}>
            <tr>
              {["Date", "PO No.", "Item", "Amount", "Payment Terms", "Status", "Official Receipt"].map((h) => (
                <th key={h} className="font-dm text-left px-4 py-3" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {allOrders.length === 0 && (
              <tr><td colSpan={7} className="px-6 py-8 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>No transactions yet.</td></tr>
            )}
            {allOrders.map((inq) => {
              const inquiryPaymentState = paymentState(inq);
              const liveInvoice = "source" in inq
                ? (inq as ClientView).sourceInvoice
                : undefined;

              const liveReceiptAvailable =
                liveInvoice?.status === "paid" &&
                liveInvoice.officialReceiptStatus === "issued" &&
                Boolean(liveInvoice.officialReceiptDocumentId) &&
                Boolean(liveInvoice.officialReceiptReference);
              const fullyPaid = inq.stage === "paid" || inquiryPaymentState.state === "FULLY_PAID";
              const eligibleForReceipt = inquiryPaymentState.state === "FULLY_PAID"
                && inquiryPaymentState.remainingInvoiceBalance === 0
                && !paymentRecords(inq).some((payment) => payment.verificationStatus === "pending");
              const actualInvoiceNumber = inq.invoiceNo?.trim();
              const issuedReceipt = inq.officialReceipt?.status === "issued"
                && inq.officialReceipt.invoiceId === inq.id
                && inq.officialReceipt.clientName === inq.clientName
                && (!actualInvoiceNumber || inq.officialReceipt.invoiceNo === actualInvoiceNumber)
                ? inq.officialReceipt
                : undefined;
              const poNumber = poNumberForDisplay(inq) ?? "—";
              const itemDescription = inq.products
                .map((product) => product.filterName ?? product.type)
                .filter(Boolean)
                .join(", ") || "—";
              return (
              <tr key={inq.id} className="border-t border-slate-200/70 hover:bg-slate-50">
                <td className="px-4 py-3 font-dm whitespace-nowrap" style={{ fontSize: 12, color: "#475569" }}>{"source" in inq ? formatWorkflowDate(inq.invoiceDate) : inq.invoiceDate ?? inq.deliveredDate ?? inq.submittedDate}</td>
                <td className="px-4 py-3 font-mono-jb whitespace-nowrap" style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}>{poNumber}</td>
                <td className="px-4 py-3 font-dm" style={{ fontSize: 12, color: "#0F172A" }}>{itemDescription}</td>
                <td className="px-4 py-3 font-syne" style={{ fontSize: 12, fontWeight: 700, color: "#0F172A" }}>₱{invoiceTotal(inq).toLocaleString("en-PH")}</td>
                <td className="px-4 py-3 font-dm" style={{ fontSize: 12, color: "#475569" }}>{inq.paymentTerms}</td>
                <td className="px-4 py-3 whitespace-nowrap">
                  <span className="inline-flex items-center font-dm whitespace-nowrap px-2.5 py-1 rounded-full" style={{ fontSize: 11, fontWeight: 700, backgroundColor: fullyPaid ? "#DCFCE7" : "#DBEAFE", color: fullyPaid ? "#15803D" : "#1D4ED8" }}>
                    {fullyPaid ? "✅ Paid" : `📦 ${stageLabel[inq.stage]}`}
                  </span>
                </td>
                <td className="px-4 py-3 font-dm" style={{ fontSize: 12, color: issuedReceipt ? "#15803D" : fullyPaid ? "#B45309" : "#94A3B8", fontWeight: 500 }}>
                  {liveInvoice ? (
                    liveReceiptAvailable ? (
                      <button
                        type="button"
                        className="flex flex-col items-start gap-1 whitespace-nowrap text-left font-dm text-xs font-semibold text-[#C8102E] underline decoration-[#C8102E]/40 underline-offset-2 hover:text-[#991B1B]"
                        onClick={() => setLiveReceiptPreview({
                          url: "/api/phase2/documents/invoices/" +
                            encodeURIComponent(liveInvoice.id) +
                            "/official-receipt/" +
                            encodeURIComponent(liveInvoice.officialReceiptDocumentId!),
                          filename: liveInvoice.officialReceiptReference + ".pdf",
                          title: liveInvoice.officialReceiptReference + " Official Receipt"
                        })}
                      >
                        <span className="whitespace-nowrap font-mono-jb" style={{ color: "#15803D", fontSize: 12, textDecoration: "none" }}>{liveInvoice.officialReceiptReference}</span>
                        <span>View OR</span>
                      </button>
                    ) : liveInvoice.officialReceiptStatus === "conflict" ||
                        liveInvoice.officialReceiptStatus === "unavailable" ||
                        liveInvoice.officialReceiptStatus === "issued" ||
                        !liveInvoice.officialReceiptStatus
                      ? "Receipt Unavailable"
                      : eligibleForReceipt && liveInvoice.status === "paid"
                        ? "OR Pending"
                        : "Not Issued"
                  ) : issuedReceipt ? (
                    <button onClick={() => setReceiptToView(issuedReceipt)} className="flex flex-col items-start gap-1 whitespace-nowrap text-left font-dm text-xs font-semibold text-[#C8102E] underline decoration-[#C8102E]/40 underline-offset-2 hover:text-[#991B1B]"><span className="whitespace-nowrap font-mono-jb" style={{ color: "#15803D", fontSize: 12, textDecoration: "none" }}>{issuedReceipt.orNumber}</span><span>View OR</span></button>
                  ) : eligibleForReceipt ? "OR Pending" : "Not Issued"}
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {liveReceiptPreview && (
        <ClientReceiptViewer
          document={liveReceiptPreview}
          onClose={() => setLiveReceiptPreview(null)}
        />
      )}
      {receiptToView && <OfficialReceiptPreviewModal receipt={receiptToView} onClose={() => setReceiptToView(null)} />}

    </div>
  );
}

/* ─────────── NewOrderWizardModal — multi-product wizard with dynamic dimensions ─────────── */
function formatRequestedDeliveryDate(value: string): string {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function NewOrderWizardModal({ clientName, reorderSource, reorderQuantities, onClose, onSubmitted }: {
  clientName: string;
  reorderSource?: Inquiry;
  reorderQuantities?: Record<string, number>;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const { realMode, profile } = useClientData();
  const loadProductSketchAttachment = useProductSketchLoader();
  const { real, demo } = useOrders();
  const { addInquiryWithProductSketches } = real;
  const { push: pushNotif } = useNotifications();

  const [step, setStep] = useState(1);
  const [contactPerson, setContactPerson] = useState(reorderSource?.contactPerson ?? "");
  const registeredContact = registeredRepresentativeName(profile);
  const [paymentTerms, setPaymentTerms] = useState<"15-Day Terms" | "30-Day Terms">(reorderSource?.paymentTerms ?? "30-Day Terms");
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState("");
  const [generalNotes, setGeneralNotes] = useState(reorderSource ? `Reorder of ${reorderSource.joNumber ?? reorderSource.code}` : "");
  /* Multi-product state — clients can add multiple filters per inquiry. */
  const [products, setProducts] = useState<ProductLine[]>(reorderSource
    ? reorderSource.products.map((product, index) => {
      const type = reorderFilterTypeCode(product.type);
      return {
        ...product,
        id: `p${index + 1}`,
        type,
        filterName: product.filterName?.trim() || labelForType(type),
        qty: reorderQuantities?.[product.id] ?? product.qty,
      };
    })
    : [{ ...blankProduct("p1"), filtrationRating: "10-micron" }]);
  const [activeIdx, setActiveIdx] = useState(0);
  /* Per-product sketch files — keyed by product id (File objects can't live in the store) */
  const [sketchFiles, setSketchFiles] = useState<Record<string, File | null>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submissionStarted = useRef(false);
  const submissionKey = useRef<string | null>(realMode ? recoveryKey(window.location.href) : null);
  const pendingInquiry = useRef<{ input: ClientInquiryInput; sketches: InquirySketchInput[] } | null>(null);
  const [submissionError, setSubmissionError] = useState('');
  const { refresh: refreshInquiries } = useClientData();
  useEffect(() => {
    if (!realMode) return;
    const key = submissionKey.current;
    if (!key) return;
    const controller = new AbortController();
    clientPortalApi.inquirySubmission(key, controller.signal).then(created => {
      if (controller.signal.aborted) return;
      if (created) {
        retainRecoveryKey(null);
        refreshInquiries();
        window.dispatchEvent(new Event('enterflow:client-inquiry-submitted'));
        toast.success(`Inquiry ${created.reference} was already submitted`);
        onSubmitted(); onClose();
      } else setSubmissionError('A previous submission is not yet confirmed. Reattach the original sketches and retry.');
    }).catch(() => { if (!controller.signal.aborted) setSubmissionError('The previous submission could not be checked. Keep the same form and retry.'); });
    return () => controller.abort();
    // Recovery runs once when this wizard opens; callbacks change on provider refresh.
  }, []);

  useEffect(() => {
    if (!reorderSource) return;
    let cancelled = false;
    const loadSketches = async () => {
      const loaded = await Promise.all(reorderSource.products.map(async (product, index) => {
        const sketch = await loadProductSketchAttachment(reorderSource.id, product.id);
        if (!sketch) return { productId: `p${index + 1}`, file: null, hadSketchName: Boolean(product.sketchFileName) };
        const blob = await fetch(sketch.dataUrl).then((response) => {
          if (!response.ok) throw new Error(`Could not read sketch ${sketch.fileName}`);
          return response.blob();
        });
        return { productId: `p${index + 1}`, file: new File([blob], sketch.fileName, { type: blob.type }), hadSketchName: false };
      }));
      if (cancelled) return;
      const sketchFilesForReorder: Record<string, File | null> = {};
      const unavailableSketches: string[] = [];
      loaded.forEach(({ productId, file, hadSketchName }, index) => {
        sketchFilesForReorder[productId] = file;
        if (hadSketchName && !file) unavailableSketches.push(reorderSource.products[index].sketchFileName ?? "Sketch");
      });
      setSketchFiles((previous) => ({ ...previous, ...sketchFilesForReorder }));
      if (unavailableSketches.length) {
        setProducts((previous) => previous.map((product) => sketchFilesForReorder[product.id] === null
          ? { ...product, sketchFileName: undefined }
          : product));
        toast.warning("Some previous sketches could not be reused", { description: `${unavailableSketches.join(", ")} — please attach them again if needed.` });
      }
    };
    void loadSketches().catch((error) => {
      if (!cancelled) {
        console.error("[EnterFlow] Could not load sketches for reorder.");
        toast.error("Could not load the previous order sketches", {
          description: error instanceof Error ? error.message : "Please attach the sketches again.",
        });
      }
    });
    return () => { cancelled = true; };
  }, [reorderSource]);

  const active = products[activeIdx];
  const updateActive = (patch: Partial<ProductLine>) => {
    setProducts((prev) => prev.map((p, i) => (i === activeIdx ? { ...p, ...patch } : p)));
  };

  const STEPS = [
    { num: 1, label: "Filter Type" },
    { num: 2, label: "Dimensions & Material" },
    { num: 3, label: "Filtration Rating" },
    { num: 4, label: "Add-ons" },
    { num: 5, label: "Review" },
  ];

  /* Whether step is complete based on current active product. */
  const canProceed = () => {
    if (step === 1) {
      const nameLength = active.filterName?.trim().length ?? 0;
      return !!active.type && nameLength >= 3 && (!realMode || nameLength <= 200);
    }
    if (step === 2) {
      const dims = GROUP_TEMPLATES[groupForType(active.type)].dimensions;
      const required = dims[0]; // first listed dim is the primary required field per group
      const primaryDimension = ((active as any)[required] ?? "").toString().trim();
      const mediaLength = (active.media ?? "").trim().length;
      return isCompleteMeasurement((active as any)[required]) && !invalidMeasurementField(active, realMode ? 100 : Infinity) && primaryDimension.length > 0 && (!realMode || primaryDimension.length <= 100) && mediaLength > 0 && (!realMode || mediaLength <= 255);
    }
    if (step === 3) return !!(active.filtrationRating ?? "10-micron");
    if (step === 4) return Number.isInteger(active.qty) && active.qty >= 10 && (!realMode || active.qty <= 1_000_000);
    return true;
  };

  const measurementError = () => products.some(product => {
    const required = GROUP_TEMPLATES[groupForType(product.type)].dimensions[0];
    return !isCompleteMeasurement((product as any)[required]) || Boolean(invalidMeasurementField(product, realMode ? 100 : Infinity));
  });

  const submitDemo = async () => {
    if (submissionStarted.current) return;
    if (!contactPerson.trim()) { toast.error("Contact person required"); return; }
    if (products.some((p) => !Number.isInteger(p.qty) || p.qty < 10)) { toast.error("Each product must have a whole-number quantity of at least 10"); return; }

    /* Stamp per-product filtrationRating and sketchFileName, then build the finalProducts array. */
    const finalProducts: ProductLine[] = products.map(normalizeProductMeasurements).map((p) => {
      const rating = p.filtrationRating ?? "10-micron";
      const sketchFileObj = sketchFiles[p.id] ?? null;
      return {
        ...p,
        sketchFileName: sketchFileObj?.name ?? p.sketchFileName,
        notes: p.notes || (rating === "custom" ? `Custom filtration · ${generalNotes}` : `Filtration: ${rating}`),
      };
    });

    const inquiryData = {
      clientName, contactPerson, paymentTerms, generalNotes,
      dueDate: requestedDeliveryDate
        ? formatRequestedDeliveryDate(requestedDeliveryDate)
        : undefined,
      products: finalProducts,
      /* Legacy single-sketch field — show comma-joined list for multi-product */
      inquirySketch: finalProducts.map((p) => p.sketchFileName).filter(Boolean).join(", ") || undefined,
    };
    const productSketches: Record<string, File> = {};
    Object.entries(sketchFiles).forEach(([productId, file]) => {
      if (file) productSketches[productId] = file;
    });
    let code: string;
    const missingSketchIndex = products.findIndex(
  (product) => !sketchFiles[product.id]
);

if (missingSketchIndex !== -1) {
  setActiveIdx(missingSketchIndex);
  toast.error(
    `Please attach an engineering sketch for Product ${missingSketchIndex + 1}.`
  );
  return;
}
    submissionStarted.current = true;
    setIsSubmitting(true);
    try {
      code = Object.keys(productSketches).length
        ? await demo!.addInquiryWithProductSketches(inquiryData, productSketches)
        : demo!.addInquiry(inquiryData);
    } catch (error) {
      submissionStarted.current = false;
      setIsSubmitting(false);
      toast.error("Could not submit the inquiry attachments", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
      return;
    }
    pushNotif({
      dept: "sales",
      title: reorderSource ? `🔁 Reorder from ${clientName}` : `New inquiry from ${clientName}`,
      body: `${code} · ${finalProducts.length} product${finalProducts.length > 1 ? "s" : ""} · ${finalProducts.reduce((s, p) => s + p.qty, 0)} pcs total · ${reorderSource ? `based on ${reorderSource.joNumber ?? reorderSource.code} · awaiting validation` : "Standard"}`,
      link: "sales",
      recipients: ["owner", "operations", "sales"],
    });
    toast.success(reorderSource ? `Reorder submitted as ${code}` : "Inquiry submitted", { description: "Sent to Sales for validation." });
    onSubmitted();
  };

  const submit = async () => {
    if (submissionStarted.current) return;
    if (measurementError()) { setSubmissionError('Enter complete decimal measurements for every filter.'); toast.error('Enter complete decimal measurements for every filter.'); return; }
    if (!realMode) { await submitDemo(); return; }
    const input: ClientInquiryInput = {
        paymentTermCode: paymentTerms === "30-Day Terms" ? "NET30" : "NET15",
        requestedDeliveryDate: requestedDeliveryDate || null,
        generalNotes: generalNotes.trim() || null,
        products: products.map(normalizeProductMeasurements).map((product) => ({
          type: product.type,
          filterName: product.filterName?.trim() ?? "",
          quantity: product.qty,
          specifications: {
            od1: product.od1, od2: product.od2, id1: product.id1, id2: product.id2,
            height: product.height, overallHeight: product.overallHeight, length: product.length,
            width: product.width, thickness: product.thickness, depth: product.depth,
            pocketCount: product.pocketCount, diameter: product.diameter,
            clothCuttingWidth: product.clothCuttingWidth, clothCuttingLength: product.clothCuttingLength,
            springPlateCenterToCenter: product.springPlateCenterToCenter,
            springPlateWidth: product.springPlateWidth, springPlateLength: product.springPlateLength,
            padOd: product.padOd, padId: product.padId, media: product.media,
            innerCore: product.innerCore, outerCore: product.outerCore, oring: product.oring,
            gasket: product.gasket, oem: product.oem, filtrationRating: product.filtrationRating,
            notes: product.notes,
          },
        })),
      };
    const validationError = profile && !registeredContact && !submissionKey.current
      ? registeredRepresentativeError
      : validateClientInquiryDraft(input);
    if (validationError) {
      setSubmissionError(validationError);
      toast.error(validationError);
      return;
    }
    submissionStarted.current = true;
    setIsSubmitting(true);
    setSubmissionError('');
    try {
      const retrying = pendingInquiry.current !== null || submissionKey.current !== null;
      submissionKey.current ??= crypto.randomUUID();
      retainRecoveryKey(submissionKey.current);
      pendingInquiry.current ??= { input, sketches: products.flatMap((product, index) => {
        const file = sketchFiles[product.id];
        return file ? [{ lineNumber: index + 1, file }] : [];
      }) };
      const previous = retrying ? await clientPortalApi.inquirySubmission(submissionKey.current) : null;
      const created = previous ?? await real.addInquiry(pendingInquiry.current.input, pendingInquiry.current.sketches, submissionKey.current);
      retainRecoveryKey(null);
      if (previous) {
        refreshInquiries();
        window.dispatchEvent(new Event('enterflow:client-inquiry-submitted'));
      }
      toast.success(`Inquiry ${created.reference} submitted`);
      onSubmitted();
      onClose();
    } catch (error) {
      submissionStarted.current = false;
      const uncertain = !(error instanceof ApiError) || ['NETWORK_ERROR', 'INVALID_RESPONSE', 'SUBMISSION_UNCONFIRMED', 'SUBMISSION_CONFLICT', 'SERVICE_UNAVAILABLE'].includes(error.code ?? '');
      if (!uncertain) pendingInquiry.current = null;
      const apiError = error instanceof ApiError ? error : null;
      const validationMessage = inquirySubmissionValidationMessage(apiError?.code, apiError?.errors);
      const message = validationMessage ?? (error instanceof Error ? error.message : 'The inquiry could not be confirmed.');
      const retryHint = uncertain
        ? ' Keep this form open. Retry checks the original inquiry and resends the same details and sketches safely.'
        : apiError?.code === 'INVALID_DOCUMENT' ? ' Review the files and retry.' : '';
      setSubmissionError(message + retryHint);
      toast.error(message);
    } finally { setIsSubmitting(false); }
  };

  const addAnotherFilter = () => {
    if (realMode && products.length >= MAX_INQUIRY_PRODUCTS) {
      toast.error(`An inquiry can include no more than ${MAX_INQUIRY_PRODUCTS} products.`);
      return;
    }
    const id = `p${Date.now()}`;
    setProducts((prev) => [...prev, { ...blankProduct(id), filtrationRating: "10-micron" }]);
    setActiveIdx(products.length);
    setStep(1);
  };
  const removeProduct = (idx: number) => {
    if (products.length === 1) return;
    setProducts((prev) => prev.filter((_, i) => i !== idx));
    setActiveIdx(Math.max(0, idx - 1));
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.6)" }}>
      <div className="bg-white rounded-xl w-full max-w-3xl flex flex-col" style={{ boxShadow: "0 24px 48px rgba(0,0,0,0.3)", maxHeight: "92vh" }} onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="px-6 py-5 border-b border-slate-200 flex items-start justify-between" style={{ backgroundColor: "#1A2B4A" }}>
          <div>
            <h2 className="font-syne text-white" style={{ fontSize: 18, fontWeight: 700 }}>New Order Inquiry</h2>
            <p className="font-dm text-white/60 mt-0.5" style={{ fontSize: 12 }}>
              Filter #{activeIdx + 1} of {products.length} · Step {step} of 5 — {STEPS[step - 1].label}
            </p>
          </div>
          <button type="button" aria-label="Close order inquiry" disabled={isSubmitting} onClick={() => { if (!submissionStarted.current && !isSubmitting) onClose(); }} className="w-8 h-8 rounded-md hover:bg-white/10 flex items-center justify-center" style={{ color: "white" }}><X size={16} /></button>
        </div>

        {submissionError && <div role="alert" className="mx-6 mt-3 rounded-md border border-red-200 bg-red-50 p-3 font-dm text-xs text-red-800">{submissionError}</div>}
        {/* Product tabs (multi-product) — always visible, with + Add Another */}
        <div className="px-6 py-3 border-b border-slate-200 flex flex-wrap items-center gap-2" style={{ backgroundColor: "#FAFBFC" }}>
          {products.map((p, i) => (
            <button
              key={p.id}
              onClick={() => setActiveIdx(i)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-md font-dm whitespace-nowrap transition-all"
              style={{
                fontSize: 12, fontWeight: 700,
                border: i === activeIdx ? "2px solid #C8102E" : "1px solid #CBD5E1",
                backgroundColor: i === activeIdx ? "#FEF2F2" : "white",
                color: i === activeIdx ? "#C8102E" : "#475569",
              }}
            >
              {FILTER_TYPE_ICON[p.type] ?? "🔩"} Filter #{i + 1}{p.filterName ? ` · ${p.filterName}` : ""}
              {/* Show sketch indicator */}
              {(sketchFiles[p.id] ?? p.sketchFileName) && <span title="Sketch attached" style={{ fontSize: 10 }}>📎</span>}
              {products.length > 1 && (
                <span onClick={(e) => { e.stopPropagation(); removeProduct(i); }} className="ml-1 hover:text-red-700"><X size={12} /></span>
              )}
            </button>
          ))}
          {/* Always-visible + Add Another Filter button */}
          <button
            onClick={addAnotherFilter}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-md font-dm whitespace-nowrap hover:bg-slate-100 transition-all"
            style={{ fontSize: 12, fontWeight: 700, color: "#475569", border: "1px dashed #CBD5E1", backgroundColor: "white" }}
          >
            <Plus size={11} /> Add Filter
          </button>
        </div>

        {/* Stepper */}
        <div className="px-6 py-4 border-b border-slate-200" style={{ backgroundColor: "#F8FAFC" }}>
          <div className="flex items-center gap-1">
            {STEPS.map((s, i) => (
              <Fragment key={s.num}>
                <button
                  onClick={() => s.num < step && setStep(s.num)}
                  disabled={s.num > step}
                  className="flex items-center gap-2 transition-opacity disabled:opacity-40"
                >
                  <span className="w-7 h-7 rounded-full flex items-center justify-center font-syne" style={{ fontSize: 12, fontWeight: 800, backgroundColor: s.num === step ? "#C8102E" : s.num < step ? "#16A34A" : "#E2E8F0", color: s.num <= step ? "white" : "#94A3B8" }}>
                    {s.num < step ? "✓" : s.num}
                  </span>
                  <span className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: s.num === step ? "#C8102E" : s.num < step ? "#15803D" : "#94A3B8", letterSpacing: 0.3 }}>{s.label}</span>
                </button>
                {i < STEPS.length - 1 && <div className="flex-1 h-0.5" style={{ backgroundColor: i < step - 1 ? "#16A34A" : "#E2E8F0" }} />}
              </Fragment>
            ))}
          </div>
        </div>

        <div className="p-6 overflow-auto flex flex-col gap-5" style={{ minHeight: 380 }}>
          {/* Inquiry-level info shown only on step 1 */}
          {realMode && step === 1 && <DeliveryPreference readOnly/>}
          {step === 1 && (
            <div className="rounded-lg p-4 grid grid-cols-2 gap-3" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
              <Field label="Company"><input value={clientName} disabled className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 bg-slate-100" style={{ fontSize: 13, color: "#475569" }} /></Field>
              {realMode ? (
                <Field label="Contact Person"><input aria-label="Contact Person" value={registeredContact} readOnly className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 bg-slate-100" style={{ fontSize: 13, color: "#475569" }} /></Field>
              ) : (
                <Field label="Contact Person *"><input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} placeholder="Full name" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} /></Field>
              )}
              <Field label="Payment Terms">
                <select value={paymentTerms} onChange={(e) => setPaymentTerms(e.target.value as any)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }}>
                  <option>15-Day Terms</option><option>30-Day Terms</option>
                </select>
              </Field>
              <Field label="Client Requested Delivery Date (optional)">
                <input
                  type="date"
                  value={requestedDeliveryDate}
                  onChange={(e) => setRequestedDeliveryDate(e.target.value)}
                  className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
                  style={{ fontSize: 13 }}
                />
              </Field>
              <div className="col-span-2 flex flex-col gap-1.5">
                <label className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Notes <span style={{ color: "#94A3B8", fontWeight: 400 }}>(optional)</span></label>
                <textarea value={generalNotes} maxLength={realMode ? 5000 : undefined} onChange={(e) => setGeneralNotes(e.target.value)} placeholder="Special instructions, brand references..." rows={2} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white resize-none" style={{ fontSize: 13 }} />
              </div>
            </div>
          )}

          {/* STEP 1 — Filter Type (16 types grouped by category, single click) */}
          {step === 1 && (
            <FilterTypePicker
              selectedType={active.type}
              filterName={active.filterName ?? ""}
              onTypeChange={(code) => updateActive({ type: code })}
              onNameChange={(name) => updateActive({ filterName: name })}
            />
          )}

          {/* STEP 2 — Dimensions & Material (group-driven dynamic fields) */}
          {step === 2 && (
            <DynamicDimensionFields product={active} onChange={updateActive} />
          )}

          {/* STEP 3 — Filtration Rating (per-product) */}
          {step === 3 && (
            <div>
              <div className="font-dm mb-1" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>What filtration rating do you need?</div>
              <div className="font-dm mb-3" style={{ fontSize: 11, color: "#94A3B8" }}>
                This rating applies to <span style={{ fontWeight: 700, color: "#1A2B4A" }}>Filter #{activeIdx + 1}{active.filterName ? ` · ${active.filterName}` : ""}</span> only.
              </div>
              <div className="grid grid-cols-2 gap-3">
                {FILTRATION_RATINGS.map((r) => {
                  const act = (active.filtrationRating ?? "10-micron") === r.value;
                  return (
                    <button key={r.value} onClick={() => updateActive({ filtrationRating: r.value })} className="rounded-lg p-3 flex flex-col items-start gap-0.5 text-left" style={{ border: act ? "2px solid #C8102E" : "1px solid #E2E8F0", backgroundColor: act ? "#FEF2F2" : "white", padding: act ? 11 : 12 }}>
                      <span className="font-syne" style={{ fontSize: 14, fontWeight: 700, color: act ? "#C8102E" : "#0F172A" }}>{r.label}</span>
                      <span className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>{r.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 4 — Add-ons (qty + optional + sketch) */}
          {step === 4 && (
            <div className="flex flex-col gap-4">
              <div>
                <div className="font-dm mb-3" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Quantity *</div>
                <input type="number" min={10} max={realMode ? 1_000_000 : undefined} step={1} value={active.qty === 0 ? "" : active.qty} onChange={(e) => { const input = e.currentTarget; const normalized = input.value.replace(/^0+(?=\d)/, ""); if (normalized !== input.value) input.value = normalized; updateActive({ qty: Number(normalized) }); }} className="w-full font-syne px-4 py-3 rounded-md border-2 border-slate-300 outline-none focus:border-slate-500 bg-white" style={{ fontSize: 24, fontWeight: 800, color: "#0F172A" }} />
                <div className="font-dm mt-1" style={{ fontSize: 11, color: !Number.isInteger(active.qty) || active.qty < 10 || (realMode && active.qty > 1_000_000) ? "#C8102E" : "#94A3B8" }}>{!Number.isInteger(active.qty) || active.qty < 10 || (realMode && active.qty > 1_000_000) ? "⚠️ Enter a whole number from 10 to 1,000,000 pcs" : "Minimum 10 pcs"}</div>
              </div>
              <div>
                <div className="font-dm mb-2" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Optional components</div>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Inner Core"><input value={active.innerCore ?? ""} maxLength={realMode ? 255 : undefined} onChange={(e) => updateActive({ innerCore: e.target.value })} placeholder="e.g. Perforated 2mm" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} /></Field>
                  <Field label="Outer Core"><input value={active.outerCore ?? ""} maxLength={realMode ? 255 : undefined} onChange={(e) => updateActive({ outerCore: e.target.value })} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} /></Field>
                  <Field label="O-Ring"><input value={active.oring ?? ""} maxLength={realMode ? 255 : undefined} onChange={(e) => updateActive({ oring: e.target.value })} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} /></Field>
                  <Field label="Gasket"><input value={active.gasket ?? ""} maxLength={realMode ? 255 : undefined} onChange={(e) => updateActive({ gasket: e.target.value })} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} /></Field>
                  <Field label="OEM Reference"><input value={active.oem ?? ""} maxLength={160} onChange={(e) => updateActive({ oem: e.target.value })} placeholder="e.g. KF-OS.107.65.252" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} /></Field>
                </div>
              </div>
              <div className="rounded-lg p-3" style={{ backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
                <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 700, color: "#1E3A8A", letterSpacing: 0.4, textTransform: "uppercase" }}>📎 Engineer Sketch (Required)</div>
                <div className="font-dm mb-2" style={{ fontSize: 10, color: "#3B82F6" }}>
                  Sketch for <span style={{ fontWeight: 700 }}>Filter #{activeIdx + 1}{active.filterName ? ` · ${active.filterName}` : ""}</span> only — each filter has its own sketch.
                </div>
                {(() => {
                  const sketchFile = sketchFiles[active.id] ?? null;
                  const savedName = active.sketchFileName;
                  return sketchFile ? (
                    <div className="flex items-center gap-3 bg-white rounded-md px-3 py-2 border border-blue-200">
                      <FileCheck size={14} style={{ color: "#2563EB" }} />
                      <span className="font-dm flex-1" style={{ fontSize: 12, color: "#0F172A", fontWeight: 600 }}>{sketchFile.name}</span>
                      <button onClick={() => { setSketchFiles((prev) => ({ ...prev, [active.id]: null })); updateActive({ sketchFileName: undefined }); }} className="text-slate-400 hover:text-red-500"><X size={14} /></button>
                    </div>
                  ) : savedName ? (
                    <div className="flex items-center gap-3 bg-white rounded-md px-3 py-2 border border-blue-200">
                      <FileCheck size={14} style={{ color: "#2563EB" }} />
                      <span className="font-dm flex-1" style={{ fontSize: 12, color: "#0F172A", fontWeight: 600 }}>{savedName}</span>
                      <button onClick={() => updateActive({ sketchFileName: undefined })} className="text-slate-400 hover:text-red-500"><X size={14} /></button>
                    </div>
                  ) : (
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input type="file" accept=".jpg,.jpeg,.png,.pdf" aria-label={`Attach sketch for filter ${activeIdx + 1}`} className="hidden" onChange={(e) => {
                        const input = e.currentTarget;
                        const file = input.files?.[0];
                        if (!file) return;
                        const existing = Object.entries(sketchFiles)
                          .filter(([productId, current]) => productId !== active.id && current)
                          .map(([, current]) => current!);
                        const validationError = realMode ? validateInquirySketchFile(file, existing) : null;
                        input.value = "";
                        if (validationError) { toast.error(validationError); return; }
                        setSketchFiles((previous) => ({ ...previous, [active.id]: file }));
                        updateActive({ sketchFileName: file.name });
                      }} />
                      <span className="flex items-center gap-2 px-3 py-2 rounded-md font-dm hover:bg-blue-100" style={{ fontSize: 12, fontWeight: 600, color: "#1D4ED8", border: "1.5px dashed #93C5FD" }}>
                        <Camera size={13} /> Browse PDF / JPG / PNG · 10 MB each, 25 MB total
                      </span>
                    </label>
                  );
                })()}
              </div>
            </div>
          )}

          {/* STEP 5 — Review */}
          {step === 5 && (
            <div className="flex flex-col gap-3">
              <div className="font-dm" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Review your order before submitting</div>
              {products.map((p, i) => (
                <div key={p.id} className="rounded-lg p-4" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                  <div className="font-syne mb-2" style={{ fontSize: 13, fontWeight: 800, color: "#1A2B4A" }}>Filter #{i + 1} — {labelForType(p.type)}</div>
                  <div className="grid grid-cols-2 gap-y-2 gap-x-4">
                    <ReviewLine label="Filter Name" value={p.filterName ?? "—"} />
                    <ReviewLine label="Quantity" value={`${p.qty} pcs`} />
                    {GROUP_TEMPLATES[groupForType(p.type)].dimensions.map((dim) => (
                      <ReviewLine key={dim} label={DIMENSION_LABELS[dim]} value={(p as any)[dim] ? String((p as any)[dim]) : "—"} />
                    ))}
                    <ReviewLine label="Media" value={p.media || "—"} />
                    <ReviewLine label="OEM Ref" value={p.oem || "—"} />
                  </div>
                </div>
              ))}
              <div className="rounded-lg p-4 grid grid-cols-2 gap-y-2 gap-x-4" style={{ backgroundColor: "#FEF3C7", border: "1px solid #FDE68A" }}>
                <ReviewLine label="Payment Terms" value={paymentTerms} />
                <ReviewLine label="Requested Date" value={requestedDeliveryDate ? formatRequestedDeliveryDate(requestedDeliveryDate) : "Not provided"} />
              </div>
              {/* Per-product filtration + sketch summary */}
              {products.map((p, i) => (
                <div key={p.id} className="rounded-md px-3 py-2 flex items-center gap-3 flex-wrap" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                  <span className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#1A2B4A" }}>Filter #{i + 1}{p.filterName ? ` · ${p.filterName}` : ""}</span>
                  <span className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>
                    Filtration: <span style={{ fontWeight: 600, color: "#0F172A" }}>{FILTRATION_RATINGS.find((r) => r.value === (p.filtrationRating ?? "10-micron"))?.label ?? p.filtrationRating ?? "10 micron"}</span>
                  </span>
                  <span className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>
                    Sketch: <span style={{ fontWeight: 600, color: (sketchFiles[p.id] ?? p.sketchFileName) ? "#16A34A" : "#94A3B8" }}>
                      {sketchFiles[p.id]?.name ?? p.sketchFileName ?? "Not attached"}
                    </span>
                  </span>
                </div>
              ))}
              {!realMode && !contactPerson.trim() && (
                <div className="rounded-md p-3 font-dm" style={{ fontSize: 12, color: "#991B1B", backgroundColor: "#FEF2F2", border: "1px solid #FECACA" }}>⚠️ Please add your contact person on Step 1 before submitting.</div>
              )}
            </div>
          )}
        </div>

        {/* Footer / nav */}
        <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-between flex-wrap gap-2">
          <button type="button" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={step === 1 || isSubmitting} className="font-dm px-4 py-2.5 rounded-md hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed" style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>← Back</button>
          <div className="flex items-center gap-2">
            {step < 5 ? (
              <button key={`next-step-${step}`} type="button" onClick={(event) => { if (event.detail > 1 || submissionStarted.current) return; if (canProceed()) { if (step === 2) setProducts(previous => previous.map(normalizeProductMeasurements)); setStep(current => current === step ? Math.min(5, current + 1) : current); } else toast.error("Please complete the required fields"); }} disabled={!canProceed()} className="font-dm px-5 py-2.5 rounded-md text-white hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2" style={{ backgroundColor: "#1A2B4A", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}>
                Next: {STEPS[step].label} →
              </button>
            ) : (
              <button key="submit-inquiry" type="button" onClick={(event) => { if (event.detail > 1 || step !== 5) return; void submit(); }} disabled={isSubmitting || submissionStarted.current} className="font-dm flex items-center gap-2 px-5 py-2.5 rounded-md text-white disabled:cursor-not-allowed disabled:opacity-60" style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>
                <ClipboardList size={15} strokeWidth={2.5} /> {isSubmitting ? "Submitting…" : "Submit Inquiry"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* Renders the 16 filter types grouped visually but each clickable directly. After selection, asks for filter name (≥3 chars). */
function FilterTypePicker({ selectedType, filterName, onTypeChange, onNameChange }: { selectedType: string; filterName: string; onTypeChange: (code: string) => void; onNameChange: (name: string) => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="font-dm" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>What type of filter do you need?</div>
      {GROUP_DISPLAY.map(({ group, label }) => {
        const types = Object.values(FILTER_TYPE_CATALOG).filter((t) => t.group === group);
        if (types.length === 0) return null;
        return (
          <div key={group}>
            <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>{label}</div>
            <div className="grid grid-cols-3 gap-2">
              {types.map((t) => {
                const active = selectedType === t.code;
                return (
                  <button key={t.code} onClick={() => onTypeChange(t.code)} className="rounded-lg p-3 flex items-center gap-2 text-left transition-all" style={{ border: active ? "2px solid #C8102E" : "1px solid #E2E8F0", backgroundColor: active ? "#FEF2F2" : "white", padding: active ? 11 : 12 }}>
                    <span style={{ fontSize: 18 }}>{FILTER_TYPE_ICON[t.code] ?? "🔧"}</span>
                    <span className="font-dm" style={{ fontSize: 12, fontWeight: 700, color: active ? "#C8102E" : "#0F172A" }}>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
      <div className="rounded-lg p-4" style={{ backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
        <label className="font-dm block mb-2" style={{ fontSize: 12, fontWeight: 700, color: "#1E3A8A" }}>Filter Name * <span style={{ fontWeight: 400, color: "#64748B" }}>(at least 3 characters)</span></label>
        <input value={filterName} onChange={(e) => onNameChange(e.target.value)} placeholder="e.g. Air/Oil Separator Filter" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
      </div>
    </div>
  );
}

/* Group-driven dimension fields. Reads the group from the selected filter type. */
function DynamicDimensionFields({ product, onChange }: { product: ProductLine; onChange: (p: Partial<ProductLine>) => void }) {
  const group = groupForType(product.type);
  const dims = GROUP_TEMPLATES[group].dimensions;
  const setDim = (key: DimensionKey, v: string) => onChange({ [key]: v } as Partial<ProductLine>);
  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="font-dm mb-3" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Dimensions <span style={{ fontWeight: 400, color: "#94A3B8" }}>· {labelForType(product.type)}</span></div>
        <div className="grid grid-cols-3 gap-3">
          {dims.map((dim, i) => (
            <Field key={dim} label={`${DIMENSION_LABELS[dim]}${i === 0 ? " *" : ""}`}>
              <MeasurementInput key={`${product.id}:${dim}`} label={DIMENSION_LABELS[dim]} required={i === 0}
                value={(product as any)[dim] ?? ""} onChange={value => setDim(dim, value)} />
            </Field>
          ))}
        </div>
      </div>
      <div>
        <div className="font-dm mb-2" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Filter Media *</div>
        <input value={product.media ?? ""} onChange={(e) => onChange({ media: e.target.value })} placeholder="e.g. Microglass Fiber, Pleated ZS20, Cellulose, Stainless mesh..." className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
      </div>
    </div>
  );
}


function ProductCard({ index, product, isOpen, onToggle, onChange, onRemove }: {
  index: number; product: ProductLine; isOpen: boolean;
  onToggle: () => void; onChange: (p: Partial<ProductLine>) => void; onRemove?: () => void;
}) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="flex items-center justify-between px-4 py-3" style={{ backgroundColor: isOpen ? "#1A2B4A" : "#F4F6F9" }}>
        <button onClick={onToggle} className="flex-1 flex items-center gap-2 text-left">
          <span className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: isOpen ? "white" : "#0F172A" }}>Product #{index + 1} — {product.type}</span>
          <span className="font-dm" style={{ fontSize: 12, color: isOpen ? "rgba(255,255,255,0.7)" : "#64748B" }}>· Qty {product.qty}</span>
        </button>
        <div className="flex items-center gap-1">
          {onRemove && (
            <button onClick={onRemove} aria-label="Remove product" className="w-7 h-7 rounded-md hover:bg-white/20 flex items-center justify-center" style={{ color: isOpen ? "white" : "#C8102E" }}>
              <Trash2 size={14} />
            </button>
          )}
          <button onClick={onToggle} className="w-7 h-7 rounded-md hover:bg-white/20 flex items-center justify-center" style={{ color: isOpen ? "white" : "#475569" }}>
            {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
          </button>
        </div>
      </div>
      {isOpen && (
        <div className="p-4 flex flex-col gap-3">
          <Field label="Filter Type">
            <select value={product.type} onChange={(e) => onChange({ type: e.target.value })} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }}>
              <option>Air Filter</option><option>Oil Filter</option><option>Oil Separator</option><option>Column Filter</option>
            </select>
          </Field>
          <div className="grid grid-cols-3 gap-3">
            <Field label="OD 1 (mm)"><Num v={product.od1 ?? ""} onChange={(v) => onChange({ od1: v })} /></Field>
            <Field label="OD 2 (mm)"><Num v={product.od2 ?? ""} onChange={(v) => onChange({ od2: v })} /></Field>
            <Field label="Height (mm)"><Num v={product.height ?? ""} onChange={(v) => onChange({ height: v })} /></Field>
            <Field label="ID 1 (mm)"><Num v={product.id1 ?? ""} onChange={(v) => onChange({ id1: v })} /></Field>
            <Field label="ID 2 (mm)"><Num v={product.id2 ?? ""} onChange={(v) => onChange({ id2: v })} /></Field>
            <Field label="OEM Ref."><Txt v={product.oem ?? ""} onChange={(v) => onChange({ oem: v })} /></Field>
          </div>
          <Field label="Filter Media"><Txt v={product.media ?? ""} onChange={(v) => onChange({ media: v })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Inner Core"><Txt v={product.innerCore ?? ""} onChange={(v) => onChange({ innerCore: v })} /></Field>
            <Field label="Outer Core"><Txt v={product.outerCore ?? ""} onChange={(v) => onChange({ outerCore: v })} /></Field>
            <Field label="O-Ring"><Txt v={product.oring ?? ""} onChange={(v) => onChange({ oring: v })} /></Field>
            <Field label="Gasket"><Txt v={product.gasket ?? ""} onChange={(v) => onChange({ gasket: v })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Quantity *">
              <input type="number" min={10} value={product.qty} onChange={(e) => onChange({ qty: Number(e.target.value) })} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>Min: 10 pcs</div>
            </Field>
            <Field label="Line Notes"><Txt v={product.notes ?? ""} onChange={(v) => onChange({ notes: v })} /></Field>
          </div>
        </div>
      )}
    </div>
  );
}

function CancellationTermsPanel() {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 font-dm" style={{ fontSize: 12, color: "#78350F", lineHeight: 1.6 }}>
      <div className="mb-2" style={{ fontWeight: 800 }}>Terms &amp; Conditions — Included with Quotation</div>
      <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
        <li><strong>Payment:</strong> Payment terms are indicated in the quotation. Required downpayments must be verified before the order proceeds.</li>
        <li><strong>No Refunds:</strong> All sales are final. No refunds will be issued once the order has been confirmed and processed.</li>
        <li><strong>No Replacements:</strong> Products are not eligible for replacement after delivery.</li>
        <li><strong>Delivery:</strong> Delivery arrangements and schedules are based on the confirmed order. Actual delivery may vary depending on production completion and logistics.</li>
        <li><strong>Contact:</strong> Tel: +63 (2) 8861-5737 / +63 (2) 8653-3750 · Mobile: +63 (956) 657-3837 · Email: enterfil.filtration@yahoo.com / zuluetaellen@gmail.com</li>
        <li><strong>Office Hours:</strong> Monday–Friday, 8:00 AM–6:00 PM · Sitio Hulo, Brgy. Balasing – San Jose Rd, Santa Maria, 3022 Bulacan</li>
      </ul>
    </div>
  );
}

function OrderReferenceHeading({ reference, documentReference }: { reference: string; documentReference?: string }) {
  return (
    <span className="inline-flex min-w-0 max-w-full flex-wrap items-center gap-x-2 gap-y-1">
      <span className="font-mono-jb text-sm font-bold text-slate-800">{reference}</span>
      {documentReference && (
        <span className="max-w-full break-all rounded-full bg-slate-100 px-2 py-0.5 font-mono-jb text-[10px] font-medium text-slate-600">
          {documentReference}
        </span>
      )}
    </span>
  );
}

function ClientOrderCard({ inquiry, onUploadPO, onCancel, onPayInvoice, autoExpand = false, onTargetHandled }: { inquiry: Inquiry; onUploadPO: () => void; onCancel: (reason: string, termsAcknowledged: boolean) => void | Promise<unknown>; onPayInvoice: (invoiceId?: string) => void; autoExpand?: boolean; onTargetHandled?: () => void }) {
  const { realMode } = useClientData();
  const { push: pushNotif } = useNotifications();
  const { updateInquiry, real } = useOrders('orders', realMode ? (inquiry as ClientView).orderId : undefined);
  const { decideQuotation, requestQuotationRevision } = real;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!autoExpand) return;
    setOpen(true);
    onTargetHandled?.();
  }, [autoExpand, onTargetHandled]);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelTermsOpen, setCancelTermsOpen] = useState(false);
  const [cancelTermsAcknowledged, setCancelTermsAcknowledged] = useState(false);
  const [cancellationSubmitting, setCancellationSubmitting] = useState(false);
  const [cancellationError, setCancellationError] = useState("");
  /* Section C — revision request modal */
  const [showRevisionModal, setShowRevisionModal] = useState(false);
  const [revisionNoteDraft, setRevisionNoteDraft] = useState("");
  const [decisionReason, setDecisionReason] = useState("");
  const [showRejectionReason, setShowRejectionReason] = useState(false);
  const quoteExpiry = inquiry.quotationStatus === "expired" ? "Expired" : quotationExpiry(inquiry.quotationDoc?.validUntil);
  const revisionState = inquiry.quotationRevisionState;
  const clientSource = (inquiry as ClientView).source;
  const quotationUnavailable = Boolean(clientSource?.errors.some(section => section === 'order' || section === 'quotations'));
  const [decisionError, setDecisionError] = useState("");
  useEffect(() => {
    setDecisionReason("");
    setShowRejectionReason(false);
    setDecisionError("");
  }, [inquiry.quotationId]);
  const [decisionSubmitting, setDecisionSubmitting] = useState(false);
  const [revisionSubmitting, setRevisionSubmitting] = useState(false);
  const revisionSubmissionLock = useRef(false);
  /* View full quotation doc */
  const [showQuotationDoc, setShowQuotationDoc] = useState(false);
  const [historicalQuotationDoc, setHistoricalQuotationDoc] = useState<QuotationDoc | null>(null);
  const [showInvoice, setShowInvoice] = useState<Inquiry | null>(null);
  const invoiceViews = useOrders('invoices', realMode ? (inquiry as ClientView).orderId : undefined).byClient(inquiry.clientName).filter(view => realMode && view.orderId === (inquiry as ClientView).orderId);
  /* View terms & conditions */
  const [showTerms, setShowTerms] = useState(false);
  const total = inquiry.quotationDoc?.total ?? (realMode ? NaN : quotationTotal(inquiry));
  const quotedTotalCents = quotationDecimal(inquiry.quotationDoc?.recordedTotal ?? total, 2);
  const quotedDownpaymentCents = quotationDecimal(inquiry.quotationDoc?.recordedDownpayment ?? inquiry.quotationDoc?.downpaymentAmount, 2);
  const quotedBalanceCents = quotedTotalCents !== undefined && quotedDownpaymentCents !== undefined && quotedTotalCents >= quotedDownpaymentCents
    ? quotedTotalCents - quotedDownpaymentCents : undefined;
  const invoicePayment = paymentState(inquiry);
  const hasRecordedDownpayment = realMode
    ? invoiceViews.some(invoice => paymentState(invoice).verifiedDownpaymentAmount > 0)
    : invoicePayment.downpaymentStatus === "COMPLETE";
  const cancellationStage = inquiry.stage === "inquiry" || inquiry.stage === "quotation" || inquiry.stage === "po";
  const submittedPayments = paymentRecords(inquiry);
  const latestSubmittedPayment = latestPayment(submittedPayments);
  const poSubmissions = realMode ? [] : inquiry.poSubmissions ?? [];
  const revisionHistory = inquiry.revisionRequests?.length ? inquiry.revisionRequests
    : inquiry.revisionNote ? [{ id: "legacy-revision", note: inquiry.revisionNote, requestedAt: "", quotationNo: inquiry.quotationDoc?.quotationNo, status: "pending" as const }]
    : [];
  const quotationHistoryCount = revisionHistory.length + (inquiry.quotationHistory?.length ?? 0);
  const resolvedCancellations = inquiry.cancellationHistory?.filter(request => request.resolution !== "pending") ?? [];
  const liveView = "source" in inquiry ? inquiry as ClientView : undefined;
  const currentQuotation = liveView?.source.quotations.find(quotation => quotation.id === liveView.quotationId);
  const status = clientOrderStatus(inquiry);
  const primaryInvoiceActions = invoiceActionsFor(inquiry, inquiry);
  const isInvoiceSent = invoiceAvailable(inquiry) || invoiceViews.some(invoiceAvailable);
  const demoCancellationMode = !inquiry.archived && !inquiry.pendingCancellation && !hasRecordedDownpayment
    ? inquiry.stage === "inquiry" || inquiry.stage === "quotation"
      ? "direct"
      : inquiry.stage === "po" && inquiry.poReceived && poReviewStatus(inquiry) === "Approved"
        ? "request"
        : "unavailable"
    : "unavailable";
  const quotationDocToView = historicalQuotationDoc ?? (showQuotationDoc ? inquiry.quotationDoc : undefined);

  const submitDemoRevision = () => {
    if (revisionSubmissionLock.current) return;
    const note = revisionNoteDraft.trim();
    if (note.length < 5) { toast.error("Please describe what you'd like changed (at least a few words)"); return; }
    if (hasPendingRevisionRequest(inquiry)) {
      toast.error("A quotation revision request is already awaiting Sales review.");
      return;
    }
    revisionSubmissionLock.current = true;
    const requestedAt = new Date().toISOString();
    const requestId = `revision-${inquiry.id}-${Date.now()}-${(inquiry.revisionRequests?.length ?? 0) + 1}`;
    const preview = note.length > 120 ? `${note.slice(0, 117)}...` : note;
    updateInquiry(inquiry.id, {
      revisionNote: note,
      revisionRequests: [
        ...(inquiry.revisionRequests ?? []),
        {
          id: requestId,
          note,
          requestedAt,
          quotationNo: inquiry.quotationDoc?.quotationNo,
          status: "pending",
        },
      ],
    });
    pushNotif({
      dept: "sales",
      title: `📝 Revision request from ${inquiry.clientName}`,
      body: `${inquiry.code} · ${inquiry.clientName} · ${preview}`,
      link: "sales",
      inquiryId: inquiry.id,
      recipients: ["sales"],
    });
    toast.success("Revision request sent", { description: "Sales will review and send a revised quotation soon." });
    setShowRevisionModal(false);
    setRevisionNoteDraft("");
  };

  const submitRevision = async () => {
    if (!realMode) { submitDemoRevision(); return; }
    if (quotationUnavailable || revisionState || hasPendingRevisionRequest(inquiry) || inquiry.quotationIsLatestRevision === false || !["sent", "expired"].includes(inquiry.quotationStatus ?? "")) return;
    if (revisionNoteDraft.trim().length < 5) { toast.error("Please describe what you'd like changed (at least a few words)"); return; }
    if (revisionSubmissionLock.current) return;
    revisionSubmissionLock.current = true;
    setRevisionSubmitting(true);
    try {
      await requestQuotationRevision((inquiry as ClientView).orderId, revisionNoteDraft.trim());
      toast.success("Quotation revision requested", { description: "Sales will review your requested changes." });
      setRevisionNoteDraft("");
      setShowRevisionModal(false);
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "The revision request could not be recorded.");
    } finally { revisionSubmissionLock.current = false; setRevisionSubmitting(false); }
  };

  const submitQuotationDecision = async (decision: "accepted" | "rejected") => {
    if (!inquiry.quotationId || decisionSubmitting || quotationUnavailable || revisionState || inquiry.quotationIsLatestRevision === false ||
      inquiry.quotationStatus !== "sent" || quoteExpiry === "Expired" || quoteExpiry === "Unavailable") return;
    if (decision === "rejected" && decisionReason.trim().length < 5) { setDecisionError("Please provide a brief reason for rejecting this quotation."); return; }
    setDecisionSubmitting(true); setDecisionError("");
    try {
      await decideQuotation((inquiry as ClientView).orderId, inquiry.quotationId, { decision, ...(decision === "rejected" ? { reason: decisionReason.trim() } : {}) });
      toast.success(decision === "accepted" ? "Quotation accepted" : "Quotation rejected");
    } catch (cause) {
      setDecisionError(cause instanceof Error ? cause.message : "The quotation decision could not be recorded.");
    } finally { setDecisionSubmitting(false); }
  };

  const prioritizeInvoicePanel =
    ["invoiceSent", "awaitingPaymentVerification", "balanceDue"].includes(status.id)
    || latestSubmittedPayment?.verificationStatus === "rejected"
    || primaryInvoiceActions.paymentActionLabel === "MAKE PAYMENT" && primaryInvoiceActions.showPaymentAction
    || invoiceViews.some(invoice => {
      const action = invoiceActionsFor(inquiry, invoice);
      return action.showPaymentAction && ["MAKE PAYMENT", "RESUBMIT PAYMENT"].includes(action.paymentActionLabel);
    });

  const quotationRevisionHistory = poReviewStatus(inquiry) !== "Approved" && quotationHistoryCount > 0 && (
            <details className="group border-t border-slate-200 pt-2 font-dm" style={{ fontSize: 12, color: "#475569", backgroundColor: "transparent" }}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-700 [&::-webkit-details-marker]:hidden">
                <span><span style={{ fontSize: 12, fontWeight: 600 }}>Quotation Revision History</span>
                  <span className="ml-2 whitespace-nowrap">{quotationHistoryCount} {quotationHistoryCount === 1 ? "entry" : "entries"}</span>
                </span>
                <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
              </summary>

    <div className="mt-2 flex flex-col gap-2">

      {revisionHistory.map(request => (
        <div
          key={request.id}
          data-client-history-entry="quotation-request"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-dm text-xs text-slate-600"
          style={{fontSize:12,lineHeight:1.5}}
        >
          <div className="flex flex-wrap items-center gap-2">

            <b className="font-mono-jb text-[#1A2B4A]">
              {request.quotationNo ?? "Quotation"}
            </b>

            <span>Revision request</span>

            <span
              className="rounded-full px-2 py-0.5 font-semibold"
              style={{
                fontSize:11,
                backgroundColor:
                  request.decision === "rejected" ? "#FEF2F2" : request.status === "pending" ? "#FEF3C7" : "#DCFCE7",
                color:
                  request.decision === "rejected" ? "#B91C1C" : request.status === "pending" ? "#92400E" : "#166534"
              }}
            >
              {request.status === "pending" ? "Revision Requested" : request.decision === "rejected" ? "Revision Request Rejected" : request.fulfilled && request.responseQuotationNo ? "Revised Quotation Received" : request.decision === "approved" && !request.fulfilled ? "Preparing Revised Quotation" : "Processed"}
            </span>

            <span className="text-slate-500">
              {formatWorkflowTimestamp(request.requestedAt)}
            </span>

          </div>

          <div className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-slate-200 pl-2">
            <strong>Request: </strong><em>{request.note}</em>
          </div>
          {request.response && <p className="mt-1 whitespace-pre-wrap" style={{overflowWrap:"anywhere"}}>Sales response: {request.response}</p>}
          {request.processedAt && <p className="mt-1 text-slate-500">Decision: {formatWorkflowTimestamp(request.processedAt)}</p>}
          {request.responseQuotationNo && <p className="mt-1">Received: {request.responseQuotationNo}</p>}

        </div>
      ))}

      {!!inquiry.quotationHistory?.length && (
        <div className="flex flex-col gap-2">

          <div className="font-dm text-[11px] font-semibold text-slate-500">
            Previous Quotation Documents
          </div>

          {inquiry.quotationHistory.map(doc => (
            <div
              key={doc.quotationNo}
              data-client-history-entry="quotation-document"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-dm text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2"
              style={{fontSize:12}}
            >

              <div className="flex flex-wrap items-center gap-2">
                <b className="font-mono-jb text-[#1A2B4A]">
                  {doc.revisionDisplayReference || doc.quotationNo}
                </b>

                {doc.revisionNumber != null && (
                  <span>Revision {doc.revisionNumber}</span>
                )}
              </div>

              <button
                type="button"
                onClick={()=>{
                  setShowQuotationDoc(false);
                  setHistoricalQuotationDoc(doc);
                }}
                aria-label={
                  "View " +
                  (doc.revisionDisplayReference || doc.quotationNo) +
                  (doc.revisionNumber != null
                    ? " \u00b7 Revision " + doc.revisionNumber
                    : "")
                }
                className="inline-flex min-h-8 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white px-2.5 py-1 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2"
                style={{
                  fontSize:12,
                  fontWeight:600,
                  lineHeight:"18px"
                }}
              >
                View
              </button>

            </div>
          ))}

        </div>
      )}

    </div>
            </details>
  );

  const resubmitPOAction =
      inquiry.stage === "po" &&
      poReviewStatus(inquiry) === "Rejected" && (
        <button
          type="button"
          onClick={onUploadPO}
          className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-xs font-semibold text-white hover:opacity-90 focus-visible:outline focus-visible:outline-2"
        >
          <Upload size={14} aria-hidden="true" />
          Resubmit PO
        </button>
      );

  const invoicePanel = (invoiceAvailable(inquiry) || invoiceViews.length > 0) && (
    <section className="mt-3 flex flex-col gap-2">
      <h3 className="font-syne text-[14px] font-bold text-slate-900">Invoice &amp; Payment</h3>
      {invoiceAvailable(inquiry) && (
            <section className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg border border-emerald-200 bg-white px-4 py-3" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
              <div className="min-w-0 flex-1 basis-[180px]">
                <div className="font-dm" style={{ fontSize: 10, fontWeight: 800, color: "#64748B", letterSpacing: 0.6, textTransform: "uppercase" }}>Issued Invoice</div>
                <div className="font-dm mt-1" style={{ fontSize: 11, fontWeight: 800, color: status.fg, letterSpacing: 0.4 }}>{status.label}</div>
                <div className="font-mono-jb mt-1" style={{ fontSize: 13, fontWeight: 700, color: "#1A2B4A" }}>{inquiry.invoiceNo}</div>
                <div className="font-dm mt-1" style={{ fontSize: 12, color: "#475569" }}>{poNumberForDisplay(inquiry) ?? inquiry.code} · {inquiry.paymentTerms}</div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <div className="text-right">
                  <div className="font-dm text-xs text-slate-500">Invoice Amount</div>
                  <div className="font-syne text-base font-bold tabular-nums text-slate-900">{peso(invoicePayment.invoiceTotal)}</div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                <button onClick={() => setShowInvoice(inquiry)} className="rounded-md px-3 py-2 font-dm" style={{ backgroundColor: "#FFFFFF", border: "1px solid #CBD5E1", color: "#1A2B4A", fontSize: 11, fontWeight: 800 }}>VIEW INVOICE</button>
                {primaryInvoiceActions.showPaymentAction && <button onClick={() => onPayInvoice()} className="rounded-md px-3 py-2 font-dm text-white" style={{ backgroundColor: "#1A2B4A", fontSize: 11, fontWeight: 800 }}>{primaryInvoiceActions.paymentActionLabel}</button>}</div>
              </div>
            </section>
          )}
      {invoiceViews.map(invoice => <section key={invoice.id} className="rounded-lg border border-emerald-200 bg-white px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-2">
                <div className="min-w-0">
                  <div className="font-dm text-xs text-slate-500">Issued Invoice</div>
                  <div className="mt-1 font-mono-jb text-sm font-bold text-[#1A2B4A]">{invoice.invoiceNo}</div>
                  <div className="mt-1 font-dm text-xs text-slate-600">{poNumberForDisplay(invoice) ?? inquiry.code} · {invoice.paymentTerms}</div>
                </div>
                <div className="text-right">
                  <div className="font-dm text-xs text-slate-500">Invoice Amount</div>
                  <div className="mt-1 font-syne text-base font-bold tabular-nums text-slate-900">{quotationMoney(invoice.sourceInvoice?.amount)}</div>
                </div>
                <div className="font-dm">
                  <div className="text-xs text-slate-500">Payment Due Date</div>
                  <div className="mt-1 text-sm font-medium text-slate-700">{invoice.sourceInvoice?.paymentCycleStartedAt ? `Due ${formatWorkflowDate(invoice.sourceInvoice.dueOn)}` : 'Due date pending signed delivery receipt'}</div>
                </div>
              </div>
              <div className="flex flex-wrap justify-end gap-2"><button className="rounded-lg border border-slate-300 bg-white px-3 py-2.5 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50" onClick={() => setShowInvoice(invoice)}>VIEW INVOICE</button>{invoiceActionsFor(inquiry, invoice).showPaymentAction && <button className="rounded-md bg-[#1A2B4A] px-3 py-2 text-xs font-bold text-white" onClick={() => onPayInvoice(invoice.id)}>{invoiceActionsFor(inquiry, invoice).paymentActionLabel}</button>}</div>
            </div>
          </section>)}
    </section>
  );


  return (
    <article className="overflow-hidden rounded-xl border border-slate-200/70 bg-white font-dm text-xs" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
      <button aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full flex-wrap items-center justify-between gap-x-5 gap-y-2 px-5 py-3 text-left transition-colors hover:bg-slate-50">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 text-left">
          <OrderReferenceHeading reference={primaryOrderReference(inquiry)} documentReference={currentOrderDocumentReference(inquiry)} />
          <span className="font-dm text-xs text-slate-600">{orderProductSummary(inquiry)}</span>
          <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>{inquiry.submittedDate}</span>
        </div>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-3 sm:w-auto sm:justify-end"><div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 sm:flex-none sm:gap-3">
          {inquiry.urgent && <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 800, backgroundColor: "#FEE2E2", color: "#C8102E", letterSpacing: 0.3 }}>🚨 RUSH</span>}
          <span className="font-dm max-w-full px-2.5 py-1 rounded-full" style={{ fontSize: 11, fontWeight: 600, backgroundColor: status.bg, color: status.fg }}>{status.label}</span>
          {total > 0 && (!open || !(realMode ? inquiry.quotationDoc : inquiry.quotation)) && <span className="font-syne whitespace-nowrap text-sm font-bold tabular-nums text-slate-900">{realMode ? quotationMoney(inquiry.quotationDoc?.recordedTotal ?? total) : peso(total)}</span>}</div>
          {open ? <ChevronUp size={16} style={{ color: "#64748B" }} /> : <ChevronDown size={16} style={{ color: "#64748B" }} />}
        </div>
      </button>

      {open && (
        <div className="border-t border-slate-200 px-5 pb-4" style={{ backgroundColor: "#FAFBFC" }}>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md px-3 py-2 font-dm text-xs" style={{ backgroundColor: status.bg, color: status.fg }}>
            <span className="font-semibold">{status.message}</span>
            {orderDocumentReferences(inquiry).filter(reference => reference !== currentOrderDocumentReference(inquiry)).map(reference => <span key={reference}>{reference}</span>)}
          </div>
          {hasPendingRevisionRequest(inquiry) && <div role="status" className="mt-2 font-dm text-xs text-amber-900">Revision requested · Awaiting Sales{revisionHistory.filter(request => request.status === 'pending').map(request => <p key={request.id} className="whitespace-pre-wrap">{request.note}</p>)}</div>}
          {latestSubmittedPayment?.verificationStatus === "rejected" && (
            <div className="mt-2 rounded-md border border-red-200 px-3 py-2.5 font-dm" style={{ backgroundColor: "#FEF2F2", color: "#991B1B", fontSize: 12 }}>
              <div style={{ fontWeight: 800 }}>Payment rejected · {latestSubmittedPayment.invoiceNo ?? inquiry.invoiceNo ?? "Invoice"}</div>
              <div className="mt-1">Submitted amount: ₱{displayNumber(latestSubmittedPayment.submittedAmount, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · Submitted: {latestSubmittedPayment.paymentDate}</div>
              <div className="mt-1"><strong>Reason for Rejection:</strong> {latestSubmittedPayment.rejectionReason ?? "Not recorded"}</div>
              <div className="mt-1">Please correct the issue described above and submit a corrected payment.</div>
            </div>
          )}

          {prioritizeInvoicePanel && invoicePanel}
          {realMode && inquiry.products.filter(item => {
            const sourceItem = liveView?.source.order.items.find(source => source.id === item.id);
            return !sourceItem?.lineNumber || liveView?.source.order.items.filter(source => source.lineNumber === sourceItem.lineNumber).length !== 1 || inquiry.quotationDoc?.lineItems.filter(line => line.no === sourceItem.lineNumber).length !== 1;
          }).map(item => <div key={item.id} className="mt-2 [&>details]:mt-0 [&>details]:border-0 [&>details]:bg-transparent [&>details]:p-0"><EngineerSketchSection compact orderId={(inquiry as ClientView).orderId} itemId={item.id} label={item.filterName || item.type} /></div>)}
          {realMode && inquiry.stage === "quotation" && !inquiry.quotationDoc && (
            <div role="status" className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 font-dm text-xs text-slate-600">
              No sent quotation is available for this order.
            </div>
          )}
          {(realMode ? inquiry.quotationDoc : inquiry.quotation) && (
            <div className="py-3 flex flex-col gap-2.5">

              <h3 className="font-syne text-[14px] font-bold text-slate-900">Products &amp; Pricing</h3>
              <div className="rounded-lg border border-slate-200 overflow-x-auto bg-white">
                <table className="w-full min-w-[440px]">
                  <thead style={{ backgroundColor: "#F4F6F9" }}>
                    <tr>
                      {["Product", "Qty", "Unit Price", "Subtotal"].map((h, columnIndex) => (
                        <th key={h} className={`font-dm px-3 py-2 whitespace-nowrap ${columnIndex === 0 ? "text-left" : "text-right"}`} style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {realMode ? (<>
                    {inquiry.quotationDoc?.lineItems.map((docLine, i) => {
                      const rowQty = docLine.qty;
                      const sourceItems = liveView?.source.order.items.filter(item => item.lineNumber === docLine.no) ?? [];
                      const sketchItem = sourceItems.length === 1 && inquiry.quotationDoc?.lineItems.filter(line => line.no === docLine.no).length === 1 && inquiry.products.some(item => item.id === sourceItems[0].id) ? sourceItems[0] : undefined;
                      return (
                        <tr key={docLine.no} className="border-t border-slate-200">
                          <td className="px-3 py-2 font-dm" style={{ fontSize: 13, color: "#0F172A" }}>
                            <div className="font-dm font-semibold leading-relaxed text-slate-900 break-words">
                              <span className="mr-1">#{i + 1}</span>
                              {docLine.description}
                            </div>
                            <div className="mt-1 flex flex-wrap items-start gap-x-3 gap-y-1">{docLine.subDescription && (
                              <details className="group min-w-0">
                                <summary className="flex w-fit cursor-pointer list-none items-center gap-1.5 rounded text-xs font-medium text-blue-700 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
                                  <span className="group-open:hidden">View specifications</span>
                                  <span className="hidden group-open:inline">Hide specifications</span>
                                  <ChevronDown size={13} aria-hidden="true" className="transition-transform group-open:rotate-180" />
                                </summary>
                                <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 p-3 font-dm text-xs leading-relaxed text-slate-600 whitespace-pre-wrap break-words">
                                  {docLine.subDescription.replace(/\u00c2\u00b7/g, "\u00b7")}
                                </div>
                              </details>
                            )}
                            {sketchItem && <div className="min-w-0"><EngineerSketchSection compact showLabel={false} orderId={(inquiry as ClientView).orderId} itemId={sketchItem.id} label={inquiry.products.find(item => item.id === sketchItem.id)?.filterName || docLine.description} /></div>}</div>
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-dm" style={{ fontSize: 13, color: "#475569" }}>{rowQty}</td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-dm" style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>{quotationMoney(docLine.recordedUnitPrice ?? docLine.unitPrice, 4)}</td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-dm" style={{ fontSize: 13, fontWeight: 700, color: "#C8102E" }}>{quotationMoney(docLine.recordedLineTotal ?? docLine.lineTotal)}</td>
                        </tr>
                      );
                    })}
                    <tr style={{ backgroundColor: "#1A2B4A" }}>
                      <td colSpan={3} className="px-3 py-2 font-dm text-white/70" style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.5, textTransform: "uppercase" }}>Quotation Total</td>
                      <td className="px-3 py-2 font-syne text-white text-right tabular-nums whitespace-nowrap" style={{ fontSize: 17, fontWeight: 800 }}>{quotationMoney(inquiry.quotationDoc?.recordedTotal ?? total)}</td>
                    </tr>
                    </>) : (<>
                    {inquiry.products.map((p, i) => {
                      const l = inquiry.quotation!.lines.find((ll) => ll.productId === p.id);
                      if (!l) return null;
                      const docLine = inquiry.quotationDoc?.lineItems[i];
                      const u = docLine?.unitPrice ?? unitPrice(l);
                      const rowQty = docLine?.qty ?? p.qty;
                      return (
                        <tr key={p.id} className="border-t border-slate-200">
                          <td className="px-3 py-2 font-dm" style={{ fontSize: 13, color: "#0F172A" }}>
                            <span style={{ fontWeight: 700 }}>#{i + 1}</span> {p.type}{p.oem && <span className="font-mono-jb ml-1" style={{ fontSize: 11, color: "#64748B" }}>· {p.oem}</span>}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-dm" style={{ fontSize: 13, color: "#475569" }}>{rowQty}</td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-dm" style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>{peso(u)}</td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap font-dm" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>{peso(u * rowQty)}</td>
                        </tr>
                      );
                    })}
                    <tr style={{ backgroundColor: "#1A2B4A" }}>
                      <td colSpan={3} className="px-3 py-2 font-dm text-white/70" style={{ fontSize: 12, fontWeight: 600, letterSpacing: 0.5, textTransform: "uppercase" }}>Quotation Total</td>
                      <td className="px-3 py-2 font-syne text-white text-right tabular-nums whitespace-nowrap" style={{ fontSize: 17, fontWeight: 800 }}>{peso(total)}</td>
                    </tr>
                    </>)}
                  </tbody>
                </table>
              </div>
              {!inquiry.quotationDoc && !realMode && (
                <div className="font-dm text-xs text-slate-600">
                  Pricing based on Raw Materials + Labor + Markup.
                  Lead time: {inquiry.quotation?.leadTimeDays} business days.
                  MOQ: 10 pcs per product.
                </div>
              )}

              <div className="flex flex-col gap-2 border-t border-slate-200 pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="font-syne text-[14px] font-bold text-slate-900">
                      Quotation
                    </h3>

                    <span className="font-mono-jb text-xs font-semibold text-[#1A2B4A] break-all">
                      {inquiry.quotationDoc?.revisionDisplayReference
                        || currentQuotation?.displayReference
                        || inquiry.quotationDoc?.quotationNo}
                    </span>

                    <span
                      className="rounded-full px-2 py-0.5 font-dm text-[11px] font-semibold"
                      style={{
                        backgroundColor:
                          inquiry.quotationStatus === "accepted"
                            ? "#DCFCE7"
                            : inquiry.quotationStatus === "rejected"
                              ? "#FEE2E2"
                              : "#F1F5F9",
                        color:
                          inquiry.quotationStatus === "accepted"
                            ? "#166534"
                            : inquiry.quotationStatus === "rejected"
                              ? "#991B1B"
                              : "#475569"
                      }}
                    >
                      {(inquiry.quotationStatus || "available").replace(
                        /^./,
                        letter => letter.toUpperCase()
                      )}
                    </span>
                  </div>

                  {inquiry.quotationDoc && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowQuotationDoc(true)}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 font-dm text-xs font-semibold text-blue-700 hover:bg-blue-100 focus-visible:outline focus-visible:outline-2"
                      >
                        <FileText size={14} aria-hidden="true" />
                        View Quotation
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowTerms(v => !v)}
                        aria-expanded={showTerms}
                        className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 font-dm text-xs font-semibold text-amber-800 hover:bg-amber-100 focus-visible:outline focus-visible:outline-2"
                      >
                        <ClipboardList size={14} aria-hidden="true" />
                        {showTerms ? "Hide" : "View"} Terms &amp; Conditions
                        {showTerms
                          ? <ChevronUp size={14} />
                          : <ChevronDown size={14} />}
                      </button>
                    </div>
                  )}
                </div>
              {revisionHistory.filter(request => request.quotationId === inquiry.quotationId && request.decision === "rejected").slice(-1).map(request => <div key={request.id} role="status" className="rounded-md border border-slate-200 px-3 py-2 text-slate-700" style={{fontSize:12,lineHeight:"18px",overflowWrap:"anywhere"}}>Revision Request Rejected - {formatWorkflowTimestamp(request.processedAt)}{request.response && <p className="whitespace-pre-wrap">Sales response: {request.response}</p>}</div>)}
              {revisionHistory.filter(request => request.fulfilled && request.responseQuotationNo).slice(-1).map(request => <p key={request.id} role="status" className="text-slate-600" style={{fontSize:12}}>Revised Quotation Received - {request.responseQuotationNo}</p>)}
              {quotationRevisionHistory}
                  {/* Downpayment note — only when set */}
                  {(!isInvoiceSent || showTerms) && inquiry.quotationDoc && inquiry.quotationDoc.downpaymentPercent && inquiry.quotationDoc.downpaymentAmount ? (
                    <div className="rounded-md px-3 py-2 flex items-start gap-2" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                      <CreditCard size={15} aria-hidden="true" className="shrink-0" />
                      <div className="font-dm" style={{ fontSize: 12, color: "#1E3A8A", lineHeight: 1.5 }}>
                        <span style={{ fontWeight: 800 }}>{isInvoiceSent ? "Quoted Downpayment" : "Downpayment Required"} — {inquiry.quotationDoc.downpaymentPercent}%:</span>{" "}
                        A downpayment of{" "}
                        <span className="font-mono-jb" style={{ fontWeight: 800, color: "#1D4ED8" }}>
                          {quotationMoney(inquiry.quotationDoc.recordedDownpayment ?? inquiry.quotationDoc.downpaymentAmount)}
                        </span>{" "}
                        is required before production begins. The quoted remaining balance of{" "}
                        <span className="font-mono-jb" style={{ fontWeight: 700 }}>
                          {quotedBalanceCents === undefined ? "Unavailable" : quotationMoney(`${quotedBalanceCents / 100n}.${String(quotedBalanceCents % 100n).padStart(2, "0")}`)}
                        </span>{" "}
                        is subject to the applicable payment terms.
                      </div>
                    </div>
                  ) : null}

              {/* Collapsible T&C panel */}
              {showTerms && inquiry.quotationDoc && (
                <div className="rounded-lg p-3 flex flex-col gap-2" style={{ backgroundColor: "#FFFBEB", border: "1.5px solid #FDE68A" }}>
                  <div className="font-dm flex items-center gap-2 mb-1" style={{ fontSize: 11, fontWeight: 800, color: "#92400E", letterSpacing: 0.5, textTransform: "uppercase" }}>
                    <ClipboardList size={14} aria-hidden="true" /> Terms &amp; Conditions — Included with Quotation
                  </div>



                  <div className="font-dm flex flex-col gap-1.5" style={{ fontSize: 12, color: "#78350F", lineHeight: 1.6 }}>
                    <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
                      <li><span style={{ fontWeight: 700 }}>Payment:</span>{" "}Payment terms are indicated in the quotation. Required downpayments must be verified before the order proceeds.</li>
                      <li><span style={{ fontWeight: 700 }}>No Refunds:</span>{" "}All sales are final. No refunds will be issued once the order has been confirmed and processed.</li>
                      <li><span style={{ fontWeight: 700 }}>No Replacements:</span>{" "}Products are not eligible for replacement after delivery.</li>
                      <li><span style={{ fontWeight: 700 }}>Delivery:</span>{" "}Delivery arrangements and schedules are based on the confirmed order. Actual delivery may vary depending on production completion and logistics.</li>
                      <li><span style={{ fontWeight: 700 }}>Contact:</span>{" "}Tel: +63 (2) 8861-5737 / +63 (2) 8653-3750 · Mobile: +63 (956) 657-3837 · Email: <a href="mailto:enterfil.filtration@yahoo.com" style={{ color: "#78350F", textDecoration: "underline" }}>enterfil.filtration@yahoo.com</a> / <a href="mailto:zluetaellen@gmail.com" style={{ color: "#78350F", textDecoration: "underline" }}>zuluetaellen@gmail.com</a></li>
                      <li><span style={{ fontWeight: 700 }}>Office Hours:</span>{" "}Monday–Friday, 8:00 AM–6:00 PM · Sitio Hulo, Brgy. Balasing – San Jose Rd, Santa Maria, 3022 Bulacan</li>
                    </ul>
                  </div>
                </div>
              )}

              {(inquiry.stage === "quotation" || inquiry.quotationDecision) && (
                <>
                  {realMode ? (<>
                  {quotationUnavailable ? <p role="status">Current quotation details are unavailable. Retry to load the latest quotation.</p> : inquiry.quotationDecision ? (
                    <>
                    {(inquiry.quotationDecision !== inquiry.quotationStatus
      || inquiry.quotationDecisionReason) && (
        <div className="font-dm text-xs text-slate-600">
          {inquiry.quotationDecision !== inquiry.quotationStatus && (
            <>Client decision: <strong>
              {inquiry.quotationDecision === "accepted" ? "Accepted" : "Rejected"}
            </strong></>
          )}
          {inquiry.quotationDecisionReason && (
            <span> Reason: {inquiry.quotationDecisionReason}</span>
          )}
        </div>
      )}
                    {inquiry.quotationDecision === "accepted" && !inquiry.poNumber && <button onClick={onUploadPO} className="inline-flex min-h-9 w-fit items-center justify-center gap-1.5 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-xs font-semibold text-white hover:opacity-90"><Upload size={14} aria-hidden="true" /> Upload PO</button>}
                    </>
                  ) : revisionState === "preparing" || inquiry.quotationIsLatestRevision === false ? (
                    <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2.5 font-dm text-xs text-amber-900" role="status">
                      <strong style={{fontSize:13}}>Preparing Revised Quotation</strong>
                      <p style={{fontSize:12}}>Sales is preparing a newer quotation revision. This previously sent version remains available in quotation history but can no longer be accepted, rejected, or revised.</p>
                      {revisionHistory.filter(request => request.quotationId === inquiry.quotationId && request.decision === "approved" && !request.fulfilled).slice(-1).map(request => <div key={request.id} style={{fontSize:12,overflowWrap:"anywhere"}}>{request.processedAt && <span>Decision: {formatWorkflowTimestamp(request.processedAt)}</span>}{request.response && <p className="whitespace-pre-wrap" style={{fontSize:12}}>Sales response: {request.response}</p>}</div>)}
                    </div>
                  ) : revisionState === "requested" || hasPendingRevisionRequest(inquiry) ? (
                    <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-950" role="status">Revision requested · Awaiting Sales</p>
                  ) : !["sent", "expired"].includes(inquiry.quotationStatus ?? "") ? (
                    <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 font-dm text-xs text-slate-700" role="status">
                      This quotation is no longer active. Sales must issue a current sent revision before you can record a decision.
                    </div>
                  ) : quoteExpiry !== "Expired" && inquiry.quotationDownpaymentValid === false ? (
                    <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2.5 font-dm text-xs text-red-800">
                      This quotation cannot be accepted because its mandatory 20% or 50% downpayment is missing or invalid. Please wait for Sales to issue a corrected quotation.
                    </div>
                  ) : (
                    <div data-quotation-decisions className="flex flex-col gap-2">
                      <style>{`
                        [data-quotation-decisions], [data-quotation-decisions] * {font-family:Inter,"Segoe UI",sans-serif!important;font-size:12px!important;line-height:18px;}
                        [data-quotation-decisions] .decision-heading {font-size:13px!important;font-weight:600!important;}
                        [data-quotation-decisions] button {font-size:12px!important;font-weight:600!important;line-height:18px!important;}
                      `}</style>
                      <p className={quoteExpiry === "Expired" ? "text-amber-800" : "text-slate-500"} role="status">{quoteExpiry} | Valid until {formatWorkflowDate(inquiry.quotationDoc?.validUntil)}</p>
                      {decisionError && <div role="alert" className="text-red-700">{decisionError}</div>}
                      {quoteExpiry !== "Expired" && quoteExpiry !== "Unavailable" && <div className="flex flex-wrap items-center justify-between gap-2">
                        <div><h4 className="decision-heading text-slate-900">Quotation decision</h4><p className="text-slate-500">Review the quotation and terms before deciding.</p></div>
                        <button disabled={decisionSubmitting || revisionSubmitting} onClick={() => void submitQuotationDecision("accepted")} className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-white disabled:opacity-50" style={{backgroundColor:"#15803D"}}><FileCheck size={14} aria-hidden />{decisionSubmitting ? "Saving..." : "Accept Quotation"}</button>
                      </div>}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-2">
                        <button type="button" disabled={decisionSubmitting || revisionSubmitting} onClick={() => { revisionSubmissionLock.current = false; setShowRevisionModal(true); }} className="inline-flex items-center gap-1.5 py-1 text-amber-800 hover:underline disabled:opacity-50"><Pencil size={13} aria-hidden />Request Revision</button>
                        {quoteExpiry !== "Expired" && quoteExpiry !== "Unavailable" && <button type="button" disabled={decisionSubmitting || revisionSubmitting} onClick={() => showRejectionReason ? void submitQuotationDecision("rejected") : setShowRejectionReason(true)} className="py-1 text-red-700 hover:underline disabled:opacity-50">{showRejectionReason ? "Confirm Rejection" : "Reject Quotation"}</button>}
                        {showRejectionReason && <button type="button" disabled={decisionSubmitting} className="py-1 text-slate-600" onClick={() => { setShowRejectionReason(false); setDecisionError(""); }}>Cancel</button>}
                      </div>
                      {showRejectionReason && <textarea aria-label="Quotation rejection reason" value={decisionReason} onChange={event => setDecisionReason(event.target.value)} placeholder="Reason required when rejecting" className="min-h-20 w-full rounded-md border border-slate-200 px-3 py-2" />}
                    </div>
                  )}
                  </>) : (<>
                  <div className="flex flex-wrap items-center gap-2">
                    {!hasPendingRevisionRequest(inquiry) && (
                      <button onClick={onUploadPO} className="inline-flex min-h-9 w-fit items-center justify-center gap-1.5 px-3 py-2 rounded-md text-white font-dm hover:opacity-90" style={{ backgroundColor: "#1A2B4A", fontSize: 12, fontWeight: 600 }}>
                        <FileCheck size={15} strokeWidth={2.5} /> Approve &amp; Upload PO
                      </button>
                    )}
                    {!hasPendingRevisionRequest(inquiry) ? (
                      <button onClick={() => { revisionSubmissionLock.current = false; setShowRevisionModal(true); }} className="px-4 py-3 rounded-md font-dm border-2 hover:bg-slate-50" style={{ borderColor: "#1A2B4A", color: "#1A2B4A", fontSize: 13, fontWeight: 700 }}>
                        Request Revision
                      </button>
                    ) : (
                      <span className="font-dm px-3 py-2 rounded-md" style={{ fontSize: 11, fontWeight: 700, color: "#92400E", backgroundColor: "#FEF3C7" }}>Revision Requested · Awaiting Sales</span>
                    )}
                  </div>
                  </>)}
                </>
              )}
              </div>
              {inquiry.stage === "po" && (inquiry.poFileName || liveView?.source.purchaseOrder) && !isInvoiceSent && (
                <div className="border-t border-slate-200 pt-3 font-dm text-xs text-slate-600">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <h3 className="font-syne text-[14px] font-bold text-slate-900">
                        Purchase Order
                      </h3>

                      {poNumberForDisplay(inquiry) && (
                        <span className="font-mono-jb text-xs font-semibold text-[#1A2B4A]">
                          {poNumberForDisplay(inquiry)}
                        </span>
                      )}

                      {liveView?.source.purchaseOrder?.submissionNumber != null && (
                        <span>
                          Submission {liveView.source.purchaseOrder.submissionNumber}
                        </span>
                      )}

                      <span
                        className="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        style={{
                          backgroundColor: status.bg,
                          color: status.fg
                        }}
                      >
                        {liveView?.source.purchaseOrder
                          ? purchaseOrderStatusLabel(liveView.source.purchaseOrder.status)
                          : status.label}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {(realMode ? inquiry.poFileId : inquiry.poFileDataUrl) && (
                        <DocumentPreviewButton
                          className="inline-flex min-h-9 items-center rounded-md border border-slate-300 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          file={{
                            source: realMode
                              ? (
                                  inquiry.poFileId && inquiry.source?.purchaseOrder?.id
                                    ? `/api/documents/client/purchase-order-files/${encodeURIComponent(inquiry.poFileId)}?purchaseOrderId=${encodeURIComponent(inquiry.source.purchaseOrder.id)}`
                                    : ""
                                )
                              : inquiry.poFileDataUrl ?? "",
                            filename: inquiry.poFileName,
                            title: "Purchase Order"
                          }}
                        >
                          View PO
                        </DocumentPreviewButton>
                      )}

                      {resubmitPOAction}
                    </div>
                  </div>

                  {(!realMode ||
                    !liveView?.source.purchaseOrder ||
                    !(liveView.source.purchaseOrder.submissions?.length
                      ? liveView.source.purchaseOrder.submissions
                      : [liveView.source.purchaseOrder]
                    ).some(submission =>
                      submission.id === liveView.source.purchaseOrder?.id &&
                      submission.files?.some(file =>
                        file.id === inquiry.poFileId &&
                        file.purchaseOrderId === submission.id &&
                        (!file.state || file.state === "available")
                      )
                    )
                  ) && (
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 font-dm text-xs text-slate-500">
                      {inquiry.poFileName && (
                        <span className="break-all">{inquiry.poFileName}</span>
                      )}
                      <span>Uploaded {formatWorkflowTimestamp(inquiry.poUploadedAt)}</span>
                      {realMode && (
                        <span>Submitted {formatWorkflowTimestamp(inquiry.poSubmittedAt)}</span>
                      )}
                    </div>
                  )}
                  {status.id === "poRejected" && (inquiry.poRejectionReason || poSubmissions.at(-1)?.rejectionReason) && (
                    <div className="mt-2 rounded-md border border-red-200 bg-red-50 p-2 font-dm text-xs" style={{ color: "#991B1B" }}>
                      <strong>Rejection reason:</strong> {inquiry.poRejectionReason || poSubmissions.at(-1)?.rejectionReason}
                    </div>
                  )}
                  {!realMode && poSubmissions.length > 0 && (
                    <details className="group mt-3 border-t border-current/20 pt-2">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded focus-visible:outline focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
                        <span><span className="font-dm" style={{ fontSize: 10, fontWeight: 800, textTransform: "uppercase" }}>Submission History</span>
                          {poNumberForDisplay(inquiry) && ` · ${poNumberForDisplay(inquiry)}`}
                          <span className="ml-2 whitespace-nowrap">{poSubmissions.length} {poSubmissions.length === 1 ? "submission" : "submissions"}</span>
                        </span>
                        <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
                      </summary>
                      <div className="mt-2 flex flex-col gap-2">
                        {poSubmissions.map((submission, index) => (
                          <div key={submission.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span>#{index + 1}{index === poSubmissions.length - 1 ? " · Latest" : ""} · {submission.poNumber} · {submission.fileName} · {formatWorkflowTimestamp(submission.submittedAt)} · <strong>{submission.status}</strong></span>
                            {submission.fileDataUrl && <DocumentPreviewButton file={{ source: submission.fileDataUrl, filename: submission.fileName, title: "Purchase Order" }} className="underline" style={{ fontWeight: 700 }}>View / Download</DocumentPreviewButton>}
                            {submission.rejectionReason && <span className="w-full" style={{ color: "#991B1B" }}>Rejection reason: {submission.rejectionReason}</span>}
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              )}
              {!(inquiry.stage === "po" &&
      (inquiry.poFileName || liveView?.source.purchaseOrder) &&
      !isInvoiceSent) && resubmitPOAction}

            </div>
          )}

          {!(realMode ? inquiry.quotationDoc : inquiry.quotation) && quotationRevisionHistory}

          {liveView && isInvoiceSent && liveView.source.purchaseOrder && (
            <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-200 pt-3 font-dm text-xs text-slate-600">
              <h3 className="font-syne text-[14px] font-bold text-slate-900">Purchase Order</h3>
              <strong>{liveView.source.purchaseOrder.businessReference && liveView.source.purchaseOrder.submissionNumber
                ? `${liveView.source.purchaseOrder.businessReference} · Submission ${liveView.source.purchaseOrder.submissionNumber} · ` : ""}{purchaseOrderStatusLabel(liveView.source.purchaseOrder.status)}</strong>
              {inquiry.poFileName && !inquiry.poFileId && <span className="break-all text-xs text-slate-500">{inquiry.poFileName}</span>}
              {inquiry.poFileId && <>
  <DocumentPreviewButton
    className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50"
    file={{ source: `/api/documents/client/purchase-order-files/${encodeURIComponent(inquiry.poFileId)}?purchaseOrderId=${encodeURIComponent(liveView.source.purchaseOrder.id)}`, filename: inquiry.poFileName, title: "Purchase Order" }}
  >View PO</DocumentPreviewButton>
</>}
            </div>
          )}
          {"source" in inquiry && <PurchaseOrderHistory purchaseOrder={(inquiry as ClientView).source.purchaseOrder} scope="client" collapsible archivedAccess={isInvoiceSent} />}



          {!prioritizeInvoicePanel && invoicePanel}

          {/* Cancellation status/history is shown when the authenticated API supplies it. */}
          {inquiry.pendingCancellation && (
            <div className="pt-3 border-t border-slate-200 mt-2">
              <div className="rounded-lg p-3 font-dm flex items-start gap-2" style={{ fontSize: 12, color: "#92400E", backgroundColor: "#FFFBEB", border: "1.5px solid #FDE68A" }}>
                <span style={{ fontSize: 16 }}>⏳</span>
                <div>
                  <div style={{ fontWeight: 700 }}>Cancellation pending Enter-Fil approval</div>
                  <div className="mt-0.5">Reason: {inquiry.pendingCancellation.reason}</div>
                  <div className="mt-0.5" style={{ color: "#B45309" }}>Requested {inquiry.pendingCancellation.requestedAt} · they may contact you via email if they decline.</div>
                </div>
              </div>
            </div>
          )}
          {resolvedCancellations.length > 0 && (
            <details className="group mt-3 border-t border-slate-200 pt-2 font-dm" style={{ fontSize: 12, color: "#475569" }}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded focus-visible:outline focus-visible:outline-2 [&::-webkit-details-marker]:hidden">
                <span><span style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Cancellation Request History</span>
                  <span className="ml-2 whitespace-nowrap">{resolvedCancellations.length} {resolvedCancellations.length === 1 ? "request" : "requests"}</span>
                </span>
                <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
              </summary>

    <div className="mt-2 flex flex-col gap-2">

      {resolvedCancellations.map((request,index) => (
        <div
          key={request.requestedAt+"-"+index}
          data-client-history-entry="cancellation"
          className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-dm text-xs text-slate-600"
          style={{fontSize:12,lineHeight:1.5}}
        >

          <span
            className="rounded-full px-2 py-0.5 font-semibold"
            style={{
              fontSize:11,
              backgroundColor:
                request.resolution === "declined" ? "#FEE2E2" : "#DCFCE7",
              color:
                request.resolution === "declined" ? "#991B1B" : "#166534"
            }}
          >
            Cancellation {request.resolution === "completed"
              ? "completed due to inquiry rejection"
              : request.resolution === "approved"
                ? "approved"
                : "declined"}
          </span>

          <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-slate-500">
            <span>Requested {request.requestedAt}</span>

            {request.resolvedAt && (
              <span>Resolved {request.resolvedAt}</span>
            )}
          </div>

          <div className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-slate-200 pl-2">
            <strong>Reason: </strong><span>{request.reason}</span>
          </div>

        </div>
      ))}

    </div>
            </details>
          )}

          {/* Cancellation requests are recorded by the authenticated Client API. */}
          {(realMode ? !inquiry.archived && cancellationStage && !inquiry.pendingCancellation : demoCancellationMode !== "unavailable") && (
            <div className="pt-3 border-t border-slate-200 mt-2">
              {hasRecordedDownpayment && (
                <div className="mb-3 rounded-lg border border-slate-200 bg-slate-100 p-3 font-dm" style={{ fontSize: 12, color: "#475569" }}>
                  Cancellation is unavailable because a verified downpayment has been recorded for this order.
                </div>
              )}
              {!hasRecordedDownpayment && (!confirmCancel ? (
                <button
                  onClick={() => setConfirmCancel(true)}
                  className="flex items-center gap-2 px-4 py-2 rounded-md font-dm border-2 hover:bg-red-50 transition-colors"
                  style={{ fontSize: 12, fontWeight: 700, color: "#C8102E", borderColor: "#FECACA", backgroundColor: "white", letterSpacing: 0.4 }}
                >
                  ⚠️ {realMode ? "Request Cancellation" : "Cancel This Order"}
                </button>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 flex flex-col gap-4">
                  <div className="flex items-center gap-2">
                    <span style={{ fontSize: 16 }}>⚠️</span>
                    <span className="font-syne flex-1 text-base font-bold text-slate-900">Request Cancellation</span>
                    <button
                      type="button"
                      aria-label="Close cancellation form"
                      disabled={cancellationSubmitting}
                      onClick={() => { setConfirmCancel(false); setCancelReason(""); setCancelTermsAcknowledged(false); setCancelTermsOpen(false); setCancellationError(""); }}
                      className="rounded-md p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                        <path d="m18 6-12 12M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                  {/* Order details preview */}
                  <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 font-dm text-sm text-slate-800 sm:grid-cols-2">
                    <div><span className="mb-1 block text-xs font-medium text-slate-500">Order</span> <span className="font-mono-jb" style={{ fontWeight: 700 }}>{primaryOrderReference(inquiry)}</span></div>
                    <div><span className="mb-1 block text-xs font-medium text-slate-500">Submitted</span> {inquiry.submittedDate}</div>
                    <div><span className="mb-1 block text-xs font-medium text-slate-500">Items</span> {orderProductSummary(inquiry)}{!(inquiry as ClientView).source?.specificationsUnavailable && ` · ${inquiry.products.reduce((s, p) => s + p.qty, 0)} pcs total`}</div>
                    {total > 0 && <div><span className="mb-1 block text-xs font-medium text-slate-500">Total</span> <span style={{ fontWeight: 700 }}>₱{displayNumber(total)}</span></div>}
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>Reason for cancellation *</label>
                    <textarea
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="e.g. Order placed by mistake · changed requirements · budget constraints"
                      rows={3}
                      className="font-dm rounded-lg border border-slate-300 bg-white px-3 py-3 outline-none focus:border-slate-500 focus:ring-2 focus:ring-slate-100 resize-y"
                      style={{ fontSize: 13, color: "#0F172A" }}
                      autoFocus
                    />
                  </div>
                  <button type="button" onClick={() => setCancelTermsOpen((value) => !value)} className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-3 text-left font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50" aria-expanded={cancelTermsOpen}>
                    {cancelTermsOpen ? "Hide Terms & Conditions" : "View Terms & Conditions"}
                    {cancelTermsOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                  </button>
                  {cancelTermsOpen && !realMode && <CancellationTermsPanel />}
                  {cancelTermsOpen && realMode && <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-dm text-xs leading-relaxed text-slate-600">
                    Cancellation requests are subject to the applicable order terms. A cancellation is not confirmed until the authenticated service records the outcome.
                  </div>}
                  <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-200 p-3 font-dm text-xs leading-relaxed text-slate-700">
                    <input type="checkbox" checked={cancelTermsAcknowledged} onChange={(event) => setCancelTermsAcknowledged(event.target.checked)} className="mt-0.5" />
                    <span>I have read and acknowledge the applicable Terms &amp; Conditions.</span>
                  </label>
                  <div className="rounded-lg bg-slate-50 p-3 font-dm text-xs leading-relaxed text-slate-600">
                    {!realMode && demoCancellationMode === "direct" ? "This cancellation takes effect immediately in the Client portal." : "Sales will review this cancellation request and notify you of the decision."}
                  </div>
                  {cancellationError && <div role="alert" className="rounded border border-red-200 bg-white p-2.5 font-dm text-xs text-red-800">{cancellationError}</div>}
                  <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 pt-4">
                    <button disabled={cancellationSubmitting} onClick={() => { setConfirmCancel(false); setCancelReason(""); setCancelTermsAcknowledged(false); setCancelTermsOpen(false); setCancellationError(""); }} className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 font-dm hover:bg-slate-50 disabled:opacity-50" style={{ fontSize: 12, color: "#475569", fontWeight: 600 }}>Keep Order</button>
                    <button
                      onClick={async () => {
                        if (!cancelReason.trim()) { toast.error("A reason is required"); return; }
                        if (!cancelTermsAcknowledged) { toast.error("Please acknowledge the Terms & Conditions"); return; }
                        setCancellationSubmitting(true);
                        setCancellationError("");
                        try {
                          await onCancel(cancelReason.trim(), cancelTermsAcknowledged);
                          setConfirmCancel(false);
                          setCancelReason("");
                          setCancelTermsAcknowledged(false);
                          setCancelTermsOpen(false);
                          if (realMode) toast.success("Cancellation request submitted", { description: "Enter-Fil will review your request." });
                        } catch (cause) {
                          const message = cause instanceof Error ? cause.message : "The cancellation request could not be submitted.";
                          setCancellationError(message);
                          toast.error(message);
                        } finally {
                          setCancellationSubmitting(false);
                        }
                      }}
                      disabled={cancellationSubmitting || !cancelReason.trim() || !cancelTermsAcknowledged}
                      className="flex items-center gap-1.5 rounded-lg px-4 py-2.5 font-dm text-white hover:opacity-90 disabled:opacity-40"
                      style={{ fontSize: 12, fontWeight: 700, backgroundColor: "#C8102E" }}
                    >
                      ⚠️ {cancellationSubmitting ? "Submitting…" : "Submit cancellation request"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

{/* Full Quotation Document Modal */}
      {quotationDocToView && (
        <QuotationPreviewModal
          inquiry={inquiry}
          doc={quotationDocToView}
      overviewMetadata={!historicalQuotationDoc && showQuotationDoc ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 font-dm text-xs text-slate-600">
          <span>MOQ: 10 pcs per product</span>

          {!realMode && (
            <span>Pricing based on Raw Materials + Labor + Markup.</span>
          )}

          {currentQuotation && (
            <>
              {currentQuotation.displayReference
                && currentQuotation.displayReference !== inquiry.quotationDoc?.revisionDisplayReference
                && <span>Quotation: {currentQuotation.displayReference}</span>}

              <span>Revision created: {formatWorkflowTimestamp(currentQuotation.createdAt)}</span>
              <span>Sent: {formatWorkflowTimestamp(currentQuotation.sentAt)}</span>

              {currentQuotation.decision && (
                <span>Decision recorded: {formatWorkflowTimestamp(currentQuotation.decidedAt)}</span>
              )}
            </>
          )}
        </div>
      ) : undefined}
          vatLabel={quotationVatLabel(inquiry)}
          total={quotationDocToView.total ?? quotationDocToView.lineItems.reduce((s, li) => s + li.unitPrice * li.qty, 0)}
          preparedBy={quotationDocToView.preparedBy ?? (realMode ? "Unavailable" : "Enter-Fil")}
          onClose={() => { setShowQuotationDoc(false); setHistoricalQuotationDoc(null); }}
        />
      )}

      {showInvoice && (
        <InvoicePreviewModal inquiry={showInvoice} onClose={() => setShowInvoice(null)} />
      )}

      {/* Section C — Revision Request Modal */}
      {showRevisionModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.6)" }} onClick={() => { if (!revisionSubmitting) setShowRevisionModal(false); }}>
          <div className="bg-white rounded-xl w-full max-w-lg flex flex-col" style={{ boxShadow: "0 24px 48px rgba(0,0,0,0.3)", maxHeight: "85vh" }} onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2" style={{ backgroundColor: "#FFFBEB" }}>
              <span style={{ fontSize: 18 }}>📝</span>
              <h3 className="font-syne" style={{ fontSize: 16, fontWeight: 700, color: "#92400E" }}>Request Quotation Revision</h3>
              <button disabled={revisionSubmitting} onClick={() => setShowRevisionModal(false)} className="ml-auto w-8 h-8 rounded-md hover:bg-amber-100 flex items-center justify-center disabled:opacity-50"><X size={16} /></button>
            </div>
            <div className="p-5 overflow-auto flex flex-col gap-4">
              <div className="rounded-md border border-blue-200 bg-blue-50 p-3 font-dm text-xs text-blue-800">Your request will be recorded for Sales review. Quotation values remain controlled by Sales.</div>
              <div className="rounded-lg p-3" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
                <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Current Quotation</div>
                <div className="flex items-baseline gap-2">
                  <span className="font-syne" style={{ fontSize: 18, fontWeight: 800, color: "#0F172A" }}>{peso(total)}</span>
                  <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>· {orderProductSummary(inquiry)} · {inquiry.paymentTerms}</span>
                </div>
                {realMode && <div className="mt-1 text-xs text-slate-600">{inquiry.quotationDoc?.termsOfPayment} · {inquiry.quotationDoc?.downpaymentPercent}% downpayment</div>}
                <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>Lead time: {realMode ? inquiry.quotationDoc?.timeOfDelivery || "Unavailable" : `${inquiry.quotation?.leadTimeDays ?? "—"} days`}</div>
              </div>
              <div>
                <label className="font-dm block mb-1.5" style={{ fontSize: 12, fontWeight: 700, color: "#475569" }}>What would you like changed? *</label>
                <textarea value={revisionNoteDraft} onChange={(e) => setRevisionNoteDraft(e.target.value)} placeholder="e.g. Reduce unit price · Adjust media spec · Increase quantity · etc." rows={5} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white resize-none" style={{ fontSize: 13 }} autoFocus />
              </div>
              {!!inquiry.quotationHistory?.length && (
                <div className="rounded-md p-3 font-dm" style={{ fontSize: 11, color: "#1E40AF", backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
                  ℹ️ This quotation has been revised {inquiry.quotationHistory.length} time{inquiry.quotationHistory.length > 1 ? "s" : ""} already.
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
              <button disabled={revisionSubmitting} onClick={() => setShowRevisionModal(false)} className="font-dm px-4 py-2 rounded-md hover:bg-slate-100 disabled:opacity-50" style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>Cancel</button>
              <button onClick={() => void submitRevision()} disabled={revisionSubmitting} className="font-dm px-4 py-2 rounded-md text-white disabled:cursor-not-allowed disabled:opacity-40 flex items-center gap-1.5" style={{ fontSize: 13, fontWeight: 700, backgroundColor: "#1A2B4A" }}>
                {revisionSubmitting ? "Submitting…" : "Request revision"}
              </button>
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

function POUploadOverlay({ onClose, onSubmit, isResubmission }: { onClose: () => void; onSubmit: (po: { fileName: string; fileDataUrl: string; poNumber: string; file: File }) => Promise<boolean>; isResubmission: boolean }) {
  const { realMode } = useClientData();
  const [submitting, setSubmitting] = useState(false);
  const submissionLock = useRef(false);
  const { generatePONumber } = useOrders();
  const [file, setFile] = useState<File | null>(null);
  const [fileDataUrl, setFileDataUrl] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  /* Section J — auto-generated PO reference shown to the client; on submit, prefer the uploaded filename, but fall back to this reference. */
  const [autoRef] = useState(() => generatePONumber());
  const readPOFile = (nextFile: File) => {
    if (realMode && (!["application/pdf", "image/jpeg", "image/png"].includes(nextFile.type) || nextFile.size > 10 * 1024 * 1024)) { toast.error("Use a PDF, JPG, or PNG document of 10 MB or smaller."); return; }
    setFile(nextFile);
    setFileDataUrl(null);
    if (realMode) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") setFileDataUrl(reader.result);
      else toast.error("Could not read purchase order file");
    };
    reader.onerror = () => toast.error("Could not read purchase order file");
    reader.readAsDataURL(nextFile);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,0.5)" }} onClick={onClose}>
      <div className="bg-white rounded-xl w-full max-w-lg" style={{ boxShadow: "0 20px 40px rgba(0,0,0,0.2)" }} onClick={(e) => e.stopPropagation()}>
        <div className="px-6 py-5 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-syne" style={{ fontSize: 18, fontWeight: 700, color: "#0F172A" }}>{isResubmission ? "Resubmit Purchase Order" : "Upload Purchase Order"}</h3>
          <button onClick={onClose} aria-label="Close" className="w-8 h-8 rounded-md hover:bg-slate-100 flex items-center justify-center"><X size={16} /></button>
        </div>
        <div className="p-6 flex flex-col gap-4">

          <label onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) readPOFile(f); }} className="flex flex-col items-center justify-center gap-2 py-10 rounded-lg cursor-pointer transition-colors" style={{ border: `2px dashed ${drag ? "#C8102E" : "#CBD5E1"}`, backgroundColor: drag ? "#FEF2F2" : "#F8FAFC" }}>
            <Upload size={28} style={{ color: file ? "#16A34A" : "#94A3B8" }} />
            <span className="max-w-full break-all px-3 text-center font-dm" style={{ fontSize: 13, color: "#0F172A", fontWeight: 600 }}>{file ? file.name : "Drop your PO here or click to browse"}</span>
            <span className="font-dm" style={{ fontSize: 11, color: "#94A3B8" }}>Accepts PDF, JPG, PNG</span>
            <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden" onChange={(e) => { const selected = e.target.files?.[0]; if (selected) readPOFile(selected); e.currentTarget.value = ""; }} />
          </label>
          {!realMode && <div className="rounded-md bg-slate-100 p-2 text-xs text-slate-600">Purchase Order {autoRef}</div>}
          {/* Section E — always submit the auto-generated reference, never the uploaded file's name */}
          <button onClick={() => setConfirmSubmit(true)} disabled={submitting || !file || (!realMode && !fileDataUrl)} className="flex items-center justify-center gap-2 py-3 rounded-md text-white font-dm hover:opacity-90 disabled:opacity-40" style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}>
            {isResubmission ? "REVIEW REVISED PURCHASE ORDER" : "REVIEW PURCHASE ORDER"} {!realMode && `(${autoRef})`}
          </button>
        </div>
      </div>
      <AlertDialog open={confirmSubmit} onOpenChange={setConfirmSubmit}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-syne text-[#1A2B4A]">{isResubmission ? "RESUBMIT PURCHASE ORDER?" : "SUBMIT PURCHASE ORDER?"}</AlertDialogTitle>
            <AlertDialogDescription className="break-words font-dm text-slate-600">
              {file?.name} will be sent to Sales for review. {isResubmission ? "The rejected submission and its history will be preserved." : "You cannot replace this PO unless Sales rejects it."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="font-dm">CANCEL</AlertDialogCancel>
            <AlertDialogAction className="font-dm bg-[#C8102E] hover:bg-[#A00D25]" disabled={submitting} onClick={async (event) => {
              event.preventDefault();
              if (!file || (!realMode && !fileDataUrl) || submissionLock.current) return;
              submissionLock.current = true; setSubmitting(true);
              try { if (await onSubmit({ fileName: file.name, fileDataUrl: fileDataUrl ?? "", poNumber: autoRef, file })) setConfirmSubmit(false); }
              finally { submissionLock.current = false; setSubmitting(false); }
            }}>CONFIRM SUBMISSION</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/* ---------- Status Tab ---------- */
function hasClientDeliveryHandoff(inquiry: Inquiry): boolean {
  return Boolean(
    inquiry.deliveryReceiptNumber
    && inquiry.deliveryReceiptSentAt
    && (inquiry.trackingRef?.trim() || inquiry.deliveryTrackingLink?.trim()),
  );
}

function clientDeliveryStatus(inquiry: Inquiry): ClientDeliveryStatus {
  const shipment = (inquiry as ClientView).sourceShipment;
  if (shipment) return shipment.status === 'Delivered' || shipment.status === 'Picked up'
    ? 'DELIVERED' : shipment.status === 'In transit' ? 'IN TRANSIT' : 'PENDING DELIVERY';
  if (hasValidSignedDeliveryReceipt(inquiry)) return "DELIVERED";
  return hasClientDeliveryHandoff(inquiry) ? "IN TRANSIT" : "PENDING DELIVERY";
}

function matchesClientOrderSearch(inquiry: Inquiry, query: string, values: (string | null | undefined)[]) {
  if (!query) return true;
  const quotationMatch = matchesQuotationReference((inquiry as ClientView).source?.quotations, query);
  if ("source" in inquiry && isConciseQuotationReference(query)) return quotationMatch;
  return quotationMatch || [...values, ...orderDocumentReferences(inquiry)].some(value => value?.toLowerCase().includes(query));
}

interface ActiveOrder {
  id: string;
  reference: string;
  documentReference?: string;
  documentReferences: string[];
  product: string;
  qty?: number;
  client: string;
  paid: boolean; /* if paid, hidden from tracker */
  badge: { label: string; bg: string; fg: string };
  steps: Step[];
}

/* DERIVED: expose client milestones without internal production or accounting stages. */
function trimDimension(value?: string | number) {
  return String(value ?? "").replace(/(\.\d*?[1-9])0+$|\.0+$/, "$1");
}

function inquiryToActiveOrder(inq: Inquiry): ActiveOrder {
  const { sourceJob, source } = inq as ClientView;
  const liveTracker = 'source' in inq ? liveTrackerProjection(inq as ClientView) : null;
  const downstreamOfJO = ["in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"];
  const payment = paymentState(inq);
  const invoiceSent = invoiceAvailable(inq);
  const paymentCleared = invoiceSent && payment.invoiceTotal > 0 && payment.state === "FULLY_PAID";
  const requiredPaymentVerified = payment.state === "FULLY_PAID"
    || (payment.requiredDownpaymentAmount > 0 && payment.downpaymentStatus === "COMPLETE");
  /* Keep client milestones in business order; issuance releases the invoice without implying payment. */
  const STAGE_ORDER: { key: string; label: string; matches: (i: Inquiry) => "done" | "current" | "pending"; detailFn: (i: Inquiry) => string }[] = [
    { key: "inquiry",    label: "Inquiry Submitted",     matches: (i) => i.stage === "inquiry" ? "current" : "done",
      detailFn: (i) => `Submitted ${i.submittedDate}${i.inquirySketch ? " · sketch attached" : ""}` },
    { key: "quotation",  label: "Quotation Received",    matches: (i) => i.stage === "quotation" ? "current" : (["po","jo","in_production","quality_inspection","ready_for_dispatch","delivered","paid","overdue"].includes(i.stage) ? "done" : "pending"),
      detailFn: (i) => i.quotation ? `${i.quotation.leadTimeDays}-day lead time · ${i.paymentTerms}` : "Awaiting our team's quote" },
    { key: "po",         label: "PO Validation", matches: (i) => {
        if (!hasPORecord(i)) return "pending";
        const status = poReviewStatus(i);
        return status === "Approved" || downstreamOfJO.includes(i.stage) ? "done" : "current";
      },
      detailFn: (i) => hasPORecord(i)
        ? `${poNumberForDisplay(i) ?? "PO document"} · ${poReviewStatus(i) ?? "Pending Sales Review"}`
        : "Upload signed PO to proceed" },
    { key: "invoiced",   label: "Invoiced",               matches: (i) => invoiceAvailable(i) ? "done" : "pending",
      detailFn: (i) => invoiceAvailable(i) ? `${i.invoiceNo}${i.paymentCycleStartedAt && i.invoiceDueDate ? ` · due ${i.invoiceDueDate}` : ""}` : "Awaiting invoice from Enter-Fil" },
    { key: "paid",       label: "Payment Cleared",        matches: () => paymentCleared ? "done" : invoiceSent ? "current" : "pending",
      detailFn: () => paymentCleared
        ? "Full payment verified"
        : invoiceSent && payment.totalVerifiedPayments > 0
          ? `Verified ${peso(payment.totalVerifiedPayments)} · ${peso(payment.remainingInvoiceBalance)} balance remaining`
          : invoiceSent ? "Awaiting required payment verification" : "Awaiting invoice" },
    { key: "jo",         label: "Job Order Created",      matches: (i) => {
        if (!invoiceAvailable(i) || !requiredPaymentVerified) return "pending";
        return i.stage === "jo" ? "current" : downstreamOfJO.includes(i.stage) ? "done" : "pending";
      },
      detailFn: (i) => i.joNumber ? `${i.joNumber} · production queued` : "Awaiting JO" },
    { key: "in_production", label: "In Production",        matches: (i) => i.stage === "in_production" ? "current" : (["quality_inspection","ready_for_dispatch","dispatched","delivered","paid","overdue"].includes(i.stage) ? "done" : "pending"),
      detailFn: (i) => `Stage ${Math.min((i.currentStage ?? 0) + 1, 9)} of 9${i.paused ? " · ⏸ ON HOLD" : ""}` },
    { key: "quality_inspection", label: "Quality Inspection", matches: (i) => i.stage === "quality_inspection" ? "current" : (["ready_for_dispatch","dispatched","delivered","paid","overdue"].includes(i.stage) ? "done" : "pending"),
      detailFn: () => "Final QC checkpoint before dispatch" },
    { key: "ready_for_dispatch", label: "Ready for Dispatch", matches: (i) => i.stage === "ready_for_dispatch" ? "current" : (["dispatched","delivered","paid","overdue"].includes(i.stage) ? "done" : "pending"),
      detailFn: () => "Waybill prepared · awaiting logistics" },
    { key: "delivered",  label: "Delivered",              matches: (i) => i.stage === "delivered" ? "current" : (["paid","overdue"].includes(i.stage) ? "done" : "pending"),
      detailFn: (i) => i.deliveredDate ? `Delivered ${i.deliveredDate}` : "Signed DR confirms delivery" },
  ];

  return {
    id: inq.id,
    reference: primaryOrderReference(inq),
    documentReference: currentOrderDocumentReference(inq),
    documentReferences: orderDocumentReferences(inq),
    product: sourceJob ? sourceJob.itemNames?.trim() || "Job items unavailable" : source?.specificationsUnavailable || inq.products.length === 0
      ? orderProductSummary(inq) : inq.products.length > 1
      ? `${inq.products.length} filters · ${inq.products.map((p) => p.type).join(", ")}`
      : `${inq.products[0]?.type ?? "Filter"}${inq.products[0]?.height ? ` ${trimDimension(inq.products[0].od1)}×${trimDimension(inq.products[0].id1)}×${trimDimension(inq.products[0].height)} mm` : ""}`,
    qty: sourceJob ? sourceJob.quantity : source?.specificationsUnavailable ? undefined : inq.products.reduce((s, p) => s + p.qty, 0),
    client: inq.clientName,
    paid: inq.stage === "paid",
    badge: liveTracker?.badge ?? stageBadgeForClient(inq),
    steps: liveTracker?.steps ?? STAGE_ORDER.map(s => ({
      label: s.label,
      date: s.matches(inq) === "done" ? "✓" : s.matches(inq) === "current" ? "now" : "—",
      state: s.matches(inq),
      detail: s.detailFn(inq),
    })),
  };
}

function stageBadgeForClient(inq: Inquiry): { label: string; bg: string; fg: string } {
  if ("source" in inq) return { label: inq.stage === "po" ? "PO Validation" : (inq as ClientView).sourceJob?.status ?? (inq as ClientView).publicStage, bg: "#FEE2E2", fg: "#B00E28" };
  const status = clientDeliveryStatus(inq);
  if (status !== "PENDING DELIVERY") {
    return status === "DELIVERED"
      ? { label: status, bg: "#DCFCE7", fg: "#15803D" }
      : { label: status, bg: "#DBEAFE", fg: "#1D4ED8" };
  }
  switch (inq.stage) {
    case "inquiry":            return { label: "Awaiting Quotation",  bg: "#E2E8F0", fg: "#475569" };
    case "quotation":          return { label: "Quotation Received",  bg: "#FEF3C7", fg: "#B45309" };
    case "po":                 return { label: "PO Submitted ✓",       bg: "#DCFCE7", fg: "#15803D" };
    default: return { label: status, bg: "#E2E8F0", fg: "#475569" };
  }
}

function StatusTab({ clientName, targetInquiryId, onTargetHandled }: { clientName: string; targetInquiryId?: string; onTargetHandled?: () => void }) {
  const { byClient } = useOrders("status");
  const { loading, refreshOrder } = useClientData();
  const [showJO, setShowJO] = useState<string | null>(null);
  const [searchOrders, setSearchOrders] = useState("");
  const [statusFilter, setStatusFilter] = useState<ClientOrderStatusId | "all">("all");

  /* DERIVED: pull this client's inquiries, exclude paid + cancelled, map to ActiveOrder timelines */
  const myInquiries = byClient(clientName).filter(i =>
    !i.archived &&
    !isCancelledClientOrder((i as ClientView).source?.order ?? i) &&
    i.stage !== "paid" &&
    clientOrderStatus(i).id !== "fullPaymentVerified" &&
    clientOrderStatus(i).id !== "quotationExpired"
  );
  const activeOrders = myInquiries.map((inquiry) => ({ inquiry, order: inquiryToActiveOrder(inquiry) }));
  const [expandedPO, setExpandedPO] = useState<string | null>(null);
  const requestedTargetReads = useRef(new Set<string>());
  const [targetReadVersion, setTargetReadVersion] = useState(0);
  const [targetReadFailed, setTargetReadFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!targetInquiryId) return;
    const target = activeOrders.find(({ inquiry }) => ((inquiry as ClientView).orderId ?? inquiry.id) === targetInquiryId);
    if (!target) {
      if (loading) return;
      if (!requestedTargetReads.current.has(targetInquiryId)) {
        requestedTargetReads.current.add(targetInquiryId);
        void refreshOrder(targetInquiryId).then(available => {
          if (!available) setTargetReadFailed(targetInquiryId);
          setTargetReadVersion(value => value + 1);
        });
        return;
      }
      if (targetReadFailed === targetInquiryId) onTargetHandled?.();
      return;
    }
    setSearchOrders(target.inquiry.code);
    setStatusFilter("all");
    setExpandedPO(target.order.id);
    onTargetHandled?.();
  }, [activeOrders, loading, onTargetHandled, refreshOrder, targetInquiryId, targetReadFailed, targetReadVersion]);
  useEffect(() => {
    setExpandedPO(current => current && activeOrders.some(({ order }) => order.id === current) ? current : null);
  }, [activeOrders]);
  const filteredOrders = activeOrders
    .filter(({ inquiry, order }) => {
      const query = searchOrders.trim().toLowerCase();
      const matchesSearch = matchesClientOrderSearch(inquiry, query, [
        inquiry.code,
        inquiry.legacyReference,
        inquiry.poLegacyReference,
        inquiry.poSubmissionReference,
        inquiry.poFileName,
        inquiry.poNumber,
        inquiry.clientName,
        inquiry.contactPerson,
        ...("source" in inquiry ? (inquiry as ClientView).source.purchaseOrder?.submissions?.flatMap(po => [po.reference,po.legacyReference]) ?? [] : []),
        order.product,
      ]);
      const matchesStatus = statusFilter === "all" || clientOrderStatus(inquiry).id === statusFilter;
      return matchesSearch && matchesStatus;
    });

  return (
    <div className="px-8 py-8 flex flex-col gap-6">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <h1 className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>Order Status Tracker</h1>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>Real-time updates · click any order to expand its full timeline</p>
        </div>
        <span className="font-dm px-3 py-1.5 rounded-full" style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#DBEAFE", color: "#1D4ED8", letterSpacing: 0.4 }}>
          {activeOrders.length} active order{activeOrders.length === 1 ? "" : "s"} · paid orders hidden
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200/70 bg-white p-3">
        <input
          type="search"
          value={searchOrders}
          onChange={(event) => setSearchOrders(event.target.value)}
          placeholder="Search orders, PO, inquiry, or product..."
          aria-label="Search orders"
          className="font-dm min-w-[220px] flex-1 rounded-md border border-slate-200 px-3 py-2 outline-none focus:border-slate-400"
          style={{ fontSize: 12, color: "#0F172A" }}
        />
        <select
          value={statusFilter}
          onChange={(event) => setStatusFilter(event.target.value as ClientOrderStatusId | "all")}
          aria-label="Filter orders by status"
          className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400"
          style={{ fontSize: 12, color: "#475569" }}
        >
          <option value="all">All Statuses</option>
          <option value="awaitingQuotation">Awaiting Quotation</option>
          <option value="revisionRequested">Revision Requested</option>
          <option value="quotationSent">Quotation Received · Awaiting Review</option>
          <option value="quotationAccepted">Quotation Accepted</option>
          <option value="quotationRejected">Quotation Rejected</option>
          <option value="quotationExpired">Quotation Expired</option>
          <option value="revisionPreparing">Preparing Revised Quotation</option>
          <option value="cancellationRequested">Cancellation Requested</option>
          <option value="awaitingPOVerification">PO Submitted</option>
          <option value="poReceived">PO Approved</option>
          <option value="poRejected">PO Rejected</option>
          <option value="invoiceSent">Invoice Issued · Awaiting Downpayment</option>
          <option value="awaitingPaymentVerification">Awaiting Payment Verification</option>
          <option value="downpaymentVerified">Downpayment Verified</option>
          <option value="jobOrder">Job Order Created</option>
          <option value="balanceDue">Delivered · Balance Due</option>
          <option value="inProduction">In Production</option>
          <option value="readyForDispatch">Ready for Dispatch</option>
          <option value="outForDelivery">Out for Delivery</option>
          <option value="delivered">Delivered</option>
        </select>
      </div>

      {activeOrders.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-12 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>
          No orders are currently available to track.
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-xl border border-dashed border-slate-300 p-10 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>
          No orders match your search or status filter.
        </div>
      ) : filteredOrders.map(({ order, inquiry }) => {
        const expanded = expandedPO === order.id;
        const status = clientOrderStatus(inquiry);
        const displayOrder = { ...order, badge: { label: status.label, bg: status.bg, fg: status.fg } };
        /* Section F — JO exists only once the inquiry reaches the "jo" stage or later. */
        const hasJO = "source" in inquiry ? Boolean((inquiry as ClientView).sourceJob?.id)
          : (["jo", "in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"] as const).includes(inquiry.stage as any);
        return (
          <CollapsibleStatusCard
            key={inquiry.id}
            order={displayOrder}
            expanded={expanded}
            onToggle={() => setExpandedPO(expanded ? null : order.id)}
            onViewJO={() => setShowJO(inquiry.id)}
            hasJO={hasJO}
          />
        );
      })}

      {/* Section O — pass live inquiry data so the JO doc shows the user-entered filterName, not the type code */}
      {showJO && (() => {
        const jo = myInquiries.find((i) => i.id === showJO && i.joNumber);
        if (!jo) return null;
        const p0 = jo.products[0];
        const liveData: JOTemplateData = {
          jo: jo.joNumber!,
          client: jo.clientName,
          product: p0?.filterName || labelForType(p0?.type ?? ""),
          qty: (jo as ClientView).sourceJob?.quantity ?? jo.products.reduce((s, p) => s + p.qty, 0),
          date: jo.submittedDate,
          itemCode: "source" in jo ? "Unavailable" : `${p0?.type ?? "FILTER"}-${jo.code.replace(/[^0-9]/g, "")}`,
          enterFilPN: p0?.oem ?? "—",
          poRef: poNumberForDisplay(jo) ?? "—",
          specs: jo.joSpecs ?? { od1: p0?.od1, id1: p0?.id1, height: p0?.height, media: p0?.media, oem: p0?.oem },
          preparedBy: "source" in jo ? "Unavailable" : "Enter-Fil Management",
        };
        return <JOTemplateModal data={liveData} onClose={() => setShowJO(null)} />;
      })()}

    </div>
  );
}

function CollapsibleStatusCard({ order, expanded, onToggle, onViewJO, hasJO }: {
  order: ActiveOrder;
  expanded: boolean;
  onToggle: () => void;
  onViewJO: () => void;
  hasJO?: boolean;
}) {
  const { total: stepCount, completed: doneCount, percent: pct } = trackerProgress(order.steps);
  const currentStep = order.steps.find(step => step.state === "current");
  const statusTone = trackerTone(currentStep ? "current" : doneCount === stepCount && stepCount > 0 ? "done" : "pending");
  const statusDescription = currentStep?.detail || (doneCount === stepCount && stepCount > 0
    ? "Delivery confirmed. All order milestones are complete."
    : "The current stage could not be confirmed from the available order records.");
  return (
    <article className="bg-white rounded-xl border border-slate-200/70 overflow-hidden" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
      {/* Compact header (always visible) */}
      <button aria-expanded={expanded} onClick={onToggle} className="flex w-full flex-col gap-3 px-6 py-4 text-left transition-colors hover:bg-slate-50 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-start sm:gap-x-4">
          <OrderReferenceHeading reference={order.reference} documentReference={order.documentReference} />
          <div className="min-w-0 flex-1">
            <div className="font-syne truncate" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{order.product}</div>
            {order.qty != null && <div className="font-dm mt-1" style={{ fontSize: 12, color: "#64748B" }}>Qty {order.qty}</div>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 lg:justify-end">
          <div className="flex flex-col items-start sm:items-end gap-1">
            <div className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{doneCount} of {stepCount} stages complete</div>
            <div className="w-32 h-1.5 rounded-full bg-slate-200 overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: "#16A34A" }} />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-dm px-2.5 py-1 rounded-full whitespace-nowrap" style={{ fontSize: 11, fontWeight: 600, backgroundColor: order.badge.bg, color: order.badge.fg }}>{order.badge.label}</span>
          <span className="text-slate-400" style={{ fontSize: 18 }}>{expanded ? "▴" : "▾"}</span>
          </div>
        </div>
      </button>

      {/* Expanded detail */}
      {expanded && (
        <div className="border-t border-slate-200">
          <div role="status" aria-label="Current order status" className="mx-6 mt-4 rounded-lg border px-4 py-3 font-dm" style={{ backgroundColor: order.badge.bg, borderColor: statusTone.border, color: order.badge.fg }}>
            <div className="text-xs font-bold">{order.badge.label}</div>
            <p className="mt-1 text-sm">{statusDescription}</p>
          </div>
          <div className="mx-6 flex flex-wrap gap-x-4 font-dm text-xs text-slate-600 [&:not(:empty)]:my-3">
            {order.documentReferences.filter(reference => reference !== order.documentReference && !reference.endsWith(` ${order.documentReference}`)).map(reference => <span key={reference}>{reference}</span>)}
          </div>
          {/* Action bar */}
          {hasJO && <div className="px-6 py-3 flex items-center justify-end gap-2 border-b border-slate-100" style={{ backgroundColor: "#F8FAFC" }}>
            <button
              onClick={onViewJO}
              disabled={!hasJO}
              title={hasJO ? undefined : "Job order not created yet"}
              className="flex items-center gap-2 px-3 py-2 rounded-md font-dm border border-slate-200 hover:bg-white disabled:opacity-40 disabled:cursor-not-allowed"
              style={{ fontSize: 12, fontWeight: 700, color: "#1A2B4A" }}
            >
              📄 View Job Order
            </button>
          </div>}

          {/* Vertical timeline with real-time stage details */}
          <ol className="px-6 py-5 flex flex-col gap-1 relative">
            {order.steps.map((s, i) => (
              <li key={s.label} aria-label={`${s.label}: ${s.state === "done" ? "completed" : s.state === "current" ? "current" : "not started"}`} className="flex items-start gap-4 relative pb-3">
                {i < order.steps.length - 1 && (
                  <span className="absolute left-[11px] top-6 bottom-0 w-0.5" style={{ backgroundColor: trackerTone(s.state).timeline }} />
                )}
                <div className="relative z-10 mt-0.5">
                  {s.state === "done" ? (
                    <span className="w-[22px] h-[22px] rounded-full flex items-center justify-center" style={{ backgroundColor: "#16A34A" }}>
                      <span style={{ color: "white", fontSize: 13, fontWeight: 800 }}>✓</span>
                    </span>
                  ) : s.state === "current" ? (
                    <span className="w-[22px] h-[22px] rounded-full flex items-center justify-center" style={{ backgroundColor: trackerTone(s.state).marker, boxShadow: "0 0 0 4px rgba(200,16,46,0.25)" }}>
                      <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                    </span>
                  ) : (
                    <span className="w-[22px] h-[22px] rounded-full border-2" style={{ borderColor: "#CBD5E1", display: "block" }} />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-dm" style={{ fontSize: 13, fontWeight: s.state === "current" ? 800 : 600, color: trackerTone(s.state).label }}>{s.label}</span>
                    {s.state === "current" && <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 9, fontWeight: 700, backgroundColor: "#FEE2E2", color: "#C8102E", letterSpacing: 0.4, textTransform: "uppercase" }}>NOW</span>}
                  </div>
                  <div className="font-dm mt-0.5" style={{ fontSize: 12, color: s.state === "pending" ? "#CBD5E1" : "#475569" }}>{s.date}</div>
                  {s.detail && s.state === "done" && (
                    <div className="font-dm mt-1 rounded-md px-3 py-2" style={{ fontSize: 11, color: trackerTone(s.state).label, backgroundColor: trackerTone(s.state).background, border: `1px solid ${trackerTone(s.state).border}` }}>
                      {s.detail}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}
    </article>
  );
}

/* ───────── Pipeline progress bar ───────── */
function PipelineProgress({ currentStage, po, product, qty }: {
  currentStage: "inquiry" | "quotation" | "po" | "jo" | "in_production" | "quality_inspection" | "ready_for_dispatch" | "delivered" | "paid";
  po: string; product: string; qty: number;
}) {
  const stages = [
    { id: "inquiry",            label: "Inquiry",      icon: "📝" },
    { id: "quotation",          label: "Quotation",    icon: "💰" },
    { id: "po",                 label: "PO",           icon: "📄" },
    { id: "jo",                 label: "JO Created",   icon: "🏭" },
    { id: "in_production",      label: "Producing",    icon: "⚙️" },
    { id: "quality_inspection", label: "QC",           icon: "🔍" },
    { id: "ready_for_dispatch", label: "Dispatch",     icon: "📦" },
    { id: "delivered",          label: "Delivered",    icon: "🚚" },
    { id: "paid",               label: "Paid",         icon: "✅" },
  ];
  const currentIdx = stages.findIndex(s => s.id === currentStage);
  return (
    <div className="bg-white rounded-xl border border-slate-200/70 p-5" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div>
          <div className="font-mono-jb" style={{ fontSize: 13, fontWeight: 700, color: "#1A2B4A" }}>{po}</div>
          <div className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>{product} · {qty} pcs</div>
        </div>
        <span className="font-dm px-3 py-1 rounded-full" style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#DBEAFE", color: "#1D4ED8", letterSpacing: 0.4, textTransform: "uppercase" }}>
          {stages[currentIdx]?.label}
        </span>
      </div>
      {/* Horizontal progress */}
      <div className="flex items-center gap-1">
        {stages.map((s, i) => {
          const done = i < currentIdx;
          const active = i === currentIdx;
          return (
            <Fragment key={s.id}>
              <div className="flex flex-col items-center gap-1.5" style={{ minWidth: 60 }}>
                <div
                  className="w-9 h-9 rounded-full flex items-center justify-center"
                  style={{
                    backgroundColor: done ? "#16A34A" : active ? "#C8102E" : "#E2E8F0",
                    color: "white",
                    fontSize: 14,
                    boxShadow: active ? "0 0 0 4px rgba(200,16,46,0.15)" : "none",
                  }}
                >
                  {done ? "✓" : s.icon}
                </div>
                <span className="font-dm text-center" style={{ fontSize: 9, fontWeight: 700, color: done ? "#15803D" : active ? "#C8102E" : "#94A3B8", letterSpacing: 0.3, textTransform: "uppercase" }}>{s.label}</span>
              </div>
              {i < stages.length - 1 && (
                <div className="flex-1 h-0.5 rounded-full" style={{ backgroundColor: i < currentIdx ? "#16A34A" : "#E2E8F0", marginTop: -16 }} />
              )}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

interface Step { label: string; date: string; state: "done" | "current" | "pending"; detail?: string }
function TimelineCard({ po, product, qty, client, badge, steps, action }: {
  po: string; product: string; qty: number; client: string;
  badge: { label: string; bg: string; fg: string };
  steps: Step[]; action?: React.ReactNode;
}) {
  return (
    <article className="bg-white rounded-xl border border-slate-200/70 overflow-hidden" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
      <div className="px-6 py-4 border-b border-slate-200/70 flex items-center justify-between">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="font-mono-jb" style={{ fontSize: 14, fontWeight: 600, color: "#1A2B4A" }}>{po}</span>
          <span className="font-syne" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>· {product}</span>
          <span className="font-dm" style={{ fontSize: 13, color: "#64748B" }}>· Qty: {qty} · {client}</span>
        </div>
        <span className="font-dm px-2.5 py-1 rounded-full" style={{ fontSize: 11, fontWeight: 600, backgroundColor: badge.bg, color: badge.fg }}>{badge.label}</span>
      </div>

      <div className="px-6 py-5">
        <ol className="flex flex-col gap-1 relative">
          {steps.map((s, i) => (
            <li key={s.label} className="flex items-start gap-4 relative pb-3">
              {i < steps.length - 1 && (
                <span className="absolute left-[11px] top-6 bottom-0 w-px" style={{ backgroundColor: s.state === "done" ? "#16A34A" : "#E2E8F0" }} />
              )}
              <div className="relative z-10 mt-0.5">
                {s.state === "done" ? (
                  <div className="w-6 h-6 rounded-full flex items-center justify-center" style={{ backgroundColor: "#16A34A" }}>
                    <CheckCircle2 size={14} className="text-white" strokeWidth={3} />
                  </div>
                ) : s.state === "current" ? (
                  <div className="relative w-6 h-6 rounded-full flex items-center justify-center" style={{ backgroundColor: "#2563EB" }}>
                    <span className="absolute inset-0 rounded-full animate-ping" style={{ backgroundColor: "#2563EB", opacity: 0.4 }} />
                    <div className="w-2 h-2 rounded-full bg-white" />
                  </div>
                ) : (
                  <Circle size={24} style={{ color: "#CBD5E1" }} />
                )}
              </div>
              <div className="flex-1 flex items-center justify-between">
                <span className="font-dm" style={{ fontSize: 14, fontWeight: s.state === "current" ? 700 : 500, color: s.state === "done" ? "#475569" : s.state === "current" ? "#0F172A" : "#94A3B8" }}>
                  {s.label}
                  {s.state === "current" && (
                    <span className="font-dm ml-2 px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 700, backgroundColor: "#DBEAFE", color: "#1D4ED8", letterSpacing: 0.4 }}>CURRENT</span>
                  )}
                </span>
                <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>{s.date}</span>
              </div>
            </li>
          ))}
        </ol>
        {action && <div className="mt-4 pt-4 border-t border-slate-200 flex justify-end">{action}</div>}
      </div>
    </article>
  );
}

/* ---------- Logistics Tab ---------- */
type DeliveryMethod = NonNullable<Inquiry["deliveryMethod"]>;

interface LogisticsRow {
  orderId?: string;
  shipmentId?: string;
  receiptDocumentId?: string;
  signedReceiptDocumentId?: string;
  id: string;
  clientName: string;
  po: string; joNumber?: string; item: string; qty: number | "Unavailable"; method?: DeliveryMethod; sourceStatus?: string;
  status: ClientDeliveryStatus;
  statusBg: string; statusFg: string;
  trackingNumber?: string; trackingLink?: string;
  deliveryDate?: string;
  clientHandoffSent: boolean;
  paymentTerms: Inquiry["paymentTerms"];
  paymentCycleStartedAt?: string; paymentDueDate?: string;
  paymentState: PaymentStateSummary;
  paymentIsFullyPaid: boolean;
  hasPendingPayment: boolean;
  deliveryReceiptNumber?: string; deliveryReceiptSentAt?: string;
  signedDRFileName?: string; signedDRSubmittedBy?: string; signedDRReceivedAt?: string;
  signedDRNumber?: string; signedDRDataUrl?: string;
  pendingSignedDRFileName?: string; pendingSignedDRSubmittedBy?: string; pendingSignedDRDataUrl?: string;
  dateISO?: string;
}

function inquiryToLogisticsRow(inq: Inquiry): LogisticsRow {
  const signedDRReceived = hasValidSignedDeliveryReceipt(inq);
  const orderPaymentState = paymentState(inq);
  const clientHandoffSent = hasClientDeliveryHandoff(inq);
  const status = clientDeliveryStatus(inq);
  const statusColors: Record<ClientDeliveryStatus, { bg: string; fg: string }> = {
    "PENDING DELIVERY": { bg: "#E2E8F0", fg: "#475569" },
    "IN TRANSIT": { bg: "#DBEAFE", fg: "#1D4ED8" },
    DELIVERED: { bg: "#DCFCE7", fg: "#15803D" },
  };
  const { bg: statusBg, fg: statusFg } = statusColors[status];
  const item = inq.products.map((product) => product.filterName || product.type || "Item").join(", ") || "—";
  const qty = inq.products.reduce((sum, product) => sum + product.qty, 0);
  const signedDRMatchesOrder = signedDRReceived;
  const deliveryDate = signedDRReceived ? inq.signedDeliveryReceiptReceivedAt : undefined;
  const dateISO = deliveryDate ?? (clientHandoffSent ? inq.deliveryReceiptSentAt : inq.submittedDate);
  return {
    id: inq.id,
    clientName: inq.clientName,
    po: inq.code,
    joNumber: inq.joNumber,
    item,
    qty,
    method: inq.deliveryMethod,
    status,
    statusBg,
    statusFg,
    paymentTerms: inq.paymentTerms,
    paymentCycleStartedAt: signedDRReceived
      && inq.paymentCycleStartedAt === inq.signedDeliveryReceiptReceivedAt
      ? inq.paymentCycleStartedAt
      : undefined,
    paymentDueDate: signedDRReceived
      && inq.paymentCycleStartedAt === inq.signedDeliveryReceiptReceivedAt
      ? inq.invoiceDueDate
      : undefined,
    paymentState: orderPaymentState,
    paymentIsFullyPaid: inq.stage === "paid"
      || (orderPaymentState.invoiceTotal > 0 && orderPaymentState.state === "FULLY_PAID"),
    hasPendingPayment: paymentRecords(inq).some((payment) => payment.verificationStatus === "pending"),
    clientHandoffSent,
    deliveryDate,
    deliveryReceiptNumber: clientHandoffSent || signedDRReceived ? inq.deliveryReceiptNumber : undefined,
    deliveryReceiptSentAt: clientHandoffSent ? inq.deliveryReceiptSentAt : undefined,
    trackingNumber: clientHandoffSent || signedDRReceived ? inq.trackingRef : undefined,
    trackingLink: clientHandoffSent || signedDRReceived ? inq.deliveryTrackingLink : undefined,
    signedDRFileName: signedDRMatchesOrder ? inq.signedDeliveryReceiptFileName : undefined,
    signedDRSubmittedBy: signedDRMatchesOrder ? inq.signedDeliveryReceiptSubmittedBy : undefined,
    signedDRReceivedAt: signedDRMatchesOrder ? inq.signedDeliveryReceiptReceivedAt : undefined,
    signedDRNumber: signedDRMatchesOrder ? inq.signedDeliveryReceiptNumber : undefined,
    signedDRDataUrl: signedDRMatchesOrder ? inq.signedDeliveryReceiptDataUrl : undefined,
    pendingSignedDRFileName: inq.pendingSignedDeliveryReceiptFileName,
    pendingSignedDRSubmittedBy: inq.pendingSignedDeliveryReceiptSubmittedBy,
    pendingSignedDRDataUrl: inq.pendingSignedDeliveryReceiptDataUrl,
    dateISO,
  };
}

function TrackingLinkModal({ row, returnFocus, onClose }: { row: LogisticsRow; returnFocus: { current: HTMLElement | null }; onClose: () => void }) {
  const info = inspectTrackingLink(row.trackingLink);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  const modalRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  const [copyFeedback, setCopyFeedback] = useState("");
  closeRef.current = onClose;

  useEffect(() => {
    closeButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key === "Tab") {
        const focusable = Array.from(modalRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])') ?? []);
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      returnFocus.current?.focus();
    };
  }, [returnFocus]);

  const copyLink = async () => {
    const copied = await copyTrackingLink(info, navigator.clipboard);
    setCopyFeedback(copied
      ? "Tracking link copied."
      : "Could not copy the tracking link. Select and copy it from the field.");
  };

  const availabilityMessage = info.state === "available"
    ? "Copy the stored link to open it in your browser."
    : info.state === "placeholder"
      ? "This stored link is a documentation placeholder and is not operational."
      : info.state === "unsafe"
        ? "This stored value is not a safe HTTP(S) tracking link."
        : "A tracking link is not available for this delivery.";

  return <div className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/60 p-4" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section ref={modalRef} role="dialog" aria-modal="true" aria-labelledby="client-delivery-tracking-title" className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-2xl sm:p-6" onMouseDown={event => event.stopPropagation()}>
      <header className="flex items-start justify-between gap-4">
        <div><h2 id="client-delivery-tracking-title" className="font-syne text-lg font-extrabold text-slate-900">Delivery Tracking</h2><p className="mt-1 font-dm text-xs text-slate-500">Stored tracking information for this delivery.</p></div>
        <button ref={closeButton} type="button" onClick={onClose} aria-label="Close Delivery Tracking" className="rounded-md p-2 text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2B4A]"><X size={17} /></button>
      </header>
      <dl className="mt-4 grid grid-cols-2 gap-3 rounded-lg bg-slate-50 p-3">
        <div><dt className="font-dm text-[10px] font-bold uppercase tracking-wide text-slate-500">Job Order</dt><dd className="mt-1 break-words font-mono-jb text-xs font-bold text-slate-900">{row.joNumber || "Unavailable"}</dd></div>
        <div><dt className="font-dm text-[10px] font-bold uppercase tracking-wide text-slate-500">Delivery method</dt><dd className="mt-1 break-words font-dm text-xs font-semibold text-slate-900">{row.method || "Unavailable"}</dd></div>
      </dl>
      <label htmlFor="client-delivery-tracking-url" className="mt-4 block font-dm text-[10px] font-bold uppercase tracking-wide text-slate-500">Stored tracking URL</label>
      <input id="client-delivery-tracking-url" type="text" readOnly value={info.storedValue} onFocus={event => event.currentTarget.select()} className="mt-1 min-h-10 w-full rounded-md border border-slate-300 bg-white px-3 py-2 font-mono-jb text-xs text-slate-800 focus:border-[#1A2B4A] focus:outline-none focus:ring-2 focus:ring-[#1A2B4A]/20" />
      <p role={info.state === "unsafe" || info.state === "placeholder" ? "alert" : "status"} className={`mt-2 font-dm text-xs ${info.state === "available" ? "text-slate-600" : "text-amber-800"}`}>{availabilityMessage}</p>
      {copyFeedback && <p role="status" aria-live="polite" className={`mt-2 font-dm text-xs ${copyFeedback.startsWith("Tracking link copied") ? "text-emerald-700" : "text-red-700"}`}>{copyFeedback}</p>}
      <footer className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} className="min-h-9 rounded-md border border-slate-300 bg-white px-3 py-2 font-dm text-xs font-bold text-slate-700 hover:bg-slate-50">Close</button>
        <button type="button" onClick={() => void copyLink()} disabled={!info.href} className="inline-flex min-h-9 items-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50"><Copy size={14} /> Copy Link</button>
      </footer>
    </section>
  </div>;
}

function ClientDeliveryReceiptModal({ row, onClose }: { row: LogisticsRow; onClose: () => void }) {
  const [trackingOpen, setTrackingOpen] = useState(false);
  const trackingTrigger = useRef<HTMLElement | null>(null);
  const tracking = trackingAvailability(row.method, row.trackingLink);
  if (!row.deliveryReceiptNumber || (!row.deliveryReceiptSentAt && row.status !== "DELIVERED")) return null;
  return (
    <>
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-label="Delivery Receipt">
      <style>{`
        @media print {
          body * { visibility: hidden !important; }
          #client-delivery-receipt-print, #client-delivery-receipt-print * { visibility: visible !important; }
          #client-delivery-receipt-print { position: fixed; inset: 0; width: 100%; padding: 32px; background: white; }
          .client-delivery-receipt-actions { display: none !important; }
        }
      `}</style>
      <div className="w-full max-w-2xl rounded-xl bg-white p-6 shadow-xl">
        <div id="client-delivery-receipt-print" className="rounded-lg border-2 border-slate-200 p-8">
          <div className="mb-6 flex items-start justify-between border-b border-slate-200 pb-4">
            <div>
              <div className="font-syne text-xl font-extrabold text-slate-900">ENTER-FIL</div>
              <div className="font-dm text-xs text-slate-500">Industrial Products · Delivery Receipt</div>
            </div>
            <div className="text-right">
              <div className="font-dm text-[11px] font-bold uppercase tracking-wider text-slate-500">Delivery Receipt</div>
              <div className="font-mono-jb text-lg font-bold text-slate-900">{row.deliveryReceiptNumber}</div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-4 font-dm text-sm">
            <InfoPair label="Job Order" value={row.joNumber ?? "—"} />
            <InfoPair label="Order Reference" value={row.po} />
            <InfoPair label="Client" value={row.clientName} />
            <InfoPair label="Delivery Method" value={row.method ?? "Not specified"} />
            <InfoPair label="Tracking Reference" value={row.trackingNumber ?? "—"} />
            <InfoPair label="Item" value={row.item} />
            <InfoPair label="Quantity" value={`${row.qty}`} />
            <InfoPair label="Delivery Status" value={row.status} />
            {row.deliveryReceiptSentAt && <InfoPair label="Receipt Shared" value={formatWorkflowTimestamp(row.deliveryReceiptSentAt)} />}
          </div>
          {tracking.showButton && (
            <button type="button" onClick={event => { trackingTrigger.current = event.currentTarget; setTrackingOpen(true); }} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#1A2B4A] px-4 py-2.5 font-dm text-xs font-bold text-white hover:bg-[#263d62]">
              <ExternalLink size={14} /> VIEW TRACKING LINK
            </button>
          )}
        </div>
        <div className="client-delivery-receipt-actions mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 font-dm text-sm font-semibold text-slate-700 hover:bg-slate-50">Close</button>
          <button onClick={() => window.print()} className="flex items-center gap-2 rounded-md bg-[#1A2B4A] px-4 py-2 font-dm text-sm font-bold text-white hover:opacity-90">
            <Printer size={15} /> DOWNLOAD / PRINT
          </button>
        </div>
      </div>
    </div>
    {trackingOpen && <TrackingLinkModal row={row} returnFocus={trackingTrigger} onClose={() => setTrackingOpen(false)} />}
    </>
  );
}

function LogisticsTab({ clientName, focusOrderId, onTargetHandled }: { clientName: string; focusOrderId?: string; onTargetHandled?: () => void }) {
  const { realMode } = useClientData();
  const { byClient, savePendingSignedDeliveryReceipt, submitPendingSignedDeliveryReceipt, discardPendingSignedDeliveryReceipt } = useOrders("shipments");
  const [filter, setFilter] = useState<ClientDeliveryStatus | "All">("All");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [trackingRow, setTrackingRow] = useState<LogisticsRow | null>(null);
  const trackingReturnFocus = useRef<HTMLElement | null>(null);
  const [documentPreview, setDocumentPreview] =
    useState<ClientReceiptPreview | null>(null);
  const [missingStoredDocuments, setMissingStoredDocuments] = useState<Record<string, true>>({});

  const [viewReceiptId, setViewReceiptId] = useState<string | null>(null);
  const [uploadingSignedDRId, setUploadingSignedDRId] = useState<string | null>(null);
  const [submitSignedDRId, setSubmitSignedDRId] = useState<string | null>(null);
  const signedDRSubmitInProgress = useRef(false);

  const [livePendingDR, setLivePendingDR] = useState<
    Record<string, { file: File; dataUrl: string }>
  >({});

  const uploadedDRIds = useRef<Record<string, string>>({});
  const uncertainDRUploads = useRef<Record<string, boolean>>({});
  const [now, setNow] = useState(() => new Date());
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sortBy, setSortBy] = useState<"date-desc" | "date-asc" | "status">("date-desc");
  const storedDocumentKey = (row: LogisticsRow, signed: boolean) =>
    `${row.shipmentId ?? ""}:${signed ? row.signedReceiptDocumentId ?? "" : row.receiptDocumentId ?? ""}`;
  const filters: (ClientDeliveryStatus | "All")[] = ["All", "PENDING DELIVERY", "IN TRANSIT", "DELIVERED"];
  const filterLabels: Record<ClientDeliveryStatus | "All", string> = {
    All: "All",
    "PENDING DELIVERY": "Pending Delivery",
    "IN TRANSIT": "In Transit",
    DELIVERED: "Delivered",
  };

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  /* Each JO/delivery remains its own order record and receipt. */
  const myInquiries = byClient(clientName).filter((i) =>
    realMode || !i.archived && ["jo", "in_production", "quality_inspection", "ready_for_dispatch", "dispatched", "delivered", "paid", "overdue"].includes(i.stage)
  );
  const rows: LogisticsRow[] = myInquiries.map(inquiry => {
    const row = inquiryToLogisticsRow(inquiry);

    if (realMode && livePendingDR[inquiry.id]) {
      row.pendingSignedDRFileName =
        livePendingDR[inquiry.id].file.name;
      row.pendingSignedDRDataUrl =
        livePendingDR[inquiry.id].dataUrl;
    }
    if (!realMode) return row;
    const shipment = (inquiry as ClientView).sourceShipment;
    const shared = Boolean(
      shipment?.clientReceiptDocumentId &&
      shipment?.clientReceiptSentAt &&
      shipment?.clientReceiptReference
    );

    const signed = shared && Boolean(
      shipment?.clientSignedReceiptDocumentId &&
      shipment?.clientSignedReceiptReceivedAt
    );

    const physicalStatus = shipment?.statusCode ?? shipment?.status;

    const status: ClientDeliveryStatus =
      physicalStatus === "delivered" || physicalStatus === "picked_up"
        ? "DELIVERED"
        : physicalStatus === "in_transit"
          ? "IN TRANSIT"
          : "PENDING DELIVERY";

    const colors = {
      "PENDING DELIVERY": { bg: "#E2E8F0", fg: "#475569" },
      "IN TRANSIT": { bg: "#DBEAFE", fg: "#1D4ED8" },
      DELIVERED: { bg: "#DCFCE7", fg: "#15803D" }
    }[status];

    return {
      ...row,
      orderId: shipment?.orderId,
      shipmentId: shipment?.id,
      paymentCycleStartedAt:
        signed && inquiry.sourceInvoice?.paymentCycleStartedAt &&
        inquiry.sourceInvoice?.dueOn
          ? inquiry.sourceInvoice.paymentCycleStartedAt
          : undefined,
      paymentDueDate:
        signed && inquiry.sourceInvoice?.paymentCycleStartedAt &&
        inquiry.sourceInvoice?.dueOn
          ? inquiry.sourceInvoice.dueOn
          : undefined,
      item: shipment?.itemNames?.trim() || "Shipment product association unavailable",
      qty: shipment?.totalQuantity != null &&
        /^\d+$/.test(String(shipment.totalQuantity)) &&
        Number.isSafeInteger(Number(shipment.totalQuantity)) &&
        Number(shipment.totalQuantity) > 0
          ? Number(shipment.totalQuantity)
          : "Unavailable",
      status,
      statusBg: colors.bg,
      statusFg: colors.fg,
      sourceStatus: shipment ? status : "Unavailable",
      clientHandoffSent: shared,
      receiptDocumentId: shared
        ? shipment?.clientReceiptDocumentId ?? undefined
        : undefined,
      deliveryReceiptNumber: shared
        ? shipment?.clientReceiptReference ?? undefined
        : undefined,
      deliveryReceiptSentAt: shared
        ? shipment?.clientReceiptSentAt ?? undefined
        : undefined,
      signedReceiptDocumentId: signed
        ? shipment?.clientSignedReceiptDocumentId ?? undefined
        : undefined,
      signedDRFileName: signed
        ? shipment?.clientSignedReceiptFilename ?? undefined
        : undefined,
      signedDRNumber: signed
        ? shipment?.clientReceiptReference ?? undefined
        : undefined,
      signedDRReceivedAt: signed
        ? shipment?.clientSignedReceiptReceivedAt ?? undefined
        : undefined,
      trackingNumber: shared
        ? shipment?.trackingReference ?? undefined
        : undefined,
      trackingLink: shared
        ? shipment?.trackingLink ?? undefined
        : undefined,
      dateISO: shipment?.deliveredAt
        ?? shipment?.estimatedDeliveryDate
        ?? shipment?.expectedPickupDate
        ?? undefined,
      deliveryDate: shipment?.deliveredAt ?? undefined
    };
  });
  const handledTargetOrderId = useRef<string | null>(null);
  useEffect(() => {
    if (!focusOrderId) { handledTargetOrderId.current = null; return; }
    if (handledTargetOrderId.current === focusOrderId) return;
    const target = rows.find(row => row.orderId === focusOrderId);
    if (!target) return;
    setExpandedId(target.id);
    handledTargetOrderId.current = focusOrderId;
    onTargetHandled?.();
  }, [focusOrderId, onTargetHandled, rows]);
  const receiptRow = rows.find((row) => row.id === viewReceiptId);
  const selectedInquiry = myInquiries.find(
    (inquiry) => inquiry.id === submitSignedDRId
  );

  const selectedRow = rows.find(
    (row) => row.id === submitSignedDRId
  );

  const pendingDR = submitSignedDRId
    ? livePendingDR[submitSignedDRId]
    : undefined;

  const submitInquiry = realMode && selectedInquiry && pendingDR
    ? {
        ...selectedInquiry,
        deliveryReceiptNumber: selectedRow?.deliveryReceiptNumber,
        pendingSignedDeliveryReceiptFileName: pendingDR.file.name,
        pendingSignedDeliveryReceiptDataUrl: pendingDR.dataUrl
      }
    : selectedInquiry;
  async function openStoredReceipt(
    row: LogisticsRow,
    signed = false,
    download = false
  ) {
    const documentId = signed
      ? row.signedReceiptDocumentId
      : row.receiptDocumentId;

    if (
      !row.clientHandoffSent ||
      !row.shipmentId ||
      !documentId
    ) {
      toast.error("The official receipt is not available.");
      return;
    }

    const path = `/api/phase2/documents/deliveries/${encodeURIComponent(row.shipmentId)}/files/${encodeURIComponent(documentId)}`;
    if (!download) {
      setDocumentPreview({
        url: path,
        filename: signed ? row.signedDRFileName || undefined : row.deliveryReceiptNumber + ".pdf",
        title: signed ? "Signed Delivery Receipt" : "Delivery Receipt",
        onError: status => {
          if (status === 404) setMissingStoredDocuments(previous => ({ ...previous, [storedDocumentKey(row, signed)]: true }));
        },
      });
      return;
    }
    let objectUrl: string | undefined;

    try {
      const response = await fetch(path,
        {
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(15000)
        }
      );

      if (!response.ok) {
        if (response.status === 404) {
          setMissingStoredDocuments(previous => ({ ...previous, [storedDocumentKey(row, signed)]: true }));
          throw new Error("This receipt file is missing from document storage. Contact Logistics with the delivery receipt reference.");
        }
        if (response.status === 503) throw new Error("Receipt storage is temporarily unavailable. Please try again later.");
        throw new Error("Receipt could not be retrieved: HTTP " + response.status);
      }

      const blob = await response.blob();

      const allowedTypes = signed
        ? ["application/pdf", "image/jpeg", "image/png"]
        : ["application/pdf"];

      if (!allowedTypes.includes(blob.type) || !blob.size) {
        throw new Error("Invalid receipt document format.");
      }

      const bytes = new Uint8Array(
        await blob.slice(0, 8).arrayBuffer()
      );

      const valid =
        blob.type === "application/pdf"
          ? String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-"
          : blob.type === "image/jpeg"
            ? bytes[0] === 255 &&
              bytes[1] === 216 &&
              bytes[2] === 255
            : [137,80,78,71,13,10,26,10].every(
                (value, index) => bytes[index] === value
              );

      if (!valid) {
        throw new Error("Receipt content does not match its format.");
      }

      objectUrl = URL.createObjectURL(blob);

      const extension = blob.type === "application/pdf" ? ".pdf" : blob.type === "image/jpeg" ? ".jpg" : ".png";
      const filename = (signed ? row.signedDRFileName || "Signed-" + row.deliveryReceiptNumber + extension
        : row.deliveryReceiptNumber + extension).replace(/[^a-zA-Z0-9._-]/g, "_");
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      const url = objectUrl;
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }

      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to open receipt."
      );
    }
  }

  const stageSignedDR = async (id: string, file: File, drNumber: string) => {
    if (realMode) {
      if (signedDRSubmitInProgress.current) return;

      const row = rows.find(r => r.id === id);

      if (
        !row?.shipmentId ||
        !row.receiptDocumentId ||
        !(["IN TRANSIT", "DELIVERED"].includes(row.status)) ||
        !row.clientHandoffSent ||
        row.signedReceiptDocumentId
      ) {
        toast.error("This delivery is not eligible for signed receipt submission.");
        return;
      }

      if (uploadedDRIds.current[id] || uncertainDRUploads.current[id]) {
        toast.error("An upload already exists or requires verification.");
        return;
      }

      if (
        !["application/pdf", "image/jpeg", "image/png"].includes(file.type) ||
        file.size === 0 ||
        file.size > 10 * 1024 * 1024
      ) {
        toast.error("Select a PDF, JPEG or PNG file up to 10 MB.");
        return;
      }

      signedDRSubmitInProgress.current = true;
      setUploadingSignedDRId(id);

      try {
        const bytes = new Uint8Array(
          await file.slice(0, 8).arrayBuffer()
        );

        const valid =
          file.type === "application/pdf"
            ? String.fromCharCode(...bytes.slice(0, 5)) === "%PDF-"
            : file.type === "image/jpeg"
              ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
              : [137,80,78,71,13,10,26,10].every(
                  (value, index) => bytes[index] === value
                );

        if (!valid) {
          throw new Error("The file content does not match its format.");
        }

        const dataUrl = await readFileAsDataUrl(file);

        setLivePendingDR(previous => ({
          ...previous,
          [id]: { file, dataUrl }
        }));

        toast.success("Signed receipt ready for submission.");

      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Could not prepare file."
        );
      } finally {
        signedDRSubmitInProgress.current = false;
        setUploadingSignedDRId(null);
      }

      return;
    }
    if (signedDRSubmitInProgress.current) return;
    signedDRSubmitInProgress.current = true;
    setUploadingSignedDRId(id);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await savePendingSignedDeliveryReceipt(id, file.name, dataUrl, "Client");
      toast.success("Signed Delivery Receipt uploaded", { description: `${drNumber} · pending submission` });
    } catch (error) {
      toast.error("Could not upload the pending Signed Delivery Receipt", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      signedDRSubmitInProgress.current = false;
      setUploadingSignedDRId(null);
    }
  };
  const confirmSignedDRSubmission = async () => {
    if (realMode) {
      if (!submitInquiry || signedDRSubmitInProgress.current) return;

      const id = submitInquiry.id;
      const row = rows.find(r => r.id === id);
      const pending = livePendingDR[id];

      if (
        !row?.shipmentId ||
        !row.receiptDocumentId ||
        !(["IN TRANSIT", "DELIVERED"].includes(row.status)) ||
        !row.clientHandoffSent ||
        row.signedReceiptDocumentId ||
        !pending
      ) {
        toast.error("This receipt is no longer eligible for submission.");
        return;
      }

      if (uncertainDRUploads.current[id]) {
        toast.error("Previous upload outcome requires verification.");
        return;
      }

      signedDRSubmitInProgress.current = true;
      setUploadingSignedDRId(id);

      let documentId = uploadedDRIds.current[id];
      let uploading = !documentId;

      try {
        const deliveryId = encodeURIComponent(row.shipmentId);

        if (!documentId) {
          const form = new FormData();
          form.append("file", pending.file, pending.file.name);

          const response = await fetch(
            "/api/phase2/documents/deliveries/" + deliveryId,
            {
              method: "POST",
              credentials: "same-origin",
              cache: "no-store",
              redirect: "error",
              body: form,
              signal: AbortSignal.timeout(60000)
            }
          );

          const result = await response.json();

          if (!response.ok || result.success !== true) {
            if (
              response.status >= 500 ||
              result.code === "WRITE_OUTCOME_UNKNOWN"
            ) {
              uncertainDRUploads.current[id] = true;
            }

            throw new Error(
              result.message || "Upload failed: HTTP " + response.status
            );
          }

          documentId = String(result.data?.id ?? "");

          if (!/^[1-9][0-9]*$/.test(documentId)) {
            uncertainDRUploads.current[id] = true;
            throw new Error("Uploaded document identity is uncertain.");
          }

          uploadedDRIds.current[id] = documentId;
        }

        uploading = false;

        const response = await fetch(
          "/api/phase2/client/deliveries/" +
            deliveryId + "/signed-receipt",
          {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
            redirect: "error",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ documentId }),
            signal: AbortSignal.timeout(15000)
          }
        );

        const result = await response.json();

        if (
          !response.ok ||
          result.success !== true ||
          String(result.data?.documentId) !== documentId ||
          !result.data?.receivedAt
        ) {
          throw new Error(
            result.message || "Submission could not be confirmed."
          );
        }

        setSubmitSignedDRId(null);
        toast.success("Signed Delivery Receipt submitted.");
        window.location.reload();

      } catch (error) {
        if (
          uploading &&
          (
            error instanceof TypeError ||
            error instanceof SyntaxError ||
            error instanceof DOMException
          )
        ) {
          uncertainDRUploads.current[id] = true;
        }

        toast.error(
          error instanceof Error ? error.message : "Submission failed.",
          {
            description: documentId
              ? "Retry using the existing uploaded document."
              : uncertainDRUploads.current[id]
                ? "Verify the previous upload before trying again."
                : "Please try again."
          }
        );

      } finally {
        signedDRSubmitInProgress.current = false;
        setUploadingSignedDRId(null);
      }

      return;
    }
    if (!submitInquiry || signedDRSubmitInProgress.current) return;
    signedDRSubmitInProgress.current = true;
    setUploadingSignedDRId(submitInquiry.id);
    try {
      await submitPendingSignedDeliveryReceipt(submitInquiry.id);
      toast.success("Signed Delivery Receipt submitted", { description: "The official receipt has been saved and delivery completed." });
      setSubmitSignedDRId(null);
    } catch (error) {
      toast.error("Could not submit the Signed Delivery Receipt", {
        description: error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      signedDRSubmitInProgress.current = false;
      setUploadingSignedDRId(null);
    }
  };
  const cancelSignedDRSubmission = () => {
    if (realMode) {
      if (signedDRSubmitInProgress.current) return;
      setSubmitSignedDRId(null);
      return;
    }
    if (signedDRSubmitInProgress.current) return;
    const inquiryId = submitInquiry?.id;
    setSubmitSignedDRId(null);
    if (!inquiryId) return;
    signedDRSubmitInProgress.current = true;
    setUploadingSignedDRId(inquiryId);
    void discardPendingSignedDeliveryReceipt(inquiryId)
      .catch((error) => {
        toast.error("Could not discard the pending Signed Delivery Receipt", {
          description: error instanceof Error ? error.message : "Please try again.",
        });
      })
      .finally(() => {
        signedDRSubmitInProgress.current = false;
        setUploadingSignedDRId(null);
      });
  };

  const methodIcon = (method?: DeliveryMethod) => method === "Company Vehicle" ? Building2 : method === "Client Pick-up" ? UserIcon : Truck;
  const methodColor = (method?: DeliveryMethod) => method === "Company Vehicle" ? "#1A2B4A" : method === "Lalamove" ? "#7C3AED" : method === "Client Pick-up" ? "#0D9488" : "#2563EB";

  let visible = filter === "All" ? rows : rows.filter((row) => (!realMode || row.sourceStatus !== "Unavailable") && row.status === filter);
  visible = visible.filter((r) => {
    if (dateFrom && (r.dateISO ?? "") < dateFrom) return false;
    if (dateTo && (r.dateISO ?? "") > dateTo) return false;
    return true;
  });
  visible = [...visible].sort((left, right) => {
    if (sortBy === "date-desc") return (right.dateISO ?? "").localeCompare(left.dateISO ?? "");
    if (sortBy === "date-asc") return (left.dateISO ?? "").localeCompare(right.dateISO ?? "");
    return left.status.localeCompare(right.status);
  });

  return (
    <div className="px-8 py-8 flex flex-col gap-6">
      <style>{`
        .client-logistics-date-empty {
          color: #94A3B8 !important;
        }
        .client-logistics-date::-webkit-calendar-picker-indicator {
          position: absolute !important;
          left: 0.75rem !important;
          right: auto !important;
          width: 1rem;
          height: 1rem;
          margin: 0;
          padding: 0;
          opacity: 0.55;
          filter: invert(22%) sepia(14%) saturate(1034%) hue-rotate(177deg) brightness(94%) contrast(88%);
          cursor: pointer;
          transition: opacity 150ms ease;
        }
        .client-logistics-date:hover::-webkit-calendar-picker-indicator {
          opacity: 0.8;
        }
      `}</style>
      <div>
        <h1 className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>Delivery &amp; Tracking</h1>
        <p className="font-dm mt-2" style={{ fontSize: 13, color: "#64748B" }}>Delivery method, live tracking, order status, and receipts for each of your orders.</p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          {filters.map((f) => {
            const active = filter === f;
            return (
              <button key={f} onClick={() => setFilter(f)} className="font-dm inline-flex min-h-10 items-center justify-center whitespace-nowrap rounded-lg border px-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2B4A] focus-visible:ring-offset-2" style={{ fontSize: 12, fontWeight: 700, backgroundColor: active ? "#C8102E" : "#FFFFFF", color: active ? "#FFFFFF" : "#1A2B4A", borderColor: active ? "#C8102E" : "#CBD5E1" }}>
                {filterLabels[f]}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-end gap-3 lg:ml-auto">
          <div className="w-[145px] max-w-full">
            <label htmlFor="logistics-date-from" className="font-dm block text-[10px] font-bold uppercase tracking-wide text-slate-500">Start Date</label>
            <input id="logistics-date-from" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className={`client-logistics-date font-dm relative mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white py-2 pl-10 pr-3 outline-none transition-colors hover:border-slate-300 focus:border-slate-400 focus-visible:ring-2 focus-visible:ring-[#1A2B4A] ${dateFrom ? "" : "client-logistics-date-empty"}`} style={{ fontSize: 12, color: "#0F172A" }} />
          </div>
          <div className="w-[145px] max-w-full">
            <label htmlFor="logistics-date-to" className="font-dm block text-[10px] font-bold uppercase tracking-wide text-slate-500">End Date</label>
            <input id="logistics-date-to" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className={`client-logistics-date font-dm relative mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white py-2 pl-10 pr-3 outline-none transition-colors hover:border-slate-300 focus:border-slate-400 focus-visible:ring-2 focus-visible:ring-[#1A2B4A] ${dateTo ? "" : "client-logistics-date-empty"}`} style={{ fontSize: 12, color: "#0F172A" }} />
          </div>
          <div className="w-[145px] max-w-full">
            <label htmlFor="logistics-sort" className="font-dm block text-[10px] font-bold uppercase tracking-wide text-slate-500">Sort Order</label>
            <select id="logistics-sort" aria-label="Sort deliveries" value={sortBy} onChange={(e) => setSortBy(e.target.value as any)} className="font-dm mt-1 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 outline-none transition-colors hover:border-slate-300 focus:border-slate-400 focus-visible:ring-2 focus-visible:ring-[#1A2B4A]" style={{ fontSize: 12, color: "#0F172A" }}>
              <option value="date-desc">Newest first</option>
              <option value="date-asc">Oldest first</option>
              <option value="status">By status</option>
            </select>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3">
        {visible.map((r) => {
          const isExpanded = expandedId === r.id;
          const Icon = methodIcon(r.method);
          const tracking = trackingAvailability(r.method, r.trackingLink);
          const receiptIsAvailable = Boolean(r.deliveryReceiptNumber && (r.clientHandoffSent || r.status === "DELIVERED"));
          const hasSignedDR = Boolean(r.signedDRFileName && r.signedDRNumber === r.deliveryReceiptNumber && r.signedDRReceivedAt);
          const receiptFileMissing = Boolean(realMode && r.receiptDocumentId && missingStoredDocuments[storedDocumentKey(r, false)]);
          const signedFileMissing = Boolean(realMode && r.signedReceiptDocumentId && missingStoredDocuments[storedDocumentKey(r, true)]);
          return (
            <div key={r.id} className="overflow-hidden rounded-xl border border-slate-200/70 bg-white transition-[border-color,box-shadow] duration-200 hover:border-slate-300 hover:shadow-sm" style={{ borderColor: isExpanded ? "#CBD5E1" : undefined, boxShadow: isExpanded ? "0 2px 8px rgba(15,23,42,0.06)" : "0 1px 2px rgba(15,23,42,0.04)" }}>
              {/* Row Header */}
              <button
                onClick={() => setExpandedId(isExpanded ? null : r.id)}
                aria-expanded={isExpanded}
                aria-controls={`client-delivery-details-${r.id}`}
                className="group flex w-full items-center gap-3 px-4 py-4 text-left transition-colors hover:bg-slate-50/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#1A2B4A] sm:gap-4 sm:px-5"
              >
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-slate-100">
                  <Icon size={18} style={{ color: methodColor(r.method) }} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="font-mono-jb" style={{ fontSize: 13, fontWeight: 800, color: "#1A2B4A" }}>{r.joNumber ?? r.po}</div>
                    <div className="mt-0.5 line-clamp-1 font-dm" style={{ fontSize: 12, color: "#64748B" }}>{r.item} · Qty {r.qty}</div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                    <span className="inline-flex w-fit max-w-full items-center gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-dm text-xs font-semibold text-slate-700">
                      <Icon size={14} className="shrink-0" style={{ color: r.method ? methodColor(r.method) : "#94A3B8" }} />
                      <span className="truncate">{r.method ?? "Method not specified"}</span>
                    </span>
                    <span className="inline-flex items-center gap-2 whitespace-nowrap rounded-full px-3 py-1.5 font-dm" style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.45, backgroundColor: r.statusBg, color: r.statusFg }}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: r.statusFg }} />
                      {r.sourceStatus ?? r.status}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 transition-colors group-hover:bg-white">
                      {isExpanded ? <ChevronUp size={16} style={{ color: "#64748B" }} /> : <ChevronDown size={16} style={{ color: "#64748B" }} />}
                    </span>
                  </div>
                </div>
              </button>

              {/* Expanded Detail */}
              {isExpanded && (
                <div id={`client-delivery-details-${r.id}`} className="border-t border-slate-200/80 bg-slate-50/70 px-4 py-5 sm:px-5">
                  <section className="border-b border-slate-200/80 pb-3">
                      <div className="flex items-start gap-4">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ backgroundColor: r.statusBg, color: r.statusFg }}>
                          {r.status === "DELIVERED" ? <CheckCircle2 size={19} /> : r.status === "IN TRANSIT" ? <Truck size={19} /> : <MapPin size={19} />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-dm text-[10px] font-bold uppercase tracking-[0.12em] text-slate-500">Delivery status</div>
                          <h2 className="mt-1 font-syne text-base font-extrabold tracking-tight text-slate-900">{r.status}</h2>
                          <p className="mt-1 font-dm text-xs leading-5 text-slate-600">
                            {r.status === "DELIVERED"
                              ? hasSignedDR
                                ? "Your order has been delivered and the signed receipt is on file."
                                : "Your order has been delivered. Awaiting the signed receipt."
                              : r.status === "IN TRANSIT"
                                ? "Your delivery is in transit. Any shared tracking details are shown below."
                                : "Delivery has not started yet. Tracking will appear here once shared."}
                          </p>
                        </div>
                      </div>

                      <div className="mt-4 grid gap-x-5 sm:grid-cols-2 lg:grid-cols-3">
                        {[
                          { label: "Job Order", value: r.joNumber ?? "—" },
                          { label: "Order Reference", value: r.po },
                          { label: "Delivery Method", value: r.method ?? "Method not specified" },
                          { label: "Item", value: r.item },
                          { label: "Quantity", value: `${r.qty} pcs` },
                          ...(r.status === "DELIVERED" && r.deliveryDate
                            ? [{ label: "Delivery Date", value: realMode ? formatWorkflowDate(r.deliveryDate) : formatWorkflowTimestamp(r.deliveryDate) }]
                            : []),
                        ].map((detail) => (
                          <div key={detail.label} className="min-w-0 border-b border-slate-200/70 py-2.5">
                            <div className="font-dm text-[10px] font-semibold uppercase tracking-wide text-slate-500">{detail.label}</div>
                            <div className="mt-1 break-words font-dm text-xs font-semibold text-slate-900">{detail.value}</div>
                          </div>
                        ))}
                      </div>
                    {(tracking.applicable || (r.status !== "PENDING DELIVERY" && r.trackingNumber)) && (
                      <div className="border-t border-slate-100 pt-3">
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div className="flex items-start gap-3">
                            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#1A2B4A]">
                              <Truck size={15} />
                            </div>
                            <div>
                              <div className="font-dm text-xs font-bold uppercase tracking-wide text-slate-500">Tracking</div>
                              {r.trackingNumber && <div className="mt-0.5 font-mono-jb text-xs font-bold text-slate-900">{r.trackingNumber}</div>}
                              {tracking.applicable && <div className={`mt-0.5 font-dm text-xs ${tracking.link.state === "available" || tracking.link.state === "missing" ? "text-slate-600" : "text-amber-800"}`}>{tracking.message}</div>}
                              {!tracking.applicable && !r.trackingNumber && <div className="mt-0.5 font-dm text-xs text-slate-600">Tracking link details</div>}
                            </div>
                          </div>
                          {tracking.showButton && <button type="button" onClick={event => { trackingReturnFocus.current = event.currentTarget; setTrackingRow(r); }} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-[11px] font-extrabold tracking-wide text-white transition-colors hover:bg-[#263d62] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1A2B4A] focus-visible:ring-offset-2">
                            <ExternalLink size={13} /> VIEW TRACKING LINK
                          </button>}
                        </div>
                      </div>
                    )}
                  </section>

                  {receiptIsAvailable && (
                    <section className="mt-3 flex flex-col gap-3 border-b border-slate-200/80 pb-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="flex items-start gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#1A2B4A]"><FileCheck size={16} /></div>
                        <div>
                          <div className="font-syne text-sm font-extrabold text-slate-900">Delivery Receipt</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2">
                            <span className="font-mono-jb text-xs font-bold text-slate-700">{r.deliveryReceiptNumber}</span>
                            <span className={`rounded-full px-2 py-0.5 font-dm text-[10px] font-extrabold uppercase tracking-wide ${receiptFileMissing ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700"}`}>{receiptFileMissing ? "File unavailable" : "Available"}</span>
                          </div>
                        </div>
                      </div>
                      <button type="button" disabled={(realMode && !r.receiptDocumentId) || receiptFileMissing}
                        onClick={() => {
                          if (realMode) {
                            void openStoredReceipt(r);
                          } else {
                            setViewReceiptId(r.id);
                          }
                        }} className="inline-flex min-h-9 items-center justify-center gap-2 rounded-md border border-slate-300 px-3 py-2 font-dm text-[11px] font-extrabold tracking-wide text-[#1A2B4A] transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
                        <FileCheck size={13} /> {receiptFileMissing ? "RECEIPT FILE UNAVAILABLE" : "VIEW DELIVERY RECEIPT"}
                      </button>
                    </section>
                  )}

                  {(realMode || r.clientHandoffSent || hasSignedDR) && <section className="mt-3 border-b border-slate-200/80 pb-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#1A2B4A]"><FileCheck size={16} /></div>
                        <div>
                          <div className="font-syne text-sm font-extrabold text-slate-900">Signed Delivery Receipt</div>
                          {hasSignedDR && <div className="mt-1 font-dm text-xs text-slate-600">Delivery confirmed {realMode ? formatWorkflowDate(r.deliveryDate) : formatWorkflowTimestamp(r.deliveryDate)}</div>}
                        </div>
                      </div>
                      {hasSignedDR && <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-dm text-[10px] font-extrabold uppercase tracking-wide ${signedFileMissing ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}><CheckCircle2 size={13} /> {signedFileMissing ? "File unavailable" : "Received"}</span>}
                    </div>
                    {hasSignedDR ? (
                      <>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-3 sm:p-4">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-50 text-[#1A2B4A]">
                              {/\.pdf$/i.test(r.signedDRFileName ?? "") ? <FileText size={19} /> : /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(r.signedDRFileName ?? "") ? <ImageIcon size={19} /> : <FileIcon size={19} />}
                            </div>
                            <div className="min-w-0"><div className="font-dm text-[10px] font-bold uppercase tracking-wide text-slate-500">Attachment</div><div className="mt-0.5 break-all font-dm text-xs font-semibold text-slate-800">{r.signedDRFileName}</div></div>
                          </div>
                          {(realMode ? r.signedReceiptDocumentId && !signedFileMissing : r.signedDRDataUrl) && <div className="flex flex-wrap gap-2 sm:shrink-0">
                            {realMode ? <button type="button" onClick={() => void openStoredReceipt(r, true)}
                              className="rounded-md border border-emerald-200 bg-white px-3 py-2 font-dm text-[11px] font-bold text-emerald-800 transition-colors hover:bg-emerald-50">VIEW</button>
                              : <DocumentPreviewButton
                                file={{ source: r.signedDRDataUrl!, filename: r.signedDRFileName, title: "Signed Delivery Receipt", printable: true }}
                                className="rounded-md border border-emerald-200 bg-white px-3 py-2 font-dm text-[11px] font-bold text-emerald-800 transition-colors hover:bg-emerald-50">VIEW</DocumentPreviewButton>}
                            <a
                              href={realMode ? undefined : r.signedDRDataUrl}
                              role={realMode ? "button" : undefined}
                              tabIndex={realMode ? 0 : undefined}
                              onClick={realMode ? event => { event.preventDefault(); void openStoredReceipt(r, true, true); } : undefined}
                              onKeyDown={realMode ? event => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); void openStoredReceipt(r, true, true); } } : undefined}
                              download={r.signedDRFileName} className="rounded-md border border-emerald-200 bg-white px-3 py-2 font-dm text-[11px] font-bold text-emerald-800 transition-colors hover:bg-emerald-50">DOWNLOAD</a>
                          </div>}
                        </div>
                        {signedFileMissing && <p role="status" className="mt-2 font-dm text-xs text-red-700">The signed receipt file is missing from storage. Contact Logistics with the delivery receipt reference.</p>}
                      </>
                    ) : realMode && (
                      !r.receiptDocumentId || !["IN TRANSIT", "DELIVERED"].includes(r.status)
                    ) ? (
                      <div role="status" className="mt-3 font-dm text-xs text-slate-500">
                        {!r.receiptDocumentId
                          ? "Awaiting the official Delivery Receipt from Logistics."
                          : "Signed receipt submission becomes available after dispatch."}
                      </div>
                    ) : r.clientHandoffSent ? (
                      <>
                        {r.pendingSignedDRFileName && (
                          <div className="mt-4 rounded-xl bg-amber-50 p-4">
                            <div className="font-dm text-xs font-extrabold uppercase tracking-wide text-amber-900">Signed DR uploaded — pending submission</div>
                            <div className="mt-2 font-dm break-all text-xs text-slate-700">{r.pendingSignedDRFileName}</div>
                            {r.pendingSignedDRDataUrl && (
                              <DocumentPreviewButton
                                file={{ source: r.pendingSignedDRDataUrl, filename: r.pendingSignedDRFileName, title: "Pending Signed Delivery Receipt", printable: true }}
                                className="mt-3 inline-flex items-center gap-2 rounded-lg border border-amber-200 bg-white px-3 py-2.5 font-dm text-xs font-bold text-amber-900 hover:bg-amber-100"
                              >VIEW PENDING SIGNED DR</DocumentPreviewButton>
                            )}
                            <button
                              type="button"
                              onClick={() => setSubmitSignedDRId(r.id)}
                              disabled={uploadingSignedDRId === r.id || !r.pendingSignedDRDataUrl}
                              className="mt-3 block min-h-11 rounded-lg bg-[#1A2B4A] px-4 py-2.5 font-dm text-xs font-extrabold tracking-wide text-white hover:bg-[#263d62] disabled:cursor-wait disabled:opacity-60"
                            >
                              SUBMIT SIGNED DR
                            </button>
                          </div>
                        )}
                        <label className={`mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg px-4 py-3 font-dm text-xs font-extrabold tracking-wide text-white ${uploadingSignedDRId === r.id ? "cursor-wait bg-slate-500" : "cursor-pointer bg-[#1A2B4A] hover:bg-[#263d62]"}`}>
                          <Upload size={15} /> {uploadingSignedDRId === r.id ? "UPLOADING SIGNED DELIVERY RECEIPT..." : r.pendingSignedDRFileName ? "UPLOAD A DIFFERENT SIGNED DR" : "UPLOAD SIGNED DELIVERY RECEIPT"}
                          <input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png"
                            className="hidden"
                            disabled={uploadingSignedDRId === r.id}
                            onChange={(event) => {
                              const file = event.currentTarget.files?.[0];
                              event.currentTarget.value = "";
                              if (!file || uploadingSignedDRId === r.id) return;
                              void stageSignedDR(r.id, file, r.deliveryReceiptNumber ?? "—");
                            }}
                          />
                        </label>
                      </>
                    ) : (
                      <p className="mt-2 font-dm text-sm text-slate-600">Upload and submit the signed Delivery Receipt to confirm delivery.</p>
                    )}
                  </section>}

                  <section className="mt-4 rounded-xl border border-slate-200/80 bg-white p-4 sm:p-5">
                    <h3 className="font-syne text-sm font-extrabold text-slate-900">Payment Cycle</h3>
                    {(!hasSignedDR || (realMode && !r.paymentCycleStartedAt)) ? (
                      <div className="mt-3 flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-3">
                        <Info size={16} className="mt-0.5 shrink-0 text-amber-700" />
                        <div>
                          <div className="font-dm text-xs font-bold text-amber-900">"Payment cycle not active"</div>
                          <div className="mt-0.5 font-dm text-xs leading-5 text-amber-800">{hasSignedDR && realMode
      ? "Awaiting confirmed fulfillment and invoice activation"
      : "Awaiting signed delivery receipt"}</div>
                        </div>
                      </div>
                    ) : (
                      (() => {
                        const daysRemaining = r.paymentDueDate ? paymentDaysRemaining(r.paymentDueDate, now) : undefined;
                        const isOverdue = !r.paymentIsFullyPaid
                          && r.paymentState.remainingInvoiceBalance > 0
                          && daysRemaining !== undefined
                          && daysRemaining < 0;
                        const status = r.paymentIsFullyPaid
                          ? "FULLY PAID"
                          : isOverdue
                            ? "PAYMENT OVERDUE"
                            : r.paymentCycleStartedAt
                              ? "PAYMENT CYCLE ACTIVE"
                              : "PAYMENT CYCLE STARTING";
                        const statusClass = r.paymentIsFullyPaid
                          ? "bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200"
                          : isOverdue
                            ? "bg-red-50 text-red-700 ring-1 ring-inset ring-red-200"
                            : r.paymentCycleStartedAt
                              ? "bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200"
                              : "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200";
                        const remainingTime = daysRemaining === undefined
                          ? "Due date unavailable"
                          : daysRemaining < 0
                            ? `${Math.abs(daysRemaining)} ${Math.abs(daysRemaining) === 1 ? "day" : "days"} overdue`
                            : daysRemaining === 0
                              ? "Due today"
                              : `${daysRemaining} ${daysRemaining === 1 ? "day" : "days"} remaining`;
                        return (
                          <>
                            <div className="mt-3">
                              <span className={`rounded-full px-3 py-1.5 font-dm text-xs font-extrabold ${statusClass}`}>{status}</span>
                            </div>
                            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                              <InfoPair label="Payment Terms" value={r.paymentTerms} />
                              <InfoPair label="Payment Cycle Started" value={formatWorkflowTimestamp(r.paymentCycleStartedAt)} />
                              <InfoPair label="Payment Due" value={r.paymentDueDate ? formatWorkflowDate(r.paymentDueDate) : "—"} />
                              <InfoPair label="Remaining" value={r.paymentIsFullyPaid
                                ? "Fully paid"
                                : `${remainingTime}${isOverdue ? ` · ₱${r.paymentState.remainingInvoiceBalance.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} overdue` : ""}`} />
                            </div>
                            {r.hasPendingPayment && !r.paymentIsFullyPaid && (
                              <p className="mt-3 font-dm text-xs font-semibold text-blue-700">A submitted payment is awaiting Accountant verification.</p>
                            )}
                          </>
                        );
                      })()
                    )}
                  </section>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {visible.length === 0 && <div className="rounded-xl border border-slate-200 bg-white p-6 font-dm text-sm text-slate-600">No orders match this delivery filter.</div>}
      {receiptRow && <ClientDeliveryReceiptModal row={receiptRow} onClose={() => setViewReceiptId(null)} />}
      {trackingRow && <TrackingLinkModal row={trackingRow} returnFocus={trackingReturnFocus} onClose={() => setTrackingRow(null)} />}
      {documentPreview && (
        <ClientReceiptViewer
          document={documentPreview}
          onClose={() => setDocumentPreview(null)}
        />
      )}

      <AlertDialog open={Boolean(submitSignedDRId)} onOpenChange={(open) => {
        if (signedDRSubmitInProgress.current) return;
        if (open) setSubmitSignedDRId(submitSignedDRId);
        else cancelSignedDRSubmission();
      }}>
        <AlertDialogContent onEscapeKeyDown={(event) => {
          if (signedDRSubmitInProgress.current) event.preventDefault();
        }}>
          <AlertDialogHeader>
            <AlertDialogTitle className="font-syne text-[#1A2B4A]">SUBMIT SIGNED DELIVERY RECEIPT?</AlertDialogTitle>
            <AlertDialogDescription className="font-dm text-slate-600">
              Confirming will make this file the official Signed Delivery Receipt and complete delivery for this order.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {submitInquiry?.pendingSignedDeliveryReceiptFileName && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="font-dm text-sm text-slate-700"><span className="font-bold">JO:</span> {submitInquiry.joNumber ?? submitInquiry.code}</div>
              <div className="font-dm text-sm text-slate-700"><span className="font-bold">DR:</span> {submitInquiry.deliveryReceiptNumber}</div>
              <div className="font-dm break-all text-xs text-slate-600">{submitInquiry.pendingSignedDeliveryReceiptFileName}</div>
              {submitInquiry.pendingSignedDeliveryReceiptDataUrl && <DocumentPreviewButton
                file={{ source: submitInquiry.pendingSignedDeliveryReceiptDataUrl, filename: submitInquiry.pendingSignedDeliveryReceiptFileName, title: "Pending Signed Delivery Receipt" }}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-bold">Preview signed receipt</DocumentPreviewButton>}
            </div>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={Boolean(uploadingSignedDRId)} className="font-dm">CANCEL</AlertDialogCancel>
            <AlertDialogAction
              disabled={Boolean(uploadingSignedDRId) || !submitInquiry?.pendingSignedDeliveryReceiptFileName || !submitInquiry.pendingSignedDeliveryReceiptDataUrl}
              className="font-dm bg-[#1A2B4A] text-white hover:bg-[#263d62]"
              onClick={(event) => {
                event.preventDefault();
                void confirmSignedDRSubmission();
              }}
            >
              {uploadingSignedDRId ? "SUBMITTING..." : "CONFIRM / SUBMIT SIGNED DR"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function InfoPair({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="font-dm" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{label}</div>
      <div className="font-dm mt-0.5" style={{ fontSize: 13, color: "#0F172A", fontWeight: 500 }}>{value}</div>
    </div>
  );
}

/* DERIVED: build an invoice row for the client portal from a store inquiry. Reads confirmedPayments off the inquiry. */
function inquiryToClientInvoice(inq: Inquiry) {
  const state = paymentState(inq);
  const isPaid = inq.stage === "paid" || state.state === "FULLY_PAID";
  return {
    id: inq.id,
    inv: inq.invoiceNo ?? ("source" in inq ? "Unavailable" : `SI-${inq.code.replace("PO-", "")}`),
    po: poNumberForDisplay(inq) ?? inq.code,
    item: inq.products[0]?.filterName || inq.products[0]?.type || "—",
    amount: state.invoiceTotal,
    payment: inq.paymentTerms,
    due: inq.paymentCycleStartedAt ? inq.invoiceDueDate ?? "—" : "—",
    status: (isPaid ? "paid" : "pending") as "paid" | "pending",
    paidDate: inq.paidAt ?? "",
    payments: paymentRecords(inq),
    paymentState: state,
    paymentSection: clientPaymentSection(state, "source" in inq ? (inq as ClientView).sourceInvoice ?? {} : undefined),
    paymentCycleActive: "source" in inq ? Boolean(inq.paymentCycleStartedAt) : hasValidSignedDeliveryReceipt(inq)
      && inq.paymentCycleStartedAt === inq.signedDeliveryReceiptReceivedAt,
    submissionAllowance: paymentSubmissionAllowance(inq),
    downpaymentPercent: inq.quotationDoc?.downpaymentPercent ?? inq.downpaymentPercent ?? 0,
  };
}

type ClientInvoiceStatus = "Awaiting Verification" | "Partial" | "Awaiting Signed DR" | "Payment Required" | "Fully Paid";
type ClientInvoiceStatusFilter = "All" | Exclude<ClientInvoiceStatus, "Fully Paid">;

const clientInvoiceStatusFilters: Exclude<ClientInvoiceStatusFilter, "All">[] = [
  "Awaiting Verification",
  "Partial",
  "Awaiting Signed DR",
  "Payment Required",
];

const clientInvoiceStatusStyles: Record<ClientInvoiceStatus, { bg: string; fg: string }> = {
  "Awaiting Verification": { bg: "#DBEAFE", fg: "#1D4ED8" },
  Partial: { bg: "#DBEAFE", fg: "#1D4ED8" },
  "Awaiting Signed DR": { bg: "#E2E8F0", fg: "#475569" },
  "Payment Required": { bg: "#FEF3C7", fg: "#B45309" },
  "Fully Paid": { bg: "#DCFCE7", fg: "#15803D" },
};

function clientInvoiceStatus(row: ReturnType<typeof inquiryToClientInvoice>): ClientInvoiceStatus {
  const { paymentState: state, payments, paymentCycleActive } = row;
  if (row.paymentSection === "paid") return "Fully Paid";
  if (payments.some((payment) => payment.verificationStatus === "pending")) return "Awaiting Verification";
  if (state.currentPaymentType === "BALANCE_PAYMENT" && !paymentCycleActive) return "Awaiting Signed DR";
  if (state.totalVerifiedPayments > 0 && state.currentPaymentType !== null) return "Partial";
  return "Payment Required";
}

/* ---------- Accounting Tab ---------- */
function ClientAccountingTab({ clientName, focusInvoiceId, onFocusHandled }: { clientName: string; focusInvoiceId?: string | null; onFocusHandled?: () => void }) {
  const { realMode } = useClientData();
  const { byClient, real, demo } = useOrders("invoices");
  const { settings, paymentMethodsError, refreshPaymentMethods } = useSettings(realMode);
  const bank = settings.bankDetails;
  const { push: pushNotif } = useNotifications();
  const [receiptForm, setReceiptForm] = useState<Record<string, { amount: string; reference: string; note: string; file: string; receiptDataUrl?: string; sourceFile?: File; methodId?: string }>>({});
  const submittingPayments = useRef(new Set<string>());
  const [view, setView] = useState<"active" | "history">("active");
  const [paymentSection, setPaymentSection] = useState<"all" | "downpayment" | "cycle">("all");
  const [statusFilter, setStatusFilter] = useState<ClientInvoiceStatusFilter>("All");

  /* DERIVED: pull this client's invoiced inquiries (delivered / overdue / paid). PO/quotation/in-production aren't yet billable. */
  const myInvoiced = byClient(clientName).filter((i) => !i.archived && invoiceAvailable(i));
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const invoiceToView = myInvoiced.find((i) => i.id === invoiceId);
  const rows = Array.from(new Map(myInvoiced.map(inquiryToClientInvoice).map((row) => [
    row.inv && row.inv !== "Unavailable" ? row.inv.trim().toUpperCase() : row.id,
    row,
  ])).values());

  const activeRows = rows.filter(r => r.paymentSection !== "paid");
  const downpaymentRows = activeRows.filter(r => r.paymentSection === "downpayment");
  const cycleRows = activeRows.filter(r => r.paymentSection === "cycle");
  const historyRows = rows.filter(r => r.paymentSection === "paid");
  const sectionRows = paymentSection === "all" ? activeRows : paymentSection === "downpayment" ? downpaymentRows : cycleRows;
  const visibleRows = (view === "active" ? sectionRows : historyRows)
    .filter((row) => statusFilter === "All" || clientInvoiceStatus(row) === statusFilter);

  const [openId, setOpenId] = useState<string | null>(null);
  const handledFocusId = useRef<string | null>(null);

  useEffect(() => {
    if (!focusInvoiceId) { handledFocusId.current = null; return; }
    if (handledFocusId.current === focusInvoiceId) return;
    const targetInquiry = myInvoiced.find((inquiry) => inquiry.id === focusInvoiceId
      || ("source" in inquiry && ((inquiry as ClientView).orderId === focusInvoiceId
        || (inquiry as ClientView).sourceInvoice?.id === focusInvoiceId)));
    const target = activeRows.find((row) => row.id === targetInquiry?.id);
    if (!target) return;
    const section = target.paymentSection;
    if (section === "downpayment" || section === "cycle") setPaymentSection(section);
    setView("active");
    setStatusFilter("All");
    setOpenId(target.id);
    handledFocusId.current = focusInvoiceId;
    onFocusHandled?.();
  }, [activeRows, focusInvoiceId, myInvoiced, onFocusHandled]);

  const submitReceipt = async (rowId: string, invNo: string) => {
    if (submittingPayments.current.has(rowId)) return;
    const currentInquiry = byClient(clientName).find((inquiry) => inquiry.id === rowId);
    const allowance = currentInquiry ? paymentSubmissionAllowance(currentInquiry) : null;
    if (!allowance?.paymentType) {
      const pendingDownpayment = currentInquiry && paymentRecords(currentInquiry).some((payment) =>
        payment.paymentType === "DOWNPAYMENT" && payment.verificationStatus === "pending",
      );
      const waitingForSignedDR = currentInquiry
        && paymentState(currentInquiry).currentPaymentType === "BALANCE_PAYMENT"
        && (!hasValidSignedDeliveryReceipt(currentInquiry)
          || currentInquiry.paymentCycleStartedAt !== currentInquiry.signedDeliveryReceiptReceivedAt);
      toast.info(pendingDownpayment
        ? "Your downpayment is awaiting Accountant verification."
        : waitingForSignedDR
          ? "Balance payment is available after the signed Delivery Receipt is received."
          : "This invoice is fully paid or has no payment currently due.");
      return;
    }
    const f = receiptForm[rowId];
    if (!f?.file || (realMode ? !f.sourceFile : !f.receiptDataUrl)) { toast.error("Please attach a receipt file first"); return; }
    const enteredAmount = Number(f.amount);
    const amountCents = toMoneyCents(enteredAmount);
    if (!Number.isFinite(enteredAmount) || amountCents <= 0) { toast.error("Please enter the amount paid"); return; }
    if (allowance.paymentType === "DOWNPAYMENT") {
      const validationMessage = exactDownpaymentValidationMessage(currentInquiry!, enteredAmount);
      if (validationMessage) { toast.error(validationMessage); return; }
    }
    if (amountCents > toMoneyCents(allowance.maxAmount)) {
      toast.error("Payment exceeds the amount currently due", {
        description: `Maximum submission: ₱${allowance.maxAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
      });
      return;
    }
    const amt = fromMoneyCents(amountCents);
    submittingPayments.current.add(rowId);
    const selectedMethod = settings.paymentMethods.find((m) => m.id === f.methodId) ?? settings.paymentMethods[0];
    if (realMode && !selectedMethod) {
      submittingPayments.current.delete(rowId);
      toast.error("Payment methods are unavailable. Refresh or contact Accounting before submitting proof.");
      return;
    }
    try {
      if (realMode) {
        await real.submitPayment((currentInquiry as ClientView).orderId, (currentInquiry as ClientView).sourceInvoice!.id, { amount: f.amount, paymentMethodId: selectedMethod?.id, referenceNumber: f.reference, file: f.sourceFile! });
        toast.success("Payment proof submitted", { description: "Accounting will review the uploaded receipt." });
        setReceiptForm(previous => ({ ...previous, [rowId]: { amount: "", reference: "", note: "", file: "" } }));
        return;
      }
      const submitted = demo!.submitPayment(rowId, {
        invoiceNo: invNo,
        submittedAmount: amt,
        method: selectedMethod?.label ?? bank.bankName,
        referenceNumber: f.reference || f.note || "—",
        receiptFile: f.file,
        receiptDataUrl: f.receiptDataUrl,
        paymentDate: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        note: f.note || undefined,
      });
      if (!submitted) {
        const latestInquiry = byClient(clientName).find((inquiry) => inquiry.id === rowId);
        const message = latestInquiry && paymentState(latestInquiry).currentPaymentType === "DOWNPAYMENT"
          ? exactDownpaymentValidationMessage(latestInquiry, enteredAmount)
          : "This payment could not be submitted. Please review the amount and try again.";
        toast.error(message ?? "This payment could not be submitted. Please try again.");
        return;
      }
      pushNotif({
        dept: "payments",
        title: `Receipt uploaded by ${clientName}`,
        body: `${invNo} · ₱${amt.toLocaleString("en-PH")}${f.note ? ` · ${f.note}` : ""}`,
        link: "accounting",
        recipients: ["owner", "operations", "accounting"],
      });
      toast.success("Receipt sent to Enter-Fil", { description: "The secretary will verify and update your account." });
      setReceiptForm((prev) => ({ ...prev, [rowId]: { amount: "", reference: "", note: "", file: "", receiptDataUrl: "", methodId: settings.paymentMethods[0]?.id } }));
    } catch (cause) { toast.error(cause instanceof Error ? cause.message : "Payment proof submission failed.");
    } finally {
      submittingPayments.current.delete(rowId);
    }
  };

  const pill = (label: string, value: string, color = "#0F172A") => (
    <div className="bg-white rounded-xl border border-slate-200/70 p-4" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
      <div className="font-dm" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.5, textTransform: "uppercase" }}>{label}</div>
      <div className="font-syne mt-1" style={{ fontSize: 22, fontWeight: 800, color, lineHeight: 1.1 }}>{value}</div>
    </div>
  );

  return (
    <div className="px-4 py-6 sm:px-8 sm:py-8 flex flex-col gap-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          {view === "history" && (
              <button onClick={() => { setView("active"); setStatusFilter("All"); setOpenId(null); }} className="font-dm flex items-center gap-1 hover:underline mb-1" style={{ fontSize: 12, color: "#64748B", fontWeight: 600 }}>
              ← Back to active
            </button>
          )}
          <h1 className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>
            {view === "active" ? "My Invoices & Payments" : "Paid Transactions History"}
          </h1>
          <p className="font-dm mt-1" style={{ fontSize: 13, color: "#64748B" }}>
            {view === "active" ? "Pending and partial payments only · paid transactions are archived" : "Read-only history of fully cleared invoices"}
          </p>
        </div>
        {view === "active" && historyRows.length > 0 && (
          <button onClick={() => { setView("history"); setStatusFilter("All"); setOpenId(null); }} className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-200 bg-white font-dm hover:bg-slate-50" style={{ fontSize: 12, fontWeight: 600, color: "#0F172A" }}>
            View Paid Transactions ({historyRows.length}) →
          </button>
        )}
      </div>
      {realMode && paymentMethodsError && (
        <div role="alert" className="font-dm rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          Payment methods could not be refreshed. <button type="button" className="underline" onClick={() => void refreshPaymentMethods()}>Retry</button>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4">
        {pill("Total Invoices", String(rows.length))}
        {pill("Paid", String(historyRows.length), "#16A34A")}
        {pill("Pending", String(activeRows.length), "#D97706")}
        {pill("Amount Due", `₱${activeRows.reduce((sum, row) => sum + row.paymentState.remainingInvoiceBalance, 0).toLocaleString("en-PH")}`, "#C8102E")}
      </div>
      {view === "active" && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div role="tablist" aria-label="Unpaid invoices by payment stage" className="flex flex-wrap items-center gap-2">
            {([
              ["all", "All", activeRows.length],
              ["downpayment", "Downpayment", downpaymentRows.length],
              ["cycle", "Active Payment Cycle", cycleRows.length],
            ] as const).map(([section, label, count]) => {
              const selected = paymentSection === section;
              return <button
                key={section}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => { setPaymentSection(section); setStatusFilter("All"); setOpenId(null); }}
                className="min-h-9 rounded-full border px-3 py-1.5 text-left font-dm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                style={{ borderColor: selected ? "#C8102E" : "#E2E8F0", backgroundColor: selected ? "#C8102E" : "white", color: selected ? "white" : "#475569", fontSize: 12, fontWeight: selected ? 700 : 600 }}
              >
                {label} <span className="ml-1 rounded-full px-1.5 py-0.5 text-[11px]" style={{ backgroundColor: selected ? "rgba(255,255,255,.18)" : "#F1F5F9", color: selected ? "white" : "#64748B" }}>{count}</span>
              </button>;
            })}
          </div>
            <label htmlFor="client-invoice-status-filter" className="sr-only">Filter invoices by payment status</label>
            <select
              id="client-invoice-status-filter"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as ClientInvoiceStatusFilter)}
              aria-label="Filter invoices by payment status"
              className="font-dm min-h-10 min-w-[220px] self-start rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400"
              style={{ fontSize: 12, color: "#475569" }}
            >
              <option value="All">All Statuses</option>
              {clientInvoiceStatusFilters.map((status) => (
                <option key={status} value={status}>{status}</option>
              ))}
            </select>
          </div>
        </div>
      )}
      <div className="bg-white rounded-xl border border-slate-200/70 overflow-x-auto" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
        <table className="w-full min-w-[760px]">
          <thead style={{ backgroundColor: "#F4F6F9" }}>
            <tr>
              {(view === "active"
                ? ["Invoice No.", "PO", "Item", "Amount", "Payment Type", "Due Date", "Status"]
                : ["Invoice No.", "PO", "Item", "Amount", "Payment Method", "Date Paid", "Status"]
              ).map((h) => (
                <th key={h} className="font-dm text-left px-4 py-3" style={{ fontSize: 11, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 && (
              <tr><td colSpan={7} className="px-6 py-8 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>
                {view === "history"
                  ? "No paid transactions yet."
                  : statusFilter !== "All"
                    ? "No invoices match this status in this payment section."
                    : paymentSection === "downpayment"
                      ? "No invoices are awaiting or completing an initial payment."
                      : paymentSection === "cycle"
                        ? "No invoices have an outstanding active payment cycle."
                        : "No unpaid invoices are available."}
              </td></tr>
            )}
            {visibleRows.map((r) => {
              const isOpen = openId === r.id;
              const state = r.paymentState;
              const payments = r.payments;
              const pendingPayments = payments.filter((p) => p.verificationStatus === "pending");
              const pendingDownpayment = payments.some((payment) =>
                payment.paymentType === "DOWNPAYMENT" && payment.verificationStatus === "pending",
              );
              const isPayable = r.submissionAllowance.paymentType !== null;
              const statusLabel = clientInvoiceStatus(r);
              const status = clientInvoiceStatusStyles[statusLabel];
              const rf = receiptForm[r.id] ?? { amount: "", reference: "", note: "", file: "", receiptDataUrl: "", methodId: settings.paymentMethods[0]?.id };
              const selectedMethod = settings.paymentMethods.find((m) => m.id === rf.methodId) ?? settings.paymentMethods[0];
              const paymentTypeLabel: Record<PaymentType, string> = {
                DOWNPAYMENT: "DOWNPAYMENT",
                BALANCE_PAYMENT: "BALANCE PAYMENT",
                FULL_PAYMENT: "FULL PAYMENT",
              };
              const currentRequirement = state.currentPaymentType ? paymentTypeLabel[state.currentPaymentType] : "FULLY PAID";
              const submissionLabel = state.currentPaymentType === "DOWNPAYMENT"
                ? "SUBMIT DOWNPAYMENT RECEIPT"
                : state.currentPaymentType === "BALANCE_PAYMENT"
                ? "SUBMIT BALANCE PAYMENT"
                : "SUBMIT FULL PAYMENT";
              const totalConfirmed = state.totalVerifiedPayments;
              const remaining = state.remainingInvoiceBalance;
              const pendingSubmitted = pendingPayments.reduce((sum, payment) => sum + payment.submittedAmount, 0);
              const remainingToSubmit = Math.max(0, remaining - pendingSubmitted);
              const isPending = pendingPayments.length > 0;
              const s = status;
              return (
                <Fragment key={r.id}>
                  <tr className="border-t border-slate-200/70 hover:bg-slate-50" style={{ cursor: "pointer" }} onClick={() => setOpenId(isOpen ? null : r.id)}>
                    <td className="px-4 py-3 font-mono-jb" style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}>{r.inv}<button onClick={(e) => { e.stopPropagation(); setInvoiceId(r.id); }} className="block mt-1 font-dm" style={{ fontSize: 10, color: "#C8102E", fontWeight: 800 }}>VIEW INVOICE</button></td>
                    <td className="px-4 py-3 font-mono-jb" style={{ fontSize: 12, color: "#475569" }}>{r.po}</td>
                    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: "#0F172A" }}>{r.item}</td>
                    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>
                      ₱{r.amount.toLocaleString("en-PH")}
                      <div className="font-dm" style={{ fontSize: 11, fontWeight: 500, color: "#1D4ED8" }}>
                        ₱{totalConfirmed.toLocaleString("en-PH")} verified · ₱{pendingSubmitted.toLocaleString("en-PH")} pending · ₱{remainingToSubmit.toLocaleString("en-PH")} left
                      </div>
                    </td>
                    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: "#475569" }}>
                      <div className="font-semibold text-slate-800">{currentRequirement}</div>
                      <div className="mt-0.5 text-[11px]">{r.payment}</div>
                    </td>
                    <td className="px-4 py-3 font-dm" style={{ fontSize: 13, color: isPending ? "#D97706" : "#475569", fontWeight: isPending ? 600 : 400 }}>{view === "history" ? r.paidDate : r.due}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-dm px-2.5 py-1 rounded-full" style={{ fontSize: 11, fontWeight: 600, backgroundColor: status.bg, color: status.fg }}>{statusLabel}</span>
                        <button
                          type="button"
                          aria-label={`${isOpen ? "Collapse" : "Expand"} invoice ${r.inv}`}
                          aria-expanded={isOpen}
                          aria-controls={`client-invoice-details-${r.id}`}
                          onClick={(event) => { event.stopPropagation(); setOpenId(isOpen ? null : r.id); }}
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-slate-100"
                        >
                          {isOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        </button>
                      </div>
                    </td>
                  </tr>
                  <tr aria-hidden={!isOpen} style={{ backgroundColor: "#FAFBFC" }}>
                    <td colSpan={7} className="p-0">
                      <div
                        id={`client-invoice-details-${r.id}`}
                        className="grid transition-[grid-template-rows] duration-200 ease-in-out"
                        style={{ gridTemplateRows: isOpen ? "1fr" : "0fr" }}
                      >
                        <div className="min-h-0 overflow-hidden">
                        <div className="px-6 py-5">
                        <div className="grid grid-cols-2 gap-6">
                          {/* Shared payment status and history */}
                          <div>
                            <div className="font-syne mb-3" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>Payment Status</div>
                            <div className="rounded-lg p-4 mb-3" style={{ backgroundColor: state.currentPaymentType === "DOWNPAYMENT" ? "#EFF6FF" : "#F8FAFC", border: "1.5px solid #BFDBFE" }}>
                              <div className="font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#1E3A8A", letterSpacing: 0.5, textTransform: "uppercase" }}>{currentRequirement}</div>
                              {state.currentPaymentType === "DOWNPAYMENT" && (
                                <div className="font-dm mt-1" style={{ fontSize: 12, color: "#1D4ED8", fontWeight: 700 }}>
                                  {r.downpaymentPercent}% · Required ₱{state.requiredDownpaymentAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </div>
                              )}
                              {state.currentPaymentType === "BALANCE_PAYMENT" && (
                                <div className="font-syne mt-1" style={{ fontSize: 22, fontWeight: 800, color: "#1D4ED8" }}>₱{remainingToSubmit.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                              )}
                              {state.currentPaymentType === "FULL_PAYMENT" && (
                                <div className="font-syne mt-1" style={{ fontSize: 22, fontWeight: 800, color: "#1D4ED8" }}>₱{remainingToSubmit.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                              )}
                              {state.currentPaymentType === "DOWNPAYMENT" && (
                                <div className="font-dm mt-2" style={{ fontSize: 11, color: "#1E3A8A" }}>This required downpayment must be verified before the order can proceed to Job Order processing.</div>
                              )}
                              {state.currentPaymentType === "DOWNPAYMENT" && (
                                <div className="grid grid-cols-2 gap-2 mt-3 pt-2 border-t border-blue-200 font-dm" style={{ fontSize: 11, color: "#1E3A8A" }}>
                                  <span>Verified Downpayment</span><strong>₱{state.verifiedDownpaymentAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                  <span>Remaining Downpayment</span><strong>₱{state.remainingDownpayment.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                </div>
                              )}
                              {state.currentPaymentType === "BALANCE_PAYMENT" && (
                                <>
                                  <div className="font-dm mt-2" style={{ fontSize: 11, fontWeight: 800, color: "#15803D", textTransform: "uppercase" }}>✓ DOWNPAYMENT VERIFIED</div>
                                  <div className="font-dm mt-1" style={{ fontSize: 11, color: "#1E3A8A" }}>Downpayment paid: ₱{state.verifiedDownpaymentAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                  {!r.paymentCycleActive && (
                                    <div className="font-dm mt-2 rounded-md bg-amber-50 p-2 text-xs font-semibold text-amber-900">
                                      Balance payment becomes available when the signed Delivery Receipt is received.
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                            <div className="rounded-lg p-3 mb-3" style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0" }}>
                              <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 800, color: "#475569", letterSpacing: 0.5, textTransform: "uppercase" }}>Invoice Summary</div>
                              <div className="grid grid-cols-2 gap-2 font-dm" style={{ fontSize: 12, color: "#475569" }}>
                                <span>Invoice</span><strong>{r.inv}</strong>
                                <span>PO</span><strong>{r.po}</strong>
                                <span>Invoice Total</span><strong>₱{state.invoiceTotal.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                <span>Verified / Paid</span><strong>₱{state.totalVerifiedPayments.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                <span>Outstanding balance</span><strong>₱{state.remainingInvoiceBalance.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                <span>Pending submissions</span><strong>₱{pendingSubmitted.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                                <span>Remaining after pending</span><strong>₱{remainingToSubmit.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                              </div>
                            </div>
                            {/* Loan-app style balance card */}
                            <div className="rounded-lg p-4 mb-3 flex flex-col gap-2" style={{ background: "linear-gradient(135deg, #1A2B4A 0%, #2C4170 100%)", color: "white" }}>
                              <div className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "rgba(255,255,255,0.6)", letterSpacing: 0.5, textTransform: "uppercase" }}>Remaining Balance</div>
                              <div className="font-syne" style={{ fontSize: 28, fontWeight: 800, color: remainingToSubmit <= 0 ? "#86EFAC" : "white", lineHeight: 1 }}>₱{remainingToSubmit.toLocaleString("en-PH")}</div>
                              <div className="h-1.5 rounded-full mt-2 overflow-hidden" style={{ backgroundColor: "rgba(255,255,255,0.15)" }}>
                                <div className="h-full rounded-full" style={{ width: `${Math.min(100, (totalConfirmed / r.amount) * 100)}%`, backgroundColor: "#16A34A" }} />
                              </div>
                              <div className="flex items-center justify-between font-dm mt-1" style={{ fontSize: 11, color: "rgba(255,255,255,0.7)" }}>
                                <span>Total: ₱{r.amount.toLocaleString("en-PH")}</span>
                                <span>Verified: ₱{totalConfirmed.toLocaleString("en-PH")}</span>
                              </div>
                              {pendingSubmitted > 0 && <div className="font-dm text-[11px] text-white/70">Pending verification: ₱{pendingSubmitted.toLocaleString("en-PH")}</div>}
                            </div>
                            <div className="rounded-lg p-3 mb-3" style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0" }}>
                              <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 800, color: "#475569", letterSpacing: 0.5, textTransform: "uppercase" }}>Payment History</div>
                              {payments.length === 0 ? (
                                <div className="font-dm text-xs text-slate-500">No payment submissions yet.</div>
                              ) : (
                                <div className="divide-y divide-slate-100">
                                  {payments.map((payment) => {
                                    const paymentStatus = payment.verificationStatus === "verified"
                                      ? { label: "VERIFIED", color: "#15803D", bg: "#DCFCE7" }
                                      : payment.verificationStatus === "rejected"
                                        ? { label: "REJECTED", color: "#B91C1C", bg: "#FEE2E2" }
                                        : { label: "AWAITING VERIFICATION", color: "#1D4ED8", bg: "#DBEAFE" };
                                    const paymentTypeName = payment.paymentType === "DOWNPAYMENT"
                                      ? "DOWNPAYMENT"
                                      : payment.paymentType === "BALANCE_PAYMENT"
                                        ? "BALANCE PAYMENT"
                                        : payment.paymentType === "FULL_PAYMENT"
                                          ? "FULL PAYMENT"
                                          : "PAYMENT TYPE UNAVAILABLE";
                                    return (
                                      <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                                        <div className="min-w-0">
                                          <div className="font-dm text-xs font-bold text-slate-800">{paymentTypeName} · ₱{payment.submittedAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
                                          <div className="font-dm text-[11px] text-slate-500">
                                            {payment.invoiceNo ?? r.inv ?? "Invoice unavailable"} · {payment.paymentDate ?? "Payment date unavailable"}
                                            {payment.method ? ` · ${payment.method}` : ""}{payment.referenceNumber ? ` · Ref ${payment.referenceNumber}` : ""}
                                            {payment.verificationStatus === "verified" && payment.verifiedAmount !== undefined
                                              ? ` · Verified ₱${payment.verifiedAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                              : ""}
                                          </div>
                                          {realMode && <div className="mt-1 font-dm text-[11px] text-slate-500">
                                            Submitted {formatWorkflowTimestamp(payment.submittedAt)}
                                            {payment.proofFileId && ` · Proof uploaded ${formatWorkflowTimestamp(payment.proofUploadedAt)}`}
                                            {payment.verificationStatus !== "pending" && ` · Reviewed ${formatWorkflowTimestamp(payment.reviewedAt)}`}
                                          </div>}
                                          {payment.verificationStatus === "rejected" && (
                                            <div className="mt-1 font-dm text-[11px] text-red-700" style={{ lineHeight: 1.4 }}>
                                              <span style={{ fontWeight: 800 }}>Reason for Rejection:</span>{" "}
                                              <span style={{ fontWeight: 400 }}>{payment.rejectionReason ?? "Not recorded"}</span>
                                            </div>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <span className="rounded-full px-2 py-1 font-dm text-[9px] font-extrabold" style={{ color: paymentStatus.color, backgroundColor: paymentStatus.bg }}>{paymentStatus.label}</span>
                                          {(realMode ? payment.proofFileId : payment.receiptDataUrl) && (
                                            <>
  <DocumentPreviewButton
    className="font-dm text-xs font-bold text-blue-700 underline"
    file={{ source: realMode ? (payment.proofFileId ? `/api/documents/client/payment-files/${encodeURIComponent(payment.proofFileId)}?paymentId=${encodeURIComponent(payment.id)}` : "") : payment.receiptDataUrl ?? "", filename: payment.receiptFile, title: "Proof of Payment" }}
  >VIEW PROOF</DocumentPreviewButton>
</>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                            {/* Payment instructions */}
                            {isPayable && (
                            <>
                            <div className="rounded-lg p-4 flex flex-col gap-2 mb-3" style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0" }}>
                              <div className="font-dm mb-1" style={{ fontSize: 11, fontWeight: 700, color: "#475569", letterSpacing: 0.5, textTransform: "uppercase" }}>Payment Instructions</div>
                              {realMode && (!selectedMethod?.details?.trim() || selectedMethod.details === "Instructions unavailable") && (
  <div role="status" className="font-dm text-xs text-slate-500">
    {settings.paymentMethods.length
      ? "Payment instructions are unavailable. Confirm payment details with Accounting."
      : "Payment methods and instructions are unavailable."}
  </div>
)}
                              <select aria-label="Payment method" disabled={!settings.paymentMethods.length} value={rf.methodId ?? selectedMethod?.id ?? ""} onChange={(e) => setReceiptForm(p => ({ ...p, [r.id]: { ...rf, methodId: e.target.value } }))} className="font-dm px-3 py-2 rounded-md border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                                {settings.paymentMethods.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                              </select>
                              {selectedMethod ? (
                                <>
                                  {realMode && selectedMethod.details.includes("Account Name:") ? (
  <div className="flex flex-col gap-2">
    {[
      ["Account Name", selectedMethod.details.match(/Account Name:\s*([^|]+)/i)?.[1]?.trim()],
      ["Account Number", selectedMethod.details.match(/(?:Account Number|GCash Number):\s*([^|]+)/i)?.[1]?.trim()]
    ].map(([label, value]) => (
      <div key={label} className="grid grid-cols-[110px_minmax(0,1fr)] gap-3 font-dm text-[13px]">
        <span className="text-slate-500">{label}</span>
        <span className="text-right font-semibold text-slate-900 break-words">
          {value || "Unavailable"}
        </span>
      </div>
    ))}
    {selectedMethod.details.startsWith("TEST ONLY") && (
      <span className="text-[10px] text-slate-400">
        Demo details - do not transfer money.
      </span>
    )}
  </div>
) : (
  <>
    {realMode ? (
  <div className="flex flex-col gap-2 font-dm text-[13px]">
    <span className="text-slate-500">Pickup Instructions</span>
    <span className="font-semibold text-slate-900 leading-relaxed">
      {selectedMethod.details.replace(/^TEST ONLY\s*-\s*/i, "")}
    </span>
    {selectedMethod.details.startsWith("TEST ONLY") && (
      <span className="text-[10px] text-slate-400">
        Demo details only.
      </span>
    )}
  </div>
) : (
  <>
    <Row label="Method" value={selectedMethod.label} />
    <Row label="Instructions" value={selectedMethod.details} />
  </>
)}
  </>
)}
                                </>
                              ) : (
                                <>
                                  <Row label="Bank" value={bank.bankName} />
                                  <Row label="Account Name" value={bank.accountName} />
                                  <Row label="Account No." value={bank.accountNumber} mono />
                                </>
                              )}
                            </div>
                            <div className="rounded-lg p-3" style={{ backgroundColor: "#FFFBEB", border: "1px solid #FDE68A" }}>
                              <div className="font-dm" style={{ fontSize: 12, color: "#92400E", fontWeight: 600 }}>Payment terms run from delivery date.</div>
                              <div className="font-dm mt-1" style={{ fontSize: 11, color: "#92400E" }}>Due: {r.due} · Contact us via email for disputes.</div>
                            </div>
                            </>
                            )}
                          </div>

                          {/* Receipt upload */}
                          <div>
                            {isPayable ? (
                            <>
                            <div className="font-syne mb-3" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>{submissionLabel}</div>
                            <div className="rounded-lg p-4 flex flex-col gap-3" style={{ backgroundColor: "#FFFFFF", border: "1px solid #E2E8F0" }}>
                              {/* File pick */}
                              <div>
                                <label className="font-dm block mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>Receipt File (photo or PDF)</label>
                                <label className="flex items-center gap-2 px-3 py-2.5 rounded-md border-2 border-dashed cursor-pointer hover:bg-slate-50"
                                  style={{ borderColor: rf.file ? "#16A34A" : "#CBD5E1" }}>
                                  <Upload size={14} style={{ color: rf.file ? "#16A34A" : "#94A3B8" }} />
                                  <span className="font-dm" style={{ fontSize: 12, color: rf.file ? "#16A34A" : "#64748B", fontWeight: rf.file ? 600 : 400 }}>
                                    {rf.file || "Click to attach receipt..."}
                                  </span>
                                  <input type="file" accept=".pdf,.jpg,.jpeg,.png" className="hidden"
                                    onChange={(e) => {
                                      const f = e.target.files?.[0];
                                      if (f) {
                                        if (realMode) {
                                          if (!["application/pdf", "image/jpeg", "image/png"].includes(f.type) || f.size > 10 * 1024 * 1024) { toast.error("Use a PDF, JPG, or PNG receipt of 10 MB or smaller."); return; }
                                          setReceiptForm(previous => ({ ...previous, [r.id]: { ...rf, file: f.name, sourceFile: f } }));
                                          return;
                                        }
                                        const reader = new FileReader();
                                        reader.onload = () => {
                                          if (typeof reader.result !== "string") {
                                            toast.error("Could not read receipt file");
                                            return;
                                          }
                                          setReceiptForm(p => ({ ...p, [r.id]: { ...rf, file: f.name, receiptDataUrl: reader.result as string } }));
                                        };
                                        reader.onerror = () => toast.error("Could not read receipt file");
                                        reader.readAsDataURL(f);
                                      }
                                      e.currentTarget.value = "";
                                    }}
                                  />
                                </label>
                              </div>
                              {/* Amount */}
                              <div>
                                <label className="font-dm block mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>Amount Paid (₱)</label>
                                <input type="number" min="0.01" step="0.01" max={r.submissionAllowance.maxAmount} placeholder={`Max ₱${r.submissionAllowance.maxAmount.toLocaleString("en-PH")}`} value={rf.amount}
                                  onChange={(e) => setReceiptForm(p => ({ ...p, [r.id]: { ...rf, amount: e.target.value } }))}
                                  className="font-dm w-full px-3 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
                                  style={{ fontSize: 13 }}
                                />
                                <div className="font-dm mt-1 text-[11px] text-slate-500">
                                  {state.currentPaymentType === "DOWNPAYMENT"
                                    ? `Exact required downpayment: ₱${state.requiredDownpaymentAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                                    : `Maximum currently available: ₱${r.submissionAllowance.maxAmount.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
                                </div>
                              </div>
                              {/* Reference */}
                              <div>
                                <label className="font-dm block mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>Reference Number <span style={{ fontWeight: 400, color: "#94A3B8" }}>(optional)</span></label>
                                <input placeholder="e.g. BDO-2026-04100" value={rf.reference}
                                  onChange={(e) => setReceiptForm(p => ({ ...p, [r.id]: { ...rf, reference: e.target.value } }))}
                                  className="font-dm w-full px-3 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
                                  style={{ fontSize: 13 }}
                                />
                              </div>
                              {/* Note */}
                              <div>
                                <label className="font-dm block mb-1" style={{ fontSize: 11, fontWeight: 600, color: "#475569" }}>Note <span style={{ fontWeight: 400, color: "#94A3B8" }}>(optional)</span></label>
                                <input placeholder="e.g. partial payment, BDO ref no." value={rf.note}
                                  onChange={(e) => setReceiptForm(p => ({ ...p, [r.id]: { ...rf, note: e.target.value } }))}
                                  className="font-dm w-full px-3 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
                                  style={{ fontSize: 13 }}
                                />
                              </div>
                              <button
                                onClick={() => submitReceipt(r.id, r.inv)}
                                disabled={(realMode && !selectedMethod) || Number(rf.amount) > r.submissionAllowance.maxAmount || submittingPayments.current.has(r.id)}
                                className="flex items-center justify-center gap-2 py-2.5 rounded-md text-white font-dm hover:opacity-90"
                                style={{ backgroundColor: "#1A2B4A", fontSize: 12, fontWeight: 700, letterSpacing: 0.3, opacity: Number(rf.amount) > r.submissionAllowance.maxAmount ? 0.5 : 1 }}
                              >
                                <Send size={14} strokeWidth={2.5} /> {submissionLabel}
                              </button>
                            </div>
                            <div className="font-dm italic mt-2" style={{ fontSize: 11, color: "#64748B" }}>
                              {realMode ? "Accounting reviews your receipt. Your balance changes only after payment is verified." : "Your account will be cleared after the secretary verifies your receipt."}
                            </div>
                            </>
                            ) : (
                              <div className="rounded-lg border border-slate-200 bg-white p-4 font-dm text-sm text-slate-600">
                                {state.state === "FULLY_PAID"
                                  ? "FULLY PAID — no further payment submissions are available."
                                  : pendingDownpayment
                                    ? "Your downpayment is awaiting Accountant verification. You may submit again if it is rejected."
                                    : state.currentPaymentType === "BALANCE_PAYMENT" && !r.paymentCycleActive
                                      ? "Balance payment is unavailable until the signed Delivery Receipt is received."
                                      : pendingPayments.length > 0
                                        ? "Your submitted payment is awaiting Accountant verification. Submit another payment after the pending submission is reviewed."
                                        : "No payment is currently available for submission."}
                              </div>
                            )}
                          </div>
                        </div>
                        </div>
                        </div>
                      </div>
                      </td>
                  </tr>
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {invoiceToView && <InvoicePreviewModal inquiry={invoiceToView} onClose={() => setInvoiceId(null)} />}
    </div>
  );
}

function ReviewLine({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#94A3B8", letterSpacing: 0.4, textTransform: "uppercase", minWidth: 100 }}>{label}</span>
      <span className="font-dm" style={{ fontSize: 13, fontWeight: 600, color: accent ?? "#0F172A" }}>{value}</span>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between font-dm" style={{ fontSize: 13 }}>
      <span style={{ color: "#64748B" }}>{label}</span>
      <span className={mono ? "font-mono-jb" : ""} style={{ color: "#0F172A", fontWeight: 600 }}>{value}</span>
    </div>
  );
}

/* ---------- Settings Tab ---------- */
function SettingsTab({ clientName }: { clientName: string }) {
  const { realMode, profile, demo, saveProfile } = useClientData();
  const [initialCompanySettings] = useState(() => realMode ? profile ? { ...profile, zip: profile.postalCode } : null : demo!.getCompanySettings(clientName));
  const [companyName, setCompanyName] = useState(initialCompanySettings?.companyName ?? clientName);
  const [industry, setIndustry] = useState(initialCompanySettings?.industry ?? (realMode ? "" : "Aerospace"));
  const [address1, setAddress1] = useState(initialCompanySettings?.addressLine1 ?? "");
  const [address2, setAddress2] = useState(initialCompanySettings?.addressLine2 ?? "");
  const [cityProvince, setCityProvince] = useState(initialCompanySettings?.cityProvince ?? "");
  const [zip, setZip] = useState(initialCompanySettings?.zip ?? "");
  const [addressDraft, setAddressDraft] = useState<CompanyAddress | null>(null);
  const [addressErrors, setAddressErrors] = useState<Record<string, string>>({});
  const [profileDraft, setProfileDraft] = useState<{ industry?: string; phone?: string }>({});
  const [deliveryDraft, setDeliveryDraft] = useState<string | undefined>();
  const [phone, setPhone] = useState(realMode ? profile?.phone ?? "" : import.meta.env.DEV ? "+63 917 555 1212" : "");
  const [demoEmail] = useState(import.meta.env.DEV ? "procurement@be-aerospace.ph" : "");
  const email = realMode ? profile?.email ?? "" : demoEmail;
  const displayCompanyName = realMode ? profile?.companyName ?? "" : companyName;
  const displayIndustry = realMode ? profileDraft.industry ?? profile?.industry ?? "" : industry;
  const displayPhone = realMode ? profileDraft.phone ?? profile?.phone ?? "" : phone;
  const displayAddress1 = address1;
  const displayAddress2 = address2;
  const displayCityProvince = cityProvince;
  const displayZip = zip;
  const profileSaveLock = useRef(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState("");
  const [profileSaveNotice, setProfileSaveNotice] = useState("");
  const addressComponents = changedCompanyAddress(profile, addressDraft);
  const industryUpdate = profileDraft.industry === (profile?.industry ?? "") ? undefined : profileDraft.industry;
  const phoneUpdate = profileDraft.phone === (profile?.phone ?? "") ? undefined : profileDraft.phone;
  const profileDirty = Boolean(profile && (addressComponents || industryUpdate !== undefined || phoneUpdate !== undefined));
  const deliveryDirty = Boolean(profile && deliveryDraft !== undefined && deliveryDraft !== (profile.preferredDeliveryMethodId ?? ""));
  const editProfileField = (field: "industry" | "phone", value: string) => {
    setProfileSaveError("");
    setProfileSaveNotice("");
    setProfileDraft(draft => ({ ...draft, [field]: value === (profile?.[field] ?? "") ? undefined : value }));
  };
  const [deliveryMethod, setDeliveryMethod] = useState<"Company Vehicle" | "Lalamove" | "AP Cargo" | "Fast Cargo" | "Client Pick-up">("Company Vehicle");
  /* Password change */
  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [showPwdSection, setShowPwdSection] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);
  const passwordLock = useRef(false);
  const [passwordError, setPasswordError] = useState("");
  const changePassword = async () => {
    if (passwordLock.current) return;
    const validationError = passwordValidation(currentPwd, newPwd, confirmPwd);
    if (validationError) { setPasswordError(validationError); return; }
    passwordLock.current = true; setPasswordSubmitting(true); setPasswordError("");
    try {
      if (realMode) {
        await changeClientPassword(currentPwd, newPwd);
        setCurrentPwd(""); setNewPwd(""); setConfirmPwd(""); setShowPwdSection(false);
        window.dispatchEvent(new Event('enterflow:session-expired'));
      } else {
        toast.success("Password changed", { description: "You'll use the new password on your next login." });
        setCurrentPwd(""); setNewPwd(""); setConfirmPwd(""); setShowPwdSection(false);
      }
    } catch (cause) { setPasswordError(cause instanceof Error ? cause.message : "Password could not be changed."); }
    finally { passwordLock.current = false; setPasswordSubmitting(false); }
  };
  const [pickupName, setPickupName] = useState("");
  const [pickupPhone, setPickupPhone] = useState("");
  /* Notification preferences */
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [notifTriggers, setNotifTriggers] = useState({
    quotationReceived: true,
    joCreated: true,
    inProduction: false,
    readyForDispatch: true,
    deliveryUpdate: true,
    invoiceIssued: true,
    paymentReminders: true,
    overdueAlerts: true,
  });

  const save = async () => {
    if (realMode) {
      if ((!profileDirty && !deliveryDirty) || profileSaveLock.current) return;
      const errors = addressComponents ? validateCompanyAddressDraft(addressComponents) : {};
      setAddressErrors(errors);
      if (Object.keys(errors).length) return;
      const normalizedPhone = phoneUpdate === undefined ? null : normalizePhilippinePhone(phoneUpdate);
      if (normalizedPhone === undefined) {
        setProfileSaveError(phoneError);
        return;
      }
      profileSaveLock.current = true;
      setProfileSaving(true);
      setProfileSaveError("");
      setProfileSaveNotice("");
      try {
        const confirmed = await saveProfile({ addressComponents,
          ...(industryUpdate === undefined ? {} : { industry: industryUpdate }),
          ...(phoneUpdate === undefined ? {} : { phone: phoneUpdate }),
          ...(deliveryDirty ? { preferredDeliveryMethodId: deliveryDraft || null } : {}) });
        const addressConfirmed = !addressComponents || !changedCompanyAddress(confirmed, addressComponents);
        const industryConfirmed = industryUpdate === undefined || confirmed.industry === (industryUpdate.trim() || null);
        const phoneConfirmed = phoneUpdate === undefined || confirmed.phone === normalizedPhone;
        const deliveryConfirmed = !deliveryDirty || (confirmed.preferredDeliveryMethodId ?? null) === (deliveryDraft || null);
        if (addressConfirmed && addressComponents) setAddressDraft(null);
        setProfileDraft(current => ({ ...current,
          ...(industryConfirmed && industryUpdate !== undefined ? { industry: undefined } : {}),
          ...(phoneConfirmed && phoneUpdate !== undefined ? { phone: undefined } : {}) }));
        if (deliveryConfirmed && deliveryDirty) setDeliveryDraft(undefined);
        if (!addressConfirmed || !industryConfirmed || !phoneConfirmed || !deliveryConfirmed) {
          const unconfirmed = [!addressConfirmed && "address", !industryConfirmed && "industry", !phoneConfirmed && "phone", !deliveryConfirmed && "delivery preference"].filter(Boolean).join(", ");
          const anyConfirmed = Boolean((addressComponents && addressConfirmed) || (industryUpdate !== undefined && industryConfirmed) || (phoneUpdate !== undefined && phoneConfirmed) || (deliveryDirty && deliveryConfirmed));
          setProfileSaveError(`${anyConfirmed ? "Some changes were confirmed. " : ""}These settings could not be confirmed: ${unconfirmed}. Review the remaining values before retrying.`);
        } else setProfileSaveNotice("Company profile saved.");
      } catch (cause) {
        setProfileSaveError(`${cause instanceof Error ? cause.message : "Settings could not be saved."} The save could not be confirmed; refresh or retry to check the latest values.`);
      } finally {
        profileSaveLock.current = false;
        setProfileSaving(false);
      }
      return;
    }
    try {
      demo!.saveCompanySettings(clientName, {
        companyName,
        industry,
        addressLine1: address1,
        addressLine2: address2,
        cityProvince,
        zip,
      });
      toast.success("Settings saved", { description: "Your company information has been updated." });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Company settings could not be saved.";
      toast.error("Unable to save settings", { description: message });
    }
  };

  const [openSection, setOpenSection] = useState<string | null>("company");
  const toggleSection = (id: string) => setOpenSection(current => current === id ? null : id);

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1000px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
      <h1 className="font-syne mb-4" style={{ fontSize: 28, fontWeight: 800, color: "#0F172A", lineHeight: 1.1 }}>Company Settings</h1>
      {realMode && <div role="status" className="mb-4 font-dm text-xs text-slate-500">Industry, address, and contact number are editable. Contact Person remains read-only. Ask your administrator to update your registered company name, representative, username, or login email. You can save a delivery preference for future transactions.</div>}

      <div className="flex flex-col gap-3">
        {/* Company Info */}
        <CompanySettingsSection id="company" title="Company Information" description="Company name, industry, and address" expanded={openSection === "company"} onToggle={() => toggleSection("company")}>
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SField label="Company Name">
                <input value={displayCompanyName} disabled={realMode} onChange={(e) => setCompanyName(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              </SField>
              <SField label="Industry" htmlFor="settings-industry">
                <IndustryInput id="settings-industry" value={displayIndustry} disabled={realMode && (!profile || profileSaving)} onValueChange={value => {
                  if (!registrationEntryError("industry", value)) realMode ? editProfileField("industry", value) : setIndustry(value);
                }} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              </SField>
            </div>
            {realMode ? <CompanyAddressFields
              profile={profile}
              value={addressDraft ?? companyAddressDraft(profile)}
              onChange={value => { setAddressDraft(value); setProfileSaveError(""); setProfileSaveNotice(""); }}
              errors={addressErrors}
              disabled={!profile || profileSaving}
            /> : <>
            <SField label="Address Line 1">
              <input value={displayAddress1} maxLength={255} onChange={(e) => setAddress1(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
            </SField>
            <SField label="Address Line 2">
              <input value={displayAddress2} maxLength={255} onChange={(e) => setAddress2(e.target.value)} placeholder="Apt, suite, building (optional)" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
            </SField>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <SField label="City / Province">
                <input value={displayCityProvince} maxLength={160} onChange={(e) => setCityProvince(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              </SField>
              <SField label="ZIP Code">
                <input value={displayZip} maxLength={20} onChange={(e) => setZip(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
              </SField>
            </div>
            </>}
          </div>
        </CompanySettingsSection>

        {/* Contact Person */}
        <CompanySettingsSection id="contact" title="Contact Person" description="Primary contact and login email" expanded={openSection === "contact"} onToggle={() => toggleSection("contact")}>
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <SField label="First Name" htmlFor="settings-contact-first-name">
                <input id="settings-contact-first-name" value={realMode ? profile?.representativeFirstName ?? "" : ""} readOnly className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 bg-slate-50" style={{ fontSize: 13 }} />
              </SField>
              <SField label="Middle Name (Optional)" htmlFor="settings-contact-middle-name">
                <input id="settings-contact-middle-name" value={realMode ? profile?.representativeMiddleName ?? "" : ""} readOnly className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 bg-slate-50" style={{ fontSize: 13 }} />
              </SField>
              <SField label="Last Name" htmlFor="settings-contact-last-name">
                <input id="settings-contact-last-name" value={realMode ? profile?.representativeLastName ?? "" : ""} readOnly className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 bg-slate-50" style={{ fontSize: 13 }} />
              </SField>
            </div>
            {realMode && profile?.contactPerson && (!profile.representativeFirstName || !profile.representativeLastName) && <p className="font-dm text-xs text-slate-600">Registered contact: {profile.contactPerson}</p>}
            {!realMode && import.meta.env.DEV && <p className="font-dm text-xs text-slate-600">Registered contact: M. Rivera</p>}
            <SField label="Phone" htmlFor="settings-contact-phone">
              <input id="settings-contact-phone" type="tel" value={displayPhone} disabled={realMode && (!profile || profileSaving)} onChange={(e) => { if (!registrationEntryError("phone", e.target.value)) realMode ? editProfileField("phone", e.target.value) : setPhone(e.target.value); }} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
            </SField>
            <SField label="Email" htmlFor="settings-contact-email">
              <input id="settings-contact-email" value={email} disabled className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 bg-slate-50" style={{ fontSize: 13, color: "#94A3B8" }} />
              <p className="font-dm mt-1" style={{ fontSize: 11, color: "#94A3B8" }}>Contact your Enter-Fil account manager to change your login email.</p>
            </SField>
          </div>
        </CompanySettingsSection>

        {/* Delivery Preferences */}
        <CompanySettingsSection id="delivery" title="Delivery Preferences" description="Preferred delivery method and pick-up details" expanded={openSection === "delivery"} onToggle={() => toggleSection("delivery")}>
          {realMode ? <DeliveryPreference value={deliveryDraft ?? profile?.preferredDeliveryMethodId ?? ""} disabled={profileSaving} onChange={value => { setDeliveryDraft(value); setProfileSaveError(""); setProfileSaveNotice(""); }}/> : <>
          <div className="font-dm mb-3" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Preferred Delivery Method <span className="text-slate-400 font-normal">(Enter-Fil has final approval)</span></div>
          <div className="flex flex-col gap-2 mb-4">
            {([
              { id: "Company Vehicle", desc: "Batangas / Laguna / nearby provinces" },
              { id: "Lalamove",        desc: "Local · urgent same-day" },
              { id: "AP Cargo",        desc: "Cagayan / Isabela / northern provinces" },
              { id: "Fast Cargo",      desc: "Davao / Mindanao / southern provinces" },
              { id: "Client Pick-up",  desc: "Pick up from Enter-Fil warehouse" },
            ] as const).map((m) => {
              const active = deliveryMethod === m.id;
              return (
                <label key={m.id} className="flex items-center gap-3 p-3 rounded-lg cursor-pointer" style={{ border: active ? "2px solid #C8102E" : "1px solid #CBD5E1", backgroundColor: active ? "#FEF2F2" : "white", padding: active ? 11 : 12 }}>
                  <input type="radio" checked={active} onChange={() => setDeliveryMethod(m.id)} style={{ accentColor: "#C8102E" }} />
                  <div className="flex-1">
                    <div className="font-dm" style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>{m.id}</div>
                    <div className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>{m.desc}</div>
                  </div>
                </label>
              );
            })}
          </div>

          {deliveryMethod === "Client Pick-up" && (
            <div className="flex flex-col gap-4 pt-4 border-t border-slate-200">
              <div className="font-dm mb-1" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Pick-up Person</div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SField label="Name">
                  <input value={pickupName} onChange={(e) => setPickupName(e.target.value)} placeholder="Full name" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
                </SField>
                <SField label="Phone">
                  <input value={pickupPhone} onChange={(e) => setPickupPhone(e.target.value)} placeholder="+63..." className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />
                </SField>
              </div>
            </div>
          )}
          </>}
        </CompanySettingsSection>

        {/* Notification Preferences */}
        <CompanySettingsSection id="notifications" title="Notification Preferences" description="Choose how Enter-Fil reaches you with order updates" expanded={openSection === "notifications"} onToggle={() => toggleSection("notifications")}>
          {realMode ? <p role="status" className="font-dm text-xs text-slate-500">Notification preferences are unavailable for this account.</p> : <>

          <div className="grid grid-cols-1 gap-3 mb-4">
            <ChannelToggle
              icon="✉️"
              label="Email Alerts"
              email={email}
              enabled={emailAlerts}
              onToggle={() => setEmailAlerts(v => !v)}
              accent="#2563EB"
            />
          </div>

          <div className="rounded-lg p-4" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
            <div className="font-dm mb-3" style={{ fontSize: 11, fontWeight: 700, color: "#475569", letterSpacing: 0.5, textTransform: "uppercase" }}>Notify me about:</div>
            <div className="flex flex-col gap-2">
              {[
                ["quotationReceived", "Quotation received from Enter-Fil"],
                ["joCreated", "Job order created (production starting)"],
                ["inProduction", "Production stage updates"],
                ["readyForDispatch", "Order ready for dispatch"],
                ["deliveryUpdate", "Delivery in transit / delivered"],
                ["invoiceIssued", "Invoice issued"],
                ["paymentReminders", "Payment reminders before due date"],
                ["overdueAlerts", "Overdue payment alerts"],
              ].map(([key, label]) => (
                <label key={key} className="flex items-center gap-3 cursor-pointer hover:bg-white rounded p-2">
                  <input
                    type="checkbox"
                    checked={notifTriggers[key as keyof typeof notifTriggers]}
                    onChange={() => setNotifTriggers(p => ({ ...p, [key]: !p[key as keyof typeof notifTriggers] }))}
                    style={{ accentColor: "#C8102E" }}
                  />
                  <span className="font-dm flex-1" style={{ fontSize: 13, color: "#0F172A" }}>{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="rounded-md p-3 mt-3 font-dm" style={{ fontSize: 11, color: "#1E40AF", backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
            ℹ️ Email alerts via SendGrid. You can unsubscribe anytime.
          </div>
          </>}
        </CompanySettingsSection>

        {/* Change Password */}
        <CompanySettingsSection id="password" title="Change Password" description="Update your portal login password" expanded={openSection === "password"} onToggle={() => toggleSection("password")}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            {!showPwdSection && (
              <button onClick={() => setShowPwdSection(true)} className="font-dm px-3 py-1.5 rounded-md border border-slate-200 hover:bg-slate-50" style={{ fontSize: 12, fontWeight: 600, color: "#1A2B4A" }}>
                Change password
              </button>
            )}
          </div>
          {passwordError && <div role="alert" className="font-dm text-xs text-red-700">{passwordError}</div>}
          {showPwdSection && (
            <div className="rounded-lg p-4 grid grid-cols-1 gap-4 md:grid-cols-3" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
              <SField label="Current Password">
                <input type="password" value={currentPwd} onChange={(e) => setCurrentPwd(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
              </SField>
              <SField label="New Password">
                <input type="password" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} placeholder="At least 15 characters" className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
              </SField>
              <SField label="Confirm New Password">
                <input type="password" value={confirmPwd} onChange={(e) => setConfirmPwd(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
              </SField>
              <div className="flex flex-wrap justify-end gap-2 mt-1 md:col-span-3">
                <button onClick={() => { setShowPwdSection(false); setCurrentPwd(""); setNewPwd(""); setConfirmPwd(""); }} className="font-dm px-4 py-2 rounded-md hover:bg-slate-100" style={{ fontSize: 13, fontWeight: 600, color: "#475569" }}>Cancel</button>
                <button disabled={passwordSubmitting} onClick={() => void changePassword()} className="font-dm px-4 py-2 rounded-md text-white hover:opacity-90" style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700 }}>Update Password</button>
              </div>
            </div>
          )}
        </CompanySettingsSection>
      </div>

      <div className="mt-4 flex justify-end">
        <button
          disabled={realMode ? !(profileDirty || deliveryDirty) || profileSaving || !profile : false} onClick={() => void save()}
          aria-busy={profileSaving}
          className="w-full sm:w-auto px-6 py-3 rounded-md text-white font-dm hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
          style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.5 }}
        >
          💾 Save Settings
        </button>
      </div>
      {profileSaving && <p role="status" className="mt-2 text-right font-dm text-sm text-slate-600">Saving company profile…</p>}
      {profileSaveError && <p role="alert" className="mt-2 text-right font-dm text-sm text-red-700">{profileSaveError} Your unsaved values have been preserved.</p>}
      {profileSaveNotice && <p role="status" className="mt-2 text-right font-dm text-sm text-green-700">{profileSaveNotice}</p>}
    </div>
  );
}

function ChannelToggle({ icon, label, email, enabled, onToggle, accent }: {
  icon: string; label: string; email: string; enabled: boolean; onToggle: () => void; accent: string;
}) {
  return (
    <div className="rounded-lg p-3 flex items-center gap-3" style={{ border: enabled ? `1.5px solid ${accent}` : "1px solid #E2E8F0", backgroundColor: enabled ? `${accent}10` : "white" }}>
      <span style={{ fontSize: 22 }}>{icon}</span>
      <div className="flex-1 min-w-0">
        <div className="font-dm" style={{ fontSize: 12, fontWeight: 700, color: "#0F172A" }}>{label}</div>
        <div className="font-dm truncate" style={{ fontSize: 10, color: "#64748B" }}>{email}</div>
      </div>
      <button
        onClick={onToggle}
        className="relative w-10 h-5 rounded-full transition-colors shrink-0"
        style={{ backgroundColor: enabled ? accent : "#CBD5E1" }}
      >
        <span className="absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all" style={{ left: enabled ? 22 : 2, boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
      </button>
    </div>
  );
}

function SField({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>{label}</label>
      {children}
    </div>
  );
}

/* ---------- Shared form helpers ---------- */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>{label}</label>
      {children}
    </div>
  );
}
function Num({ v, onChange }: { v: string; onChange: (v: string) => void }) {
  return <input type="number" value={v} onChange={(e) => onChange(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />;
}
function Txt({ v, onChange }: { v: string; onChange: (v: string) => void }) {
  return <input type="text" value={v} onChange={(e) => onChange(e.target.value)} className="w-full font-dm px-3 py-2.5 rounded-md border border-slate-200 outline-none focus:border-slate-400" style={{ fontSize: 13 }} />;
}

/* ---------- Main Export ---------- */
function ClientPortalPages({ onLogout, clientName = "Client" }: { onLogout?: () => void; clientName?: string } = {}) {
  const data = useClientData();
  const orderViewsPending = data.realMode && (data.loading || data.bundles.some(bundle => bundle.specificationsUnavailable) || (!data.bundles.length && Boolean(data.error)));
  const [tab, setTab] = useState<Tab>("orders");
  const [paymentInvoiceId, setPaymentInvoiceId] = useState<string | null>(null);
  const [targetInquiryId, setTargetInquiryId] = useState<string | undefined>();
  const navigateFromNotification = (id: string, inquiryId?: string) => {
    if (!isClientDestination(id)) return;
    setTargetInquiryId(id === "orders" || id === "status" || id === "logistics" ? inquiryId : undefined);
    setPaymentInvoiceId(id === "accounting" ? inquiryId ?? null : null);
    if ((id === "orders" || id === "status") && tab !== id) data.refreshOnReturn();
    setTab(id);
  };
  return (
    <Shell active={tab} onChange={navigateFromNotification} clientName={clientName} onLogout={onLogout}>
      {data.realMode && tab !== 'orders' && data.loading && <div role="status" className="px-8 py-3 font-dm text-sm">Loading orders…</div>}
      {data.realMode && tab !== 'orders' && data.error && <div role="alert" className="px-8 py-3 font-dm text-sm">{data.error}<button className="ml-3 underline" onClick={data.refresh}>Retry</button></div>}
      {tab === "orders" && <OrdersTab clientName={clientName} targetInquiryId={targetInquiryId} onTargetHandled={() => setTargetInquiryId(undefined)} onSubmitted={() => setTab("status")} onPayInvoice={(id) => { setPaymentInvoiceId(id); setTab("accounting"); }} />}
      {tab === "status" && orderViewsPending && !data.loading && !data.error && (
        <div role="status" className="mx-6 my-4 rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-sm font-medium text-slate-700">
            Some order details are not yet available.
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Refresh your orders to retrieve the latest information.
          </p>
          <button type="button" onClick={data.refresh}
            className="mt-3 text-sm font-semibold text-blue-700 underline">
            Refresh orders
          </button>
        </div>
      )}
      {tab === "status" && !orderViewsPending && <StatusTab clientName={clientName} targetInquiryId={targetInquiryId} onTargetHandled={() => setTargetInquiryId(undefined)} />}
      {tab === "logistics" && !orderViewsPending && <LogisticsTab clientName={clientName} focusOrderId={targetInquiryId} onTargetHandled={() => setTargetInquiryId(undefined)} />}
      {tab === "accounting" && !orderViewsPending && <ClientAccountingTab clientName={clientName} focusInvoiceId={paymentInvoiceId} onFocusHandled={() => setPaymentInvoiceId(null)} />}
      {tab === "notifications" && (
        <NotificationsCenter
          role="client"
          clientName={clientName}
          onNavigate={navigateFromNotification}
        />
      )}
      {tab === "settings" && <SettingsTab key={data.profile?.id ?? "demo"} clientName={clientName} />}
    </Shell>
  );
}

const DemoClientDataProvider = import.meta.env.DEV ? lazy(() => import('./client/demoData')) : null;
export function ClientPortal(props: { onLogout?: () => void; clientName?: string } = {}) {
  const real = useOptionalClientData();
  if (real) return <ClientPortalPages {...props} />;
  if (!DemoClientDataProvider) throw new Error('Authenticated Client provider required');
  return <Suspense fallback={null}><DemoClientDataProvider><ClientPortalPages {...props} /></DemoClientDataProvider></Suspense>;
}
export { ClientPortalPages };
