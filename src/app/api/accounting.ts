import { api,queryString } from './client';
import type {PaymentProofQueueRow} from './documentWorkflows';

export interface AccountingVerifiedTransaction { id:string; invoiceId:string; proofId:string|null; paymentType:string|null; verifiedAmount:string|null; paidOn:string|null; method:string|null; referenceNumber:string|null }
export interface AccountingInvoice {
  verifiedTransactions?: AccountingVerifiedTransaction[];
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
  ledgerSection?: 'downpayment' | 'active-cycle' | 'history';
  ledgerStatus?: 'AWAITING DOWNPAYMENT' | 'AWAITING VERIFICATION' | 'VERIFIED' | 'REJECTED' | 'PAYMENT REQUIRED' | 'PARTIAL' | 'OVERDUE' | 'PAID' | 'UNAVAILABLE';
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
  evidenceComplete?: boolean | number | string;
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

export type AccountingLedgerSection='downpayment'|'active-cycle'|'history'|'reminder-preview';
export interface AccountingLedgerQuery {section:AccountingLedgerSection;q:string;status:string;from:string;to:string;page:number;pageSize:number;downpaymentStatus?:string;cycleStatus?:string}
export interface AccountingLedgerPage {items:AccountingInvoice[];payments:AccountingPayment[];proofs:PaymentProofQueueRow[];total:number;page:number;pageSize:number}
export async function getAccountingLedgerPage(query:AccountingLedgerQuery,signal?:AbortSignal){
  const result=await api<AccountingLedgerPage>('/api/accounting/ledger-page?'+queryString({...query}),{signal});
  const validId=(id:unknown)=>typeof id==='string'&&/^[1-9]\d{0,19}$/.test(id)&&BigInt(id)<=18446744073709551615n;
  if(!result||!Array.isArray(result.items)||!Array.isArray(result.payments)||!Array.isArray(result.proofs)||
    !Number.isSafeInteger(result.total)||result.total<0||!Number.isInteger(result.page)||result.page<1||result.pageSize!==query.pageSize||
    result.page>Math.max(1,Math.ceil(result.total/result.pageSize))||result.items.length!==Math.min(result.pageSize,Math.max(0,result.total-(result.page-1)*result.pageSize))||
    result.items.some(r=>!validId(r.id)||r.verifiedTransactions!==undefined&&(!Array.isArray(r.verifiedTransactions)||r.verifiedTransactions.some(t=>!validId(t.id)||t.invoiceId!==r.id)||new Set(r.verifiedTransactions.map(t=>t.id)).size!==r.verifiedTransactions.length))||new Set(result.items.map(r=>r.id)).size!==result.items.length)throw Error('Invalid payment section response.');
  const invoices=new Map(result.items.map(r=>[r.id,r.orderId]));
  if(result.payments.some(r=>!validId(r.id)||invoices.get(r.invoiceId)!==r.orderId)||result.proofs.some(r=>!validId(r.id)||invoices.get(r.invoiceId)!==r.orderId)||
    new Set(result.payments.map(r=>r.id)).size!==result.payments.length||new Set(result.proofs.map(r=>r.id)).size!==result.proofs.length)throw Error('Invalid payment section relationships.');
  return result;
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

export interface AccountingLedgerSummary {
  totalInvoices: number;
  totalBilled: string;
  pendingCollection: string;
  paidAndClosed: string;
  pendingInvoices: number;
}

export async function getAccountingLedgerSummary(signal?: AbortSignal) {
  const data = await api<AccountingLedgerSummary>(
    '/api/accounting/ledger-summary',
    { signal }
  );

  const validCount = (value: unknown) =>
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0;

  const validMoney = (value: unknown) =>
    typeof value === 'string' &&
    /^\d+\.\d{2}$/.test(value);

  if (
    !data ||
    !validCount(data.totalInvoices) ||
    !validCount(data.pendingInvoices) ||
    data.pendingInvoices > data.totalInvoices ||
    !validMoney(data.totalBilled) ||
    !validMoney(data.pendingCollection) ||
    !validMoney(data.paidAndClosed)
  ) {
    throw Error('Invalid Accounting ledger summary.');
  }

  return data;
}
