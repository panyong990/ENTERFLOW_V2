import { api } from './client';

export interface AccountingInvoice {
  id: string;
  orderId: string;
  orderReference: string;
  purchaseOrderId?: string;
  purchaseOrderReference?: string;
  businessPurchaseOrderReference?: string;
  legacyPurchaseOrderReference?: string;
  companyName: string;
  contactPerson?: string | null;
  itemNames?: string | null;
  reference: string;
  quotationReference?: string;
  quotationId?: string;
  quotationDisplayReference?: string;
  issuedOn: string | null;
  issuedAt?: string | null;
  status?: string;
  amount: string;
  requiredDownpayment: string;
  downpaymentPercent?: string;
  placeOfDelivery?: string;
  paymentTermCode: string | null;
  paymentTermLabel?: string | null;
  dueOn: string | null;
  paymentCycleStartedAt: string | null;
  sentAt: string | null;
  verifiedAmount: string;
  verifiedDownpaymentAmount?: string;
  outstandingAmount?: string;
  hasPendingProof?: number | boolean | string | null;
  officialReceiptDocumentId?: string | null;
  officialReceiptReference?: string | null;
  officialReceiptIssuedAt?: string | null;
  officialReceiptStatus?: 'not_issued' | 'issued' | 'conflict' | 'unavailable';
  latestProofStatus?: string | null;
  deliveryReceiptStatus?: 'not_generated' | 'generated';
  signedDeliveryReceiptStatus?: 'not_generated' | 'awaiting_signature' | 'received';
  signedDeliveryReceiptReceivedAt?: string | null;
  signedDeliveryReceiptSubmittedBy?: string | null;
  fulfillmentCompletedAt?: string | null;
  fulfillmentStatus?: 'completed' | 'incomplete' | 'unavailable';
  lines?: { id: string; lineNumber: number; description: string; subDescription?: string | null; quantity: number; unitPrice: string; lineTotal: string }[];
}

export interface AccountingPayment {
  id: string;
  orderId: string;
  invoiceId: string;
  paymentType: string | null;
  submittedAmount: string;
  verifiedAmount: string | null;
  method: string | null;
  referenceNumber: string | null;
  rejectionReason: string | null;
  verificationStatus: 'pending' | 'verified' | 'rejected';
  paidOn: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  proofFileId: string | null;
}

export function listAccountingInvoices(limit = 100, signal?: AbortSignal) {
  return api<AccountingInvoice[]>(`/api/accounting/invoices?limit=${limit}`, { signal });
}

export function getAccountingInvoice(id: string, signal?: AbortSignal) {
  return api<AccountingInvoice>(`/api/accounting/invoices/${encodeURIComponent(id)}`, { signal });
}

export function listAccountingPayments(limit = 100, signal?: AbortSignal) {
  return api<AccountingPayment[]>(`/api/accounting/payments?limit=${limit}`, { signal });
}

export function getAccountingPayment(id: string, signal?: AbortSignal) {
  return api<AccountingPayment>(`/api/accounting/payments/${encodeURIComponent(id)}`, { signal });
}

export interface PaymentReminderResult {
  sent: { invoiceId: string; reference: string; recipientCount: number }[];
  skipped: { invoiceId: string; reason: string }[];
  sentCount: number;
  skippedCount: number;
}

export function sendAccountingPaymentReminders(invoiceIds: string[], signal?: AbortSignal) {
  return api<PaymentReminderResult>('/api/accounting/reminders', {
    method: 'POST', body: { invoiceIds }, signal
  });
}


export interface OfficialReceiptIssuance {
  invoiceId: string;
  documentId: string;
  reference: string;
  issueDate?: string;
  issuedAt?: string;
  alreadyIssued: boolean;
}

export function issueAccountingOfficialReceipt(
  invoiceId: string
) {
  return api<OfficialReceiptIssuance>(
    `/api/phase2/accounting/invoices/${encodeURIComponent(invoiceId)}/official-receipt`,
    {
      method: 'POST',
      body: { confirmed: true }
    }
  );
}
