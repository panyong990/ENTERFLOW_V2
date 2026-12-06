import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { getAccountingInvoice, getAccountingPayment, listAccountingInvoices, listAccountingPayments, type AccountingInvoice, type AccountingPayment } from '../api/accounting';
import { getAccountingDashboard, type AccountingDashboardData } from '../api/accountingDashboard';
import { documentWorkflowApi, type PaymentProofQueueRow } from '../api/documentWorkflows';
import type { Invoice } from './Accounting';
import type { SalesOrderDetail } from './useSalesOrders';
import { formatWorkflowDate } from '../workflowTimestamps.mjs';

export function accountingInvoicePreview(invoice: AccountingInvoice): SalesOrderDetail {
  return {
    id: invoice.orderId, reference: invoice.orderReference, companyName: invoice.companyName, contactPerson: invoice.contactPerson,
    items: [], jobOrders: [], payments: [],
    invoices: [{ ...invoice, purchaseOrderReference: invoice.businessPurchaseOrderReference ?? invoice.purchaseOrderReference }],
    quotations: invoice.quotationId && invoice.lines ? [{
      id: invoice.quotationId, reference: invoice.quotationReference, revisionDisplayReference: invoice.quotationDisplayReference,
      paymentTermLabel: invoice.paymentTermLabel, totalAmount: invoice.amount, placeOfDelivery: invoice.placeOfDelivery,
      downpaymentPercent: invoice.downpaymentPercent, downpaymentAmount: invoice.requiredDownpayment, lines: invoice.lines,
    }] : [],
  } as SalesOrderDetail;
}

export function accountingMoney(value: string | number | null | undefined) {
  // Preserve backend decimal strings, including their precision. Missing is never zero.
  if (value == null || value === '' || (typeof value === 'number' && !Number.isFinite(value))) return '—';
  const raw = String(value);
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw);
  return match ? `₱${match[1]}${match[2].replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${(match[3] ?? '').padEnd(2, '0')}` : '—';
}

export function normalizeHasPendingProof(value: unknown): boolean {
  if (value === false || value === 0 || value === '0') return false;
  if (value === true || value === 1 || value === '1') return true;
  // Missing or malformed proof state must fail closed for reminder eligibility.
  return true;
}

export function accountingInvoiceRow(invoice: AccountingInvoice, payments: AccountingPayment[]): Invoice {
  const normalizedInvoice = { ...invoice, hasPendingProof: normalizeHasPendingProof(invoice.hasPendingProof) };
  const records = payments.filter(payment => payment.invoiceId === invoice.id && payment.orderId === invoice.orderId);
  const types = [...new Set(records.map(payment => payment.paymentType).filter((value): value is string => Boolean(value)))];
  return {
    id: invoice.id, date: formatWorkflowDate(invoice.issuedOn, ''), inv: invoice.reference,
    po: invoice.businessPurchaseOrderReference ?? invoice.purchaseOrderReference ?? '—', client: invoice.companyName || 'Unavailable', item: invoice.itemNames || 'Unavailable', amount: Number(invoice.amount),
    payment: invoice.paymentTermLabel ?? 'Unavailable',
    paymentType: types.length === 1 ? types[0].replaceAll('_', ' ') : types.length > 1 ? 'Payment history'
      : normalizedInvoice.hasPendingProof ? 'Payment proof submitted' : invoice.latestProofStatus === null ? 'No payment proof submitted'
        : invoice.latestProofStatus ? 'Payment history' : 'Proof status unavailable',
    status: 'unavailable', fulfillmentCompleted: invoice.fulfillmentStatus === 'completed' ? true : invoice.fulfillmentStatus === 'incomplete' ? false : null,
    deliveryReceiptStatus: invoice.deliveryReceiptStatus,
    signedDeliveryReceiptStatus: invoice.signedDeliveryReceiptStatus,
    downpaymentPercent: invoice.downpaymentPercent == null ? Number.NaN : Number(invoice.downpaymentPercent),
    dueDate: invoice.dueOn ? formatWorkflowDate(invoice.dueOn) : undefined,
    deliveredDate: invoice.paymentCycleStartedAt ? formatWorkflowDate(invoice.paymentCycleStartedAt) : undefined,
    paymentCycleStartedAt: invoice.paymentCycleStartedAt ? formatWorkflowDate(invoice.paymentCycleStartedAt) : undefined,
    signedDeliveryReceiptReceivedAt: invoice.signedDeliveryReceiptReceivedAt ?? undefined,
    signedDeliveryReceiptSubmittedBy: invoice.signedDeliveryReceiptSubmittedBy ?? undefined,
    // The legacy model uses numbers. NaN marks unavailable fields; Real rendering
    // reads the original decimal strings below and never runs Demo calculations.
    paymentState: {
      invoiceTotal: Number(invoice.amount), requiredDownpaymentAmount: Number(invoice.requiredDownpayment),
      totalVerifiedPayments: Number(invoice.verifiedAmount),
      verifiedDownpaymentAmount: invoice.verifiedDownpaymentAmount == null ? Number.NaN : Number(invoice.verifiedDownpaymentAmount), remainingDownpayment: Number.NaN,
      remainingInvoiceBalance: invoice.outstandingAmount == null ? Number.NaN : Number(invoice.outstandingAmount), downpaymentStatus: 'UNAVAILABLE',
      currentPaymentType: null, state: 'UNAVAILABLE',
    },
    paymentRecords: records.map(payment => ({
      id: payment.id, invoiceNo: invoice.reference, paymentType: payment.paymentType ?? 'PAYMENT_PROOF',
      submittedAmount: Number(payment.submittedAmount),
      verifiedAmount: payment.verifiedAmount == null ? undefined : Number(payment.verifiedAmount),
      method: payment.method ?? undefined, referenceNumber: payment.referenceNumber ?? undefined,
      paymentDate: payment.paidOn ?? '', verificationStatus: payment.verificationStatus,
      verifiedAt: payment.verificationStatus === 'verified' ? payment.reviewedAt ?? undefined : undefined,
      rejectedAt: payment.verificationStatus === 'rejected' ? payment.reviewedAt ?? undefined : undefined,
      rejectionReason: payment.rejectionReason ?? undefined,
      receiptDataUrl: payment.proofFileId ? documentWorkflowApi.paymentProofUrl(payment.proofFileId, payment.id) : undefined,
    })),
    backend: { invoice: normalizedInvoice, payments: records },
  };
}

function failureMessage(cause: unknown) {
  return cause instanceof ApiError ? cause.message : 'Accounting records are unavailable.';
}

export async function loadAccountingRecords(signal: AbortSignal) {
  const [invoices, listedPayments, proofs, dashboardResult] = await Promise.all([
    listAccountingInvoices(100, signal), listAccountingPayments(100, signal),
    documentWorkflowApi.paymentProofQueue(signal).then(rows => ({ rows, error: '' }))
      .catch(cause => ({ rows: [] as PaymentProofQueueRow[], error: failureMessage(cause) })),
    getAccountingDashboard(signal).then(value => ({ value, error: '' })).catch(cause => ({ value: null, error: failureMessage(cause) })),
  ]);
  // Proofs and payments can reference invoices outside the bounded invoice list.
  const missingPayments = proofs.rows.filter(proof => !listedPayments.some(payment => payment.id === proof.id));
  const payments = [...listedPayments, ...await Promise.all(missingPayments.map(proof => getAccountingPayment(proof.id, signal)))];
  const missingInvoiceIds = [...new Set(payments.map(payment => payment.invoiceId))].filter(id => !invoices.some(invoice => invoice.id === id));
  const allInvoices = [...invoices, ...await Promise.all(missingInvoiceIds.map(id => getAccountingInvoice(id, signal)))];
  return { invoices: allInvoices, payments, proofs: proofs.rows, proofError: proofs.error,
    dashboard: dashboardResult.value as AccountingDashboardData | null, dashboardError: dashboardResult.error };
}

export function useRealAccounting(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<Awaited<ReturnType<typeof loadAccountingRecords>> | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [version, setVersion] = useState(0);
  const actionLock = useRef(false);
  const lifecycle = useRef<AbortController | null>(null);
  const loadInProgress = useRef(false);
  const refreshQueued = useRef(false);
  const refresh = useCallback(() => { if (loadInProgress.current) refreshQueued.current = true; else setVersion(value => value + 1); }, []);

  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    if (loadInProgress.current) { refreshQueued.current = true; return; }
    loadInProgress.current = true;
    const controller = new AbortController();
    lifecycle.current = controller;
    setError(''); setReviewError('');
    setLoading(true);
    void loadAccountingRecords(controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setSnapshot(result); setUncertain(false); actionLock.current = false;
      })
      .catch(cause => { if (!controller.signal.aborted) setError(failureMessage(cause)); })
      .finally(() => { if (!controller.signal.aborted) { setLoading(false); loadInProgress.current = false; if (refreshQueued.current) { refreshQueued.current = false; setVersion(value => value + 1); } } });
    return () => { controller.abort(); loadInProgress.current = false; };
  }, [enabled, version]);

  useEffect(() => {
    if (!enabled) return;
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const update = () => { if (document.visibilityState !== 'hidden') refresh(); };
    const timer = window.setInterval(update, 60_000);
    window.addEventListener('focus', update);
    document.addEventListener('visibilitychange', update);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update); document.removeEventListener('visibilitychange', update); };
  }, [enabled, refresh]);

  const reviewPayment = async (id: string, decision: 'verify' | 'reject', reason = '') => {
    const proof = snapshot?.proofs.find(row => row.id === id && row.verificationStatus === 'pending');
    const controller = lifecycle.current;
    if (!enabled || !controller || controller.signal.aborted || loading || error || uncertain || actionLock.current || !proof || (decision === 'reject' && !reason.trim())) return false;
    actionLock.current = true; setBusy(true); setReviewError('');
    try {
      if (decision === 'verify') await documentWorkflowApi.verifyPayment(id, controller.signal);
      else await documentWorkflowApi.rejectPayment(id, reason.trim(), controller.signal);
      if (controller.signal.aborted) return false;
      // Only a fresh read can confirm amounts and status after the server decision.
      setUncertain(true); refresh();
      return true;
    } catch (cause) {
      if (!controller.signal.aborted) {
        setUncertain(true); setReviewError(`${failureMessage(cause)} Refresh records before another review.`);
      }
      return false;
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const rows = useMemo(() => enabled && snapshot ? snapshot.invoices.map(invoice => accountingInvoiceRow(invoice, snapshot.payments)) : [], [enabled, snapshot]);
  const canReview = (id: string) => enabled && !loading && !error && !busy && !uncertain && Boolean(snapshot?.proofs.some(proof => proof.id === id && proof.verificationStatus === 'pending'));
  return { rows, loading, error, reviewError, proofError: snapshot?.proofError ?? '', dashboard: snapshot?.dashboard ?? null,
    dashboardError: snapshot?.dashboardError ?? '', busy, refresh, reviewPayment, canReview };
}
