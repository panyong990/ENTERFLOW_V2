import {financialDaysRemaining} from "../../../shared/paymentDates.mjs";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { BOMLine, CostConfig } from "./materials";
import { createDemoInquiries } from "./demoOrders";
import { discardPendingSignedDeliveryReceiptAttachment, loadInquiryAttachments, promotePendingSignedDeliveryReceipt, readFileAsDataUrl, saveInquiryAttachments, saveProductSketchAttachments } from "./attachments";
import { createRealReadOnlyProvider } from "./realMode.js";
import { calculateProductionDeadline } from "./productionDeadline";

/* Quotation document — what the client sees */
export interface QuotationLineItem {
  lineTotal?: number;
  no: number;
  qty: number;
  unit: string;             // "pcs"
  description: string;      // "FILTER BAG"
  subDescription?: string;  // "SIZE : 135mm × 99 INCHES"
  unitPrice: number;
  materialAvailability?: {
    materialId: string;
    materialName: string;
    unit: string;
    requiredQuantity: number;
    stockQuantity: number;
    status: "on_stock" | "not_on_stock";
    shortageQuantity?: number;
  }[];
}

export interface WarehouseStockResponseSnapshot {
  requestId: string;
  responseAt: string;
  respondedBy: string;
  type: "initial" | "updated";
  materials: {
    materialId: string;
    materialName: string;
    unit: string;
    requiredQuantity: number;
    currentQuantity: number;
    status: "sufficient" | "shortage";
    shortageQuantity?: number;
  }[];
}

export interface QuotationDoc {
  validityDays?: number;
  deliveryMethod?: string;
  deliveryMethodId?: string;
  revisionDisplayReference?: string;
  displayReference?: string;
  quotationNo: string;       // "Q-2026-001"
  date: string;              // "Apr 26, 2026"
  validUntil: string;        // "May 26, 2026"
  lineItems: QuotationLineItem[];
  discounts?: { label: string; percent: number }[];
  total?: number;
  note: string;
  noteHighlighted: boolean;
  /* Packaging add-on */
  packaging?: { materialId: string; materialName: string; qty: number; unitPrice: number; includeInUnit: boolean };
  /* Shipping add-on */
  shipping?: {
    label: string;
    amount: number;
    includeInUnit: boolean;
    transitEstimate?: {
      minCalendarDays: number;
      maxCalendarDays: number;
      isPlaceholder: boolean;
    };
  };
  /* Terms */
  termsOfPayment: "15-Day Terms" | "30-Day Terms";
  timeOfDelivery: string;    // "3–4 working weeks upon receipt of P.O."
  placeOfDelivery: string;
  preparedBy: string;
  /* Send tracking */
  sentAt?: string;
  sentBy?: string;
  stockCheckedAt?: string;
  warehouseStockResponse?: WarehouseStockResponseSnapshot;
  /* Downpayment (Section D) — staff sets this in Tab 3 of the quotation builder */
  downpaymentPercent?: number;
  downpaymentAmount?: number;
}

export type Stage =
  | "inquiry"
  | "quotation"
  | "po"
  | "jo"
  | "in_production"
  | "quality_inspection"
  | "ready_for_dispatch"
  | "dispatched"
  | "delivered"
  | "paid"
  | "overdue";

export const stageLabel: Record<Stage, string> = {
  inquiry: "New Inquiry",
  quotation: "Quotation Sent",
  po: "PO Validation",
  jo: "JO Created",
  in_production: "In Production",
  quality_inspection: "Quality Inspection",
  ready_for_dispatch: "Ready for Dispatch",
  dispatched: "Dispatched",
  delivered: "Delivered",
  paid: "Paid",
  overdue: "Overdue",
};

export const stageColor: Record<Stage, { bg: string; fg: string }> = {
  inquiry:           { bg: "#E2E8F0", fg: "#475569" },
  quotation:         { bg: "#FEF3C7", fg: "#B45309" },
  po:                { bg: "#DCFCE7", fg: "#15803D" },
  jo:                { bg: "#FEE2E2", fg: "#991B1B" },
  in_production:     { bg: "#DBEAFE", fg: "#1D4ED8" },
  quality_inspection:{ bg: "#EDE9FE", fg: "#6D28D9" },
  ready_for_dispatch:{ bg: "#FFE4E6", fg: "#9F1239" },
  dispatched:        { bg: "#FDE68A", fg: "#92400E" },
  delivered:         { bg: "#CCFBF1", fg: "#0F766E" },
  paid:              { bg: "#DCFCE7", fg: "#166534" },
  overdue:           { bg: "#FEE2E2", fg: "#C8102E" },
};

export interface ProductLine {
  id: string;
  /* Filter type code from FILTER_TYPES (e.g. "OILSEP"). Legacy seeds may have human strings. */
  type: string;
  /* Human-readable name entered by the client/staff (e.g. "Air/Oil Separator Filter"). Required for new orders. */
  filterName?: string;
  /* Cylindrical group dimensions (also used by legacy seeds) */
  od1?: string; od2?: string; id1?: string; id2?: string; height?: string; overallHeight?: string;
  /* Flat-panel / pocket-bag / HEPA dimensions */
  length?: string; width?: string; thickness?: string; depth?: string; pocketCount?: string;
  /* Bag / dust collector dimensions */
  diameter?: string;
  clothCuttingWidth?: string; clothCuttingLength?: string;
  springPlateCenterToCenter?: string; springPlateWidth?: string; springPlateLength?: string;
  /* Pad / disc dimensions (padOd / padId — avoid colliding with the row id field) */
  padOd?: string; padId?: string;
  /* Common spec fields */
  media?: string; innerCore?: string; outerCore?: string;
  endCap?: string; brand?: string; others?: string;
  oring?: string; gasket?: string; oem?: string;
  qty: number;
  notes?: string;
  /* Per-product wizard state — stored so each filter keeps its own settings */
  filtrationRating?: string;   // e.g. "5-micron" / "custom"
  sketchFileName?: string;     // filename of the engineer sketch attached to THIS product
}

export interface QuotationLine {
  productId: string;
  materialCost: number;
  labor: number;
  markupPct: number;
}

export interface Quotation {
  sentDate: string;
  leadTimeDays: number;
  lines: QuotationLine[];
}

export interface JOSpecs {
  filtrationRating?: string; bondingAdhesive?: string; notes?: string;
  od1?: string; od2?: string; id1?: string; id2?: string;
  height?: string; overallHeight?: string;
  length?: string; width?: string; thickness?: string; depth?: string; pocketCount?: string;
  diameter?: string;
  clothCuttingWidth?: string; clothCuttingLength?: string;
  springPlateCenterToCenter?: string; springPlateWidth?: string; springPlateLength?: string;
  padOd?: string; padId?: string;
  endCap?: string; media?: string; innerCore?: string; outerCore?: string;
  oring?: string; gasket?: string; oem?: string; brand?: string; others?: string;
}

export interface ClientReceipt {
  id: string;
  date: string;
  filename: string;
  amount: number;
  note?: string;
}

export type PaymentType = "DOWNPAYMENT" | "BALANCE_PAYMENT" | "FULL_PAYMENT";
export type PaymentVerificationStatus = "pending" | "verified" | "rejected";
export type PaymentState =
  | "DOWNPAYMENT_REQUIRED"
  | "DOWNPAYMENT_PARTIAL"
  | "DOWNPAYMENT_COMPLETE"
  | "FULL_PAYMENT_REQUIRED"
  | "BALANCE_PAYMENT_REQUIRED"
  | "FULLY_PAID";

export interface OfficialReceipt {
  orNumber: string;
  issueDate: string;
  invoiceId: string;
  invoiceNo: string;
  clientName: string;
  amount: number;
  issuedBy: string;
  status: "issued";
  documentDataUrl: string;
}

/* Canonical payment record used by the payment workflow. Legacy receipt and
   confirmed-payment fields remain on Inquiry for existing UI compatibility. */
export interface PaymentRecord {
  id: string;
  inquiryId?: string;
  invoiceNo?: string;
  paymentType: PaymentType;
  submittedAmount: number;
  verifiedAmount?: number;
  method?: string;
  referenceNumber?: string;
  receiptFile?: string;
  receiptDataUrl?: string;
  paymentDate: string;
  verificationStatus: PaymentVerificationStatus;
  verifiedAt?: string;
  rejectionReason?: string;
  rejectedAt?: string;
  note?: string;
}

export interface PaymentStateSummary {
  invoiceTotal: number;
  requiredDownpaymentAmount: number;
  verifiedDownpaymentAmount: number;
  remainingDownpayment: number;
  downpaymentStatus: "NOT_REQUIRED" | "REQUIRED" | "PARTIAL" | "COMPLETE";
  totalVerifiedPayments: number;
  remainingInvoiceBalance: number;
  currentPaymentType: PaymentType | null;
  state: PaymentState;
}

/* Replacement request — submitted by client, processed by operations */
export interface ReplacementRequest {
  id: string;
  requestedAt: string;         // ISO timestamp
  reason: string;              // why they want replacement
  defectDescription: string;   // what's wrong
  qty: number;                 // how many pcs to replace
  proofFileName?: string;      // photo of defect
  status: "pending" | "processing" | "resolved";
  resolvedAt?: string;
  joNumber?: string;           // replacement JO number once created
}

/* Production stage history entry */
export interface StageEntry {
  stage: number;            // 0-8 (9 production stages, see PRODUCTION_STAGES below)
  completedAt: string;      // ISO timestamp
  completedBy: string;
  reason?: string;          // for reverts
  status: "done" | "reverted";
}

/* The 9 production stages — single source of truth */
export const PRODUCTION_STAGES = [
  "Molding",
  "Cutting of Steel Plate",
  "Spotting of Filter Core",
  "Assembling",
  "Inserting of Filter Media",
  "Trimming",
  "Top/Bottom Cap Sealing (Heating)",
  "Gasket / O-Ring Fitting",
  "Quality / Product Inspection",
] as const;

export interface CancellationRequestHistory {
  reason: string;
  requestedAt: string;
  requestedBy: "client" | "management";
  resolution: "pending" | "approved" | "declined" | "completed";
  response?: string;
  resolvedAt?: string;
}

export interface Inquiry {
  placeOfDelivery?: string;
  legacyReference?: string;
  id: string;
  code: string;
  clientName: string;
  contactPerson: string;
  generalNotes?: string;
  paymentTerms: "15-Day Terms" | "30-Day Terms";
  products: ProductLine[];
  stage: Stage;
  submittedDate: string;
  quotation?: Quotation;
  poUploaded?: boolean;
  poFileName?: string;
  poNumber?: string;
  poLegacyReference?: string;
  poSubmissionReference?: string;
  poFileDataUrl?: string;
  poUploadedAt?: string;
  /** Sales confirmation state for a client-uploaded PO. */
  poReceived?: boolean;
  poStatus?: "Pending Sales Review" | "Approved" | "Rejected";
  poSubmissions?: POSubmission[];
  urgent?: boolean;
  dueDate?: string;
  productionDueDate?: string;
  /* — sketch optionally uploaded at inquiry stage — */
  inquirySketch?: string;
  archived?: boolean;
  archiveReason?: "rejected" | "cancelled";
  archiveDate?: string;
  archiveNote?: string;
  cancellationType?: "direct" | "sales-approved";
  /* — JO finalization — */
  joNumber?: string;
  joCompletedAt?: string;
  joSpecs?: JOSpecs;
  joSketch?: string;
  dpReceiptFile?: string;
  signedQuotationFile?: string;
  /* — delivery / invoicing — */
  deliveredDate?: string;
  invoiceNo?: string;
  invoiceAmount?: number;
  invoiceDate?: string;
  invoiceDueDate?: string;
  clientSignedDRFileName?: string;
  clientSignedDRUploadedAt?: string;
  paymentCycleStartedAt?: string;
  /** Invoice exists as a Sales draft until Sales explicitly sends it. */
  invoiceSentAt?: string;
  /* — client-uploaded payment receipts — */
  clientPaymentReceipts?: ClientReceipt[];
  /* — confirmed payments (secretary-confirmed amounts that show on the client side) — */
  confirmedPayments?: { id: string; date: string; amount: number; method: string; ref: string }[];
  payments?: PaymentRecord[];
  /* Accounting-issued Official Receipt; separate from payment completion. */
  officialReceipt?: OfficialReceipt;
  /* — cancellation approval flow — */
  pendingCancellation?: { reason: string; requestedAt: string; requestedBy: "client" | "management" };
  cancellationHistory?: CancellationRequestHistory[];
  /* — bill of materials + cost config (set during quotation, carried into JO) — */
  billOfMaterials?: BOMLine[];
  costConfig?: CostConfig;
  unitPrice?: number;
  quotedTotal?: number;
  /* — formal quotation document (Tab 3 output) — */
  quotationDoc?: QuotationDoc;
  /* — flag set when this JO's materials have been deducted during JO generation — */
  inventoryDeducted?: boolean;
  /* — production tracking — */
  currentStage?: number;             // 0-9 cursor into the 9 production stages
  stageHistory?: StageEntry[];
  paused?: boolean;
  pauseReason?: string;
  /* — payment tracking — */
  amountPaid?: number;
  paidAt?: string;
  /* — logistics / delivery receipt workflow — */
  deliveryMethod?: "Lalamove" | "AP Cargo" | "Fast Cargo" | "Company Vehicle" | "Client Pick-up";
  trackingRef?: string;
  deliveryTrackingLink?: string;
  drFileName?: string;
  drUploadedAt?: string;
  deliveryReceiptNumber?: string;
  deliveryReceiptGeneratedAt?: string;
  deliveryReceiptGeneratedBy?: string;
  deliveryReceiptSentToLogisticsAt?: string;
  deliveryReceiptSentAt?: string;
  pendingSignedDeliveryReceiptFileName?: string;
  pendingSignedDeliveryReceiptSubmittedBy?: string;
  pendingSignedDeliveryReceiptDataUrl?: string;
  signedDeliveryReceiptFileName?: string;
  signedDeliveryReceiptSubmittedBy?: string;
  signedDeliveryReceiptReceivedAt?: string;
  signedDeliveryReceiptNumber?: string;
  signedDeliveryReceiptDataUrl?: string;
  fulfillmentCompletedAt?: string;
  /* — quotation revision flow (client requests, sales reviews, version history) — */
  revisionNote?: string;
  revisionRequests?: {
    id: string;
    note: string;
    requestedAt: string;
    quotationNo?: string;
    status: "pending" | "processed";
    processedAt?: string;
    responseQuotationNo?: string;
    quotationId?: string;
    decision?: "approved" | "rejected";
    response?: string;
    fulfilled?: boolean;
  }[];
  quotationHistory?: QuotationDoc[];
  /* — urgent upgrade two-way comm — */
  urgentUpgradeRequested?: boolean;
  urgentUpgradeResponse?: string;
  /* — waybill / dispatch (used by WaybillScanner) — */
  waybillNumber?: string;
  waybillIdentifier?: string;
  waybillPrintedAt?: string;
  waybillLog?: { ts: string; status: string; note?: string }[];
  dispatchedAt?: string;
  /* — Downpayment workflow (Section D) — */
  downpaymentPercent?: number;          // e.g. 30 for 30%
  downpaymentAmount?: number;           // computed at quotation time
  /* Accounting → Client: payment details sent for downpayment */
  downpaymentPaymentDetails?: {
    method: "Bank Transfer" | "GCash" | "Check" | "Other";
    accountName?: string;
    accountNumber?: string;
    bankName?: string;
    note?: string;
    sentAt: string;
  };
  /* Client → Accounting: receipt uploaded */
  downpaymentReceiptFile?: string;      // client-uploaded proof
  downpaymentReceiptUploadedAt?: string;
  /* Accounting confirms DP received; ops/sales can then mark "received" badge */
  downpaymentConfirmed?: boolean;       // set true once secretary confirms the DP receipt
  downpaymentConfirmedAt?: string;
  downpaymentConfirmedBy?: string;
  /* — Multiple JOs per inquiry (Section F) — */
  parentInquiryId?: string;             // child JOs reference the original inquiry's id
  reorderSourceInquiryId?: string;
  /* — Per-product BOM/cost data (Sections C/N) — */
  productsBillOfMaterials?: (BOMLine[] | null)[];
  productsCostConfig?: (CostConfig | null)[];
  productsUnitPrice?: (number | null)[];
  productsQuotedTotal?: (number | null)[];
  productIndex?: number;
  /* — Replacement requests (client-initiated, max 2 per order) — */
  replacementRequests?: ReplacementRequest[];
  /* — This inquiry is itself a replacement JO — */
  isReplacement?: boolean;
  replacementParentId?: string;   // id of the original inquiry
}

export interface POSubmission {
  id: string;
  fileName: string;
  poNumber: string;
  submittedAt: string;
  status: "Pending Sales Review" | "Approved" | "Rejected";
  fileDataUrl?: string;
  rejectionReason?: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

export function latestPOSubmission(inquiry: Pick<Inquiry, 'poSubmissions'>): POSubmission | undefined {
  return inquiry.poSubmissions?.[inquiry.poSubmissions.length - 1];
}

export function poReviewStatus(inquiry: Pick<Inquiry, 'poStatus' | 'poSubmissions' | 'poReceived' | 'poFileName' | 'poUploaded' | 'poFileDataUrl'>): POSubmission["status"] | undefined {
  return inquiry.poStatus
    ?? latestPOSubmission(inquiry)?.status
    ?? (inquiry.poReceived
      ? "Approved"
      : inquiry.poFileName && (inquiry.poUploaded || inquiry.poFileDataUrl)
        ? "Pending Sales Review"
        : undefined);
}

function paymentDueDate(paymentTerms: Inquiry["paymentTerms"], receiptAt: string): string | undefined {
  const due = new Date(receiptAt);
  if (Number.isNaN(due.getTime())) return undefined;
  due.setDate(due.getDate() + (paymentTerms === "30-Day Terms" ? 30 : 15));
  return due.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function hasValidSignedDeliveryReceipt(inquiry: Inquiry): boolean {
  return Boolean(
    inquiry.signedDeliveryReceiptFileName
    && inquiry.deliveryReceiptNumber
    && inquiry.signedDeliveryReceiptNumber === inquiry.deliveryReceiptNumber
    && inquiry.signedDeliveryReceiptReceivedAt
    && !Number.isNaN(Date.parse(inquiry.signedDeliveryReceiptReceivedAt)),
  );
}

export function paymentDaysRemaining(invoiceDueDate: string, now = new Date()): number | undefined {
  return financialDaysRemaining(invoiceDueDate,now);
}

export function resolveProductBOM(inquiry: Inquiry, productIndex: number): BOMLine[] | undefined {
  const productBOM = inquiry.productsBillOfMaterials?.[productIndex];
  if (productBOM && productBOM.length > 0) return productBOM;

  if (inquiry.products.length === 1) {
    const sharedBOM = inquiry.billOfMaterials;
    if (sharedBOM && sharedBOM.length > 0) return sharedBOM;
  }
  return undefined;
}

export function poNumberForDisplay(inquiry: Pick<Inquiry, "poNumber" | "poFileName">): string | undefined {
  const storedPONumber = inquiry.poNumber?.trim();
  if ('salesRecord' in inquiry) return storedPONumber || undefined;
  if (storedPONumber && /^PO-\d{4}-\d+$/i.test(storedPONumber)) return storedPONumber;

  const filenameReference = inquiry.poFileName?.replace(/\.[^.]+$/, "");
  return filenameReference && /^PO-\d{4}-\d+$/i.test(filenameReference)
    ? filenameReference
    : undefined;
}

export interface FinalizeJOData {
  joNumber: string;
  productionDueDate: string;
  deliveryMethod: NonNullable<Inquiry["deliveryMethod"]>;
  joSpecs?: JOSpecs;
  joSketch?: string;
  dpReceiptFile?: string;
  signedQuotationFile?: string;
}

export function isValidProductionDueDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export const unitPrice = (l: QuotationLine) => Math.round((l.materialCost + l.labor) * (1 + l.markupPct / 100));
export const lineSubtotal = (line: QuotationLine, qty: number) => unitPrice(line) * qty;
export const quotationTotal = (inq: Inquiry) =>
  (inq.quotation?.lines ?? []).reduce((sum, l) => {
    const p = inq.products.find((p) => p.id === l.productId);
    return sum + (p ? lineSubtotal(l, p.qty) : 0);
  }, 0);

export const toMoneyCents = (amount: number): number => Math.round(amount * 100);
export const fromMoneyCents = (cents: number): number => cents / 100;
export const formatMoney = (amount: number): string =>
  fromMoneyCents(toMoneyCents(amount)).toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const invoiceTotal = (inq: Inquiry): number =>
  fromMoneyCents(toMoneyCents(inq.invoiceAmount ?? inq.quotedTotal ?? quotationTotal(inq)));

export const requiredDownpaymentAmount = (inq: Inquiry): number => {
  const percent = inq.quotationDoc?.downpaymentPercent ?? inq.downpaymentPercent ?? 0;
  return fromMoneyCents(Math.round(toMoneyCents(invoiceTotal(inq)) * percent / 100));
};

const legacyPaymentRecords = (inq: Inquiry): PaymentRecord[] => {
  const requiredDp = requiredDownpaymentAmount(inq);
  const legacy = inq.confirmedPayments ?? [];
  if (legacy.length > 0) {
    return legacy.map((payment) => ({
      id: payment.id,
      inquiryId: inq.id,
      invoiceNo: inq.invoiceNo,
      paymentType: requiredDp > 0 ? "DOWNPAYMENT" : "FULL_PAYMENT",
      submittedAmount: payment.amount,
      verifiedAmount: payment.amount,
      method: payment.method,
      referenceNumber: payment.ref,
      paymentDate: payment.date,
      verificationStatus: "verified",
    }));
  }
  if ((inq.amountPaid ?? 0) > 0) {
    return [{
      id: `legacy-paid-${inq.id}`,
      inquiryId: inq.id,
      invoiceNo: inq.invoiceNo,
      paymentType: requiredDp > 0 ? "DOWNPAYMENT" : "FULL_PAYMENT",
      submittedAmount: inq.amountPaid ?? 0,
      verifiedAmount: inq.amountPaid ?? 0,
      paymentDate: inq.paidAt ?? inq.deliveredDate ?? inq.submittedDate,
      verificationStatus: "verified",
    }];
  }
  return [];
};

export const paymentRecords = (inq: Inquiry): PaymentRecord[] => {
  const canonical = inq.payments ?? [];
  const canonicalIds = new Set(canonical.map((payment) => payment.id));
  const records = [
    ...legacyPaymentRecords(inq).filter((payment) => !canonicalIds.has(payment.id)),
    ...canonical,
  ];
  return Array.from(new Map(records.map((payment) => [payment.id, payment])).values());
};

export const verifiedPayments = (inq: Inquiry): PaymentRecord[] =>
  paymentRecords(inq).filter((payment) => payment.verificationStatus === "verified");

export const paymentState = (inq: Inquiry): PaymentStateSummary => {
  const total = invoiceTotal(inq);
  const requiredDp = requiredDownpaymentAmount(inq);
  const totalCents = toMoneyCents(total);
  const requiredDpCents = toMoneyCents(requiredDp);
  const verified = verifiedPayments(inq);
  const verifiedDpCents = verified
    .filter((payment) => payment.paymentType === "DOWNPAYMENT")
    .reduce((sum, payment) => sum + toMoneyCents(payment.verifiedAmount ?? payment.submittedAmount), 0);
  const totalVerifiedCents = verified.reduce(
    (sum, payment) => sum + toMoneyCents(payment.verifiedAmount ?? payment.submittedAmount),
    0,
  );
  const verifiedDp = fromMoneyCents(verifiedDpCents);
  const totalVerified = fromMoneyCents(totalVerifiedCents);
  const remainingDp = fromMoneyCents(Math.max(0, requiredDpCents - verifiedDpCents));
  const remainingBalance = fromMoneyCents(Math.max(0, totalCents - totalVerifiedCents));

  if (remainingBalance === 0) {
    return {
      invoiceTotal: total,
      requiredDownpaymentAmount: requiredDp,
      verifiedDownpaymentAmount: verifiedDp,
      remainingDownpayment: remainingDp,
      downpaymentStatus: requiredDpCents > 0 ? "COMPLETE" : "NOT_REQUIRED",
      totalVerifiedPayments: totalVerified,
      remainingInvoiceBalance: 0,
      currentPaymentType: null,
      state: "FULLY_PAID",
    };
  }
  if (requiredDpCents > 0 && verifiedDpCents < requiredDpCents) {
    return {
      invoiceTotal: total,
      requiredDownpaymentAmount: requiredDp,
      verifiedDownpaymentAmount: verifiedDp,
      remainingDownpayment: remainingDp,
      downpaymentStatus: verifiedDpCents > 0 ? "PARTIAL" : "REQUIRED",
      totalVerifiedPayments: totalVerified,
      remainingInvoiceBalance: remainingBalance,
      currentPaymentType: "DOWNPAYMENT",
      state: verifiedDpCents > 0 ? "DOWNPAYMENT_PARTIAL" : "DOWNPAYMENT_REQUIRED",
    };
  }
  return {
    invoiceTotal: total,
    requiredDownpaymentAmount: requiredDp,
    verifiedDownpaymentAmount: verifiedDp,
    remainingDownpayment: 0,
    downpaymentStatus: requiredDpCents > 0 ? "COMPLETE" : "NOT_REQUIRED",
    totalVerifiedPayments: totalVerified,
    remainingInvoiceBalance: remainingBalance,
    currentPaymentType: requiredDpCents > 0 ? "BALANCE_PAYMENT" : "FULL_PAYMENT",
    state: requiredDpCents > 0 ? "BALANCE_PAYMENT_REQUIRED" : "FULL_PAYMENT_REQUIRED",
  };
};

export function paymentSubmissionAllowance(inq: Inquiry): { paymentType: PaymentType | null; maxAmount: number } {
  const state = paymentState(inq);
  const paymentType = state.currentPaymentType;
  if (!paymentType || inq.stage === "paid") return { paymentType: null, maxAmount: 0 };

  const records = paymentRecords(inq);
  if (records.some((payment) => payment.verificationStatus === "pending")) {
    return { paymentType: null, maxAmount: 0 };
  }

  if (
    paymentType === "BALANCE_PAYMENT"
    && (!hasValidSignedDeliveryReceipt(inq)
      || inq.paymentCycleStartedAt !== inq.signedDeliveryReceiptReceivedAt)
  ) return { paymentType: null, maxAmount: 0 };

  const pendingAmountCents = records
    .filter((payment) => payment.verificationStatus === "pending")
    .reduce((sum, payment) => sum + toMoneyCents(payment.submittedAmount), 0);
  const availableBalanceCents = Math.max(0, toMoneyCents(state.remainingInvoiceBalance) - pendingAmountCents);
  const typeBalanceCents = paymentType === "DOWNPAYMENT"
    ? toMoneyCents(state.remainingDownpayment)
    : toMoneyCents(state.remainingInvoiceBalance);
  const maxAmount = fromMoneyCents(Math.min(availableBalanceCents, typeBalanceCents));

  return maxAmount > 0
    ? { paymentType, maxAmount }
    : { paymentType: null, maxAmount: 0 };
}

export const exactDownpaymentValidationMessage = (inq: Inquiry, submittedAmount: number): string | undefined => {
  const requiredCents = toMoneyCents(requiredDownpaymentAmount(inq));
  if (toMoneyCents(submittedAmount) === requiredCents) return undefined;
  return `Please enter the exact required downpayment amount of ₱${formatMoney(fromMoneyCents(requiredCents))}. Partial or excess downpayment amounts are not accepted.`;
};

const seed: Inquiry[] = import.meta.env.DEV ? [
  {
    id: "i1", code: "INQ-005", clientName: "B.E. Aerospace", contactPerson: "M. Rivera",
    paymentTerms: "30-Day Terms", submittedDate: "Apr 10, 2026", stage: "po", poUploaded: true,
    poFileName: "PO-2026-0418.pdf", urgent: true, dueDate: "Apr 30, 2026",
    products: [
      { id: "p1", type: "Air Filter", od1: "107", id1: "64.6", height: "252", media: "Microglass Fiber", innerCore: "Expanded Metal Perfo 2mm", oem: "KF-OS.107.65.252", qty: 30, notes: "Same spec as previous order" },
    ],
    quotation: { sentDate: "Apr 11, 2026", leadTimeDays: 14, lines: [{ productId: "p1", materialCost: 800, labor: 400, markupPct: 30 }] },
  },
  {
    id: "i2", code: "INQ-004", clientName: "G.U. Engineering", contactPerson: "A. Tan",
    paymentTerms: "15-Day Terms", submittedDate: "Apr 12, 2026", stage: "po", poUploaded: true,
    poFileName: "PO-2026-0421.pdf",
    products: [
      { id: "p1", type: "Oil Separator Filter", od1: "200", od2: "167", id1: "108", height: "160", media: "Microglass Fiber", innerCore: "Perfo Steel 2mm", outerCore: "Perfo 6mm", oem: "KF-OS.200/167.108.160", qty: 30 },
    ],
    quotation: { sentDate: "Apr 13, 2026", leadTimeDays: 18, lines: [{ productId: "p1", materialCost: 1350, labor: 600, markupPct: 25 }] },
  },
  {
    id: "i3", code: "INQ-006", clientName: "Maynilad", contactPerson: "J. Domingo",
    paymentTerms: "30-Day Terms", submittedDate: "Apr 20, 2026", stage: "quotation",
    products: [
      { id: "p1", type: "Pleated Filter ZS20", od1: "175", id1: "20", height: "87", media: "Pleated ZS20 w/ Double Alum Screen", oem: "KF-OF.175.20.87", qty: 200 },
    ],
    quotation: { sentDate: "Apr 21, 2026", leadTimeDays: 20, lines: [{ productId: "p1", materialCost: 320, labor: 180, markupPct: 35 }] },
  },
  {
    id: "i4", code: "INQ-007", clientName: "Monaco", contactPerson: "P. Garcia",
    paymentTerms: "15-Day Terms", submittedDate: "Apr 22, 2026", stage: "inquiry",
    products: [
      { id: "p1", type: "Air Oil Separator", media: "Microglass Fiber", oem: "MNC-AOS-3.0", qty: 50 },
      { id: "p2", type: "Oil Filter", media: "Pleated 5-micron", qty: 30 },
    ],
  },
  {
    id: "i5", code: "INQ-008", clientName: "Emerald Vinyl", contactPerson: "R. Lim",
    paymentTerms: "15-Day Terms", submittedDate: "Apr 25, 2026", stage: "inquiry",
    products: [
      { id: "p1", type: "Column Filter", height: "350", media: "Microglass Fiber", innerCore: "Perfo Steel 1.5mm", qty: 20 },
    ],
  },
  /* — already-generated JO (seed for demo, currently in production at stage 8) — */
  {
    id: "i0", code: "INQ-001", clientName: "B.E. Aerospace", contactPerson: "M. Rivera",
    paymentTerms: "30-Day Terms", submittedDate: "Mar 28, 2026", stage: "in_production",
    poFileName: "PO-2026-9901.pdf", urgent: true, dueDate: "Apr 30, 2026",
    products: [
      { id: "p1", type: "Air Filter", od1: "115", od2: "103", id1: "64.6", height: "500", media: "Microglass Fiber", innerCore: "Expanded Metal Perfo 2mm", oem: "KF-OS.107.65.252", qty: 50 },
    ],
    quotation: { sentDate: "Mar 29, 2026", leadTimeDays: 14, lines: [{ productId: "p1", materialCost: 800, labor: 400, markupPct: 30 }] },
    joNumber: "JO-2026-001",
    joSpecs: { od1: "115", od2: "103", id1: "64.6", height: "500", overallHeight: "512", endCap: "E.G. (1.0mm)", media: "Microglass Fiber / Inside", innerCore: "Expanded Metal Perfo 2mm", brand: "Hitachi Comp.", oem: "KF-OS.107.65.252" },
    joSketch: "KF-OS.107.65.252_drawing.pdf",
    signedQuotationFile: "QT-2026-9901-signed.pdf",
    dpReceiptFile: "DP-receipt-BE-Mar2026.jpg",
    currentStage: 8,
    stageHistory: Array.from({ length: 8 }, (_, i) => ({
      stage: i, completedAt: new Date(Date.now() - (8 - i) * 24 * 60 * 60 * 1000).toISOString(),
      completedBy: ["F. Santos", "J. Reyes", "M. Tan", "J. Reyes", "M. Tan", "M. Tan", "J. Reyes", "F. Santos"][i],
      status: "done" as const,
    })),
    inventoryDeducted: true,
    invoiceAmount: 78000,
  },
  /* — Maynilad — ready for dispatch, demo for Logistics — */
  {
    id: "i6", code: "INQ-002", clientName: "Maynilad", contactPerson: "J. Domingo",
    paymentTerms: "30-Day Terms", submittedDate: "Mar 25, 2026", stage: "ready_for_dispatch",
    poFileName: "PO-2026-9531.pdf", urgent: false, dueDate: "Apr 30, 2026",
    products: [
      { id: "p1", type: "Pleated Filter ZS20", od1: "175", id1: "20", height: "87", media: "Pleated ZS20 w/ Double Alum Screen", oem: "KF-OF.175.20.87", qty: 100 },
    ],
    quotation: { sentDate: "Mar 26, 2026", leadTimeDays: 18, lines: [{ productId: "p1", materialCost: 320, labor: 180, markupPct: 35 }] },
    joNumber: "JO-2026-002",
    joSpecs: { od1: "175", id1: "20", height: "87", media: "Pleated ZS20 w/ Double Alum Screen", oem: "KF-OF.175.20.87" },
    joSketch: "KF-OF.175.20.87_drawing.pdf",
    currentStage: 9,
    stageHistory: Array.from({ length: 9 }, (_, i) => ({ stage: i, completedAt: new Date(Date.now() - (9 - i) * 24 * 60 * 60 * 1000).toISOString(), completedBy: "F. Santos", status: "done" as const })),
    inventoryDeducted: true,
    invoiceAmount: 50040,
    deliveryMethod: "Lalamove",
  },
  /* — Maynilad delivered — pending payment, demo for Payments Ledger — */
  {
    id: "i7", code: "INQ-003", clientName: "Maynilad", contactPerson: "J. Domingo",
    paymentTerms: "30-Day Terms", submittedDate: "Mar 18, 2026", stage: "delivered",
    poFileName: "PO-2026-9533.pdf",
    products: [
      { id: "p1", type: "Pleated Filter 5-Micron", od1: "175", id1: "20", height: "87", media: "Pleated 5-Micron", oem: "KF-OF.175.20.87-5M", qty: 100 },
    ],
    quotation: { sentDate: "Mar 19, 2026", leadTimeDays: 14, lines: [{ productId: "p1", materialCost: 280, labor: 160, markupPct: 35 }] },
    joNumber: "JO-2026-003",
    joSpecs: { od1: "175", id1: "20", height: "87", media: "Pleated 5-Micron", oem: "KF-OF.175.20.87-5M" },
    currentStage: 9,
    stageHistory: Array.from({ length: 9 }, (_, i) => ({ stage: i, completedAt: new Date(Date.now() - (14 - i) * 24 * 60 * 60 * 1000).toISOString(), completedBy: "F. Santos", status: "done" as const })),
    inventoryDeducted: true,
    deliveredDate: "Mar 30, 2026",
    invoiceNo: "SI-2026-9533",
    invoiceAmount: 46800,
    invoiceDueDate: "Apr 29, 2026",
    deliveryMethod: "Lalamove",
    drFileName: "DR-2026-9533-signed.jpg",
    amountPaid: 23400,
    confirmedPayments: [{ id: "cp-seed-1", date: "Apr 10, 2026", amount: 23400, method: "BDO Bank Transfer", ref: "BDO-2026-04100" }],
  },
  /* ── DEMO: freshly delivered B.E. Aerospace transaction with NO replacement filed yet.
        Drops into the client portal's Transactions tab inside the open replacement window
        (30-Day Terms → 2-week window). Click "Request Replacement" on this row to walk
        the full flow: client files request → sales creates replacement JO → production picks it up. ── */
  {
    id: "i10", code: "INQ-009", clientName: "B.E. Aerospace", contactPerson: "M. Rivera",
    paymentTerms: "30-Day Terms",
    submittedDate: new Date(Date.now() - 18 * 24 * 60 * 60 * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    stage: "delivered",
    poFileName: "PO-2026-9560.pdf",
    products: [
      { id: "p1", type: "Oil Filter", od1: "95", id1: "30", height: "180", media: "Cellulose / Resin Impregnated", oem: "KF-OF.95.30.180", qty: 25 },
    ],
    quotation: { sentDate: new Date(Date.now() - 17 * 24 * 60 * 60 * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), leadTimeDays: 12, lines: [{ productId: "p1", materialCost: 520, labor: 250, markupPct: 30 }] },
    joNumber: "JO-2026-009",
    joSpecs: { od1: "95", id1: "30", height: "180", media: "Cellulose / Resin Impregnated", oem: "KF-OF.95.30.180" },
    joSketch: "KF-OF.95.30.180_drawing.pdf",
    billOfMaterials: [],
    costConfig: { laborCost: 250, markupPct: 30, vatType: "Exclusive", includeLabor: true, vatRate: 12, applyMarkup: false, applyVAT: false },
    unitPrice: 1001,
    quotedTotal: 25025,
    currentStage: 9,
    stageHistory: Array.from({ length: 9 }, (_, i) => ({ stage: i, completedAt: new Date(Date.now() - (9 - i) * 24 * 60 * 60 * 1000).toISOString(), completedBy: "F. Santos", status: "done" as const })),
    inventoryDeducted: true,
    /* Delivered 3 days ago → still well inside the 2-week replacement window */
    deliveredDate: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    invoiceNo: "SI-2026-9560",
    invoiceAmount: 25025,
    invoiceDueDate: new Date(Date.now() + 27 * 24 * 60 * 60 * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    deliveryMethod: "Lalamove",
    drFileName: "DR-2026-9560-signed.jpg",
  },
  {
    id: "i8", code: "INQ-005", clientName: "B.E. Aerospace", contactPerson: "M. Rivera",
    paymentTerms: "30-Day Terms", submittedDate: "Apr 2, 2026", stage: "delivered",
    poFileName: "PO-2026-9551.pdf",
    products: [
      { id: "p1", type: "Air Filter", od1: "107", id1: "64.6", height: "252", media: "Microglass Fiber", innerCore: "Expanded Metal Perfo 2mm", oem: "KF-OS.107.65.252", qty: 40 },
    ],
    quotation: { sentDate: "Apr 3, 2026", leadTimeDays: 14, lines: [{ productId: "p1", materialCost: 800, labor: 400, markupPct: 30 }] },
    joNumber: "JO-2026-005",
    joSpecs: { od1: "107", id1: "64.6", height: "252", media: "Microglass Fiber", innerCore: "Expanded Metal Perfo 2mm", oem: "KF-OS.107.65.252" },
    joSketch: "KF-OS.107.65.252_drawing.pdf",
    billOfMaterials: [],
    costConfig: { laborCost: 400, markupPct: 30, vatType: "Exclusive", includeLabor: true, vatRate: 12, applyMarkup: false, applyVAT: false },
    unitPrice: 1560,
    quotedTotal: 62400,
    currentStage: 9,
    stageHistory: Array.from({ length: 9 }, (_, i) => ({ stage: i, completedAt: new Date(Date.now() - (11 - i) * 24 * 60 * 60 * 1000).toISOString(), completedBy: "F. Santos", status: "done" as const })),
    inventoryDeducted: true,
    deliveredDate: "Apr 28, 2026",
    invoiceNo: "SI-2026-9551",
    invoiceAmount: 62400,
    invoiceDueDate: "May 28, 2026",
    deliveryMethod: "Lalamove",
    drFileName: "DR-2026-9551-signed.jpg",
  },
  /* ── DEMO: B.E. Aerospace production job already in progress ── */
  {
    id: "i9", code: "INQ-005R", clientName: "B.E. Aerospace", contactPerson: "M. Rivera",
    paymentTerms: "30-Day Terms",
    submittedDate: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    stage: "in_production",
    generalNotes: "REPLACEMENT for INQ-005 — Defective seals on 5 units — air leaks during pressure test",
    products: [
      { id: "p1-r", type: "Air Filter", od1: "107", id1: "64.6", height: "252", media: "Microglass Fiber", innerCore: "Expanded Metal Perfo 2mm", oem: "KF-OS.107.65.252", qty: 5 },
    ],
    joNumber: "JO-2026-005R",
    joSpecs: { od1: "107", id1: "64.6", height: "252", media: "Microglass Fiber", innerCore: "Expanded Metal Perfo 2mm", oem: "KF-OS.107.65.252" },
    joSketch: "KF-OS.107.65.252_drawing.pdf",
    billOfMaterials: [],
    costConfig: { laborCost: 400, markupPct: 30, vatType: "Exclusive", includeLabor: true, vatRate: 12, applyMarkup: false, applyVAT: false },
    unitPrice: 1560,
    quotedTotal: 7800,
    urgent: true,
    isReplacement: true,
    replacementParentId: "i8",
    currentStage: 4,
    stageHistory: Array.from({ length: 4 }, (_, i) => ({ stage: i, completedAt: new Date(Date.now() - (4 - i) * 24 * 60 * 60 * 1000).toISOString(), completedBy: ["F. Santos", "J. Reyes", "M. Tan", "J. Reyes"][i], status: "done" as const })),
    inventoryDeducted: true,
  },
] : [];

interface Ctx {
  inquiries: Inquiry[];
  archivedInquiries: Inquiry[];
  completedJOs: Inquiry[];
  clearedPOs: string[];
  addInquiry: (i: Omit<Inquiry, "id" | "code" | "stage" | "submittedDate" | "archived" | "archiveReason" | "archiveDate">) => string;
  addInquiryWithProductSketches: (
    inquiry: Omit<Inquiry, "id" | "code" | "stage" | "submittedDate" | "archived" | "archiveReason" | "archiveDate">,
    sketches: Record<string, File>,
  ) => Promise<string>;
  sendQuotation: (id: string, q: Quotation) => void;
  uploadPO: (id: string, fileName: string, fileDataUrl: string, poNumber: string) => boolean;
  reviewPO: (id: string, status: "Approved" | "Rejected", reviewedBy: string, rejectionReason?: string) => boolean;
  finalizeJO: (id: string, data: FinalizeJOData) => void;
  rejectInquiry: (id: string, reason: string) => Promise<boolean>;
  cancelInquiry: (id: string, reason?: string) => void;
  cancelJOFromProduction: (joNumber: string, reason?: string) => void;
  /* Cancellation approval workflow */
  requestCancellation: (id: string, reason: string, requestedBy: "client" | "management") => void;
  approveCancellation: (id: string) => void;
  declineCancellation: (id: string) => void;
  /* Secretary confirms a client receipt — pushes it to confirmedPayments visible on client portal */
  confirmClientPayment: (inquiryId: string, payment: { date: string; amount: number; method: string; ref: string }) => string | undefined;
  submitPayment: (inquiryId: string, payment: Omit<PaymentRecord, "id" | "inquiryId" | "paymentType" | "verificationStatus" | "verifiedAmount">) => boolean;
  verifyPayment: (inquiryId: string, paymentId: string, verifiedAmount?: number) => void;
  rejectPayment: (inquiryId: string, paymentId: string, reason: string) => boolean;
  generateOfficialReceiptNumber: () => string;
  issueOfficialReceipt: (inquiryId: string, orNumber: string, issuedBy: string) => boolean;
  /* BOM lifecycle */
  setBillOfMaterials: (id: string, bom: BOMLine[], costConfig: CostConfig, unitPrice: number, quotedTotal: number) => void;
  setProductsCosting: (id: string, data: { boms: (BOMLine[] | null)[]; configs: (CostConfig | null)[]; unitPrices: (number | null)[]; totals: (number | null)[] }) => void;
  markInventoryDeducted: (joNumber: string) => void;
  /* Quotation document */
  setQuotationDoc: (id: string, doc: QuotationDoc) => void;
  generateQuotationNumber: () => string;
  /* Auto-incrementing PO + JO numbers (PO-YYYY-NNNN / JO-YYYY-NNNN) */
  generatePONumber: () => string;
  generateJONumber: () => string;
  generateInvoice: (id: string) => string | undefined;
  generateDeliveryReceipt: (id: string) => string | undefined;
  sendDeliveryReceiptToLogistics: (id: string) => boolean;
  markDeliveryReceiptSent: (id: string, trackingLink?: string) => void;
  sendInvoice: (id: string) => boolean;
  finalizeProductJOs: (id: string, data: FinalizeJOData[]) => string[];
  addClientReceipt: (inquiryId: string, receipt: Omit<ClientReceipt, "id">) => void;
  addReplacementRequest: (inquiryId: string, req: Omit<ReplacementRequest, "id" | "status" | "requestedAt">) => void;
  resolveReplacement: (inquiryId: string, requestId: string) => void;
  markPOCleared: (po: string) => void;
  /* — Generic update — write any field on an inquiry. The single write-through used by all modules. */
  updateInquiry: (id: string, patch: Partial<Inquiry>) => void;
  /* — Filter helper for derived tables in modules — */
  inquiriesByStage: (stages: Stage[]) => Inquiry[];
  /* — pipeline progress — */
  setStage: (id: string, stage: Stage) => void;
  setUrgent: (id: string, urgent: boolean, dueDate?: string) => void;
  setDueDate: (id: string, due: string) => void;
  markDelivered: (
    id: string,
    deliveredDate: string,
    invoiceNo?: string,
    invoiceAmount?: number,
  ) => void;
  savePendingSignedDeliveryReceipt: (
    id: string,
    fileName: string,
    fileDataUrl: string,
    submittedBy: "Client" | "Logistics Staff",
  ) => Promise<void>;
  discardPendingSignedDeliveryReceipt: (id: string) => Promise<void>;
  submitPendingSignedDeliveryReceipt: (id: string) => Promise<void>;
  /* — Downpayment workflow (Section D) — */
  sendDownpaymentDetails: (id: string, details: NonNullable<Inquiry["downpaymentPaymentDetails"]>) => void;
  uploadDownpaymentReceipt: (id: string, fileName: string) => void;
  confirmDownpayment: (id: string, confirmedBy?: string) => void;
  /* — Replacement: create a JO directly from a parent inquiry's replacement request — */
  createReplacementJO: (parentInquiryId: string, requestId: string, qty: number, reason: string) => string;
  reorderToProduction: (sourceInquiryId: string) => string;
  byClient: (name: string) => Inquiry[];
  isNewClient: (name: string) => boolean;
}

const OrdersContext = createContext<Ctx | null>(null);

const ORDERS_STORAGE_KEY = "enterflow.orders.v1";

interface PersistedOrdersState {
  inquiries: Inquiry[];
  clearedPOs: string[];
}

function businessState(inquiries: Inquiry[]): Inquiry[] {
  return inquiries.map(({ poFileDataUrl, poSubmissions, pendingSignedDeliveryReceiptDataUrl, signedDeliveryReceiptDataUrl, payments, ...inquiry }) => ({
    ...inquiry,
    poSubmissions: poSubmissions?.map(({ fileDataUrl, ...submission }) => submission),
    payments: payments?.map(({ receiptDataUrl, ...payment }) => payment),
  }));
}

function addDevelopmentDemoInquiries(inquiries: Inquiry[]): Inquiry[] {
  if (!import.meta.env.DEV) return inquiries;
  const existingIds = new Set(inquiries.map((inquiry) => inquiry.id));
  const missingDemoInquiries = createDemoInquiries(inquiries)
    .filter((inquiry) => !existingIds.has(inquiry.id));
  return missingDemoInquiries.length > 0
    ? [...inquiries, ...missingDemoInquiries]
    : inquiries;
}

function repairPersistedDemoOilfilBom(inquiries: Inquiry[]): { inquiries: Inquiry[]; changed: boolean } {
  if (!import.meta.env.DEV) return { inquiries, changed: false };
  const matches = inquiries.filter((inquiry) => {
    if (inquiry.products.length !== 1) return false;
    const product = inquiry.products[0];
    const productCode = product.type.trim().toUpperCase();
    const filterCode = product.filterName?.trim().toUpperCase();
    return (productCode === "OILFIL" || filterCode === "OILFIL")
      && Number(product.od1) === 175
      && Number(product.id1) === 20
      && Number(product.height) === 87
      && product.qty === 20;
  });

  if (matches.length !== 1) return { inquiries, changed: false };
  const target = matches[0];
  const productBOM = target.productsBillOfMaterials?.[0];
  const activeBOM = productBOM && productBOM.length > 0 ? productBOM : target.billOfMaterials;
  if (!activeBOM) return { inquiries, changed: false };

  const matchingLines = activeBOM.filter((line) => line.materialId === "OR-NBR-STD");
  if (matchingLines.length !== 1) return { inquiries, changed: false };
  const line = matchingLines[0];
  if (Number.isFinite(line.qtyConsumed) && line.qtyConsumed > 0) return { inquiries, changed: false };

  // Demo/test data repair only; this is not an authoritative manufacturing quantity.
  const repairedBOM = activeBOM.map((bomLine) =>
    bomLine === line ? { ...bomLine, qtyConsumed: 1 } : bomLine
  );
  const repairedInquiry: Inquiry = productBOM && productBOM.length > 0
    ? {
        ...target,
        productsBillOfMaterials: target.productsBillOfMaterials?.map((bom, index) => index === 0 ? repairedBOM : bom),
      }
    : { ...target, billOfMaterials: repairedBOM };

  return {
    inquiries: inquiries.map((inquiry) => inquiry.id === target.id ? repairedInquiry : inquiry),
    changed: true,
  };
}

function attachmentState(inquiry: Inquiry) {
  return {
    poFileDataUrl: inquiry.poFileDataUrl,
    poSubmissionDataUrls: Object.fromEntries(
      (inquiry.poSubmissions ?? [])
        .filter((submission): submission is POSubmission & { fileDataUrl: string } => Boolean(submission.fileDataUrl))
        .map((submission) => [submission.id, submission.fileDataUrl]),
    ),
    pendingSignedDeliveryReceiptDataUrl: inquiry.pendingSignedDeliveryReceiptDataUrl,
    signedDeliveryReceiptDataUrl: inquiry.signedDeliveryReceiptDataUrl,
    paymentReceiptDataUrls: Object.fromEntries(
      (inquiry.payments ?? [])
        .filter((payment): payment is typeof payment & { receiptDataUrl: string } => Boolean(payment.receiptDataUrl))
        .map((payment) => [payment.id, payment.receiptDataUrl]),
    ),
  };
}

type OrdersStorage = Pick<Storage, "getItem" | "setItem">;

export function loadPersistedOrders(storage?: OrdersStorage): PersistedOrdersState | null {
  if (!import.meta.env.DEV) return null;
  try {
    const target = storage ?? (typeof window === "undefined" ? undefined : window.localStorage);
    if (!target) return null;
    const raw = target.getItem(ORDERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const value = parsed as Partial<PersistedOrdersState>;
    if (!Array.isArray(value.inquiries) || !Array.isArray(value.clearedPOs)) return null;
    if (!value.inquiries.every((inquiry) => (
      inquiry && typeof inquiry === "object"
      && typeof (inquiry as Inquiry).id === "string"
      && typeof (inquiry as Inquiry).clientName === "string"
      && typeof (inquiry as Inquiry).stage === "string"
    ))) return null;
    if (!value.clearedPOs.every((po) => typeof po === "string")) return null;
    const repaired = repairPersistedDemoOilfilBom(value.inquiries as Inquiry[]);
    const inquiries = addDevelopmentDemoInquiries(repaired.inquiries);
    if (repaired.changed || inquiries !== repaired.inquiries) {
      target.setItem(ORDERS_STORAGE_KEY, JSON.stringify({
        inquiries: businessState(inquiries),
        clearedPOs: value.clearedPOs,
      }));
    }
    return { inquiries, clearedPOs: value.clearedPOs as string[] };
  } catch {
    return null;
  }
}

export function persistOrders(mode: "demo" | "real", allInquiries: Inquiry[], clearedPOs: string[], storage?: OrdersStorage): void {
  if (mode === "real" || !import.meta.env.DEV) return;
  try {
    const target = storage ?? (typeof window === "undefined" ? undefined : window.localStorage);
    if (!target) return;
    target.setItem(ORDERS_STORAGE_KEY, JSON.stringify({ inquiries: businessState(allInquiries), clearedPOs }));
  } catch (error) {
    console.error("[EnterFlow] Could not persist order state to localStorage.");
  }
}


/** Demo-only transition. No network, notification, or persistence side effects. */
export function rejectDemoInquiry(inquiry: Inquiry | undefined, suppliedReason: string, at = new Date().toISOString()): Inquiry | null {
  if (!inquiry || inquiry.archived || inquiry.archiveReason || inquiry.stage !== 'inquiry' || typeof suppliedReason !== 'string' || !suppliedReason.isWellFormed()) return null;
  const reason = suppliedReason.trim();
  if (!reason || [...reason].length > 1000) return null;
  const history = [...(inquiry.cancellationHistory ?? [])];
  if (inquiry.pendingCancellation && !history.some(entry => entry.resolution === 'pending')) history.push({...inquiry.pendingCancellation,resolution:'pending'});
  return {...inquiry,archived:true,archiveReason:'rejected',archiveDate:at,archiveNote:reason,pendingCancellation:undefined,
    cancellationHistory:history.map(entry=>entry.resolution==='pending'?{...entry,resolution:'completed',resolvedAt:at,response:'Resolved due to inquiry rejection.'}:entry)};
}

export function OrdersProvider({ children, mode = "demo" }: { children: ReactNode; mode?: "demo" | "real" }) {
  const realMode = mode === "real";
  const [savedOrders] = useState<PersistedOrdersState | null>(() => realMode ? null : loadPersistedOrders());
  const [allInquiries, setAllInquiries] = useState<Inquiry[]>(() => realMode ? [] : savedOrders?.inquiries ?? addDevelopmentDemoInquiries(seed));
  const [clearedPOs, setClearedPOs] = useState<string[]>(() => realMode ? [] : savedOrders?.clearedPOs ?? []);
  const signedDRUploadsInProgress = useRef(new Set<string>());
  const paymentSequence = useRef(0);
  const rejectionClaims = useRef(new Set<string>());

  useEffect(() => {
    setAllInquiries((current) => {
      let changed = false;
      const next = current.map((inquiry) => {
        if (!hasValidSignedDeliveryReceipt(inquiry)) {
          if (!inquiry.fulfillmentCompletedAt && !inquiry.paymentCycleStartedAt) return inquiry;
          changed = true;
          return {
            ...inquiry,
            fulfillmentCompletedAt: undefined,
            paymentCycleStartedAt: undefined,
            invoiceDueDate: undefined,
          };
        }
        const receivedAt = inquiry.signedDeliveryReceiptReceivedAt!;
        const dueDate = paymentDueDate(inquiry.paymentTerms, receivedAt);
        if (
          inquiry.fulfillmentCompletedAt === receivedAt
          && inquiry.paymentCycleStartedAt === receivedAt
          && inquiry.invoiceDueDate === dueDate
        ) return inquiry;
        changed = true;
        return {
          ...inquiry,
          fulfillmentCompletedAt: receivedAt,
          paymentCycleStartedAt: receivedAt,
          invoiceDueDate: dueDate,
        };
      });
      return changed ? next : current;
    });
  }, [allInquiries]);

  useEffect(() => {
    persistOrders(realMode ? "real" : "demo", allInquiries, clearedPOs);
  }, [allInquiries, clearedPOs, realMode]);

  useEffect(() => {
    if (!savedOrders) return;
    let cancelled = false;
    const hydrate = async () => {
      try {
        const loaded = await Promise.all(allInquiries.map(async (inquiry) => ({
          inquiry,
          attachments: await loadInquiryAttachments(inquiry.id),
        })));
        if (cancelled) return;
        setAllInquiries((current) => current.map((inquiry) => {
          const entry = loaded.find((item) => item.inquiry.id === inquiry.id);
          if (!entry) return inquiry;
          const paymentReceiptDataUrls = entry.attachments.paymentReceiptDataUrls;
          return {
            ...inquiry,
            poFileDataUrl: entry.attachments.poFileDataUrl ?? inquiry.poFileDataUrl,
            poSubmissions: inquiry.poSubmissions?.map((submission) => ({
              ...submission,
              fileDataUrl: submission.fileDataUrl ?? entry.attachments.poSubmissionDataUrls?.[submission.id],
            })),
            pendingSignedDeliveryReceiptDataUrl: entry.attachments.pendingSignedDeliveryReceiptDataUrl ?? inquiry.pendingSignedDeliveryReceiptDataUrl,
            signedDeliveryReceiptDataUrl: entry.attachments.signedDeliveryReceiptDataUrl ?? inquiry.signedDeliveryReceiptDataUrl,
            payments: inquiry.payments?.map((payment) => ({
              ...payment,
              receiptDataUrl: payment.receiptDataUrl ?? paymentReceiptDataUrls[payment.id],
            })),
          };
        }));
      } catch (error) {
        console.error("[EnterFlow] Could not hydrate order attachments from IndexedDB.");
      }
    };
    void hydrate();
    return () => { cancelled = true; };
  }, [savedOrders]);

  useEffect(() => {
    const persistAttachments = async () => {
      try {
        await Promise.all(allInquiries.map((inquiry) => saveInquiryAttachments(inquiry.id, attachmentState(inquiry))));
      } catch (error) {
        console.error("[EnterFlow] Could not persist order attachments to IndexedDB.");
      }
    };
    void persistAttachments();
  }, [allInquiries]);

  /* "inquiries" = pipeline visible on Sales kanban (pre-JO).  Once JO is created, the order moves into production. */
  const inquiries = allInquiries.filter(
    (i) => !i.archived && (i.stage === "inquiry" || i.stage === "quotation" || i.stage === "po")
  );
  const archivedInquiries = allInquiries.filter((i) => i.archived);
  const completedJOs = allInquiries.filter(
    (i) => !i.archived && (i.stage === "jo" || i.stage === "in_production" || i.stage === "quality_inspection" || i.stage === "ready_for_dispatch" || i.stage === "dispatched" || i.stage === "delivered" || i.stage === "paid" || i.stage === "overdue")
  );

  const markPOCleared: Ctx["markPOCleared"] = (po) => {
    setClearedPOs((prev) => prev.includes(po) ? prev : [...prev, po]);
  };

  const addInquiry: Ctx["addInquiry"] = (data) => {
    const id = `inq-${Date.now()}`;
    const num = String(allInquiries.length + 4).padStart(3, "0");
    const code = `INQ-${num}`;
    setAllInquiries((prev) => [
      ...prev,
      {
        ...data,
        id, code, stage: "inquiry",
        submittedDate: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      },
    ]);
    return code;
  };

  const addInquiryWithProductSketches: Ctx["addInquiryWithProductSketches"] = async (data, sketchFiles) => {
    const id = `inq-${Date.now()}`;
    const num = String(allInquiries.length + 4).padStart(3, "0");
    const code = `INQ-${num}`;
    const productIds = new Set(data.products.map((product) => product.id));
    const sketches = Object.fromEntries(
      await Promise.all(
        Object.entries(sketchFiles)
          .filter(([productId]) => productIds.has(productId))
          .map(async ([productId, file]) => [
            productId,
            { fileName: file.name, dataUrl: await readFileAsDataUrl(file) },
          ] as const),
      ),
    );
    await saveProductSketchAttachments(id, sketches);
    setAllInquiries((prev) => [
      ...prev,
      {
        ...data,
        id, code, stage: "inquiry",
        submittedDate: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      },
    ]);
    return code;
  };

  const sendQuotation: Ctx["sendQuotation"] = (id, q) => {
    setAllInquiries((prev) => prev.map((x) => (x.id === id ? { ...x, stage: "quotation", quotation: q } : x)));
  };

  const uploadPO: Ctx["uploadPO"] = (id, fileName, fileDataUrl, poNumber) => {
    const inquiry = allInquiries.find((item) => item.id === id);
    if (!inquiry || !fileName.trim() || !fileDataUrl.trim() || !poNumber.trim()) return false;
    const currentStatus = poReviewStatus(inquiry);
    const hasExistingPO = Boolean(inquiry.poUploaded || inquiry.poFileName || inquiry.poFileDataUrl);
    if (hasExistingPO && (currentStatus !== "Rejected" || inquiry.stage !== "po")) return false;
    if (!hasExistingPO && inquiry.stage !== "quotation") return false;

    const submittedAt = new Date().toISOString();
    const submission: POSubmission = {
      id: `${id}-po-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fileName,
      poNumber,
      submittedAt,
      status: "Pending Sales Review",
      fileDataUrl,
    };
    setAllInquiries((prev) => prev.map((item) => item.id === id ? {
      ...item,
      stage: "po",
      poUploaded: true,
      poFileName: fileName,
      poNumber,
      poFileDataUrl: fileDataUrl,
      poUploadedAt: submittedAt,
      poReceived: false,
      poStatus: "Pending Sales Review",
      poSubmissions: [...(item.poSubmissions ?? []), submission],
    } : item));
    return true;
  };

  const reviewPO: Ctx["reviewPO"] = (id, status, reviewedBy, rejectionReason) => {
    const reason = rejectionReason?.trim();
    const inquiry = allInquiries.find((item) => item.id === id);
    if (
      !inquiry
      || inquiry.stage !== "po"
      || poReviewStatus(inquiry) !== "Pending Sales Review"
      || !reviewedBy.trim()
    ) return false;
    if (status === "Rejected" && !reason) return false;

    const existingSubmission = latestPOSubmission(inquiry);
    const poNumber = poNumberForDisplay(inquiry);
    const submission: POSubmission | undefined = existingSubmission ?? (
      inquiry.poFileName && poNumber
        ? {
            id: `${id}-legacy-po`,
            fileName: inquiry.poFileName,
            poNumber,
            submittedAt: inquiry.poUploadedAt ?? new Date().toISOString(),
            status: "Pending Sales Review",
            fileDataUrl: inquiry.poFileDataUrl,
          }
        : undefined
    );
    if (!submission || submission.status !== "Pending Sales Review") return false;

    const reviewedAt = new Date().toISOString();
    const reviewedSubmission: POSubmission = {
      ...submission,
      status,
      reviewedAt,
      reviewedBy: reviewedBy.trim(),
      rejectionReason: status === "Rejected" ? reason : undefined,
    };
    setAllInquiries((prev) => prev.map((item) => item.id === id ? {
      ...item,
      poStatus: status,
      poReceived: status === "Approved",
      poSubmissions: item.poSubmissions?.length
        ? item.poSubmissions.map((entry) => entry.id === submission.id ? reviewedSubmission : entry)
        : [reviewedSubmission],
    } : item));
    return true;
  };

  const finalizeJO: Ctx["finalizeJO"] = (id, data) => {
    setAllInquiries((prev) =>
      prev.map((x) =>
        x.id === id
          ? {
              ...x,
              stage: "jo",
              joNumber: data.joNumber,
              productionDueDate: data.productionDueDate,
              deliveryMethod: data.deliveryMethod,
              joSpecs: data.joSpecs,
              joSketch: data.joSketch,
              dpReceiptFile: data.dpReceiptFile,
              signedQuotationFile: data.signedQuotationFile,
            }
          : x
      )
    );
  };

  const rejectInquiry: Ctx["rejectInquiry"] = async (id, reason) => {
    if (realMode || rejectionClaims.current.has(id)) return false;
    if (!rejectDemoInquiry(allInquiries.find(row=>row.id===id),reason)) return false;
    rejectionClaims.current.add(id);
    const at=new Date().toISOString();
    const result=await new Promise<boolean>(resolve=>setAllInquiries(previous=>{
      const rejected=rejectDemoInquiry(previous.find(row=>row.id===id),reason,at);
      resolve(!!rejected);
      return rejected?previous.map(row=>row.id===id?rejected:row):previous;
    }));
    if(!result)rejectionClaims.current.delete(id);
    return result;
  };

  const cancelInquiry: Ctx["cancelInquiry"] = (id, reason) => {
    const now = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== id || x.archived || x.pendingCancellation || !["inquiry", "quotation"].includes(x.stage)) return x;
      return {
        ...x,
        archived: true,
        archiveReason: "cancelled",
        archiveDate: now,
        archiveNote: reason,
        cancellationType: "direct",
        cancellationHistory: [
          ...(x.cancellationHistory ?? []),
          { reason: reason ?? "", requestedAt: now, requestedBy: "client" as const, resolution: "approved" as const, resolvedAt: now },
        ],
      };
    }));
  };

  const cancelJOFromProduction: Ctx["cancelJOFromProduction"] = (joNumber, reason) => {
    const now = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    setAllInquiries((prev) => prev.map((x) => x.joNumber === joNumber ? { ...x, archived: true, archiveReason: "cancelled", archiveDate: now, archiveNote: reason } : x));
  };

  /* Cancellation approval workflow — both sides go through this */
  const requestCancellation: Ctx["requestCancellation"] = (id, reason, requestedBy) => {
    const now = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== id || x.pendingCancellation || x.archived) return x;
      const request = { reason, requestedAt: now, requestedBy };
      return {
        ...x,
        pendingCancellation: request,
        cancellationHistory: [
          ...(x.cancellationHistory ?? []),
          { ...request, resolution: "pending" },
        ],
      };
    }));
  };

  const approveCancellation: Ctx["approveCancellation"] = (id) => {
    const now = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== id || !x.pendingCancellation) return x;
      const history = x.cancellationHistory ?? [];
      const pendingIndex = history.map((request) => request.resolution).lastIndexOf("pending");
      const cancellationHistory = pendingIndex < 0
        ? [...history, { ...x.pendingCancellation, resolution: "approved" as const, resolvedAt: now }]
        : history.map((request, index) => index === pendingIndex
          ? { ...request, resolution: "approved" as const, resolvedAt: now }
          : request);
      return {
        ...x,
        archived: true,
        archiveReason: "cancelled",
        archiveDate: now,
        archiveNote: x.pendingCancellation.reason,
        cancellationType: "sales-approved",
        pendingCancellation: undefined,
        cancellationHistory,
      };
    }));
  };

  const declineCancellation: Ctx["declineCancellation"] = (id) => {
    const now = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== id || !x.pendingCancellation) return x;
      const history = x.cancellationHistory ?? [];
      const pendingIndex = history.map((request) => request.resolution).lastIndexOf("pending");
      const cancellationHistory = pendingIndex < 0
        ? [...history, { ...x.pendingCancellation, resolution: "declined" as const, resolvedAt: now }]
        : history.map((request, index) => index === pendingIndex
          ? { ...request, resolution: "declined" as const, resolvedAt: now }
          : request);
      return { ...x, pendingCancellation: undefined, cancellationHistory };
    }));
  };

  const setBillOfMaterials: Ctx["setBillOfMaterials"] = (id, bom, costConfig, unitPrice, quotedTotal) => {
    setAllInquiries((prev) => prev.map((x) => (x.id === id ? { ...x, billOfMaterials: bom, costConfig, unitPrice, quotedTotal } : x)));
  };

  const setProductsCosting: Ctx["setProductsCosting"] = (id, data) => {
    setAllInquiries((prev) => prev.map((x) => (x.id === id ? {
      ...x,
      productsBillOfMaterials: data.boms,
      productsCostConfig: data.configs,
      productsUnitPrice: data.unitPrices,
      productsQuotedTotal: data.totals,
      billOfMaterials: data.boms[0] ?? x.billOfMaterials,
      costConfig: data.configs[0] ?? x.costConfig,
      unitPrice: data.unitPrices[0] ?? x.unitPrice,
      quotedTotal: data.totals.reduce<number>((s, v) => s + (v ?? 0), 0),
    } : x)));
  };

  const markInventoryDeducted: Ctx["markInventoryDeducted"] = (joNumber) => {
    setAllInquiries((prev) => prev.map((x) => (x.joNumber === joNumber ? { ...x, inventoryDeducted: true } : x)));
  };

  const setQuotationDoc: Ctx["setQuotationDoc"] = (id, doc) => {
    setAllInquiries((prev) => prev.map((x) => (x.id === id ? { ...x, quotationDoc: doc } : x)));
  };

  const generateQuotationNumber: Ctx["generateQuotationNumber"] = () => {
    /* Sequential within current year based on existing quotation docs */
    const year = new Date().getFullYear();
    const used = allInquiries
      .map((i) => i.quotationDoc?.quotationNo)
      .filter((n): n is string => !!n && n.startsWith(`Q-${year}-`))
      .map((n) => parseInt(n.split("-")[2] ?? "0", 10));
    const next = (used.length === 0 ? 1 : Math.max(...used) + 1).toString().padStart(3, "0");
    return `Q-${year}-${next}`;
  };

  /* PO-YYYY-NNNN — sequential within year, based on stored PO references */
  const generatePONumber: Ctx["generatePONumber"] = () => {
    const year = new Date().getFullYear();
    const poPattern = new RegExp(`^PO-${year}-(\\d+)$`, "i");
    const used = new Set(
      allInquiries
        .map((inquiry) => inquiry.poNumber?.trim().match(poPattern)?.[1])
        .filter((number): number is string => number !== undefined)
        .map((number) => Number.parseInt(number, 10)),
    );
    let next = (used.size ? Math.max(...used) : 0) + 1;
    while (used.has(next)) next += 1;
    return `PO-${year}-${next.toString().padStart(4, "0")}`;
  };

  /* SI-YYYY-NNNN — creates a shared invoice draft. Sending is a separate action. */
  const generateInvoice: Ctx["generateInvoice"] = (id) => {
    const inquiry = allInquiries.find((x) => x.id === id);
    if (!inquiry || inquiry.invoiceNo) return inquiry?.invoiceNo;

    const year = new Date().getFullYear();
    const used = allInquiries
      .map((x) => x.invoiceNo ?? "")
      .map((n) => {
        const m = n.match(new RegExp(`SI-${year}-(\\d+)`));
        return m ? parseInt(m[1], 10) : 0;
      });
    const next = ((used.length ? Math.max(...used) : 0) + 1).toString().padStart(4, "0");
    const invoiceNo = `SI-${year}-${next}`;
    const invoiceAmount = invoiceTotal(inquiry);
    const invoiceDate = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    const deliveryConfirmed = inquiry.stage === "delivered" || inquiry.stage === "paid" || inquiry.stage === "overdue";
    const paymentCycleStartedAt = deliveryConfirmed ? inquiry.clientSignedDRUploadedAt : undefined;
    const invoiceDueDate = paymentCycleStartedAt
      ? paymentDueDate(inquiry.paymentTerms, paymentCycleStartedAt)
      : undefined;

    setAllInquiries((prev) => prev.map((x) => x.id === id ? {
      ...x,
      invoiceNo,
      invoiceAmount,
      invoiceDate,
      invoiceDueDate,
      paymentCycleStartedAt,
      invoiceSentAt: undefined,
    } : x));
    return invoiceNo;
  };

  const generateDeliveryReceipt: Ctx["generateDeliveryReceipt"] = (id) => {
    const inquiry = allInquiries.find((x) => x.id === id);
    if (!inquiry) return undefined;
    if (inquiry.deliveryReceiptNumber) return inquiry.deliveryReceiptNumber;

    const year = new Date().getFullYear();
    const used = allInquiries
      .map((x) => x.deliveryReceiptNumber ?? "")
      .map((n) => {
        const m = n.match(new RegExp(`DR-${year}-(\\d+)`));
        return m ? parseInt(m[1], 10) : 0;
      });
    const next = ((used.length ? Math.max(...used) : 0) + 1).toString().padStart(4, "0");
    const deliveryReceiptNumber = `DR-${year}-${next}`;
    const timestamp = new Date().toISOString();

    setAllInquiries((prev) => prev.map((x) => x.id === id ? {
      ...x,
      deliveryReceiptNumber,
      deliveryReceiptGeneratedAt: timestamp,
      deliveryReceiptGeneratedBy: "Accountant",
    } : x));
    return deliveryReceiptNumber;
  };

  const sendDeliveryReceiptToLogistics: Ctx["sendDeliveryReceiptToLogistics"] = (id) => {
    const inquiry = allInquiries.find((x) => x.id === id);
    if (!inquiry?.deliveryReceiptNumber || !inquiry.waybillPrintedAt) return false;
    if (inquiry.deliveryReceiptSentToLogisticsAt) return true;

    setAllInquiries((prev) => prev.map((x) => x.id === id ? {
      ...x,
      deliveryReceiptSentToLogisticsAt: new Date().toISOString(),
    } : x));
    return true;
  };

  const markDeliveryReceiptSent: Ctx["markDeliveryReceiptSent"] = (id, trackingLink) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? {
      ...x,
      deliveryReceiptSentAt: new Date().toISOString(),
      deliveryTrackingLink: trackingLink ?? x.deliveryTrackingLink,
    } : x));
  };

  const sendInvoice: Ctx["sendInvoice"] = (id) => {
    const invoice = allInquiries.find((x) => x.id === id);
    if (!invoice?.invoiceNo) return false;
    const invoiceSentAt = new Date().toISOString();
    setAllInquiries((prev) => prev.map((x) => x.id === id ? { ...x, invoiceSentAt } : x));
    return true;
  };

  /* JO-YYYY-NNNN — sequential within year */
  const generateJONumber: Ctx["generateJONumber"] = () => {
    const year = new Date().getFullYear();
    const used = allInquiries
      .map((i) => i.joNumber ?? "")
      .map((n) => {
        const m = n.match(new RegExp(`JO-${year}-(\\d+)`));
        return m ? parseInt(m[1], 10) : 0;
      });
    const next = ((used.length ? Math.max(...used) : 0) + 1).toString().padStart(4, "0");
    return `JO-${year}-${next}`;
  };

  const finalizeProductJOs: Ctx["finalizeProductJOs"] = (id, data) => {
    const src = allInquiries.find((i) => i.id === id);
    const deliveryMethod = data[0]?.deliveryMethod;
    if (!deliveryMethod || data.some((job) => job.deliveryMethod !== deliveryMethod)) {
      console.error("Cannot generate Job Order: all products must use the selected final delivery method.");
      return [];
    }
    const calculation = src
      ? calculateProductionDeadline(
        src.quotationDoc?.timeOfDelivery,
        deliveryMethod,
      )
      : undefined;
    const productionDueDate = calculation?.productionDueDate;
    if (
      !productionDueDate
      || !isValidProductionDueDate(productionDueDate)
    ) {
      console.error("Cannot generate Job Order: the automatic production deadline could not be calculated or verified.");
      return [];
    }
    if (!src || src.stage !== "po" || src.joNumber || allInquiries.some((i) => i.parentInquiryId === id && i.stage === "jo")) return [];
    const parentInquiryId = src.parentInquiryId ?? src.id;
    const childIds: string[] = [];
    setAllInquiries((prev) => {
      const current = prev.find((inquiry) => inquiry.id === id);
      if (!current || current.stage !== "po" || current.joNumber || prev.some((inquiry) => inquiry.parentInquiryId === id && inquiry.stage === "jo")) return prev;
      const withoutSrc = prev.filter((x) => x.id !== id);
      const children = current.products.map((product, idx) => {
        const jo = data[idx] ?? data[0];
        const childId = idx === 0 ? id : `${id}-jo-${idx + 1}-${Date.now()}`;
        childIds.push(childId);
        return {
          ...current,
          id: childId,
          products: [product],
          productIndex: idx,
          parentInquiryId,
          stage: "jo" as Stage,
          joNumber: jo.joNumber,
          productionDueDate,
          deliveryMethod: jo.deliveryMethod,
          joSpecs: jo.joSpecs,
          joSketch: jo.joSketch,
          dpReceiptFile: jo.dpReceiptFile,
          signedQuotationFile: jo.signedQuotationFile,
          billOfMaterials: resolveProductBOM(current, idx),
          costConfig: current.productsCostConfig?.[idx] ?? current.costConfig,
          unitPrice: current.productsUnitPrice?.[idx] ?? current.unitPrice,
          quotedTotal: current.productsQuotedTotal?.[idx] ?? ((current.productsUnitPrice?.[idx] ?? current.unitPrice ?? 0) * product.qty),
          currentStage: 0,
          stageHistory: [],
          inventoryDeducted: false,
        };
      });
      return [...withoutSrc, ...children];
    });
    return childIds;
  };

  const confirmClientPayment: Ctx["confirmClientPayment"] = (inquiryId, payment) => {
    const source = allInquiries.find((inquiry) => inquiry.id === inquiryId);
    if (!source) return undefined;
    const allowance = paymentSubmissionAllowance(source);
    const paymentAmount = fromMoneyCents(toMoneyCents(payment.amount));
    if (
      !allowance.paymentType
      || !Number.isFinite(paymentAmount)
      || paymentAmount <= 0
      || toMoneyCents(paymentAmount) > toMoneyCents(allowance.maxAmount)
    ) return undefined;
    const id = `cp-${Date.now()}-${++paymentSequence.current}`;
    setAllInquiries((prev) => prev.map((x) => {
      const allowance = paymentSubmissionAllowance(x);
      if (
        x.id !== inquiryId
        || !allowance.paymentType
        || !Number.isFinite(paymentAmount)
        || paymentAmount <= 0
        || toMoneyCents(paymentAmount) > toMoneyCents(allowance.maxAmount)
      ) return x;
      return {
        ...x,
      payments: [
        ...(x.payments ?? []),
        {
          id,
          inquiryId,
          invoiceNo: x.invoiceNo,
          paymentType: allowance.paymentType,
          submittedAmount: paymentAmount,
          verifiedAmount: paymentAmount,
          method: payment.method,
          referenceNumber: payment.ref,
          paymentDate: payment.date,
          verificationStatus: "verified" as const,
        },
      ],
      confirmedPayments: [...(x.confirmedPayments ?? []), { ...payment, amount: paymentAmount, id }],
      };
    }));
    return id;
  };

  const submitPayment: Ctx["submitPayment"] = (inquiryId, payment) => {
    const submittedAmount = fromMoneyCents(toMoneyCents(payment.submittedAmount));
    const source = allInquiries.find((inquiry) => inquiry.id === inquiryId);
    if (!source) return false;
    const sourceAllowance = paymentSubmissionAllowance(source);
    if (
      !sourceAllowance.paymentType
      || !Number.isFinite(submittedAmount)
      || submittedAmount <= 0
      || toMoneyCents(submittedAmount) > toMoneyCents(sourceAllowance.maxAmount)
      || (sourceAllowance.paymentType === "DOWNPAYMENT"
        && toMoneyCents(submittedAmount) !== toMoneyCents(requiredDownpaymentAmount(source)))
    ) return false;
    const id = `pmt-${Date.now()}-${++paymentSequence.current}`;
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== inquiryId) return x;
      const allowance = paymentSubmissionAllowance(x);
      if (
        !allowance.paymentType
        || !Number.isFinite(submittedAmount)
        || submittedAmount <= 0
        || toMoneyCents(submittedAmount) > toMoneyCents(allowance.maxAmount)
        || (allowance.paymentType === "DOWNPAYMENT"
          && toMoneyCents(submittedAmount) !== toMoneyCents(requiredDownpaymentAmount(x)))
      ) return x;
      return {
        ...x,
      clientPaymentReceipts: payment.receiptFile
        ? [
            ...(x.clientPaymentReceipts ?? []),
            {
              id,
              date: payment.paymentDate,
              filename: payment.receiptFile,
              amount: submittedAmount,
              note: payment.note ?? payment.referenceNumber,
            },
          ]
        : x.clientPaymentReceipts,
      payments: [
        ...(x.payments ?? []),
        {
          ...payment,
          submittedAmount,
          id,
          inquiryId,
          invoiceNo: payment.invoiceNo ?? x.invoiceNo,
          paymentType: allowance.paymentType,
          verificationStatus: "pending" as const,
        },
      ],
      };
    }));
    return true;
  };

  const verifyPayment: Ctx["verifyPayment"] = (inquiryId, paymentId, verifiedAmount) => {
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== inquiryId) return x;
      const currentState = paymentState(x);
      const payments = (x.payments ?? []).map((payment) => {
        if (payment.id !== paymentId || payment.verificationStatus !== "pending" || payment.submittedAmount <= 0) return payment;
        const amountToVerifyCents = toMoneyCents(verifiedAmount ?? payment.submittedAmount);
        const submittedAmountCents = toMoneyCents(payment.submittedAmount);
        const invoiceBalanceCents = toMoneyCents(currentState.remainingInvoiceBalance);
        const downpaymentBalanceCents = toMoneyCents(currentState.remainingDownpayment);
        const maximumVerifiedCents = payment.paymentType === "DOWNPAYMENT"
          ? Math.min(submittedAmountCents, downpaymentBalanceCents, invoiceBalanceCents)
          : Math.min(submittedAmountCents, invoiceBalanceCents);
        if (!Number.isFinite(amountToVerifyCents) || amountToVerifyCents <= 0 || amountToVerifyCents > maximumVerifiedCents) return payment;
        return {
          ...payment,
          verifiedAmount: fromMoneyCents(amountToVerifyCents),
          verificationStatus: "verified" as const,
          verifiedAt: new Date().toISOString(),
        };
      });
      const verifiedInquiry = { ...x, payments };
      const state = paymentState(verifiedInquiry);
      const downpaymentConfirmed = toMoneyCents(state.requiredDownpaymentAmount) > 0
        && toMoneyCents(state.verifiedDownpaymentAmount) >= toMoneyCents(state.requiredDownpaymentAmount);
      return downpaymentConfirmed
        ? {
            ...verifiedInquiry,
            downpaymentConfirmed: true,
            downpaymentConfirmedAt: new Date().toISOString(),
            downpaymentConfirmedBy: "Accounting Secretary",
          }
        : verifiedInquiry;
    }));
  };

  const rejectPayment: Ctx["rejectPayment"] = (inquiryId, paymentId, reason) => {
    const rejectionReason = reason.trim();
    const inquiry = allInquiries.find((item) => item.id === inquiryId);
    if (
      !rejectionReason
      || !inquiry?.payments?.some((payment) => payment.id === paymentId && payment.verificationStatus === "pending")
    ) return false;

    setAllInquiries((prev) => prev.map((x) => x.id === inquiryId ? {
      ...x,
      payments: (x.payments ?? []).map((payment) => payment.id === paymentId && payment.verificationStatus === "pending" ? {
        ...payment,
        verifiedAmount: undefined,
        verificationStatus: "rejected" as const,
        rejectionReason,
        rejectedAt: new Date().toISOString(),
      } : payment),
    } : x));
    return true;
  };

  const generateOfficialReceiptNumber: Ctx["generateOfficialReceiptNumber"] = () => {
    const year = new Date().getFullYear();
    const used = allInquiries
      .map((inquiry) => inquiry.officialReceipt?.orNumber)
      .filter((number): number is string => Boolean(number))
      .map((number) => Number.parseInt(number.match(new RegExp(`^OR-${year}-(\\d+)$`, "i"))?.[1] ?? "0", 10))
      .filter((number) => Number.isFinite(number));
    return `OR-${year}-${String(used.length ? Math.max(...used) + 1 : 1).padStart(4, "0")}`;
  };

  const issueOfficialReceipt: Ctx["issueOfficialReceipt"] = (inquiryId, orNumber, issuedBy) => {
    const normalizedNumber = orNumber.trim();
    if (!normalizedNumber || !issuedBy.trim()) return false;
    const source = allInquiries.find((inquiry) => inquiry.id === inquiryId);
    if (!source || source.officialReceipt) return false;
    if (allInquiries.some((inquiry) => inquiry.officialReceipt?.orNumber === normalizedNumber)) return false;
    const state = paymentState(source);
    const payments = paymentRecords(source);
    if (state.state !== "FULLY_PAID" || state.remainingInvoiceBalance > 0 || payments.some((payment) => payment.verificationStatus === "pending")) return false;
    const issueDate = new Date().toISOString();
    const invoiceNo = source.invoiceNo ?? `SI-${source.code.replace("INQ-", "")}`;
    const amount = state.totalVerifiedPayments;
    const escapeHtml = (value: string) => value.replace(/[&<>\"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '\"': "&quot;", "'": "&#39;" }[character] ?? character));
    const documentHtml = `<!doctype html><html><head><meta charset="utf-8"><title>Official Receipt ${escapeHtml(normalizedNumber)}</title><style>body{font-family:Arial,sans-serif;color:#0f172a;padding:36px;max-width:760px;margin:auto}h1{color:#1a2b4a}table{width:100%;border-collapse:collapse}td{padding:9px;border-bottom:1px solid #e2e8f0}.label{color:#64748b;font-size:12px;text-transform:uppercase}</style></head><body><h1>Official Receipt</h1><p>Prototype-generated receipt. Not a BIR-compliant document.</p><table><tr><td class="label">OR Number</td><td>${escapeHtml(normalizedNumber)}</td></tr><tr><td class="label">Issue Date</td><td>${escapeHtml(new Date(issueDate).toLocaleDateString("en-US"))}</td></tr><tr><td class="label">Client</td><td>${escapeHtml(source.clientName)}</td></tr><tr><td class="label">Invoice</td><td>${escapeHtml(invoiceNo)}</td></tr><tr><td class="label">Amount Covered</td><td>₱${amount.toLocaleString("en-PH", { minimumFractionDigits: 2 })}</td></tr><tr><td class="label">Issued By</td><td>${escapeHtml(issuedBy)}</td></tr></table></body></html>`;
    const receipt: OfficialReceipt = {
      orNumber: normalizedNumber,
      issueDate,
      invoiceId: source.id,
      invoiceNo,
      clientName: source.clientName,
      amount,
      issuedBy: issuedBy.trim(),
      status: "issued",
      documentDataUrl: `data:text/html;charset=utf-8,${encodeURIComponent(documentHtml)}`,
    };
    setAllInquiries((prev) => prev.map((inquiry) => inquiry.id === inquiryId && !inquiry.officialReceipt ? { ...inquiry, officialReceipt: receipt } : inquiry));
    return true;
  };

  const updateInquiry: Ctx["updateInquiry"] = (id, patch) => {
    const safePatch = { ...patch };
    if (Object.prototype.hasOwnProperty.call(safePatch, "productionDueDate")) {
      delete safePatch.productionDueDate;
      console.error("Production due dates are read-only after Job Order creation.");
    }
    setAllInquiries((prev) => prev.map((x) => (x.id === id ? { ...x, ...safePatch } : x)));
  };

  const inquiriesByStage: Ctx["inquiriesByStage"] = (stages) => {
    const set = new Set(stages);
    return allInquiries.filter((i) => !i.archived && set.has(i.stage));
  };

  const setStage: Ctx["setStage"] = (id, stage) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? { ...x, stage } : x));
  };

  const setUrgent: Ctx["setUrgent"] = (id, urgent, dueDate) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? { ...x, urgent, dueDate: dueDate ?? x.dueDate } : x));
  };

  const setDueDate: Ctx["setDueDate"] = (id, due) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? { ...x, dueDate: due } : x));
  };

  const markDelivered: Ctx["markDelivered"] = (id, deliveredDate) => {
    setAllInquiries((prev) => prev.map((x) => {
      if (x.id !== id) return x;
      const receiptAt = x.clientSignedDRUploadedAt;
      const dueDate = receiptAt ? paymentDueDate(x.paymentTerms, receiptAt) : undefined;
      return {
        ...x,
        stage: "delivered",
        deliveredDate,
        paymentCycleStartedAt: receiptAt,
        invoiceDueDate: dueDate,
      };
    }));
  };

  const savePendingSignedDeliveryReceipt: Ctx["savePendingSignedDeliveryReceipt"] = async (id, fileName, fileDataUrl, submittedBy) => {
    const inquiry = allInquiries.find((x) => x.id === id);
    if (!inquiry) throw new Error("Delivery order was not found");
    if (!inquiry.deliveryReceiptNumber) throw new Error("Generate a delivery receipt before uploading its signed copy");
    if (inquiry.signedDeliveryReceiptFileName) throw new Error("A signed delivery receipt has already been received for this order");
    if (signedDRUploadsInProgress.current.has(id)) throw new Error("A signed delivery receipt is already being processed for this order");
    if (!/^data:(application\/pdf|image\/jpeg|image\/png);base64,/.test(fileDataUrl)) {
      throw new Error("Upload a valid PDF, JPG, or PNG signed receipt");
    }

    signedDRUploadsInProgress.current.add(id);
    try {
      await saveInquiryAttachments(id, {
        paymentReceiptDataUrls: {},
        pendingSignedDeliveryReceiptDataUrl: fileDataUrl,
      });
      setAllInquiries((prev) => prev.map((x) => x.id === id ? {
        ...x,
        pendingSignedDeliveryReceiptFileName: fileName,
        pendingSignedDeliveryReceiptSubmittedBy: submittedBy,
        pendingSignedDeliveryReceiptDataUrl: fileDataUrl,
      } : x));
    } finally {
      signedDRUploadsInProgress.current.delete(id);
    }
  };

  const discardPendingSignedDeliveryReceipt: Ctx["discardPendingSignedDeliveryReceipt"] = async (id) => {
    const inquiry = allInquiries.find((x) => x.id === id);
    if (!inquiry) throw new Error("Delivery order was not found");
    if (hasValidSignedDeliveryReceipt(inquiry)) throw new Error("A received signed Delivery Receipt cannot be discarded");
    if (signedDRUploadsInProgress.current.has(id)) throw new Error("A signed delivery receipt is already being processed for this order");

    signedDRUploadsInProgress.current.add(id);
    try {
      await discardPendingSignedDeliveryReceiptAttachment(id);
      setAllInquiries((prev) => prev.map((x) => x.id === id ? {
        ...x,
        pendingSignedDeliveryReceiptFileName: undefined,
        pendingSignedDeliveryReceiptSubmittedBy: undefined,
        pendingSignedDeliveryReceiptDataUrl: undefined,
      } : x));
    } finally {
      signedDRUploadsInProgress.current.delete(id);
    }
  };

  const submitPendingSignedDeliveryReceipt: Ctx["submitPendingSignedDeliveryReceipt"] = async (id) => {
    const inquiry = allInquiries.find((x) => x.id === id);
    if (!inquiry) throw new Error("Delivery order was not found");
    if (!inquiry.deliveryReceiptNumber) throw new Error("Generate a delivery receipt before submitting its signed copy");
    if (inquiry.signedDeliveryReceiptFileName) throw new Error("A signed delivery receipt has already been received for this order");
    if (!inquiry.pendingSignedDeliveryReceiptFileName || !inquiry.pendingSignedDeliveryReceiptSubmittedBy) {
      throw new Error("Upload a signed Delivery Receipt before submitting it");
    }
    if (signedDRUploadsInProgress.current.has(id)) throw new Error("A signed delivery receipt is already being processed for this order");

    signedDRUploadsInProgress.current.add(id);
    try {
      const receivedAt = new Date().toISOString();
      const signedDeliveryReceiptDataUrl = await promotePendingSignedDeliveryReceipt(id);
      setAllInquiries((prev) => prev.map((x) => x.id === id ? {
        ...x,
        pendingSignedDeliveryReceiptFileName: undefined,
        pendingSignedDeliveryReceiptSubmittedBy: undefined,
        pendingSignedDeliveryReceiptDataUrl: undefined,
        signedDeliveryReceiptFileName: inquiry.pendingSignedDeliveryReceiptFileName,
        signedDeliveryReceiptSubmittedBy: inquiry.pendingSignedDeliveryReceiptSubmittedBy,
        signedDeliveryReceiptReceivedAt: receivedAt,
        signedDeliveryReceiptNumber: inquiry.deliveryReceiptNumber,
        signedDeliveryReceiptDataUrl,
      } : x));
    } finally {
      signedDRUploadsInProgress.current.delete(id);
    }
  };

  /* — Downpayment workflow actions — */
  const sendDownpaymentDetails: Ctx["sendDownpaymentDetails"] = (id, details) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? { ...x, downpaymentPaymentDetails: details } : x));
  };
  const uploadDownpaymentReceipt: Ctx["uploadDownpaymentReceipt"] = (id, fileName) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? {
      ...x,
      downpaymentReceiptFile: fileName,
      downpaymentReceiptUploadedAt: new Date().toISOString(),
    } : x));
  };
  const confirmDownpayment: Ctx["confirmDownpayment"] = (id, confirmedBy) => {
    setAllInquiries((prev) => prev.map((x) => x.id === id ? {
      ...x,
      downpaymentConfirmed: true,
      downpaymentConfirmedAt: new Date().toISOString(),
      downpaymentConfirmedBy: confirmedBy,
    } : x));
  };

  /* Atomically create a replacement JO from a parent inquiry's replacement request.
     Mirrors product specs/BOM, jumps straight to "jo" stage, and updates the parent's
     replacement request to "processing" with the new JO number. */
  const createReplacementJO: Ctx["createReplacementJO"] = (parentInquiryId, requestId, qty, reason) => {
    const parent = allInquiries.find((i) => i.id === parentInquiryId);
    if (!parent) return "";
    const id = `inq-${Date.now()}`;
    const num = String(allInquiries.length + 4).padStart(3, "0");
    const code = `INQ-${num}`;
    const joNumber = `JO-${new Date().getFullYear()}-${String(allInquiries.filter((i) => i.joNumber).length + 1).padStart(3, "0")}`;
    const newInq: Inquiry = {
      id, code,
      clientName: parent.clientName,
      contactPerson: parent.contactPerson,
      paymentTerms: parent.paymentTerms,
      generalNotes: `REPLACEMENT for ${parent.code} — ${reason}`,
      submittedDate: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      products: parent.products.map((p) => ({ ...p, id: `${p.id}-r`, qty })),
      /* Carry over costing/BOM so production has materials info */
      billOfMaterials: parent.billOfMaterials,
      costConfig: parent.costConfig,
      unitPrice: parent.unitPrice,
      quotedTotal: parent.unitPrice ? parent.unitPrice * qty : undefined,
      productsBillOfMaterials: parent.productsBillOfMaterials,
      productsCostConfig: parent.productsCostConfig,
      productsUnitPrice: parent.productsUnitPrice,
      stage: "jo",
      joNumber,
      urgent: true,
      isReplacement: true,
      replacementParentId: parentInquiryId,
      currentStage: 0,
      stageHistory: [],
    };
    setAllInquiries((prev) => [
      ...prev.map((x) => x.id === parentInquiryId
        ? {
            ...x,
            replacementRequests: (x.replacementRequests ?? []).map((r) =>
              r.id === requestId ? { ...r, status: "processing" as const, joNumber } : r
            ),
          }
        : x),
      newInq,
    ]);
    return joNumber;
  };

  const reorderToProduction: Ctx["reorderToProduction"] = (sourceInquiryId) => {
    /* For known repeat items: clone an existing JO inquiry, skip inquiry/quotation, mark stage "jo" with a fresh JO number */
    const src = allInquiries.find((i) => i.id === sourceInquiryId);
    if (!src) return "";
    const id = `inq-${Date.now()}`;
    const num = String(allInquiries.length + 4).padStart(3, "0");
    const code = `INQ-${num}`;
    /* Section J — sequential JO number, not random */
    const year = new Date().getFullYear();
    const used = allInquiries
      .map((i) => i.joNumber ?? "")
      .map((n) => {
        const m = n.match(new RegExp(`JO-${year}-(\\d+)`));
        return m ? parseInt(m[1], 10) : 0;
      });
    const next = ((used.length ? Math.max(...used) : 0) + 1).toString().padStart(4, "0");
    const joNum = `JO-${year}-${next}`;
    setAllInquiries((prev) => [
      ...prev,
      {
        ...src,
        id, code,
        stage: "jo",
        submittedDate: new Date().toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        joNumber: joNum,
        reorderSourceInquiryId: sourceInquiryId,
        parentInquiryId: undefined,
        isReplacement: false,
        replacementParentId: undefined,
        poUploaded: false,
        poFileName: undefined,
        poNumber: undefined,
        poFileDataUrl: undefined,
        poUploadedAt: undefined,
        poReceived: false,
        invoiceNo: undefined,
        invoiceAmount: undefined,
        invoiceDate: undefined,
        invoiceDueDate: undefined,
        invoiceSentAt: undefined,
        paymentCycleStartedAt: undefined,
        payments: [],
        confirmedPayments: [],
        clientPaymentReceipts: [],
        amountPaid: undefined,
        paidAt: undefined,
        dpReceiptFile: undefined,
        downpaymentReceiptFile: undefined,
        downpaymentReceiptUploadedAt: undefined,
        downpaymentConfirmed: false,
        downpaymentConfirmedAt: undefined,
        downpaymentConfirmedBy: undefined,
        trackingRef: undefined,
        deliveryTrackingLink: undefined,
        waybillNumber: undefined,
        waybillIdentifier: undefined,
        waybillPrintedAt: undefined,
        waybillLog: [],
        dispatchedAt: undefined,
        deliveredDate: undefined,
        drFileName: undefined,
        drUploadedAt: undefined,
        deliveryReceiptNumber: undefined,
        deliveryReceiptGeneratedAt: undefined,
        deliveryReceiptGeneratedBy: undefined,
        deliveryReceiptSentToLogisticsAt: undefined,
        deliveryReceiptSentAt: undefined,
        pendingSignedDeliveryReceiptFileName: undefined,
        pendingSignedDeliveryReceiptSubmittedBy: undefined,
        pendingSignedDeliveryReceiptDataUrl: undefined,
        clientSignedDRFileName: undefined,
        clientSignedDRUploadedAt: undefined,
        signedDeliveryReceiptFileName: undefined,
        signedDeliveryReceiptSubmittedBy: undefined,
        signedDeliveryReceiptReceivedAt: undefined,
        signedDeliveryReceiptNumber: undefined,
        signedDeliveryReceiptDataUrl: undefined,
        fulfillmentCompletedAt: undefined,
        archived: false,
        archiveReason: undefined,
        archiveDate: undefined,
        urgent: false,
      },
    ]);
    return joNum;
  };

  const addClientReceipt: Ctx["addClientReceipt"] = (inquiryId, receipt) => {
    const id = `rcpt-${Date.now()}`;
    setAllInquiries((prev) =>
      prev.map((x) =>
        x.id === inquiryId
          ? {
              ...x,
              clientPaymentReceipts: [...(x.clientPaymentReceipts ?? []), { ...receipt, id }],
              payments: [
                ...(x.payments ?? []),
                {
                  id,
                  inquiryId,
                  invoiceNo: x.invoiceNo,
                  paymentType: paymentState(x).currentPaymentType ?? "FULL_PAYMENT",
                  submittedAmount: receipt.amount,
                  method: "Not specified",
                  referenceNumber: receipt.note,
                  receiptFile: receipt.filename,
                  paymentDate: receipt.date,
                  verificationStatus: "pending" as const,
                  note: receipt.note,
                },
              ],
            }
          : x
      )
    );
  };

  const addReplacementRequest: Ctx["addReplacementRequest"] = (inquiryId, req) => {
    const id = `rr-${Date.now()}`;
    setAllInquiries((prev) =>
      prev.map((x) =>
        x.id === inquiryId
          ? {
              ...x,
              replacementRequests: [
                ...(x.replacementRequests ?? []),
                { ...req, id, status: "pending" as const, requestedAt: new Date().toISOString() },
              ],
            }
          : x
      )
    );
  };

  const resolveReplacement: Ctx["resolveReplacement"] = (inquiryId, requestId) => {
    setAllInquiries((prev) =>
      prev.map((x) =>
        x.id === inquiryId
          ? {
              ...x,
              replacementRequests: (x.replacementRequests ?? []).map((r) =>
                r.id === requestId ? { ...r, status: "resolved" as const, resolvedAt: new Date().toISOString() } : r
              ),
            }
          : x
      )
    );
  };

  const byClient: Ctx["byClient"] = (name) =>
    allInquiries.filter((i) => i.clientName === name);

  const isNewClient: Ctx["isNewClient"] = (name) => {
    const list = inquiries.filter((i) => i.clientName === name);
    if (list.length === 0) return true;
    return list.every((i) => i.stage === "inquiry");
  };

  const contextValue: Ctx = {
      inquiries, archivedInquiries, completedJOs, clearedPOs,
      addInquiry, addInquiryWithProductSketches, sendQuotation, uploadPO, reviewPO, finalizeJO,
      rejectInquiry, cancelInquiry, cancelJOFromProduction,
      requestCancellation, approveCancellation, declineCancellation,
      confirmClientPayment, submitPayment, verifyPayment, rejectPayment, generateOfficialReceiptNumber, issueOfficialReceipt,
      setBillOfMaterials, setProductsCosting, markInventoryDeducted,
      setQuotationDoc, generateQuotationNumber, generatePONumber, generateJONumber, generateInvoice, generateDeliveryReceipt, sendDeliveryReceiptToLogistics, markDeliveryReceiptSent, sendInvoice, finalizeProductJOs,
      addClientReceipt, addReplacementRequest, resolveReplacement, reorderToProduction, markPOCleared,
      updateInquiry, inquiriesByStage,
      setStage, setUrgent, setDueDate, markDelivered, savePendingSignedDeliveryReceipt, discardPendingSignedDeliveryReceipt, submitPendingSignedDeliveryReceipt,
      sendDownpaymentDetails, uploadDownpaymentReceipt, confirmDownpayment,
      createReplacementJO,
      byClient, isNewClient,
  };
  const providerValue = realMode
    ? createRealReadOnlyProvider(contextValue, ["inquiriesByStage", "byClient", "isNewClient"], "orders")
    : contextValue;

  return (
    <OrdersContext.Provider value={providerValue}>
      {children}
    </OrdersContext.Provider>
  );
}

export function useOrders() {
  const c = useContext(OrdersContext);
  if (!c) throw new Error("useOrders must be used inside OrdersProvider");
  return c;
}
