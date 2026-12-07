import type { LiveInquiry } from "./useOriginalSalesAdapter";
import { salesQuotationFollowUp } from './originalSalesStatus.mjs';
import { quotationExpiry } from '../../../../shared/quotationValidity.mjs';
import { moneyAtLeast, readyForJobOrder } from "./pipelineModel.mjs";

// Main's compact card labels, using Real Mode's existing server fields.
export function SalesCardStatusLabels({ inquiry, unavailable }: { inquiry: LiveInquiry; unavailable: boolean }) {
  const detail = inquiry.salesDetail;
  if (unavailable || !detail || inquiry.pendingCancellation || detail.archivedAt) return null;
  const row = inquiry.salesRecord;
  const po = detail.purchaseOrders?.[0] as { id?: string; status?: string; acceptedQuotationId?: string } | undefined;
  const currentPO = po?.id && po.id === row.purchaseOrderId && po.id === detail.purchaseOrderId ? po : undefined;
  const followUp = salesQuotationFollowUp(row, detail);
  const quotations = detail.quotations as { id?: string; status?: string; isCurrent?: boolean | number; validUntil?: string }[];
  const quotation = quotations?.find(quote => quote.isCurrent === true || quote.isCurrent === 1);
  const quotationStatus = quotation?.status ?? detail.latestQuotationStatus ?? row.latestQuotationStatus;
  const hasPO = Boolean(row.purchaseOrderId || detail.purchaseOrderId || po);
  const invoices = (detail.invoices as { id: string; purchaseOrderId?: string; status?: string; issuedAt?: string; amount?: string; requiredDownpayment?: string; verifiedAmount?: string; verifiedDownpaymentAmount?: string }[])
    .filter(invoice => currentPO && invoice.purchaseOrderId === currentPO.id);
  const positiveMoney = (value?: string) => /^\d+(\.\d+)?$/.test(value ?? "") && /[1-9]/.test(value ?? "");
  const knownMoney = (value?: string) => /^\d+(\.\d+)?$/.test(value ?? "");
  const ready = currentPO?.status === "validated" && readyForJobOrder(detail) &&
    quotation?.id === currentPO.acceptedQuotationId && quotation?.status === "accepted" &&
    invoices.length === detail.invoices.length && invoices.length > 0 && invoices.every(invoice =>
      ["issued", "partially_paid", "paid"].includes(invoice.status ?? "") && positiveMoney(invoice.requiredDownpayment) &&
      moneyAtLeast(invoice.verifiedDownpaymentAmount, invoice.requiredDownpayment));
  const issuedInvoices = invoices.filter(invoice => ["issued", "partially_paid"].includes(invoice.status ?? ""));
  const awaitingPayment = !ready && issuedInvoices.some(invoice =>
    positiveMoney(invoice.amount) && knownMoney(invoice.verifiedAmount) &&
    !moneyAtLeast(invoice.verifiedAmount, invoice.amount));
  const pendingProof = (detail.payments ?? []).some(payment => payment.verificationStatus === "pending" && issuedInvoices.some(invoice => invoice.id === payment.invoiceId));
  const downpaymentPending = !ready && issuedInvoices.some(invoice =>
    positiveMoney(invoice.requiredDownpayment) && knownMoney(invoice.verifiedDownpaymentAmount) &&
    !moneyAtLeast(invoice.verifiedDownpaymentAmount, invoice.requiredDownpayment));
  const labels: { text: string; color: string; backgroundColor: string }[] = [];
  if (!hasPO && ["inquiry", "quotation"].includes(detail.stageCode)) {
    if (quotationStatus === "draft") labels.push({ text: "QUOTATION DRAFT · NOT SENT", color: "#92400E", backgroundColor: "#FFFBEB" });
    else if (detail.stageCode === "inquiry" && !quotationStatus) labels.push({ text: "INQUIRY SUBMITTED", color: "#475569", backgroundColor: "#F1F5F9" });
  }
  if (followUp === "revisionRequested") labels.push({ text: "REVISION REQUESTED", color: "#92400E", backgroundColor: "#FEF3C7" });
  if (ready) labels.push({ text: "PAYMENT VERIFIED", color: "#15803D", backgroundColor: "#F0FDF4" });
  if (detail.stageCode === "po" && currentPO) {
    const decisions: Record<string, { text: string; color: string; backgroundColor: string }> = {
      received: { text: "PO PENDING SALES REVIEW", color: "#1D4ED8", backgroundColor: "#DBEAFE" },
      validated: { text: "PO APPROVED", color: "#166534", backgroundColor: "#DCFCE7" },
      rejected: { text: "PO REJECTED", color: "#991B1B", backgroundColor: "#FEE2E2" },
    };
    const decision = decisions[currentPO.status ?? ""];
    if (decision) labels.push(decision);
  }
  if (awaitingPayment && currentPO?.status === "validated") {
    labels.push(pendingProof
      ? { text: "AWAITING PAYMENT VERIFICATION", color: "#1D4ED8", backgroundColor: "#DBEAFE" }
      : { text: downpaymentPending ? "INVOICE ISSUED · AWAITING DOWNPAYMENT" : "INVOICE ISSUED · BALANCE DUE", color: "#92400E", backgroundColor: "#FFFBEB" });
  }
  const followUpLabels: Record<string, string> = {
    quotationAwaitingPO: 'QUOTATION ACCEPTED · AWAITING CLIENT PO',
    quotationAwaitingDecision: 'QUOTATION SENT · AWAITING CLIENT DECISION',
    quotationExpired: 'QUOTATION EXPIRED',
    revisionPreparing: 'PREPARING REVISED QUOTATION',
  };
  if (followUp && followUpLabels[followUp]) labels.push({ text: followUpLabels[followUp], color: "#92400E", backgroundColor: "#FFFBEB" });
  if (followUp === 'quotationAwaitingDecision') {
    const expiry = quotationExpiry(quotation?.validUntil);
    if (expiry !== 'Unavailable') labels.push({ text: expiry, color: '#92400E', backgroundColor: '#FFFBEB' });
  }
  return labels.length ? <div className="flex flex-col items-start gap-1.5">
    {labels.map(({ text, ...style }) => <span key={text} className="font-dm rounded-full px-2 py-1" style={{ fontSize: 10, fontWeight: 700, ...style }}>{text}</span>)}
  </div> : null;
}
