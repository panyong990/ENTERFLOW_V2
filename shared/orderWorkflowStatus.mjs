import { quotationExpiry } from './quotationValidity.mjs';
import { quotationDecimal } from './quotationPricing.mjs';

const hasPendingRevisionRequest = inquiry =>
  Boolean(inquiry.revisionNote ||
    inquiry.revisionRequests?.some(
      request => request.status === "pending"
    ));

const stages = { Inquiry: 'inquiry', 'New Inquiry': 'inquiry', Quotation: 'quotation', 'Quotation Sent': 'quotation', 'Purchase Order': 'po', 'PO Received': 'po', 'Job Order': 'jo', 'In Production': 'in_production', 'Quality Inspection': 'quality_inspection', 'Ready for Dispatch': 'ready_for_dispatch', Dispatched: 'dispatched', Delivered: 'delivered', Paid: 'paid', Overdue: 'overdue' };
const normalizedStages = new Map(Object.entries({ ...stages, 'PO Validation': 'po', 'PO Submitted': 'po' })
  .map(([label, stage]) => [label.toLowerCase(), stage]));
export function normalizeClientStage(label) {
  return normalizedStages.get(label?.trim().replace(/\s+/g, ' ').toLowerCase() ?? '') ?? 'unavailable';
}


export const resolveOrderWorkflow = (inquiry, { fallbackPaymentStatus, poReviewStatus } = {}) => {
  if (inquiry.pendingCancellation) {
    return {
      id: "cancellationRequested",
      label: "CANCELLATION REQUESTED",
      bg: "#FEF3C7",
      fg: "#92400E",
      message: "Cancellation request submitted — awaiting Enter-Fil approval.",
    };
  }
  if (inquiry.archived && inquiry.archiveReason === "cancelled") {
    return {
      id: "cancelled",
      label: "CANCELLED",
      bg: "#E2E8F0",
      fg: "#475569",
      message: "This order has been cancelled.",
    };
  }
  const source = inquiry.source;
  if (source) {
    const invoice = source.invoices.find(record => record.purchaseOrderId === source.purchaseOrder?.id
      && ['issued', 'partially_paid', 'paid'].includes(record.status ?? ''));
    const job = source.jobOrders.filter(record => record.purchaseOrderId === source.purchaseOrder?.id
      && (record.statusCode ?? record.status)?.toLowerCase() !== 'cancelled').at(-1);
    const jobStatus = (job?.statusCode ?? job?.status)?.toLowerCase().replaceAll('_', ' ');
    const shipmentStatuses = source.shipments.filter(record => job && record.jobOrderId === job.id)
      .map(record => (record.statusCode ?? record.status)?.toLowerCase().replaceAll('_', ' ')).filter(value => value !== 'cancelled');
    const status = (id, label, message) => {
      const attention = id === 'invoiceSent' || id === 'balanceDue';
      const complete = id === 'fullPaymentVerified' || id === 'downpaymentVerified' || id === 'delivered';
      return { id, label, message, bg: attention ? '#FEF3C7' : complete ? '#DCFCE7' : '#DBEAFE',
        fg: attention ? '#92400E' : complete ? '#166534' : '#1D4ED8' };
    };
    if (jobStatus === 'delivered' || shipmentStatuses.length > 0 && shipmentStatuses.every(value => ['delivered', 'picked up'].includes(value ?? ''))) {
      if (invoice?.status === 'paid') return status('fullPaymentVerified', 'FULL PAYMENT VERIFIED', 'Delivery and full payment are recorded.');
      if (invoice && (quotationDecimal(invoice.outstandingAmount, 2) ?? 0n) > 0n)
        return status('balanceDue', 'DELIVERED · BALANCE DUE', 'The remaining invoice balance is available in Invoices & Payments.');
      return status('delivered', 'DELIVERED', 'Delivery is recorded.');
    }
    if (shipmentStatuses.includes('in transit')) return status('outForDelivery', 'OUT FOR DELIVERY', 'The shipment is in transit.');
    if (jobStatus === 'ready for dispatch') return status('readyForDispatch', 'READY FOR DISPATCH', 'Production is complete and the order is ready for dispatch.');
    if (jobStatus === 'in production' || jobStatus === 'quality inspection') return status('inProduction', 'IN PRODUCTION', 'Production is underway.');
    if (job) return status('jobOrder', 'JOB ORDER CREATED', 'Your Job Order is recorded.');
    if (invoice) {
      if (invoice.status === 'paid') return status('fullPaymentVerified', 'FULL PAYMENT VERIFIED', 'The invoice is paid.');
      const required = quotationDecimal(invoice.requiredDownpayment, 2);
      const verified = quotationDecimal(invoice.verifiedDownpaymentAmount, 2);
      if (required !== undefined && verified !== undefined && required > 0n && verified >= required)
        return status('downpaymentVerified', 'DOWNPAYMENT VERIFIED', 'The order is awaiting Job Order preparation.');
      if (source.payments.some(record => record.invoiceId === invoice.id && record.verificationStatus === 'pending'))
        return status('awaitingPaymentVerification', 'AWAITING PAYMENT VERIFICATION', 'Accounting is reviewing the submitted proof.');
      return status('invoiceSent', 'INVOICE ISSUED · AWAITING DOWNPAYMENT', 'View the issued invoice in Invoices & Payments.');
    }
  }
  if (inquiry.stage === 'unavailable') return { id: 'unavailable', label: inquiry.publicStage, bg: '#F1F5F9', fg: '#475569', message: 'The current order status is unavailable.' };
  const fallback = fallbackPaymentStatus?.(inquiry);
  if (fallback) return fallback;
  if (inquiry.stage === "po" && (inquiry.poFileName || source?.purchaseOrder)) {
    const poStatus = poReviewStatus(inquiry);
    if (poStatus === "Rejected") {
      return {
        id: "poRejected",
        label: "PO REJECTED · RESUBMISSION REQUIRED",
        bg: "#FEE2E2",
        fg: "#991B1B",
        message: "Your PO was rejected. Review the reason below and upload a revised PO.",
      };
    }
    if (poStatus === "Approved") {
      return {
        id: "poReceived",
        label: "PO APPROVED",
        bg: "#DCFCE7",
        fg: "#166534",
        message: "Purchase order approved — the order can proceed to invoice and payment.",
      };
    }
    return {
      id: "awaitingPOVerification",
      label: "PURCHASE ORDER SUBMITTED",
      bg: "#DBEAFE",
      fg: "#1D4ED8",
      message: "Purchase order submitted — awaiting Sales review.",
    };
  }
  if (inquiry.stage === "po" && inquiry.quotationDecision === "accepted") return {
    id: "quotationAccepted", label: "QUOTATION ACCEPTED", bg: "#DCFCE7", fg: "#166534",
    message: "Quotation accepted. Upload a purchase order separately when ready; no purchase order or production record has been created."
  };
  if (inquiry.stage === "quotation") {
    if (inquiry.quotationDecision === "accepted") return {
      id: "quotationAccepted", label: "QUOTATION ACCEPTED", bg: "#DCFCE7", fg: "#166534",
      message: "Quotation accepted. Upload a purchase order separately when ready; no purchase order or production record has been created."
    };
    if (inquiry.quotationDecision === "rejected") return {
      id: "quotationRejected", label: "QUOTATION REJECTED", bg: "#FEE2E2", fg: "#991B1B",
      message: "Quotation rejected. Sales can review the recorded decision before any further quotation is issued."
    };

    if (inquiry.quotationRevisionState === "preparing" || inquiry.quotationIsLatestRevision === false) return {
      id: "revisionPreparing", label: "PREPARING REVISED QUOTATION", bg: "#FEF3C7", fg: "#92400E", message: "Sales is preparing your revised quotation."
    };
    if (hasPendingRevisionRequest(inquiry) || inquiry.quotationRevisionState === "requested") {
      return {
        id: "revisionRequested",
        label: "REVISION REQUESTED",
        bg: "#FEF3C7",
        fg: "#92400E",
        message: "Quotation revision requested — awaiting Sales review.",
      };
    }
if (
  inquiry.quotationStatus === "draft" ||
  inquiry.quotationStatus === "approved"
) {
  return {
    id: "awaitingQuotation",
    label: "AWAITING QUOTATION",
    bg: "#E2E8F0",
    fg: "#475569",
    message: "Your quotation is currently being prepared.",
  };
}

    if (source && (inquiry.quotationStatus === "expired" || inquiry.quotationStatus === "sent" && quotationExpiry(inquiry.quotationDoc?.validUntil) === "Expired")) return {
      id: "quotationExpired", label: "QUOTATION EXPIRED", bg: "#FEE2E2", fg: "#991B1B", message: "Request a revision from Sales to continue."
    };
    return {
      id: "quotationSent",
      label: source ? "QUOTATION RECEIVED · AWAITING REVIEW" : "QUOTATION SENT",
      bg: "#DBEAFE",
      fg: "#1D4ED8",
      message: source ? "Review the quotation and record your decision." : "Quotation sent — awaiting client purchase order.",
    };
  }
  return {
    id: "awaitingQuotation",
    label: "AWAITING QUOTATION",
    bg: "#E2E8F0",
    fg: "#475569",
    message: "Quotation is currently being prepared.",
  };
};
