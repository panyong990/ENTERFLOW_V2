import { SecureDocumentPreview } from "./SecureDocumentPreview";
import { RealOperationsLogistics } from './operations/RealOperationsLogistics';
import { RealLogisticsActiveJobs } from './logistics/RealLogisticsActiveJobs';
import { isCompletedLogisticsShipment, isActiveLogisticsShipment } from './logistics/shipmentClassification.mjs';
import { useEffect, useMemo, useRef, useState } from "react";
import { ShipmentPagination } from './ShipmentPagination';
import { api, ApiError } from '../api/client';
import {
  ArrowLeft,
  CheckCircle2,
  Clock3,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  FileText,
  History,
  Printer,
  Search,
  Send,
  SlidersHorizontal,
  Truck,
  X,
} from "lucide-react";
import { Toaster, toast } from "sonner";

import {
  hasValidSignedDeliveryReceipt,
  PRODUCTION_STAGES as JO_PRODUCTION_STAGES,
  useOrders,
  type Inquiry,
} from "../store/orders";
import { readFileAsDataUrl } from "../store/attachments";
import { useNotifications } from "../store/notifications";
import { useSession } from "../store/session";
import { NotificationBell } from "./NotificationBell";
import {
  shipmentDate,
  shipmentStatus,
  toLogisticsRecord,
  useRealLogisticsShipments,
  type LogisticsRecord,
} from "./RealLogisticsShipments";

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

type LogisticsRevalidationProtection = {
  acquire: (reason?: string) => () => void;
};

function useLogisticsRevalidationLock(
  protection: LogisticsRevalidationProtection | undefined,
  active: boolean,
  reason: string,
) {
  useEffect(() => {
    if (!protection || !active) return;
    return protection.acquire(reason);
  }, [protection, active, reason]);
}

function toEnrichedLogisticsRecord(
  shipment: Parameters<typeof toLogisticsRecord>[0]
): LogisticsRecord {
  const record = toLogisticsRecord(shipment);
  const rawAmount = shipment.invoiceAmount;
  const amount = rawAmount == null || rawAmount === ''
    ? undefined : Number(rawAmount);

  return {
    ...record,
    deliveryReceiptSentAt:
      shipment.deliveryReceiptSentToClientAt ?? undefined,
    poNumber: shipment.purchaseOrderReference ?? undefined,
    invoiceNo: shipment.salesInvoiceReference ?? undefined,
    invoiceAmount: amount !== undefined && Number.isFinite(amount)
      ? amount : undefined,
    waybillNumber: shipment.waybillReference ?? undefined,
    waybillPrintedAt: shipment.waybillPrintedAt ?? undefined,
    deliveryReceiptNumber: shipment.deliveryReceiptReference ?? undefined,
    deliveryReceiptGeneratedAt:
      shipment.deliveryReceiptGeneratedAt ?? undefined,
    deliveryReceiptSentToLogisticsAt:
      shipment.deliveryReceiptSentToLogisticsAt ?? undefined,
  };
}

type LogisticsView = "active" | "history";
type DateFilter = "today" | "7days" | "30days" | "all";

const deliveryStages = [
  "ready_for_dispatch",
  "dispatched",
  "delivered",
  "paid",
  "overdue",
] as const;

const PRODUCTION_STAGES = [
  "Job Order",
  "In Production",
  "Quality Inspection",
  "Ready for Dispatch",
];

const stageLabel: Record<string, string> = {
  inquiry: "Inquiry",
  quotation: "Quotation",
  po: "PO Submitted",
  invoiced: "Invoiced",
  paid: "Payment Cleared",
  jo: "Job Order",
  in_production: "In Production",
  quality_inspection: "Quality Inspection",
  ready_for_dispatch: "Ready for Dispatch",
  dispatched: "In Transit",
  delivered: "Delivered",
  overdue: "Overdue",
};

const stageColor: Record<string, { bg: string; fg: string }> = {
  inquiry: { bg: "#F1F5F9", fg: "#475569" },
  quotation: { bg: "#EFF6FF", fg: "#1D4ED8" },
  po: { bg: "#F5F3FF", fg: "#6D28D9" },
  invoiced: { bg: "#FFF7ED", fg: "#C2410C" },
  paid: { bg: "#ECFDF5", fg: "#047857" },
  jo: { bg: "#F0FDFA", fg: "#0F766E" },
  in_production: { bg: "#EFF6FF", fg: "#1D4ED8" },
  quality_inspection: { bg: "#FFFBEB", fg: "#B45309" },
  ready_for_dispatch: { bg: "#FFF7ED", fg: "#C2410C" },
  dispatched: { bg: "#EFF6FF", fg: "#1D4ED8" },
  delivered: { bg: "#ECFDF5", fg: "#047857" },
  overdue: { bg: "#FEF2F2", fg: "#B91C1C" },
};

function hasReachedLogistics(inquiry: Inquiry): boolean {
  return Boolean(
    inquiry.waybillPrintedAt &&
      inquiry.deliveryReceiptNumber &&
      inquiry.deliveryReceiptSentToLogisticsAt,
  );
}

function isDemoLogisticsRecord(inquiry: LogisticsRecord): inquiry is Inquiry & { shipment?: never } {
  return !inquiry.shipment;
}

function isDelivered(inquiry: LogisticsRecord): boolean {
  if (!isDemoLogisticsRecord(inquiry)) return isCompletedLogisticsShipment(inquiry.shipment);
  return (
    hasValidSignedDeliveryReceipt(inquiry) ||
    inquiry.stage === "delivered" ||
    inquiry.stage === "paid" ||
    inquiry.stage === "overdue"
  );
}

function deliveryDate(inquiry: LogisticsRecord): string {
  if (!isDemoLogisticsRecord(inquiry)) return shipmentDate(inquiry.shipment, isDelivered(inquiry)) ?? "";
  return (
    inquiry.deliveredDate ??
    inquiry.dispatchedAt ??
    inquiry.waybillPrintedAt ??
    inquiry.submittedDate
  );
}

function formatDate(value?: string, withTime = false): string {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return value;

  return date.toLocaleString(
    undefined,
    withTime
      ? { dateStyle: "medium", timeStyle: "short" }
      : { dateStyle: "medium" },
  );
}

function orderReference(inquiry: LogisticsRecord): string {
  return inquiry.joNumber ?? inquiry.code ?? "—";
}

function poReference(inquiry: LogisticsRecord): string {
  if (inquiry.shipment) {
    return inquiry.shipment.purchaseOrderReference ?? "\u2014";
  }
  return (
    inquiry.poNumber ??
    inquiry.poFileName?.replace(/\.\w+$/, "") ??
    "—"
  );
}

function productName(product: Inquiry["products"][number]): string {
  return product.filterName || product.type || "Item";
}

function quantity(inquiry: LogisticsRecord): number | undefined {
  if (!isDemoLogisticsRecord(inquiry)) {
    const raw = inquiry.shipment.totalQuantity;
    if (raw == null || raw === '') return undefined;
    const value = Number(raw);
    return Number.isSafeInteger(value) && value >= 0
      ? value : undefined;
  }
  return inquiry.products.reduce((sum, product) => sum + product.qty, 0);
}

function logisticsInvoiceAmount(inquiry: LogisticsRecord): number | undefined {
  if (!inquiry.shipment) {
    return inquiry.invoiceAmount ?? inquiry.quotedTotal;
  }
  const raw = inquiry.shipment.invoiceAmount;
  if (raw == null || raw === '') return undefined;
  const amount = Number(raw);
  return Number.isFinite(amount) && amount >= 0
    ? amount : undefined;
}

function logisticsInvoiceReference(inquiry: LogisticsRecord): string | undefined {
  return inquiry.shipment
    ? inquiry.shipment.salesInvoiceReference ?? undefined
    : inquiry.invoiceNo;
}

function currency(amount?: number): string | undefined {
  if (amount === undefined || !Number.isFinite(amount)) return undefined;

  return new Intl.NumberFormat("en-PH", {
    style: "currency",
    currency: "PHP",
  }).format(amount);
}

function stageStatus(inquiry: LogisticsRecord): { label: string; tone: string } {
  if (inquiry.shipment) return shipmentStatus(inquiry.shipment);
  if (isDelivered(inquiry)) {
    return {
      label: "DELIVERED",
      tone: "bg-green-50 text-green-800 ring-green-200",
    };
  }

  if (
    inquiry.deliveryReceiptSentAt &&
    (inquiry.deliveryTrackingLink || inquiry.trackingRef)
  ) {
    return {
      label: "IN TRANSIT",
      tone: "bg-blue-50 text-blue-800 ring-blue-200",
    };
  }

  return {
    label: "READY FOR DISPATCH",
    tone: "bg-amber-50 text-amber-800 ring-amber-200",
  };
}

function ReceiptField({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="min-w-0">
      <div className="font-dm text-[10px] font-bold uppercase tracking-wider text-slate-500">
        {label}
      </div>
      <div className="font-dm mt-1 break-words text-sm font-semibold text-slate-900">
        {value}
      </div>
    </div>
  );
}

function DeliveryReceiptPreview({
  inquiry,
  onClose,
  printOnOpen = false,
}: {
  inquiry: Inquiry;
  onClose: () => void;
  printOnOpen?: boolean;
}) {
  useEffect(() => {
    if (!printOnOpen) return;

    const timer = window.setTimeout(() => window.print(), 100);

    return () => window.clearTimeout(timer);
  }, [printOnOpen]);

  if (!inquiry.deliveryReceiptNumber) return null;

  const amount = inquiry.invoiceAmount ?? inquiry.quotedTotal;
  const waybillRef =
    inquiry.waybillNumber ??
    inquiry.waybillIdentifier ??
    inquiry.trackingRef;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Delivery Receipt preview"
    >
      <style>{`
        @page {
          size: portrait;
          margin: 14mm;
        }

        @media print {
          body * {
            visibility: hidden !important;
          }

          #logistics-delivery-receipt,
          #logistics-delivery-receipt * {
            visibility: visible !important;
          }

          #logistics-delivery-receipt {
            position: fixed;
            inset: 0;
            width: 100%;
            padding: 24px;
            background: white;
            color: #0f172a;
          }

          .logistics-receipt-actions {
            display: none !important;
          }
        }
      `}</style>

      <div className="w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 shadow-2xl sm:p-7">
        <article
          id="logistics-delivery-receipt"
          className="border border-slate-300 bg-white p-6 sm:p-9"
        >
          <header className="mb-7 flex items-start justify-between gap-6 border-b-2 border-[#1A2B4A] pb-5">
            <div>
              <div className="font-syne text-2xl font-extrabold tracking-tight text-[#1A2B4A]">
                ENTER-FLOW
              </div>

              <div className="font-dm mt-5 text-base font-extrabold tracking-wide text-slate-900">
                DELIVERY RECEIPT
              </div>
            </div>

            <div className="text-right">
              <div className="font-dm text-[10px] font-bold uppercase tracking-wider text-slate-500">
                DR Number
              </div>

              <div className="font-mono-jb mt-1 text-xl font-bold text-[#1A2B4A]">
                {inquiry.deliveryReceiptNumber}
              </div>

              <div className="font-dm mt-2 text-xs text-slate-600">
                Date: {formatDate(inquiry.deliveryReceiptGeneratedAt)}
              </div>
            </div>
          </header>

          <div className="grid grid-cols-2 gap-x-8 gap-y-5">
            <ReceiptField label="JO Number" value={orderReference(inquiry)} />
            <ReceiptField label="PO Number" value={poReference(inquiry)} />
            <ReceiptField label="Customer" value={inquiry.clientName} />
            <ReceiptField
              label="Delivery Method"
              value={
                inquiry.deliveryMethod ?? "Delivery method not specified"
              }
            />
            <ReceiptField
              label="Delivery Date"
              value={formatDate(deliveryDate(inquiry))}
            />
            <ReceiptField
              label="Waybill / Reference"
              value={waybillRef ?? "—"}
            />
          </div>

          <div className="mt-8 overflow-hidden border-y border-slate-300">
            <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 font-dm text-[10px] font-bold uppercase tracking-wider text-slate-600">
              Items
            </div>

            <div className="grid grid-cols-[1fr_90px] gap-3 border-b border-slate-200 px-3 py-2 font-dm text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <span>Description</span>
              <span className="text-right">Quantity</span>
            </div>

            {inquiry.products.map((product) => (
              <div
                key={product.id}
                className="grid grid-cols-[1fr_90px] gap-3 px-3 py-3 font-dm text-sm text-slate-800"
              >
                <span>{productName(product)}</span>
                <span className="text-right">{product.qty}</span>
              </div>
            ))}

            <div className="flex flex-wrap justify-between gap-2 border-t border-slate-200 bg-slate-50 px-3 py-3 font-dm text-sm font-bold text-slate-900">
              <span>Total Quantity: {quantity(inquiry)}</span>
              {amount !== undefined && (
                <span>Amount: {currency(amount)}</span>
              )}
            </div>
          </div>

          <div className="mt-14 grid grid-cols-2 gap-12 font-dm text-xs text-slate-700">
            <div className="border-t border-slate-500 pt-2">
              Received By / Signature
            </div>
            <div className="border-t border-slate-500 pt-2">
              Date Received
            </div>
          </div>
        </article>

        <div className="logistics-receipt-actions mt-5 flex flex-wrap justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-md border border-slate-300 px-4 py-2 font-dm text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>

          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-md bg-[#1A2B4A] px-4 py-2 font-dm text-sm font-bold text-white hover:bg-[#263d62]"
          >
            <Printer size={15} />
            PRINT DELIVERY RECEIPT
          </button>
        </div>
      </div>
    </div>
  );
}

function SignedReceiptViewer({
  dataUrl,
  fileName,
  onClose,
}: {
  dataUrl?: string;
  fileName?: string;
  onClose: () => void;
}) {
  if (!dataUrl) return null;

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Signed Delivery Receipt"
    >
      <div className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl bg-white">
        <header className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
          <div>
            <div className="font-syne text-[15px] font-bold text-slate-900">
              Signed Delivery Receipt
            </div>

            <div className="font-dm mt-0.5 text-xs text-slate-500">
              {fileName ?? "Signed Delivery Receipt"}
            </div>
          </div>

          <button
            onClick={onClose}
            aria-label="Close signed receipt"
            className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-slate-100"
          >
            <X size={16} />
          </button>
        </header>

        <div className="flex min-h-0 flex-1 items-center justify-center bg-slate-100 p-3">
          {dataUrl.startsWith("data:image/") ? (
            <img
              src={dataUrl}
              alt={fileName ?? "Signed Delivery Receipt"}
              className="max-h-full max-w-full object-contain"
            />
          ) : dataUrl.startsWith("data:application/pdf") ? (
            <iframe
              src={dataUrl}
              title={fileName ?? "Signed Delivery Receipt"}
              className="h-full w-full bg-white"
            />
          ) : (
            <div className="rounded-md border border-slate-300 bg-white px-4 py-2 font-dm text-sm text-slate-600">
              Preview is unavailable for this file type.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DeliveryDetailModal({
  inquiry,
  revalidationProtection,
  detailError,
  onRetryDetail,
  onClose,
  onStageSignedDR,
  onSubmitSignedDR,
  onMarkDelivered,
  onSendToClient,
  onTrackingLinkChange,
}: {
  inquiry: LogisticsRecord;
  revalidationProtection?: LogisticsRevalidationProtection;
  detailError?: string;
  onRetryDetail?: () => void;
  onClose: () => void;
  onStageSignedDR: (
    id: string,
    file: File,
    fileDataUrl: string,
  ) => Promise<boolean>;
  onSubmitSignedDR: (id: string) => Promise<boolean>;
  onMarkDelivered: (id: string) => void;
  onSendToClient: (id: string) => void;
  onTrackingLinkChange: (id: string, trackingLink: string) => void;
}) {
  const [uploadingSignedDR, setUploadingSignedDR] = useState(false);
  const [submitSignedDRConfirmationOpen, setSubmitSignedDRConfirmationOpen] =
    useState(false);
  const [receiptPreviewOpen, setReceiptPreviewOpen] = useState(false);
  const [printReceiptOnOpen, setPrintReceiptOnOpen] = useState(false);
  const [signedReceiptOpen, setSignedReceiptOpen] = useState(false);
  const [pendingSignedReceiptOpen, setPendingSignedReceiptOpen] =
    useState(false);

  const readOnly = Boolean(inquiry.shipment);
  useLogisticsRevalidationLock(
    revalidationProtection,
    readOnly && (uploadingSignedDR || submitSignedDRConfirmationOpen || receiptPreviewOpen ||
      printReceiptOnOpen || signedReceiptOpen || pendingSignedReceiptOpen),
    "delivery-detail-dialog",
  );
  const unavailableReason = "Unavailable: no approved Logistics mutation API is connected.";
  const signedDRReceived = isDemoLogisticsRecord(inquiry) && hasValidSignedDeliveryReceipt(inquiry);
  const delivered = isDelivered(inquiry);
  const status = stageStatus(inquiry);

  const itemNames = inquiry.shipment
      ? inquiry.shipment.itemNames ?? "\u2014"
      : inquiry.products.map(productName).join(", ") || "\u2014";

  const waybillRef =
    inquiry.waybillNumber ??
    inquiry.waybillIdentifier ??
    inquiry.trackingRef;

  const paymentCycleActive = inquiry.shipment
    ? Boolean(
        inquiry.shipment.signedReceiptDocumentId &&
        inquiry.shipment.signedReceiptReceivedAt &&
        inquiry.shipment.paymentCycleStartedAt &&
        inquiry.shipment.invoiceDueDate
      )
    : signedDRReceived &&
      Boolean(inquiry.paymentCycleStartedAt) &&
      inquiry.paymentCycleStartedAt === inquiry.signedDeliveryReceiptReceivedAt;

  const stageSignedDR = async (file: File) => {
    if (readOnly || uploadingSignedDR) return;

    setUploadingSignedDR(true);

    try {
      const fileDataUrl = await readFileAsDataUrl(file);

      await onStageSignedDR(
        inquiry.id,
        file,
        fileDataUrl,
      );
    } catch (error) {
      toast.error("Could not prepare the signed Delivery Receipt", {
        description:
          error instanceof Error ? error.message : "Please try again.",
      });
    } finally {
      setUploadingSignedDR(false);
    }
  };

  const confirmSignedDRSubmission = async () => {
    if (
      readOnly ||
      !inquiry.pendingSignedDeliveryReceiptFileName ||
      uploadingSignedDR
    ) {
      return;
    }

    setUploadingSignedDR(true);

    try {
      const submitted = await onSubmitSignedDR(inquiry.id);

      if (submitted) {
        setSubmitSignedDRConfirmationOpen(false);
      }
    } finally {
      setUploadingSignedDR(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="Delivery details" className="fixed inset-0 z-50 flex items-stretch justify-center bg-slate-950/60">
      <div
        className="h-full w-full overflow-auto bg-[#F4F6F9]"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-slate-200/70 bg-white px-5 py-4 sm:px-8">
          <div className="min-w-0">
            <button
              onClick={onClose}
              className="font-dm mb-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft size={13} />
              Back to Logistics
            </button>

            <h1 className="font-syne text-xl font-extrabold text-[#1A2B4A] sm:text-2xl">
              DELIVERY DETAILS
            </h1>

            <p className="font-dm mt-1 truncate text-xs text-slate-500">
              {inquiry.clientName} · {orderReference(inquiry)}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span
              className={`rounded-full px-3 py-1.5 font-dm text-[10px] font-extrabold ring-1 ring-inset ${status.tone}`}
            >
              {status.label}
            </span>

            {(readOnly || (!delivered && inquiry.deliveryMethod === "Company Vehicle")) && (
              <>
      {inquiry.shipment ? (
        <LiveDeliveryStatusAction
          shipment={inquiry.shipment}
          revalidationProtection={revalidationProtection}
          className={"hidden items-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50 sm:inline-flex"}
        />
      ) : (
        <button
                disabled={readOnly}
                title={readOnly ? unavailableReason : undefined}
                onClick={() => onMarkDelivered(inquiry.id)}
                className="hidden items-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50 sm:inline-flex"
              >
                <Truck size={14} />
                MARK DELIVERED
              </button>
      )}
    </>
            )}

            <button
              onClick={onClose}
              aria-label="Close delivery details"
              className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {readOnly && detailError && (
          <div role="alert" className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3 font-dm text-xs text-amber-950 sm:px-8">
            <span>Refresh failed. Showing the last confirmed delivery details. {detailError}</span>
            <button type="button" onClick={onRetryDetail} className="shrink-0 rounded-md border border-amber-300 bg-white px-3 py-1.5 font-bold">Retry shipment detail</button>
          </div>
        )}

        <div className="mx-auto grid max-w-7xl gap-5 px-5 py-6 sm:px-8 lg:grid-cols-2">
          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm lg:col-span-2">
            <div className="mb-5 flex items-center gap-2">
              <Truck size={17} className="text-[#1A2B4A]" />
              <h2 className="font-syne text-sm font-bold text-slate-900">
                DELIVERY DETAILS
              </h2>
            </div>

            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
              <ReceiptField
                label="JO Number"
                value={orderReference(inquiry)}
              />
              <ReceiptField
                label="PO Number"
                value={poReference(inquiry)}
              />
              <ReceiptField
                label="Customer"
                value={inquiry.clientName}
              />
              <ReceiptField
                label="Delivery Method"
                value={
                  inquiry.deliveryMethod ??
                  "Delivery method not specified"
                }
              />
              <ReceiptField label="Item(s)" value={itemNames} />
              <ReceiptField
                label="Quantity"
                value={quantity(inquiry) === undefined ? "\u2014" : `${quantity(inquiry)} pcs`}
              />
              <ReceiptField
                label="Waybill / Reference"
                value={waybillRef ?? "—"}
              />
              <ReceiptField
                label="Delivery Date"
                value={formatDate(inquiry.shipment ? inquiry.shipment.deliveredAt ?? undefined : deliveryDate(inquiry))}
              />
              <ReceiptField
                label="Delivery Status"
                value={status.label}
              />

              {logisticsInvoiceReference(inquiry) && (
                <ReceiptField
                  label="SI / Invoice No."
                  value={logisticsInvoiceReference(inquiry) ?? "\u2014"}
                />
              )}

              {logisticsInvoiceAmount(inquiry) !== undefined && (
                <ReceiptField
                  label="Invoice Amount"
                  value={currency(logisticsInvoiceAmount(inquiry)) ?? "\u2014"}
                />
              )}
            </div>



            {(readOnly || (!delivered && inquiry.deliveryMethod === "Company Vehicle")) && (
                <>
      {inquiry.shipment ? (
        <LiveDeliveryStatusAction
          shipment={inquiry.shipment}
          revalidationProtection={revalidationProtection}
          className={"mt-5 inline-flex items-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2.5 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50 sm:hidden"}
        />
      ) : (
        <button
                  disabled={readOnly}
                  title={readOnly ? unavailableReason : undefined}
                  onClick={() => onMarkDelivered(inquiry.id)}
                  className="mt-5 inline-flex items-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2.5 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50 sm:hidden"
                >
                  <Truck size={14} />
                  MARK DELIVERED
                </button>
      )}
    </>
              )}
          </section>

          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <FileText size={16} className="text-[#1A2B4A]" />
              <h2 className="font-syne text-sm font-bold text-slate-900">
                DELIVERY RECEIPT
              </h2>
            </div>

            {readOnly || inquiry.deliveryReceiptNumber ? (
              <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-mono-jb text-base font-bold text-[#1A2B4A]">
                    {inquiry.deliveryReceiptNumber ?? "Unavailable"}
                  </div>

                  <span className="rounded-full bg-blue-100 px-2.5 py-1 font-dm text-[10px] font-extrabold text-blue-800">
                    {readOnly && !inquiry.deliveryReceiptGeneratedAt ? "Unavailable" : "GENERATED"}
                  </span>
                </div>

                <div className="font-dm mt-2 text-xs text-slate-600">
                  Generated{" "}
                  {formatDate(
                    inquiry.deliveryReceiptGeneratedAt,
                    true,
                  )}
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    disabled={readOnly && !inquiry.shipment?.receiptDocumentId}
                    title={readOnly && !inquiry.shipment?.receiptDocumentId
          ? "Official receipt unavailable."
          : undefined}
                    onClick={() => {
        setPrintReceiptOnOpen(false);
        setReceiptPreviewOpen(true);
      }}
                    className="inline-flex items-center gap-2 rounded-md border border-blue-200 bg-white px-3 py-2 font-dm text-xs font-bold text-[#1A2B4A] hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <FileText size={13} />
                    VIEW DELIVERY RECEIPT
                  </button>

                  <button
                    disabled={readOnly && !inquiry.shipment?.receiptDocumentId}
                    title={readOnly && !inquiry.shipment?.receiptDocumentId
          ? "Official receipt unavailable."
          : undefined}
                    onClick={() => {
        if (inquiry.shipment) {
          void openOfficialLogisticsReceipt(inquiry.shipment);
          return;
        }

        (() => {
                      setPrintReceiptOnOpen(true);
                      setReceiptPreviewOpen(true);
                    })();
      }}
                    className="inline-flex items-center gap-2 rounded-md bg-[#1A2B4A] px-3 py-2 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Printer size={13} />
                    PRINT DELIVERY RECEIPT
                  </button>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4">
                <div className="font-dm text-sm font-bold text-slate-800">
                  Pending Accounting Generation
                </div>

                <p className="font-dm mt-1 text-xs text-slate-500">
                  Logistics does not generate Delivery Receipts. Once
                  Accounting generates the DR, it will appear here.
                </p>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <Truck size={16} className="text-[#1A2B4A]" />
              <h2 className="font-syne text-sm font-bold text-slate-900">
                TRACKING
              </h2>
            </div>

            <label className="font-dm mb-1.5 block text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Tracking Link
            </label>

            {inquiry.shipment ? (
              <LiveLogisticsTracking
                key={inquiry.shipment.id}
                shipment={inquiry.shipment}
                revalidationProtection={revalidationProtection}
              />
            ) : (
              <input
              type="url"
              disabled={readOnly}
              value={inquiry.deliveryTrackingLink ?? ""}
              onChange={(event) =>
                onTrackingLinkChange(
                  inquiry.id,
                  event.target.value,
                )
              }
              placeholder="https://..."
              aria-label="Tracking link"
              className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-mono-jb text-sm text-[#1A2B4A] outline-none focus:border-[#1A2B4A] focus:ring-2 focus:ring-[#1A2B4A]/10"
            />
            )}

            <div className="font-dm mt-3 text-[11px] text-slate-500">
              {readOnly ? "Save the tracking link without changing delivery status." : "Tracking updates are saved to this delivery."}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <Send size={16} className="text-[#1A2B4A]" />
              <h2 className="font-syne text-sm font-bold text-slate-900">
                SEND TO CLIENT
              </h2>
            </div>

            {inquiry.deliveryReceiptSentAt ? (
              <div className="rounded-lg border border-green-200 bg-green-50 p-4">
                <div className="flex items-center gap-2 font-dm text-sm font-extrabold text-green-800">
                  <CheckCircle2 size={16} />
                  DR &amp; TRACKING SENT
                </div>

                <div className="font-dm mt-2 text-xs text-green-900">
                  Sent{" "}
                  {formatDate(
                    inquiry.deliveryReceiptSentAt,
                    true,
                  )}
                </div>

                <div className="font-dm mt-1 text-xs text-slate-600">
                  This delivery has already been sent to the client.
                </div>

              </div>
            ) : readOnly || inquiry.deliveryReceiptNumber ? (
              <>
                <div className="font-dm mb-3 text-xs text-slate-600">
                  Sends {inquiry.deliveryReceiptNumber}, tracking
                  details, and order reference{" "}
                  {orderReference(inquiry)} to the client.
                </div>

                {inquiry.shipment ? (
      <LiveSendReceiptToClient
        key={inquiry.shipment.id}
        shipment={inquiry.shipment}
        revalidationProtection={revalidationProtection}
      />
    ) : (
      <button
                  disabled={readOnly}
                  title={readOnly ? unavailableReason : undefined}
                  onClick={() => onSendToClient(inquiry.id)}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-700 px-4 py-3 font-dm text-xs font-extrabold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send size={14} />
                  SEND DR &amp; TRACKING TO CLIENT
                </button>
    )}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 font-dm text-xs text-slate-600">
                Sending is available after Accounting generates the
                Delivery Receipt.
              </div>
            )}
          </section>

          <>
    {inquiry.shipment ? (
      <LiveSignedReceiptPreparation
        key={inquiry.shipment.id}
        shipment={inquiry.shipment}
        revalidationProtection={revalidationProtection}
      />
    ) : (
      <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <div className="mb-4 flex items-center gap-2">
              <FileCheck2 size={16} className="text-[#1A2B4A]" />
              <h2 className="font-syne text-sm font-bold text-slate-900">
                SIGNED DELIVERY RECEIPT
              </h2>
            </div>

            {readOnly ? (
              <div className="space-y-3 font-dm text-xs text-slate-600">
                <p>Signed receipt files and receipt submission status are unavailable in the shipment API.</p>
                <div className="flex flex-wrap gap-2">
                  {["VIEW SIGNED DR", "UPLOAD SIGNED DELIVERY RECEIPT", "SUBMIT SIGNED DR"].map(label => (
                    <button key={label} type="button" disabled title={unavailableReason} className="rounded-md border border-slate-300 px-3 py-2 font-bold disabled:cursor-not-allowed disabled:opacity-50">{label}</button>
                  ))}
                </div>
              </div>
            ) : signedDRReceived ? (
              <div className="rounded-lg border border-green-200 bg-green-50 p-4">
                <div className="flex items-center gap-2 font-dm text-sm font-extrabold text-green-800">
                  <CheckCircle2 size={16} />
                  SIGNED DR RECEIVED
                </div>

                <div className="font-dm mt-3 space-y-1 text-xs text-slate-700">
                  <div>
                    Submitted by:{" "}
                    <span className="font-semibold">
                      {inquiry.signedDeliveryReceiptSubmittedBy ??
                        "—"}
                    </span>
                  </div>

                  <div>
                    Received:{" "}
                    <span className="font-semibold">
                      {formatDate(
                        inquiry.signedDeliveryReceiptReceivedAt,
                        true,
                      )}
                    </span>
                  </div>

                  <div className="break-all">
                    {inquiry.signedDeliveryReceiptFileName}
                  </div>
                </div>

                {inquiry.signedDeliveryReceiptDataUrl && (
                  <button
                    onClick={() => setSignedReceiptOpen(true)}
                    className="mt-3 inline-flex items-center gap-2 rounded-md border border-green-300 bg-white px-3 py-2 font-dm text-xs font-bold text-green-900 hover:bg-green-100"
                  >
                    <FileText size={13} />
                    VIEW SIGNED DR
                  </button>
                )}
              </div>
            ) : inquiry.deliveryReceiptNumber ? (
              <>
                <p className="font-dm mb-3 text-xs text-slate-500">
                  Upload the signed copy received for{" "}
                  {inquiry.deliveryReceiptNumber}. Client and
                  Logistics uploads share the same receipt state.
                </p>

                {inquiry.pendingSignedDeliveryReceiptFileName && (
                  <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <div className="font-dm text-sm font-extrabold text-amber-900">
                      SIGNED DR UPLOADED — PENDING SUBMISSION
                    </div>

                    <div className="font-dm mt-2 break-all text-xs text-slate-700">
                      {inquiry.pendingSignedDeliveryReceiptFileName}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {inquiry.pendingSignedDeliveryReceiptDataUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingSignedReceiptOpen(true)
                          }
                          className="inline-flex items-center gap-2 rounded-md border border-amber-300 bg-white px-3 py-2 font-dm text-xs font-bold text-amber-900 hover:bg-amber-100"
                        >
                          <FileText size={13} />
                          VIEW SIGNED DR
                        </button>
                      )}

                      <button
                        onClick={() =>
                          setSubmitSignedDRConfirmationOpen(true)
                        }
                        disabled={
                          uploadingSignedDR ||
                          !inquiry.pendingSignedDeliveryReceiptDataUrl
                        }
                        className="inline-flex rounded-md bg-[#1A2B4A] px-4 py-2.5 font-dm text-xs font-extrabold text-white hover:bg-[#263d62] disabled:cursor-wait disabled:opacity-60"
                      >
                        SUBMIT SIGNED DR
                      </button>
                    </div>
                  </div>
                )}

                {inquiry.pendingSignedDeliveryReceiptFileName ? (
                  <label className="inline-flex w-fit cursor-pointer items-center gap-2 rounded-md border border-slate-300 bg-white px-3 py-2 font-dm text-xs font-bold text-slate-700 hover:bg-slate-50">
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="hidden"
                      disabled={uploadingSignedDR}
                      onChange={(event) => {
                        const file =
                          event.currentTarget.files?.[0];
                        const input = event.currentTarget;

                        input.value = "";

                        if (!file || uploadingSignedDR) return;

                        void stageSignedDR(file);
                      }}
                    />

                    <FileCheck2 size={15} />
                    {uploadingSignedDR
                      ? "REPLACING FILE..."
                      : "REPLACE FILE"}
                  </label>
                ) : (
                  <label className="flex min-h-32 cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center transition hover:bg-slate-100">
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="hidden"
                      disabled={uploadingSignedDR}
                      onChange={(event) => {
                        const file =
                          event.currentTarget.files?.[0];
                        const input = event.currentTarget;

                        input.value = "";

                        if (!file || uploadingSignedDR) return;

                        void stageSignedDR(file);
                      }}
                    />

                    <FileCheck2
                      size={21}
                      className="text-slate-500"
                    />

                    <span className="font-dm text-xs font-bold text-slate-700">
                      {uploadingSignedDR
                        ? "UPLOADING SIGNED DELIVERY RECEIPT..."
                        : "UPLOAD SIGNED DELIVERY RECEIPT"}
                    </span>

                    <span className="font-dm text-[10px] text-slate-500">
                      PDF, JPG, or PNG
                    </span>
                  </label>
                )}
              </>
            ) : (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 font-dm text-xs text-slate-600">
                A signed copy can be uploaded after the
                accountant-generated DR is available.
              </div>
            )}
          </section>
    )}
  </>

          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm lg:col-span-2">
            <div className="mb-4 flex items-center gap-2">
              <Clock3 size={16} className="text-[#1A2B4A]" />
              <h2 className="font-syne text-sm font-bold text-slate-900">
                FULFILLMENT
              </h2>
            </div>

            {readOnly ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <ReceiptField label="Fulfillment Completed" value={inquiry.fulfillmentCompletedAt?formatDate(inquiry.fulfillmentCompletedAt,true):'Awaiting signed receipt coverage'} />
                <ReceiptField label="Payment Cycle Started" value={formatDate(inquiry.paymentCycleStartedAt,true)} />
                <ReceiptField label="Payment Due" value={inquiry.invoiceDueDate??'—'} />
              </div>
            ) : signedDRReceived &&
            inquiry.fulfillmentCompletedAt ===
              inquiry.signedDeliveryReceiptReceivedAt ? (
              <div className="rounded-lg border border-green-200 bg-green-50 p-4">
                <div className="flex items-center gap-2 font-dm text-sm font-extrabold text-green-800">
                  <CheckCircle2 size={16} />
                  FULFILLMENT COMPLETED
                </div>

                <div className="font-dm mt-2 text-xs text-slate-600">
                  Signed DR received{" "}
                  {formatDate(
                    inquiry.signedDeliveryReceiptReceivedAt,
                    true,
                  )}
                </div>

                {paymentCycleActive && (
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    <ReceiptField
                      label="Payment Cycle Started"
                      value={formatDate(
                        inquiry.paymentCycleStartedAt,
                        true,
                      )}
                    />

                    <ReceiptField
                      label="Payment Due"
                      value={inquiry.invoiceDueDate ?? "—"}
                    />
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 font-dm text-xs text-slate-600">
                Fulfillment is completed automatically when a valid
                signed Delivery Receipt is received.
              </div>
            )}
          </section>
        </div>
      </div>

      {receiptPreviewOpen && (
        inquiry.shipment ? (
          <LiveLogisticsReceiptPreview
    inquiry={inquiry}
    onClose={() => setReceiptPreviewOpen(false)}
  />
        ) : isDemoLogisticsRecord(inquiry) ? (
          <DeliveryReceiptPreview
            inquiry={inquiry}
            onClose={() => setReceiptPreviewOpen(false)}
            printOnOpen={printReceiptOnOpen}
          />
        ) : null
      )}

      {signedReceiptOpen && (
        <SignedReceiptViewer
          dataUrl={inquiry.signedDeliveryReceiptDataUrl}
          fileName={inquiry.signedDeliveryReceiptFileName}
          onClose={() => setSignedReceiptOpen(false)}
        />
      )}

      {pendingSignedReceiptOpen && (
        <SignedReceiptViewer
          dataUrl={inquiry.pendingSignedDeliveryReceiptDataUrl}
          fileName={inquiry.pendingSignedDeliveryReceiptFileName}
          onClose={() => setPendingSignedReceiptOpen(false)}
        />
      )}

      <AlertDialog
        open={submitSignedDRConfirmationOpen}
        onOpenChange={(open) => {
          if (!uploadingSignedDR) {
            setSubmitSignedDRConfirmationOpen(open);
          }
        }}
      >
        <AlertDialogContent
          onEscapeKeyDown={(event) => {
            if (uploadingSignedDR) {
              event.preventDefault();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle className="font-syne text-[#1A2B4A]">
              SUBMIT SIGNED DELIVERY RECEIPT?
            </AlertDialogTitle>

            <AlertDialogDescription className="font-dm text-slate-600">
              Confirming will make this file the official Signed
              Delivery Receipt and complete delivery for this order.
            </AlertDialogDescription>
          </AlertDialogHeader>

          {inquiry.pendingSignedDeliveryReceiptFileName && (
            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4">
              <div className="font-dm text-sm text-slate-700">
                <span className="font-bold">JO:</span>{" "}
                {orderReference(inquiry)}
              </div>

              <div className="font-dm text-sm text-slate-700">
                <span className="font-bold">DR:</span>{" "}
                {inquiry.deliveryReceiptNumber}
              </div>

              <div className="font-dm break-all text-xs text-slate-600">
                {inquiry.pendingSignedDeliveryReceiptFileName}
              </div>

              {inquiry.pendingSignedDeliveryReceiptDataUrl?.startsWith(
                "data:image/",
              ) ? (
                <img
                  src={inquiry.pendingSignedDeliveryReceiptDataUrl}
                  alt="Pending signed Delivery Receipt preview"
                  className="max-h-64 w-full rounded border border-slate-200 bg-white object-contain"
                />
              ) : inquiry.pendingSignedDeliveryReceiptDataUrl?.startsWith(
                  "data:application/pdf",
                ) ? (
                <iframe
                  src={inquiry.pendingSignedDeliveryReceiptDataUrl}
                  title="Pending signed Delivery Receipt preview"
                  className="h-64 w-full rounded border border-slate-200 bg-white"
                />
              ) : (
                <div className="rounded border border-slate-200 bg-white p-4 font-dm text-xs text-slate-600">
                  Preview is unavailable for this file type.
                </div>
              )}
            </div>
          )}

          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={uploadingSignedDR}
              className="font-dm"
            >
              CANCEL
            </AlertDialogCancel>

            <AlertDialogAction
              disabled={
                uploadingSignedDR ||
                !inquiry.pendingSignedDeliveryReceiptFileName ||
                !inquiry.pendingSignedDeliveryReceiptDataUrl
              }
              className="font-dm bg-[#1A2B4A] text-white hover:bg-[#263d62]"
              onClick={(event) => {
                event.preventDefault();
                void confirmSignedDRSubmission();
              }}
            >
              {uploadingSignedDR
                ? "SUBMITTING..."
                : "CONFIRM / SUBMIT SIGNED DR"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

export function LogisticsActiveJobs({ onBack }: { onBack: () => void }) {
  const { mode } = useSession();
  return mode === 'real' ? <RealLogisticsActiveJobs onBack={onBack} /> : <DemoLogisticsActiveJobs onBack={onBack} />;
}

function DemoLogisticsActiveJobs({
  onBack,
}: {
  onBack: () => void;
}) {
  const { mode } = useSession();
  const realMode = mode === "real";
  const [query, setQuery] = useState("");

  const { inquiriesByStage } = useOrders();

  const activeJobs = useMemo(
    () =>
      realMode ? [] : inquiriesByStage([
        "jo",
        "in_production",
        "quality_inspection",
      ]),
    [realMode, inquiriesByStage],
  );

  const normalizedQuery = query.trim().toLocaleLowerCase();

  const visibleJobs = useMemo(
    () =>
      activeJobs.filter((inquiry) => {
        if (!normalizedQuery) return true;

        const searchableValues = [
          inquiry.joNumber ?? `JO-${inquiry.code}`,
          inquiry.code,
          inquiry.clientName,
          inquiry.dueDate ?? "",
          stageLabel[inquiry.stage],
          ...inquiry.products.flatMap((product) => [
            product.type,
            product.filterName ?? "",
            product.oem ?? "",
          ]),
        ];

        return searchableValues.some((value) =>
          value.toLocaleLowerCase().includes(normalizedQuery),
        );
      }),
    [activeJobs, normalizedQuery],
  );

  return (
    <div
      className="flex-1 h-full overflow-auto"
      style={{ backgroundColor: "#F4F6F9" }}
    >
      <header className="sticky top-0 z-10 border-b border-slate-200/70 bg-white px-4 py-4 sm:px-8">
        <button
          onClick={onBack}
          className="font-dm mb-2 inline-flex items-center gap-1.5 hover:underline"
          style={{
            fontSize: 12,
            color: "#64748B",
            fontWeight: 500,
          }}
        >
          <ArrowLeft size={14} />
          Back to Logistics Dashboard
        </button>

        <h1
          className="font-syne"
          style={{
            fontSize: 26,
            fontWeight: 650,
            color: "#0F172A",
            lineHeight: 1.2,
          }}
        >
          Active Jobs
        </h1>

        <p
          className="font-dm mt-1"
          style={{
            fontSize: 13,
            color: "#64748B",
          }}
        >
          Read-only view of active job orders
        </p>
      </header>

      <div className="flex flex-col gap-4 px-4 py-5 sm:px-8 sm:py-6">
        <div className="relative w-full max-w-md">
          <Search
            size={16}
            className="absolute left-3 top-1/2 -translate-y-1/2"
            style={{ color: "#94A3B8" }}
            aria-hidden
          />

          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search JO, client, or product..."
            aria-label="Search active jobs"
            className="font-dm w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-4 outline-none focus:border-slate-400"
            style={{ fontSize: 13 }}
          />
        </div>

        <div
          className="overflow-x-auto rounded-xl border border-slate-200/70 bg-white"
          style={{
            boxShadow: "0 1px 2px rgba(15,23,42,0.04)",
          }}
        >
          <table className="w-full min-w-[900px]">
            <thead style={{ backgroundColor: "#F4F6F9" }}>
              <tr>
                {[
                  "JO Code",
                  "Client",
                  "Product / Item",
                  "Qty",
                  "Current Stage",
                  "Due Date",
                  "Current Status",
                ].map((heading) => (
                  <th
                    key={heading}
                    className="font-dm px-4 py-3 text-left"
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: "#64748B",
                      letterSpacing: 0.2,
                      textTransform: "uppercase",
                    }}
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {visibleJobs.map((inquiry) => {
                const currentStage =
                  inquiry.currentStage === undefined
                    ? stageLabel[inquiry.stage]
                    : JO_PRODUCTION_STAGES[
                        Math.min(
                          inquiry.currentStage,
                          JO_PRODUCTION_STAGES.length - 1,
                        )
                      ];

                const statusColors =
                  stageColor[inquiry.stage] ??
                  stageColor.in_production;

                return (
                  <tr
                    key={inquiry.id}
                    className="border-t border-slate-200/70"
                  >
                    <td
                      className="whitespace-nowrap px-4 py-3 font-dm"
                      style={{
                        fontSize: 12,
                        fontWeight: 600,
                        color: "#1A2B4A",
                      }}
                    >
                      {inquiry.joNumber ?? `JO-${inquiry.code}`}
                    </td>

                    <td
                      className="px-4 py-3 font-dm"
                      style={{
                        fontSize: 13,
                        fontWeight: 500,
                        color: "#0F172A",
                      }}
                    >
                      {inquiry.clientName}
                    </td>

                    <td
                      className="px-4 py-3 font-dm"
                      style={{
                        fontSize: 13,
                        color: "#475569",
                      }}
                    >
                      {inquiry.products
                        .map(
                          (product) =>
                            product.filterName ?? product.type,
                        )
                        .join(", ") || "—"}
                    </td>

                    <td
                      className="whitespace-nowrap px-4 py-3 font-dm"
                      style={{
                        fontSize: 13,
                        color: "#475569",
                      }}
                    >
                      {inquiry.products.reduce(
                        (total, product) => total + product.qty,
                        0,
                      )}
                    </td>

                    <td
                      className="whitespace-nowrap px-4 py-3 font-dm"
                      style={{
                        fontSize: 13,
                        color: "#475569",
                      }}
                    >
                      {currentStage}
                    </td>

                    <td
                      className="whitespace-nowrap px-4 py-3 font-dm"
                      style={{
                        fontSize: 13,
                        color: "#475569",
                      }}
                    >
                      {inquiry.dueDate ?? "—"}
                    </td>

                    <td className="px-4 py-3">
                      <span
                        className="whitespace-nowrap rounded-full px-2.5 py-1 font-dm"
                        style={{
                          fontSize: 11,
                          fontWeight: 500,
                          backgroundColor: statusColors.bg,
                          color: statusColors.fg,
                        }}
                      >
                        {stageLabel[inquiry.stage]}
                      </span>
                    </td>
                  </tr>
                );
              })}

              {visibleJobs.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center font-dm"
                    style={{
                      fontSize: 12,
                      color: "#94A3B8",
                    }}
                  >
                    {realMode
                      ? "Active job records are unavailable. No approved Job Order API is connected for Logistics."
                      : "No active jobs match your search."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function LogisticsPage({targetDeliveryId}:{targetDeliveryId?:string}) {
  const { mode } = useSession();
  const realMode = mode === "real";
  const [openId, setOpenId] = useState<string | null>(targetDeliveryId ?? null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<LogisticsView>("active");
  const [activeDateFilter, setActiveDateFilter] =
    useState<DateFilter>("all");
  const [historyDateFilter, setHistoryDateFilter] =
    useState<DateFilter>("all");

  const {
    inquiriesByStage,
    updateInquiry,
    markDeliveryReceiptSent,
    savePendingSignedDeliveryReceipt,
    submitPendingSignedDeliveryReceipt,
  } = useOrders();

  const { push: pushNotif } = useNotifications();

  const sendInProgress = useRef(new Set<string>());
  const [debouncedQuery,setDebouncedQuery]=useState('');
  const [pages,setPages]=useState({active:1,history:1});
  const [statuses,setStatuses]=useState({active:'',history:''});
  const dateFilter=view==='active'?activeDateFilter:historyDateFilter;
  useEffect(()=>{if(query.trim()===debouncedQuery)return;const timer=setTimeout(()=>{setDebouncedQuery(query.trim());setPages({active:1,history:1});},300);return()=>clearTimeout(timer);},[query,debouncedQuery]);
  const remote = useRealLogisticsShipments(realMode, openId, {view,page:pages[view],pageSize:10,q:debouncedQuery,status:statuses[view],dateFilter});

  useEffect(()=>{if(realMode&&targetDeliveryId){setOpenId(targetDeliveryId);setPages({active:1,history:1});}},[realMode,targetDeliveryId]);
  useEffect(()=>{if(realMode&&targetDeliveryId&&openId===targetDeliveryId&&remote.detail)setView(isCompletedLogisticsShipment(remote.detail)?'history':'active');},[realMode,targetDeliveryId,openId,remote.detail]);

  useEffect(()=>{if(realMode&&!remote.loading&&!remote.error&&remote.page!==pages[view])setPages(p=>({...p,[view]:remote.page}));},[realMode,remote.loading,remote.error,remote.page,view,pages]);

  const deliveryInquiries = useMemo<LogisticsRecord[]>(
    () =>
      realMode ? remote.rows.map(toEnrichedLogisticsRecord) : inquiriesByStage([...deliveryStages])
        .filter(hasReachedLogistics)
        .sort(
          (a, b) =>
            Date.parse(deliveryDate(b)) -
            Date.parse(deliveryDate(a)),
        ),
    [realMode, remote.rows, inquiriesByStage],
  );

  const activeInquiries = useMemo(
    () =>
      deliveryInquiries.filter(
        (inquiry) => !isDelivered(inquiry) && (!inquiry.shipment || isActiveLogisticsShipment(inquiry.shipment)),
      ),
    [deliveryInquiries],
  );

  const historyInquiries = useMemo(
    () => deliveryInquiries.filter(isDelivered),
    [deliveryInquiries],
  );

  const visible = useMemo(() => {
    if(realMode) return deliveryInquiries;
    const source =
      view === "active"
        ? activeInquiries
        : historyInquiries;

    const searchTerm = query.trim().toLocaleLowerCase();

    const dateFilter =
      view === "active"
        ? activeDateFilter
        : historyDateFilter;

    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);

    const cutoff = new Date(today);

    if (dateFilter === "7days") {
      cutoff.setDate(cutoff.getDate() - 6);
    }

    if (dateFilter === "30days") {
      cutoff.setDate(cutoff.getDate() - 29);
    }

    return source.filter((inquiry) => {
      const searchableValues = [
        inquiry.joNumber ?? "",
        inquiry.poNumber ?? "",
        inquiry.poFileName ?? "",
        inquiry.invoiceNo ?? "",
        inquiry.deliveryReceiptNumber ?? "",
        inquiry.clientName,
        inquiry.deliveryMethod ?? "",
        inquiry.waybillNumber ?? "",
        inquiry.waybillIdentifier ?? "",
        inquiry.trackingRef ?? "",
        ...inquiry.products.flatMap((product) => [
          product.type,
          product.filterName ?? "",
        ]),
      ];

      const searchOk =
        !searchTerm ||
        searchableValues.some((value) =>
          value.toLocaleLowerCase().includes(searchTerm),
        );

      const rowDate = new Date(deliveryDate(inquiry));

      const dateOk =
        dateFilter === "all" ||
        (!Number.isNaN(rowDate.getTime()) &&
          rowDate >= cutoff &&
          rowDate < tomorrow);

      return searchOk && dateOk;
    });
  }, [
    query,
    view,
    activeDateFilter,
    historyDateFilter,
    activeInquiries,
    historyInquiries,
    realMode, deliveryInquiries,
  ]);

  const selectedInquiry = realMode ? (remote.detail ? toEnrichedLogisticsRecord(remote.detail) : undefined) : deliveryInquiries.find(
    (inquiry) => inquiry.id === openId,
  );

  const handleMarkDelivered = (id: string) => {
    if (realMode) {
      return;
    }
    const inquiry = deliveryInquiries.find(
      (item) => item.id === id,
    );

    if (!inquiry || isDelivered(inquiry)) return;

    const deliveredAt = new Date().toISOString();

    updateInquiry(id, {
      stage: "delivered",
      deliveredDate: deliveredAt,
      waybillLog: [
        ...(inquiry.waybillLog ?? []),
        {
          ts: deliveredAt,
          status: "Delivered",
          note:
            inquiry.trackingRef ??
            inquiry.waybillNumber ??
            "Delivery completed",
        },
      ],
    });

    toast.success("Delivery status updated", {
      description: `${orderReference(inquiry)} marked delivered.`,
    });
  };

  const handleSendToClient = (id: string) => {
    if (realMode) {
      return;
    }
    const inquiry = deliveryInquiries.find(
      (item) => item.id === id,
    );

    if (!inquiry) return;

    if (!inquiry.deliveryReceiptNumber) {
      toast.error(
        "The accountant must generate a Delivery Receipt before sending it to the client.",
      );
      return;
    }

    if (
      inquiry.deliveryReceiptSentAt ||
      sendInProgress.current.has(id)
    ) {
      toast.info(
        "The Delivery Receipt and tracking were already sent for this delivery.",
      );
      return;
    }

    sendInProgress.current.add(id);

    const method =
      inquiry.deliveryMethod ??
      "Delivery method not specified";

    const reference = orderReference(inquiry);

    try {
      pushNotif({
        dept: "logistics",
        title: `Delivery Receipt and tracking: ${reference}`,
        body: `${inquiry.clientName} · ${reference} · ${inquiry.deliveryReceiptNumber} · ${method} · Tracking ${inquiry.trackingRef || "not provided"}${inquiry.deliveryTrackingLink ? ` · ${inquiry.deliveryTrackingLink}` : ""}`,
        link: "logistics",
        recipients: ["client"],
        clientName: inquiry.clientName,
      });

      markDeliveryReceiptSent(
        id,
        inquiry.deliveryTrackingLink,
      );

      toast.success("Delivery Receipt and tracking sent", {
        description: `${inquiry.deliveryReceiptNumber} · ${reference}`,
      });
    } catch (error) {
      toast.error(
        "Could not send Delivery Receipt and tracking",
        {
          description:
            error instanceof Error
              ? error.message
              : "Please try again.",
        },
      );
    } finally {
      sendInProgress.current.delete(id);
    }
  };

  const handleTrackingLinkChange = (
    id: string,
    deliveryTrackingLink: string,
  ) => {
    if (realMode) {
      return;
    }
    updateInquiry(id, { deliveryTrackingLink });
  };

  const handleStageSignedDR = async (
    id: string,
    file: File,
    fileDataUrl: string,
  ): Promise<boolean> => {
    if (realMode) {
      return false;
    }
    try {
      await savePendingSignedDeliveryReceipt(
        id,
        file.name,
        fileDataUrl,
        "Logistics Staff",
      );

      toast.success("Signed Delivery Receipt uploaded", {
        description: `${file.name} · pending submission`,
      });

      return true;
    } catch (error) {
      toast.error(
        "Could not upload the pending Signed Delivery Receipt",
        {
          description:
            error instanceof Error
              ? error.message
              : "Please try again.",
        },
      );

      return false;
    }
  };

  const handleSubmitSignedDR = async (
    id: string,
  ): Promise<boolean> => {
    if (realMode) {
      return false;
    }
    try {
      await submitPendingSignedDeliveryReceipt(id);

      toast.success("Signed Delivery Receipt submitted", {
        description:
          "The official receipt has been saved and delivery completed.",
      });

      return true;
    } catch (error) {
      toast.error(
        "Could not submit the Signed Delivery Receipt",
        {
          description:
            error instanceof Error
              ? error.message
              : "Please try again.",
        },
      );

      return false;
    }
  };

  const selectedDateFilter =
    view === "active"
      ? activeDateFilter
      : historyDateFilter;

  const setSelectedDateFilter = (
    value: DateFilter,
  ) => {
    if (view === "active") {
      setActiveDateFilter(value);
    } else {
      setHistoryDateFilter(value);
    }
  };

  return (
    <main className="flex-1 h-full overflow-auto bg-[#F4F6F9]">
      <Toaster position="bottom-right" richColors />

      <header className="sticky top-0 z-10 flex items-start justify-between border-b border-slate-200/70 bg-white px-5 py-5 sm:px-8">
        <div>
          {view === "history" && (
            <button
              onClick={() => setView("active")}
              className="font-dm mb-1 inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              <ArrowLeft size={13} />
              Back to active deliveries
            </button>
          )}

          <div className="font-dm flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#65748B]">
            <Truck size={14} />
            Delivery operations
          </div>

          <h1 className="font-syne mt-2 text-[26px] font-extrabold leading-tight text-[#1A2B4A]">
            {view === "active"
              ? "LOGISTICS"
              : "DELIVERED HISTORY"}
          </h1>

          <p className="font-dm mt-1 text-[13px] text-slate-600">
            {view === "active"
              ? "Manage Warehouse handoffs, tracking, Delivery Receipts, and signed delivery records."
              : "Delivery records marked delivered."}
          </p>
        </div>

        <div className="flex items-center gap-3">
          {view === "active" && (
            <button
              onClick={() => setView("history")}
              className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 font-dm text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:inline-flex"
            >
              <History size={14} />
              DELIVERED HISTORY
            </button>
          )}

          <NotificationBell />
        </div>
      </header>


      <div className="flex flex-col gap-5 px-5 py-6 sm:px-8 sm:py-8">
        <div className="flex flex-wrap items-center gap-3">
          <label className="relative min-w-[240px] max-w-lg flex-1">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            />

            <input
              value={query}
              onChange={(event) =>
                setQuery(event.target.value)
              }
              placeholder="Search JO, PO, invoice, customer, item..."
              aria-label="Search delivery records"
              className="font-dm w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-[13px] outline-none focus:border-[#1A2B4A] focus:ring-2 focus:ring-[#1A2B4A]/10"
            />
          </label>

          <label className="font-dm flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-500 focus-within:border-[#1A2B4A]/40 focus-within:ring-2 focus-within:ring-[#1A2B4A]/10">
            <span className="font-bold">DATE</span>

            <select
              value={selectedDateFilter}
              onChange={(event) => {setSelectedDateFilter(event.target.value as DateFilter);setPages(p=>({...p,[view]:1}));}}
              className="appearance-none border-0 bg-transparent py-2.5 pl-1 pr-1 font-semibold text-slate-800 outline-none focus:outline-none focus:ring-0"
            >
              <option value="today">Today</option>
              <option value="7days">Last 7 days</option>
              <option value="30days">Last 30 days</option>
              <option value="all">All dates</option>
            </select>
            <ChevronDown aria-hidden="true" size={13} className="pointer-events-none text-slate-400" />
          </label>

          {realMode && <>
            <label className="font-dm flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-500 focus-within:border-[#1A2B4A]/40 focus-within:ring-2 focus-within:ring-[#1A2B4A]/10">
              <span className="font-bold">STATUS</span>
              <select aria-label="Shipment status" value={statuses[view]} onChange={event => {setStatuses(p=>({...p,[view]:event.target.value}));setPages(p=>({...p,[view]:1}));}} className="appearance-none border-0 bg-transparent py-2.5 pl-1 pr-1 font-semibold text-slate-800 outline-none focus:outline-none focus:ring-0">
                <option value="">All statuses</option>
                <option value="pending">Pending</option>
                <option value="in_transit">In transit</option>
                <option value="picked_up">Picked up</option>
                <option value="delivered">Delivered</option>
              </select>
              <ChevronDown aria-hidden="true" size={13} className="pointer-events-none text-slate-400" />
            </label>
          </>}

          {view === "active" && (
            <button
              onClick={() => setView("history")}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:hidden"
            >
              <History size={14} />
              HISTORY
            </button>
          )}
        </div>

        <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-4 sm:px-5">
            <div>
              <h2 className="font-syne text-sm font-bold text-slate-900">
                {view === "active"
                  ? "Active deliveries"
                  : "Delivered history"}
              </h2>

              <p className="font-dm mt-1 text-xs text-slate-500">
                Only orders with a printed Warehouse Waybill appear
                here.
              </p>
            </div>

            <span className="font-dm rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-600">
              {realMode ? (remote.hasSnapshot ? remote.total : "—") : visible.length}
            </span>
          </div>

          {realMode && remote.error && remote.hasSnapshot && (
            <div role="alert" className="flex items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-3 font-dm text-xs text-amber-950">
              <span>Refresh failed. Showing the last confirmed shipment snapshot. {remote.error}</span>
              <button type="button" onClick={remote.refresh} className="shrink-0 rounded-md border border-amber-300 bg-white px-3 py-1.5 font-bold">Retry shipments</button>
            </div>
          )}

          {realMode && remote.loading ? (
            <p role="status" className="p-6 font-dm text-sm text-slate-500">Loading Logistics shipments...</p>
          ) : realMode && remote.error && !remote.hasSnapshot ? (
            <div className="p-6">
              <p role="alert" className="font-dm text-sm text-red-800">{remote.error}</p>
              <button type="button" onClick={remote.refresh} className="mt-3 rounded-md border border-slate-300 px-3 py-2 font-dm text-xs font-bold">Retry shipments</button>
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                <Truck size={20} />
              </div>

              <div className="font-syne mt-4 text-sm font-bold text-slate-800">
                {query || selectedDateFilter !== "all" || (realMode && statuses[view])
                  ? "No deliveries match these filters."
                  : view === "active"
                    ? "No deliveries have been handed over from Warehouse."
                    : "No delivered records yet."}
              </div>

              <div className="font-dm mt-1 max-w-md text-xs text-slate-500">
                A delivery appears after Warehouse prints its
                Waybill.
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px]">
                <thead className="bg-[#F8FAFC]">
                  <tr>
                    {[
                      "Date",
                      "JO No.",
                      "SI / Invoice",
                      "Customer",
                      "Item",
                      "Qty",
                      "Amount",
                      "Delivery Status",
                      "",
                    ].map((heading) => (
                      <th
                        key={heading}
                        className="font-dm px-4 py-3 text-left text-[10px] font-extrabold uppercase tracking-wider text-slate-500"
                      >
                        {heading}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {visible.map((inquiry) => {
                    const status = stageStatus(inquiry);
                    const amount =
                      inquiry.invoiceAmount ??
                      inquiry.quotedTotal;

                    return (
                      <tr
                        key={inquiry.id}
                        className="border-t border-slate-100 transition hover:bg-slate-50"
                      >
                        <td className="font-dm whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          {formatDate(
                            deliveryDate(inquiry),
                          )}
                        </td>

                        <td className="font-mono-jb px-4 py-3 text-xs font-bold text-[#1A2B4A]">
                          {orderReference(inquiry)}
                        </td>

                        <td className="font-mono-jb px-4 py-3 text-xs text-slate-600">
                          {inquiry.invoiceNo ?? "—"}
                        </td>

                        <td className="font-dm px-4 py-3 text-xs font-semibold text-slate-900">
                          {inquiry.clientName}
                        </td>

                        <td className="font-dm max-w-[220px] px-4 py-3 text-xs text-slate-600">
                          {inquiry.shipment ? inquiry.shipment.itemNames ?? "—" : inquiry.products
                            .map(productName)
                            .join(", ") || "—"}
                        </td>

                        <td className="font-dm px-4 py-3 text-xs text-slate-600">
                          {quantity(inquiry) ?? "Unavailable"}
                        </td>

                        <td className="font-dm whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                          {currency(amount) ?? "—"}
                        </td>

                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2.5 py-1 font-dm text-[10px] font-extrabold ring-1 ring-inset ${status.tone}`}
                          >
                            {status.label}
                          </span>
                        </td>

                        <td className="px-4 py-3">
                          <button
                            onClick={() =>
                              setOpenId(inquiry.id)
                            }
                            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 font-dm text-[10px] font-bold text-[#1A2B4A] hover:border-[#1A2B4A] hover:bg-slate-50"
                          >
                            OPEN DELIVERY
                            <ExternalLink size={12} />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {realMode&&remote.hasSnapshot&&!remote.loading&&<ShipmentPagination page={remote.page} total={remote.total} onPage={page=>setPages(p=>({...p,[view]:page}))}/>}
        </section>
      </div>

      {realMode && openId !== null && !selectedInquiry && (
        <div role="dialog" aria-modal="true" aria-label="Delivery details" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-5">
          <div className="w-full max-w-xl rounded-xl bg-white p-6">
            <button type="button" onClick={() => setOpenId(null)} className="mb-4 inline-flex items-center gap-1 font-dm text-xs font-semibold"><ArrowLeft size={13} />Back to Logistics</button>
            <h2 className="font-syne text-xl font-extrabold text-[#1A2B4A]">DELIVERY DETAILS</h2>
            {remote.detailLoading ? <p role="status" className="mt-4 font-dm text-sm">Loading shipment detail...</p> : <>
              <p role="alert" className="mt-4 font-dm text-sm text-red-800">{remote.detailError || "Shipment detail is unavailable."}</p>
              <button type="button" onClick={remote.retryDetail} className="mt-4 rounded-md border border-slate-300 px-3 py-2 font-dm text-xs font-bold">Retry shipment detail</button>
            </>}
          </div>
        </div>
      )}

      {selectedInquiry && (
        <DeliveryDetailModal
          key={`${realMode ? "real" : "demo"}:${selectedInquiry.id}`}
          inquiry={selectedInquiry}
          revalidationProtection={realMode ? remote.protection : undefined}
          detailError={realMode ? remote.detailError : undefined}
          onRetryDetail={realMode ? remote.retryDetail : undefined}
          onClose={() => setOpenId(null)}
          onStageSignedDR={handleStageSignedDR}
          onSubmitSignedDR={handleSubmitSignedDR}
          onMarkDelivered={handleMarkDelivered}
          onSendToClient={handleSendToClient}
          onTrackingLinkChange={handleTrackingLinkChange}
        />
      )}
    </main>
  );
}

export function Logistics({targetDeliveryId}:{targetDeliveryId?:string}={}) {
  const { mode, role, userId } = useSession();
  return <LogisticsPage key={JSON.stringify([mode, role, userId])} targetDeliveryId={role === 'logistics' ? targetDeliveryId : undefined} />;
}

function OperationsDeliveryDetails({
  inquiry,
  onClose,
}: {
  inquiry: Inquiry;
  onClose: () => void;
}) {
  const [signedReceiptOpen, setSignedReceiptOpen] = useState(false);
  const signedReceiptAvailable = hasValidSignedDeliveryReceipt(inquiry);
  const waybillReference =
    inquiry.waybillNumber ??
    inquiry.waybillIdentifier ??
    inquiry.trackingRef;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Delivery details"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-xl bg-[#F4F6F9] shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
          <div>
            <div className="font-dm text-[10px] font-bold uppercase tracking-[0.16em] text-[#65748B]">
              Delivery monitoring
            </div>
            <h2 className="font-syne mt-1 text-xl font-extrabold text-[#1A2B4A]">
              Delivery Details
            </h2>
            <p className="font-dm mt-1 text-xs text-slate-500">
              {inquiry.clientName} · {orderReference(inquiry)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close delivery details"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50"
          >
            <X size={16} />
          </button>
        </header>

        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm sm:col-span-2">
            <h3 className="font-syne mb-4 text-sm font-bold text-slate-900">
              Shipment
            </h3>
            <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-3">
              <ReceiptField label="JO Number" value={orderReference(inquiry)} />
              <ReceiptField label="Waybill Number" value={waybillReference ?? "—"} />
              <ReceiptField label="Tracking Reference" value={inquiry.trackingRef ?? "—"} />
              <ReceiptField label="PO Number" value={poReference(inquiry)} />
              {inquiry.invoiceNo && (
                <ReceiptField label="Invoice Number" value={inquiry.invoiceNo} />
              )}
              <ReceiptField label="Client" value={inquiry.clientName} />
              <ReceiptField
                label="Delivery Method"
                value={inquiry.deliveryMethod ?? "Delivery method not specified"}
              />
              <ReceiptField
                label="Current Status"
                value={stageLabel[inquiry.stage] ?? inquiry.stage}
              />
              <ReceiptField
                label="Delivery Date"
                value={formatDate(deliveryDate(inquiry))}
              />
              <ReceiptField
                label="Waybill Printed"
                value={formatDate(inquiry.waybillPrintedAt, true)}
              />
            </div>
          </section>

          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <h3 className="font-syne mb-3 text-sm font-bold text-slate-900">
              Items
            </h3>
            <div className="divide-y divide-slate-100">
              {inquiry.products.map((product, index) => (
                <div
                  key={`${product.filterName ?? product.type}-${index}`}
                  className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <span className="font-dm text-sm text-slate-700">
                    {productName(product)}
                  </span>
                  <span className="font-dm shrink-0 text-sm font-semibold text-slate-900">
                    {product.qty} pcs
                  </span>
                </div>
              ))}
            </div>
            <div className="font-dm mt-4 border-t border-slate-100 pt-3 text-sm font-bold text-[#1A2B4A]">
              Total quantity: {quantity(inquiry)} pcs
            </div>
          </section>

          <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
            <h3 className="font-syne mb-3 text-sm font-bold text-slate-900">
              Signed Delivery Receipt
            </h3>
            {signedReceiptAvailable ? (
              <div className="rounded-lg border border-green-200 bg-green-50 p-4">
                <div className="font-dm text-sm font-bold text-green-800">
                  {inquiry.signedDeliveryReceiptFileName}
                </div>
                <p className="font-dm mt-1 text-xs text-green-900">
                  Received {formatDate(inquiry.signedDeliveryReceiptReceivedAt, true)}
                </p>
                {inquiry.signedDeliveryReceiptDataUrl && (
                  <button
                    type="button"
                    onClick={() => setSignedReceiptOpen(true)}
                    className="font-dm mt-3 inline-flex items-center gap-2 rounded-md border border-green-300 bg-white px-3 py-2 text-xs font-bold text-green-900 hover:bg-green-100"
                  >
                    <FileCheck2 size={14} />
                    View signed receipt
                  </button>
                )}
              </div>
            ) : (
              <p className="font-dm rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm text-slate-500">
                No signed delivery receipt is on file.
              </p>
            )}
          </section>
        </div>
      </section>

      {signedReceiptOpen && inquiry.signedDeliveryReceiptDataUrl && (
        <SignedReceiptViewer
          dataUrl={inquiry.signedDeliveryReceiptDataUrl}
          fileName={inquiry.signedDeliveryReceiptFileName}
          onClose={() => setSignedReceiptOpen(false)}
        />
      )}
    </div>
  );
}

function OperationsMetric({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number | string;
  icon: typeof Truck;
  accent: string;
}) {
  return (
    <section className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-dm text-xs font-semibold text-slate-500">{label}</p>
          <p className="font-syne mt-2 text-2xl font-extrabold text-[#1A2B4A]">
            {value}
          </p>
        </div>
        <span
          className="flex h-10 w-10 items-center justify-center rounded-lg"
          style={{ backgroundColor: `${accent}14`, color: accent }}
        >
          <Icon size={19} />
        </span>
      </div>
    </section>
  );
}

export function OperationsLogistics() {
  const {mode}=useSession();
  return mode==='real'?<RealOperationsLogistics Metric={OperationsMetric}/>:<DemoOperationsLogistics/>;
}

function DemoOperationsLogistics() {
  const { mode } = useSession();
  const realMode = mode === "real";
  const [openId, setOpenId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<LogisticsView>("active");
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftDateFilter, setDraftDateFilter] = useState<DateFilter>("all");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const { inquiriesByStage } = useOrders();

  const deliveryInquiries = useMemo(
    () =>
      realMode ? [] : inquiriesByStage([...deliveryStages])
        .filter(hasReachedLogistics)
        .sort((a, b) => {
          const aDate = Date.parse(deliveryDate(a));
          const bDate = Date.parse(deliveryDate(b));
          return (Number.isFinite(bDate) ? bDate : 0) - (Number.isFinite(aDate) ? aDate : 0);
        }),
    [realMode, inquiriesByStage],
  );

  const activeInquiries = useMemo(
    () =>
      deliveryInquiries.filter(
        (inquiry) =>
          inquiry.stage === "ready_for_dispatch" ||
          inquiry.stage === "dispatched",
      ),
    [deliveryInquiries],
  );
  const historyInquiries = useMemo(
    () => deliveryInquiries.filter((inquiry) => inquiry.stage === "delivered"),
    [deliveryInquiries],
  );

  const visibleInquiries = useMemo(() => {
    const source = view === "active" ? activeInquiries : historyInquiries;
    const searchTerm = query.trim().toLocaleLowerCase();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const cutoff = new Date(today);

    if (dateFilter === "7days") cutoff.setDate(cutoff.getDate() - 6);
    if (dateFilter === "30days") cutoff.setDate(cutoff.getDate() - 29);

    return source.filter((inquiry) => {
      const searchableValues = [
        inquiry.joNumber ?? "",
        inquiry.poNumber ?? "",
        inquiry.poFileName ?? "",
        inquiry.invoiceNo ?? "",
        inquiry.deliveryReceiptNumber ?? "",
        inquiry.clientName,
        inquiry.deliveryMethod ?? "",
        inquiry.waybillNumber ?? "",
        inquiry.waybillIdentifier ?? "",
        inquiry.trackingRef ?? "",
        ...inquiry.products.flatMap((product) => [
          product.type,
          product.filterName ?? "",
        ]),
      ];
      const matchesSearch =
        !searchTerm ||
        searchableValues.some((value) =>
          value.toLocaleLowerCase().includes(searchTerm),
        );
      const recordDate = new Date(deliveryDate(inquiry));
      const matchesDate =
        dateFilter === "all" ||
        (!Number.isNaN(recordDate.getTime()) &&
          recordDate >= cutoff &&
          recordDate < tomorrow);
      return matchesSearch && matchesDate;
    });
  }, [activeInquiries, dateFilter, historyInquiries, query, view]);

  const selectedInquiry = deliveryInquiries.find((inquiry) => inquiry.id === openId);

  const applyFilters = () => {
    setDateFilter(draftDateFilter);
    setFilterOpen(false);
  };

  const resetFilters = () => {
    setDraftDateFilter("all");
    setDateFilter("all");
    setFilterOpen(false);
  };

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col overflow-auto bg-[#F4F6F9]">
      <header className="flex items-start justify-between gap-4 border-b border-slate-200/70 bg-white px-5 py-5 sm:px-8">
        <div>
          <div className="font-dm flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#65748B]">
            <Truck size={14} />
            Delivery monitoring
          </div>
          <h1 className="font-syne mt-2 text-[26px] font-extrabold leading-tight text-[#1A2B4A]">
            Logistics
          </h1>
          <p className="font-dm mt-1 text-[13px] text-slate-600">
            Monitor active deliveries, shipment progress, and delivery completion.
          </p>
        </div>
      </header>

      {realMode && <div role="status" className="border-b border-amber-200 bg-amber-50 px-5 py-3 font-dm text-xs text-amber-950 sm:px-8">Real logistics records are unavailable. Monitoring layout, tabs, search, filters, and detail panels remain visible, but Demo records and unverified counts are excluded until an authenticated read API is connected.</div>}

      <div className="flex flex-col gap-5 px-5 py-6 sm:px-8 sm:py-8">
        <section
          className="grid grid-cols-1 gap-4 sm:grid-cols-3"
          aria-label="Logistics summary"
        >
          <OperationsMetric
            label="Active Deliveries"
            value={realMode ? "—" : activeInquiries.length}
            icon={Truck}
            accent="#1A2B4A"
          />
          <OperationsMetric
            label="Pending Delivery"
            value={realMode ? "—" : (
              activeInquiries.filter(
                (inquiry) => inquiry.stage === "ready_for_dispatch",
              ).length
            )}
            icon={Clock3}
            accent="#C8102E"
          />
          <OperationsMetric
            label="Delivered"
            value={realMode ? "—" : historyInquiries.length}
            icon={CheckCircle2}
            accent="#15803D"
          />
        </section>

        <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Delivery views">
              {([
                ["active", "Active Deliveries", activeInquiries.length],
                ["history", "Delivered History", historyInquiries.length],
              ] as const).map(([tab, label, count]) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={view === tab}
                  onClick={() => setView(tab)}
                  className={`font-dm rounded-lg px-3 py-2 text-xs font-bold transition ${
                    view === tab
                      ? "bg-[#1A2B4A] text-white"
                      : "text-slate-600 hover:bg-slate-100"
                  }`}
                >
                  {label}
                  <span
                    className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] ${
                      view === tab ? "bg-white/15 text-white" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {realMode ? "—" : count}
                  </span>
                </button>
              ))}
            </div>
            <span className="font-dm text-xs text-slate-500">
              Read-only monitoring
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3 px-4 py-4 sm:px-5">
            <label className="relative min-w-[240px] max-w-lg flex-1">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
              />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search JO, PO, invoice, customer, item..."
                aria-label="Search delivery records"
                className="font-dm w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-4 text-[13px] outline-none focus:border-[#1A2B4A] focus:ring-2 focus:ring-[#1A2B4A]/10"
              />
            </label>

            <div className="relative">
              <button
                type="button"
                onClick={() => setFilterOpen((open) => !open)}
                aria-label="Filter delivery records"
                aria-expanded={filterOpen}
                className="relative flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
              >
                <SlidersHorizontal size={16} />
                {dateFilter !== "all" && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#C8102E] px-1 text-[9px] font-bold text-white">
                    1
                  </span>
                )}
              </button>
              {filterOpen && (
                <div className="absolute right-0 top-12 z-30 w-72 rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
                  <h2 className="font-syne mb-3 text-sm font-bold text-slate-900">
                    Filter deliveries
                  </h2>
                  <label className="font-dm flex flex-col gap-1.5 text-[11px] font-bold text-slate-600">
                    Date range
                    <select
                      value={draftDateFilter}
                      onChange={(event) =>
                        setDraftDateFilter(event.target.value as DateFilter)
                      }
                      className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold outline-none focus:border-slate-400"
                    >
                      <option value="today">Today</option>
                      <option value="7days">Last 7 days</option>
                      <option value="30days">Last 30 days</option>
                      <option value="all">All dates</option>
                    </select>
                  </label>
                  <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
                    >
                      Reset
                    </button>
                    <button
                      type="button"
                      onClick={applyFilters}
                      className="font-dm rounded-md bg-[#1A2B4A] px-3 py-2 text-xs font-bold text-white hover:bg-[#263d62]"
                    >
                      Apply Filters
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between border-y border-slate-100 bg-[#F8FAFC] px-4 py-3 sm:px-5">
            <div>
              <h2 className="font-syne text-sm font-bold text-slate-900">
                {view === "active" ? "Active Deliveries" : "Delivered History"}
              </h2>
              <p className="font-dm mt-1 text-xs text-slate-500">
                {view === "active"
                  ? "Shipments handed over from Warehouse that are awaiting dispatch or in transit."
                  : "Records whose current workflow status is Delivered."}
              </p>
            </div>
            <span className="font-dm rounded-full bg-white px-2.5 py-1 text-xs font-bold text-slate-600">
              {realMode ? "—" : visibleInquiries.length}
            </span>
          </div>

          {!realMode && visibleInquiries.length === 0 ? (
            <div className="flex flex-col items-center px-6 py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                {view === "active" ? <Truck size={20} /> : <History size={20} />}
              </div>
              <div className="font-syne mt-4 text-sm font-bold text-slate-800">
                {query || dateFilter !== "all"
                  ? "No deliveries match these filters."
                  : view === "active"
                    ? "No active deliveries have been handed over from Warehouse."
                    : "No delivered records yet."}
              </div>
              <p className="font-dm mt-1 max-w-md text-xs text-slate-500">
                Warehouse handovers enter Logistics after the Waybill is printed and the Delivery Receipt is sent to Logistics.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[880px]">
                <thead className="bg-white">
                  <tr>
                    {["JO / Waybill", "Client", "Item", "Qty", "Delivery Method", "Current Status", ""].map(
                      (heading) => (
                        <th
                          key={heading}
                          className="font-dm px-4 py-3 text-left text-[10px] font-extrabold uppercase tracking-wider text-slate-500"
                        >
                          {heading}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {realMode && <tr><td colSpan={7} className="px-4 py-8 text-center font-dm text-xs text-slate-500">Delivery records are unavailable. No approved Operations Logistics read API is connected.</td></tr>}
                  {visibleInquiries.map((inquiry) => (
                    <tr
                      key={inquiry.id}
                      className="border-t border-slate-100 transition hover:bg-slate-50"
                    >
                      <td className="px-4 py-3">
                        <div className="font-mono-jb text-xs font-bold text-[#1A2B4A]">
                          {orderReference(inquiry)}
                        </div>
                        <div className="font-mono-jb mt-1 text-[11px] text-slate-500">
                          {inquiry.waybillNumber ?? inquiry.waybillIdentifier ?? "No waybill reference"}
                        </div>
                      </td>
                      <td className="font-dm px-4 py-3 text-xs font-semibold text-slate-900">
                        {inquiry.clientName}
                      </td>
                      <td className="font-dm max-w-[240px] px-4 py-3 text-xs text-slate-600">
                        {inquiry.products.map(productName).join(", ") || "—"}
                      </td>
                      <td className="font-dm px-4 py-3 text-xs text-slate-600">
                        {quantity(inquiry)} pcs
                      </td>
                      <td className="font-dm px-4 py-3 text-xs text-slate-600">
                        {inquiry.deliveryMethod ?? "Not specified"}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className="font-dm whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-bold"
                          style={{
                            backgroundColor: stageColor[inquiry.stage]?.bg ?? "#F1F5F9",
                            color: stageColor[inquiry.stage]?.fg ?? "#475569",
                          }}
                        >
                          {stageLabel[inquiry.stage] ?? inquiry.stage}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => setOpenId(inquiry.id)}
                          className="font-dm inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-2 text-[10px] font-bold text-[#1A2B4A] hover:border-[#1A2B4A] hover:bg-slate-50"
                        >
                          VIEW DETAILS
                          <ExternalLink size={12} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>

      {selectedInquiry && (
        <OperationsDeliveryDetails
          inquiry={selectedInquiry}
          onClose={() => setOpenId(null)}
        />
      )}
    </main>
  );
}


async function openOfficialLogisticsReceipt(shipment: {
  id: string;
  receiptDocumentId?: string | null;
}) {
  if (!shipment.receiptDocumentId) {
    window.alert("Official Delivery Receipt is unavailable.");
    return;
  }

  const tab = window.open("about:blank", "_blank");

  if (!tab) {
    window.alert("Allow pop-ups to open the Delivery Receipt.");
    return;
  }

  tab.opener = null;
  tab.document.title = "Delivery Receipt";
  tab.document.body.textContent = "Loading official Delivery Receipt...";

  try {
    const deliveryId = encodeURIComponent(String(shipment.id));
    const documentId = encodeURIComponent(
      String(shipment.receiptDocumentId)
    );

    const response = await fetch(
      "/api/phase2/documents/deliveries/" +
        deliveryId + "/files/" + documentId,
      {
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!response.ok) {
      throw new Error("Document retrieval HTTP " + response.status);
    }

    const blob = await response.blob();

    if (
      blob.type.split(";")[0] !== "application/pdf" ||
      await blob.slice(0,5).text() !== "%PDF-"
    ) {
      throw new Error("Invalid PDF document.");
    }

    if (tab.closed) return;

    const url = URL.createObjectURL(blob);

    tab.location.replace(url);

    const cleanup = window.setInterval(() => {
      if (tab.closed) {
        URL.revokeObjectURL(url);
        window.clearInterval(cleanup);
      }
    }, 1000);

  } catch (error) {
    if (!tab.closed) tab.close();

    console.error("Logistics receipt retrieval failed:", error);

    window.alert(
      "Unable to open Delivery Receipt. " +
      (error instanceof Error ? error.message : "Unknown error")
    );
  }
}


function LiveLogisticsTracking({ shipment, revalidationProtection }: {
  shipment: {
    id: string;
    status: string;
    trackingLink?: string | null;
  };
  revalidationProtection?: LogisticsRevalidationProtection;
}) {
  const [saved, setSaved] = useState(shipment.trackingLink ?? "");
  const [draft, setDraft] = useState(shipment.trackingLink ?? "");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const writeLock=useRef(false);

  const editable = ["pending", "in_transit"].includes(shipment.status);
  const dirty = draft.trim() !== saved;
  useLogisticsRevalidationLock(revalidationProtection, saving || dirty && !uncertain, "tracking-edit");

  useEffect(() => {
    if (dirty || saving || uncertain) return;
    const confirmedLink = shipment.trackingLink ?? "";
    setSaved(confirmedLink);
    setDraft(confirmedLink);
  }, [shipment.trackingLink, dirty, saving, uncertain]);

  async function saveTracking() {
    if(writeLock.current)return;
    if (saving || !editable || !dirty || uncertain) return;

    const value = draft.trim();

    if (value.length > 500) {
      setMessage("Tracking link is too long.");
      return;
    }

    if (value) {
      try {
        const url = new URL(value);

        if (
          !["https:", "http:"].includes(url.protocol) ||
          url.username ||
          url.password
        ) {
          throw new Error("Invalid URL");
        }
      } catch {
        setMessage("Enter a valid HTTP or HTTPS tracking link.");
        return;
      }
    }

    writeLock.current=true;
    setSaving(true);
    setMessage("");

    try {
      const deliveryId = encodeURIComponent(String(shipment.id));

      const response = await fetch("/api/phase2/logistics/deliveries/" + deliveryId + "", {
        method: "PATCH",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "error",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ trackingLink: value }),
        signal: AbortSignal.timeout(15000)
      });

      if (!response.ok) {
        if (response.status >= 500) setUncertain(true);

        throw new Error("Tracking update HTTP " + response.status);
      }

      const result = await response.json();

      if (
        result.success !== true ||
        String(result.data?.id) !== String(shipment.id) ||
        (result.data?.trackingLink ?? "") !== value
      ) {
        setUncertain(true);
        throw new Error("Tracking update could not be confirmed.");
      }

      setSaved(value);
      setDraft(value);
      setMessage("Tracking link saved.");
      window.dispatchEvent(new Event('enterflow:logistics-changed'));

    } catch (error) {
      if (
        error instanceof TypeError ||
        (error instanceof DOMException)
      ) {
        setUncertain(true);
      }

      setMessage(
        (error instanceof Error ? error.message : "Tracking update failed.") +
        " Refresh to verify the saved value before retrying."
      );
    } finally {
      writeLock.current=false;
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <input
        type="url"
        aria-label="Tracking link"
        placeholder="https://..."
        maxLength={500}
        disabled={!editable || saving || uncertain}
        value={draft}
        onChange={event => {
          setDraft(event.target.value);
          setMessage("");
        }}
        className="w-full rounded-md border border-slate-200 px-3 py-2.5 font-mono-jb text-sm text-[#1A2B4A] outline-none focus:border-[#1A2B4A]"
      />

      <button
        type="button"
        disabled={!editable || saving || !dirty || uncertain}
        onClick={() => void saveTracking()}
        className="rounded-md bg-[#1A2B4A] px-4 py-2 font-dm text-xs font-bold text-white hover:bg-[#263d62] disabled:cursor-not-allowed disabled:opacity-50"
      >
        {saving ? "SAVING..." : "SAVE TRACKING LINK"}
      </button>

      {message && (
        <p role="status" className="font-dm text-xs text-slate-600">
          {message}
        </p>
      )}

      {uncertain && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event('enterflow:logistics-changed'))}
          className="font-dm text-xs font-bold underline"
        >
          REFRESH DELIVERY
        </button>
      )}
    </div>
  );
}


function LiveSendReceiptToClient({ shipment, revalidationProtection }: {
  shipment: {
    id: string;
    status: string;
    receiptDocumentId?: string | null;
    deliveryReceiptSentToClientAt?: string | null;
  };
  revalidationProtection?: LogisticsRevalidationProtection;
}) {
  const [sending, setSending] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sentAt, setSentAt] = useState(
    shipment.deliveryReceiptSentToClientAt ?? ""
  );
  const [message, setMessage] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const writeLock=useRef(false);
  useLogisticsRevalidationLock(revalidationProtection, sending || confirming && !uncertain, "receipt-send-confirmation");

  async function sendReceipt() {
    if(writeLock.current)return;
    if (
      sending ||
      sentAt ||
      uncertain ||
      !shipment.receiptDocumentId ||
      shipment.status === "cancelled"
    ) return;

    writeLock.current=true;
    setSending(true);
    setMessage("");

    try {
      const response = await fetch(
        "/api/phase2/logistics/deliveries/" +
          encodeURIComponent(String(shipment.id)) +
          "/send-to-client",
        {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ confirmed: true }),
          signal: AbortSignal.timeout(15000)
        }
      );

      if (!response.ok) {
        if (response.status >= 500) setUncertain(true);
        throw new Error("Sending failed: HTTP " + response.status);
      }

      const result = await response.json();

      if (
        result.success !== true ||
        result.data?.sent !== true ||
        String(result.data?.id) !== String(shipment.id) ||
        !result.data?.sentAt
      ) {
        setUncertain(true);
        throw new Error("Sending outcome could not be confirmed.");
      }

      setSentAt(result.data.sentAt);
      window.dispatchEvent(new Event('enterflow:logistics-changed'));
      setConfirming(false);

    } catch (error) {
      if (
        error instanceof TypeError ||
        error instanceof DOMException
      ) {
        setUncertain(true);
      }

      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to send Delivery Receipt."
      );

    } finally {
      writeLock.current=false;
      setSending(false);
    }
  }

  if (sentAt) {
    return (
      <div className="rounded-lg border border-green-200 bg-green-50 p-4">
        <div className="font-dm text-sm font-extrabold text-green-800">
          DR &amp; TRACKING SENT
        </div>
        <p className="mt-2 font-dm text-xs text-green-900">
          Sent {formatDate(sentAt, true)}
        </p>
        <p className="mt-1 font-dm text-xs text-slate-600">
          This delivery has already been sent to the client.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {!confirming ? (
        <button
          type="button"
          disabled={
            !shipment.receiptDocumentId ||
            shipment.status === "cancelled" ||
            sending ||
            uncertain
          }
          onClick={() => setConfirming(true)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-green-700 px-4 py-3 font-dm text-xs font-extrabold text-white hover:bg-green-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send size={14} />
          SEND DR &amp; TRACKING TO CLIENT
        </button>
      ) : (
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <p className="font-dm text-sm font-bold text-slate-800">
            Confirm sending to client?
          </p>
          <p className="mt-2 font-dm text-xs text-slate-600">
            The official Delivery Receipt and saved tracking
            information will be associated with this handover.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <button
              type="button"
              disabled={sending}
              onClick={() => setConfirming(false)}
              className="rounded-md border border-slate-300 px-3 py-2 font-dm text-xs font-bold"
            >
              CANCEL
            </button>
            <button
              type="button"
              disabled={sending || uncertain}
              onClick={() => void sendReceipt()}
              className="rounded-md bg-green-700 px-3 py-2 font-dm text-xs font-bold text-white disabled:opacity-50"
            >
              {sending ? "SENDING..." : "CONFIRM SEND"}
            </button>
          </div>
        </div>
      )}

      {message && (
        <p role="alert" className="font-dm text-xs text-red-700">
          {message}
        </p>
      )}

      {uncertain && (
        <button
          type="button"
          onClick={() => window.dispatchEvent(new Event('enterflow:logistics-changed'))}
          className="font-dm text-xs font-bold underline"
        >
          REFRESH TO VERIFY SENDING STATUS
        </button>
      )}
    </div>
  );
}


function LiveDeliveryStatusAction({shipment,className,revalidationProtection}:{shipment:{id:string;status:string;deliveryReceiptSentToClientAt?:string|null;deliveryMethodLabel?:string|null;estimatedDeliveryDate?:string|null};className:string;revalidationProtection?:LogisticsRevalidationProtection}) {
  const [busy,setBusy]=useState(false);
  const [confirming,setConfirming]=useState(false);
  const [receivedBy,setReceivedBy]=useState('');
  const [completion,setCompletion]=useState('delivered');
  const [message,setMessage]=useState('');
  const [uncertain,setUncertain]=useState(false);
  const submitting=useRef(false);
  useLogisticsRevalidationLock(revalidationProtection, busy || confirming && !uncertain, "delivery-status-confirmation");
  const method=shipment.deliveryMethodLabel;
  const companyVehicle=method==="Company Vehicle";
  const showEstimate=Boolean(method)&&method!=="Client Pick-up";
  const savedEstimate=shipment.estimatedDeliveryDate?.slice(0,10)??"";
  const [estimate,setEstimate]=useState(savedEstimate);
  const today=new Date(Date.now()+28800000).toISOString().slice(0,10);

  const validEstimate=Boolean(method)&&
    (!showEstimate||(
      (!companyVehicle||Boolean(estimate))&&
      (!estimate||estimate===savedEstimate||estimate>=today)
    ));

  const pending=shipment.status==='pending';
  if(!pending&&shipment.status!=='in_transit')return null;
  const next=pending?'in_transit':completion;
  async function submit(){
    if(submitting.current||uncertain||!shipment.deliveryReceiptSentToClientAt)return;
    if(pending&&!validEstimate)return;
    if(!pending&&(!receivedBy.trim()||receivedBy.trim().length>160)){setMessage('Enter the recipient name (up to 160 characters).');return;}
    submitting.current=true;setBusy(true);setMessage('');
    try{
      const result=await api<{id:string;status:string;estimatedDeliveryDate?:string|null}>('/api/phase2/logistics/deliveries/'+encodeURIComponent(shipment.id),{method:'PATCH',body:{status:next,...(pending?(showEstimate&&estimate?{estimatedDeliveryDate:estimate}:{}):{receivedBy:receivedBy.trim()})}});
      if(result.id!==shipment.id||result.status!==next||(pending&&showEstimate&&estimate&&result.estimatedDeliveryDate!==estimate)){setUncertain(true);throw Error('Delivery update could not be confirmed.');}
      setConfirming(false);toast.success('Delivery status updated');
      window.dispatchEvent(new Event('enterflow:logistics-changed'));
    }catch(error){
      if(!(error instanceof ApiError)||error.status===0||error.status>=500)setUncertain(true);
      setMessage(error instanceof Error?error.message:'Unable to update delivery.');
    }finally{submitting.current=false;setBusy(false);}
  }
  return <>
    <button type="button" className={className} disabled={busy||uncertain||!shipment.deliveryReceiptSentToClientAt} onClick={()=>setConfirming(true)} title={!shipment.deliveryReceiptSentToClientAt?'Send the Delivery Receipt to the client first.':undefined}><Truck size={14}/>{pending?'MARK IN TRANSIT':'MARK DELIVERED / PICKED UP'}</button>
    {confirming&&<div role="dialog" aria-modal="true" aria-label="Confirm delivery status" className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/40 p-4"><div className="w-full max-w-sm space-y-4 rounded-xl bg-white p-5 shadow-xl">
      <h3 className="font-syne font-bold">{pending?'Confirm Dispatch':'Confirm Delivery'}</h3>
      <p className="font-dm text-sm text-slate-600">Confirm the actual shipment status. Payment terms begin after the signed receipt is submitted.</p>

      {pending&&showEstimate&&(
        <label className="block font-dm text-sm font-semibold text-slate-700">
          Estimated Delivery Date {companyVehicle?"*":"(Optional)"}
          <input
            type="date"
            aria-label="Estimated Delivery Date"
            value={estimate}
            min={savedEstimate&&savedEstimate<today?savedEstimate:today}
            required={companyVehicle}
            disabled={busy||uncertain}
            onChange={event=>setEstimate(event.target.value)}
            className="mt-2 w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm"
          />
        </label>
      )}

      {pending&&!method&&(
        <p role="alert" className="text-sm text-red-700">
          Delivery method unavailable. Refresh before dispatching.
        </p>
      )}

      {!pending&&<><select aria-label="Completion status" value={completion} disabled={busy} onChange={e=>setCompletion(e.target.value)} className="w-full rounded border p-2"><option value="delivered">Delivered</option><option value="picked_up">Picked up</option></select><input aria-label="Received by" maxLength={160} value={receivedBy} disabled={busy} onChange={e=>setReceivedBy(e.target.value)} placeholder="Received by" className="w-full rounded border p-2"/></>}
      {message&&<p role="alert" className="text-sm text-red-700">{message}</p>}
      <div className="flex justify-end gap-2"><button disabled={busy} onClick={()=>setConfirming(false)} className="rounded border px-3 py-2 text-xs font-bold">CANCEL</button><button disabled={busy||uncertain||(pending&&!validEstimate)} onClick={()=>void submit()} className="rounded bg-[#1A2B4A] px-3 py-2 text-xs font-bold text-white disabled:opacity-50">{busy?'UPDATING...':'CONFIRM'}</button></div>
      {uncertain&&<button className="text-xs underline" onClick={()=>window.dispatchEvent(new Event('enterflow:logistics-changed'))}>Verify delivery status</button>}
    </div></div>}
  </>;
}


function LiveSignedReceiptPreparation({ shipment, revalidationProtection }: {
  shipment: {
    id: string;
    status: string;
    receiptDocumentId?: string | null;
    signedReceiptDocumentId?: string | null;
    signedReceiptReceivedAt?: string | null;
    paymentCycleStartedAt?: string | null;
    invoiceDueDate?: string | null;
    deliveryReceiptReference?: string | null;
    deliveryReceiptSentToClientAt?: string | null;
  };
  revalidationProtection?: LogisticsRevalidationProtection;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [checking, setChecking] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [uploadedId, setUploadedId] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [submittedAt, setSubmittedAt] = useState("");
  const [message, setMessage] = useState("");
  const [showSigned,setShowSigned]=useState(false);
  const submissionLock=useRef(false);
  useLogisticsRevalidationLock(
    revalidationProtection,
    !uncertain && !submittedAt && Boolean(file || uploadedId || confirming || checking || submitting),
    "signed-receipt-preparation",
  );

  const delivered = ["in_transit", "delivered", "picked_up"].includes(
    shipment.status
  );

  const eligible =
    delivered &&
    Boolean(shipment.receiptDocumentId) &&
    Boolean(shipment.deliveryReceiptSentToClientAt) &&
    !shipment.signedReceiptDocumentId;

  async function prepareFile(candidate: File) {
    if (!eligible || checking || submitting || uploadedId || uncertain) return;

    setChecking(true);
    setMessage("");

    try {
      const allowed = [
        "application/pdf",
        "image/jpeg",
        "image/png"
      ];

      if (!allowed.includes(candidate.type)) {
        throw new Error("Select a PDF, JPG, or PNG file.");
      }

      if (
        candidate.size === 0 ||
        candidate.size > 10 * 1024 * 1024
      ) {
        throw new Error("File must be between 1 byte and 10 MB.");
      }

      const bytes = new Uint8Array(
        await candidate.slice(0, 8).arrayBuffer()
      );

      const pdf =
        bytes[0] === 37 &&
        bytes[1] === 80 &&
        bytes[2] === 68 &&
        bytes[3] === 70 &&
        bytes[4] === 45;

      const jpeg =
        bytes[0] === 255 &&
        bytes[1] === 216 &&
        bytes[2] === 255;

      const png = [
        137, 80, 78, 71, 13, 10, 26, 10
      ].every((byte, index) => bytes[index] === byte);

      if (
        (candidate.type === "application/pdf" && !pdf) ||
        (candidate.type === "image/jpeg" && !jpeg) ||
        (candidate.type === "image/png" && !png)
      ) {
        throw new Error("File content does not match its format.");
      }

      const dataUrl = await readFileAsDataUrl(candidate);

      setFile(candidate);
      setPreview(dataUrl);
      setMessage("File prepared. Not yet submitted.");

    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "Unable to prepare the file."
      );
    } finally {
      setChecking(false);
    }
  }

  async function submitSignedReceipt() {
    if (
      submissionLock.current || !eligible ||
      !file ||
      submitting ||
      uncertain ||
      submittedAt
    ) return;

    submissionLock.current=true;
    setSubmitting(true);
    setMessage("");

    let documentId = uploadedId;
    let phase = documentId ? "submission" : "upload";

    try {
      const deliveryId = encodeURIComponent(String(shipment.id));

      if (!documentId) {
        const form = new FormData();
        form.append("file", file, file.name);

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
            setUncertain(true);
          }

          throw new Error(
            result.message || "Upload failed: HTTP " + response.status
          );
        }

        documentId = String(result.data?.id ?? "");

        if (!/^[1-9][0-9]*$/.test(documentId)) {
          setUncertain(true);
          throw new Error("Uploaded document identity could not be confirmed.");
        }

        setUploadedId(documentId);
      }

      phase = "submission";

      const response = await fetch(
        "/api/phase2/logistics/deliveries/" +
          deliveryId + "/signed-receipt",
        {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ documentId }),
          signal: AbortSignal.timeout(15000)
        }
      );

      const result = await response.json();

      if (!response.ok || result.success !== true) {
        if(response.status>=500||result.code==='WRITE_OUTCOME_UNKNOWN')setUncertain(true);
        throw new Error(
          result.message ||
          "Signed receipt submission failed: HTTP " + response.status
        );
      }

      if (
        String(result.data?.documentId) !== documentId ||
        !result.data?.receivedAt
      ) {
        setUncertain(true);
        throw new Error("Submission outcome could not be confirmed.");
      }

      setSubmittedAt(result.data.receivedAt);
      setConfirming(false);
      setMessage("Signed Delivery Receipt submitted successfully.");
      window.dispatchEvent(new Event('enterflow:logistics-changed'));

    } catch (error) {
      if (
        (
          error instanceof TypeError ||
          error instanceof SyntaxError ||
          error instanceof DOMException
        )
      ) {
        setUncertain(true);
      }

      const reason =
        error instanceof Error
          ? error.message
          : "Unable to submit signed receipt.";

      setMessage(
        reason +
        (documentId
          ? " Retry submission using the existing uploaded document."
          : "")
      );

    } finally {
      submissionLock.current=false;
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200/80 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2">
        <FileCheck2 size={16} className="text-[#1A2B4A]" />
        <h2 className="font-syne text-sm font-bold text-slate-900">
          SIGNED DELIVERY RECEIPT
        </h2>
      </div>

      {(shipment.signedReceiptDocumentId || submittedAt) ? (
        <div className="rounded-lg border border-green-200 bg-green-50 p-4">
          <div className="font-dm text-sm font-extrabold text-green-800">
            SIGNED DR RECEIVED
          </div>
          <p className="mt-2 font-dm text-xs text-slate-600">
            Received {formatDate(
              submittedAt || shipment.signedReceiptReceivedAt || undefined,
              true
            )}
          </p>
          {shipment.signedReceiptDocumentId&&<button type="button" className="mt-3 rounded border px-3 py-2 text-xs font-bold" onClick={()=>setShowSigned(v=>!v)}>{showSigned?'CLOSE SIGNED DR':'VIEW SIGNED DR'}</button>}
          {showSigned&&shipment.signedReceiptDocumentId&&<SecureDocumentPreview path={`/api/phase2/documents/deliveries/${encodeURIComponent(shipment.id)}/files/${encodeURIComponent(shipment.signedReceiptDocumentId)}`} label="Signed Delivery Receipt"/>}
        </div>
      ) : !eligible ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 font-dm text-xs text-slate-600">
          {!shipment.receiptDocumentId
            ? "Awaiting the official Delivery Receipt."
            : !shipment.deliveryReceiptSentToClientAt ? "Send the Delivery Receipt to the client before submitting its signed copy."
            : "Awaiting dispatch. Submit the signed Delivery Receipt to confirm delivery."}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="font-dm text-xs text-slate-600">
            Select the signed copy of{" "}
            {shipment.deliveryReceiptReference ??
              "the official Delivery Receipt"}.
          </p>

          {file && (
            <div className="rounded-lg border border-blue-100 bg-blue-50/60 p-4">
              <div className="font-dm text-xs font-bold text-blue-800">
                PENDING SUBMISSION
              </div>

              <p className="mt-2 break-all font-dm text-sm font-bold text-slate-700">
                {file.name}
              </p>

              <p className="mt-1 font-dm text-xs text-slate-500">
                {(file.size / 1024).toFixed(1)} KB
              </p>

              {preview && (
                file.type.startsWith("image/") ? (
                  <img
                    src={preview}
                    alt="Pending signed Delivery Receipt"
                    className="mt-3 max-h-80 w-full rounded border bg-white object-contain"
                  />
                ) : (
                  <iframe
                    src={preview}
                    title="Pending signed Delivery Receipt"
                    sandbox=""
                    className="mt-3 h-80 w-full rounded border bg-white"
                  />
                )
              )}

              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={checking || submitting || Boolean(uploadedId) || uncertain}
                  onClick={() => {
                    setFile(null);
                    setPreview("");
                    setMessage("");
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 font-dm text-xs font-bold"
                >
                  REMOVE FILE
                </button>

                <button
                  type="button"
                  disabled={checking || submitting || uncertain}
                  onClick={() => setConfirming(true)}
                  title="Submit the selected signed Delivery Receipt."
                  className="rounded-md bg-[#1A2B4A] px-4 py-2 font-dm text-xs font-extrabold text-white opacity-50"
                >
                  {submitting
                    ? "SUBMITTING..."
                    : uploadedId
                      ? "RETRY SUBMISSION"
                      : "SUBMIT SIGNED DR"}
                </button>
              </div>
            </div>
          )}

          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-5 text-center hover:bg-slate-100">
            <input
              type="file"
              accept=".pdf,.jpg,.jpeg,.png"
              disabled={checking || submitting || Boolean(uploadedId) || uncertain}
              className="hidden"
              onChange={event => {
                const candidate = event.currentTarget.files?.[0];
                event.currentTarget.value = "";

                if (candidate) void prepareFile(candidate);
              }}
            />

            <FileCheck2 size={21} className="text-slate-500" />

            <span className="font-dm text-xs font-bold text-slate-700">
              {checking
                ? "PREPARING FILE..."
                : file
                  ? "REPLACE FILE"
                  : "UPLOAD SIGNED DELIVERY RECEIPT"}
            </span>

            <span className="font-dm text-[10px] text-slate-500">
              PDF, JPG, or PNG
            </span>
          </label>

          {confirming && (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Confirm signed receipt submission"
              className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/40 p-4"
            >
              <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-xl">
                <h3 className="font-syne text-base font-bold text-slate-900">
                  Submit Signed Delivery Receipt
                </h3>

                <p className="mt-3 font-dm text-sm text-slate-600">
                  Confirm that the selected document is the signed
                  receipt for this delivery.
                </p>

                <p className="mt-3 break-all rounded-md bg-slate-50 p-3 font-dm text-xs font-bold">
                  {file?.name}
                </p>

                {message && (
                  <p role="alert" className="mt-3 text-xs text-red-700">
                    {message}
                  </p>
                )}

                <div className="mt-5 flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setConfirming(false)}
                    className="rounded-md border px-3 py-2 text-xs font-bold"
                  >
                    CANCEL
                  </button>

                  <button
                    type="button"
                    disabled={submitting || uncertain}
                    onClick={() => void submitSignedReceipt()}
                    className="rounded-md bg-[#1A2B4A] px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                  >
                    {submitting ? "SUBMITTING..." : "CONFIRM SUBMISSION"}
                  </button>
                </div>
              </div>
            </div>
          )}

          {uncertain && (
            <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Upload outcome is uncertain. Do not upload another copy
              until the existing upload has been verified.
            </p>
          )}

          {message && (
            <p role="status" className="font-dm text-xs text-slate-600">
              {message}
            </p>
          )}
        </div>
      )}
    </section>
  );
}


function LiveLogisticsReceiptPreview({ inquiry, onClose }: { inquiry: LogisticsRecord; onClose: () => void }) {
  const shipment = inquiry.shipment;
  if (!shipment || !inquiry.deliveryReceiptNumber) return null;

  const items = shipment.waybillItems ?? [];

  const amounts = items.map(item => {
    const value = (item as { lineAmount?: string | null }).lineAmount;
    return value == null || String(value).trim() === ""
      ? NaN
      : Number(value);
  });

  const receiptAmount =
    amounts.length > 0 && amounts.every(Number.isFinite)
      ? amounts.reduce((sum, value) => sum + value, 0)
      : undefined;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/50 p-4 sm:p-6" role="dialog" aria-modal="true" aria-label="Delivery Receipt preview" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
      <style>{`
        @page { size: portrait; margin: 14mm; }
        @media print {
          body * { visibility: hidden !important; }
          #live-logistics-delivery-receipt, #live-logistics-delivery-receipt * { visibility: visible !important; }
          #live-logistics-delivery-receipt { position: fixed; inset: 0; width: 100%; padding: 24px; background: white; color: #0f172a; }
          .live-logistics-dr-actions { display: none !important; }
          .live-logistics-dr-scroll { overflow: visible !important; background: white !important; padding: 0 !important; }
          #live-logistics-delivery-receipt { box-shadow: none !important; border: none !important; }
        }
      `}</style>
      <div className="flex max-h-[90dvh] w-full max-w-2xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl">
          <div className="live-logistics-dr-actions flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3">
            <div>
              <h2 className="font-syne text-base font-bold text-[#1A2B4A]">Delivery Receipt Preview</h2>
              <p className="font-dm text-xs text-slate-500">{inquiry.deliveryReceiptNumber}</p>
            </div>
            <button type="button" onClick={onClose} aria-label="Close preview" className="rounded-md px-3 py-1 text-xl text-slate-500 hover:bg-slate-100">
              {"\u00D7"}
            </button>
          </div>
          <div className="live-logistics-dr-scroll min-h-0 flex-1 overflow-y-auto bg-slate-100 p-3 sm:p-5">
        <article id="live-logistics-delivery-receipt" className="border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <header className="mb-5 flex items-start justify-between gap-4 border-b-2 border-[#1A2B4A] pb-4">
            <div>
              <div className="font-syne text-2xl font-extrabold tracking-tight text-[#1A2B4A]">ENTER-FLOW</div>
              <div className="font-dm mt-5 flex items-center gap-2 text-base font-extrabold tracking-wide text-slate-900">
                DELIVERY RECEIPT
              </div>
            </div>
            <div className="text-right">
              <div className="font-dm text-[10px] font-bold uppercase tracking-wider text-slate-500">DR Number</div>
              <div className="font-mono-jb mt-1 text-xl font-bold text-[#1A2B4A]">{inquiry.deliveryReceiptNumber}</div>
              <div className="font-dm mt-2 text-xs text-slate-600">Date: {formatDate(inquiry.deliveryReceiptGeneratedAt)}</div>
            </div>
          </header>

          <div className="grid grid-cols-2 gap-x-6 gap-y-3">
            <ReceiptField label="JO Number" value={orderReference(inquiry)} />
            <ReceiptField label="PO Number" value={poReference(inquiry)} />
            <ReceiptField label="Customer" value={inquiry.clientName} />
            <ReceiptField label="Delivery Method" value={inquiry.deliveryMethod ?? "—"} />
            <ReceiptField label="Delivery Date" value={formatDate(undefined)} />
            <ReceiptField label="Waybill / Reference" value={inquiry.waybillNumber ?? inquiry.waybillIdentifier ?? inquiry.trackingRef ?? "—"} />
            <div className="col-span-2">
              <ReceiptField label="Delivery Address" value={shipment.deliveryAddress || "Not recorded"} />
            </div>
          </div>

          <div className="mt-8 overflow-hidden border-y border-slate-300">
            <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 font-dm text-[10px] font-bold uppercase tracking-wider text-slate-600">
              Items
            </div>
            <div className="grid grid-cols-[1fr_90px_120px] gap-3 border-b border-slate-200 px-3 py-2 font-dm text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <span>Description</span><span className="text-right">Quantity</span><span className="text-right">Amount</span>
            </div>
            {items.map((product, index) => (
              <div key={index} className="grid grid-cols-[1fr_90px_120px] gap-3 px-3 py-3 font-dm text-sm text-slate-800">
                <span>{product.name}</span>
                <span className="text-right">{product.quantity}</span>
                <span className="text-right">{currency(amounts[index]) ?? "-"}</span>
              </div>
            ))}
            <div className="flex justify-between border-t border-slate-200 bg-slate-50 px-3 py-3 font-dm text-sm font-bold text-slate-900">
              <span>Total Quantity: {items.reduce((sum, item) => sum + Number(item.quantity), 0)}</span>
              <span>Total: {currency(receiptAmount) ?? "-"}</span>
            </div>
          </div>

          <div className="mt-14 grid grid-cols-2 gap-12 font-dm text-xs text-slate-700">
            <div className="border-t border-slate-500 pt-2">Received By / Signature</div>
            <div className="border-t border-slate-500 pt-2">Date Received</div>
          </div>
        </article>
          </div>
        <div className="live-logistics-dr-actions flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-200 bg-white px-4 py-3">
          <button onClick={onClose} className="rounded-md border border-slate-300 px-4 py-2 font-dm text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Close
          </button>

          {shipment.receiptDocumentId && (
            <button
              type="button"
              onClick={async () => {
        const row = shipment;

        if (!row?.id) return;

        try {
          const deliveryId = encodeURIComponent(String(row.id));

          const detailResponse = await fetch(
            "/api/logistics/shipments/" + deliveryId,
            {
              credentials: "same-origin",
              cache: "no-store",
              redirect: "error",
              signal: AbortSignal.timeout(15000)
            }
          );

          if (!detailResponse.ok) {
            throw new Error("Receipt details HTTP " + detailResponse.status);
          }

          const result = await detailResponse.json();
          const detail = result.data ?? result;

          if (String(detail?.id) !== String(row.id)) {
            throw new Error("Unexpected delivery identity.");
          }

          const receipt = detail.deliveryReceipts?.find(
            (item: { reference: string; documentId?: string }) =>
              item.reference === inquiry.deliveryReceiptNumber
          );

          if (!receipt?.documentId) {
            throw new Error("Active receipt document unavailable.");
          }

          const documentId = encodeURIComponent(
            String(receipt.documentId)
          );

          const response = await fetch(
            "/api/phase2/documents/deliveries/" +
              deliveryId + "/files/" + documentId,
            {
              credentials: "same-origin",
              cache: "no-store",
              redirect: "error",
              signal: AbortSignal.timeout(15000)
            }
          );

          if (!response.ok) {
            throw new Error("Document retrieval HTTP " + response.status);
          }

          const blob = await response.blob();

          if (
            blob.type.split(";")[0] !== "application/pdf" ||
            await blob.slice(0,5).text() !== "%PDF-"
          ) {
            throw new Error("Invalid PDF document.");
          }

          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");

          link.href = url;
          link.download = inquiry.deliveryReceiptNumber + ".pdf";

          document.body.appendChild(link);
          link.click();
          link.remove();

          setTimeout(() => URL.revokeObjectURL(url),10000);

        } catch (error) {
          console.error("DR download failed:",error);
          window.alert(
            "Unable to download Delivery Receipt. " +
            (error instanceof Error ? error.message : "Unknown error")
          );
        }
      }}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 font-dm text-xs font-bold text-[#1A2B4A] hover:bg-slate-50"
            >
              DOWNLOAD PDF
            </button>
          )}
          <button onClick={() => window.print()} className="inline-flex items-center gap-2 rounded-md bg-[#1A2B4A] px-4 py-2 font-dm text-sm font-bold text-white hover:opacity-90">
            <Printer size={15} /> PRINT RECEIPT
          </button>
        </div>
      </div>
    </div>
  );
}
