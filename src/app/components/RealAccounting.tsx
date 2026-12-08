import {useAccountingLedgerNavigation,type LedgerNavigation} from './accounting/useAccountingLedgerNavigation';
import {paymentReviewReasonError} from './accounting/ledgerPresentation.mjs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { getAccountingLedgerSummary, getAccountingInvoice, getAccountingPayment, listAccountingInvoices, listAccountingPayments, type AccountingInvoice, type AccountingPayment } from '../api/accounting';
import { documentWorkflowApi, type PaymentProofQueueRow } from '../api/documentWorkflows';
import type { Invoice } from './Accounting';
import type { SalesInvoicePreviewDetail } from './sales/SalesIssuedInvoice';
import { formatWorkflowDate } from '../workflowTimestamps.mjs';
import { moneyAtLeast } from './sales/pipelineModel.mjs';

export function accountingInvoicePreview(invoice: AccountingInvoice): SalesInvoicePreviewDetail {
  return {
    id: invoice.orderId, reference: invoice.orderReference, companyName: invoice.companyName, contactPerson: invoice.contactPerson,
    items: [], jobOrders: [], payments: [],
    invoices: [{ ...invoice, purchaseOrderReference: invoice.businessPurchaseOrderReference ?? invoice.purchaseOrderReference }],
    quotations: invoice.quotationId && invoice.lines ? [{
      id: invoice.quotationId, reference: invoice.quotationReference, revisionDisplayReference: invoice.quotationDisplayReference,
      paymentTermLabel: invoice.paymentTermLabel, totalAmount: invoice.amount, placeOfDelivery: invoice.placeOfDelivery,
      downpaymentPercent: invoice.downpaymentPercent, downpaymentAmount: invoice.requiredDownpayment, lines: invoice.lines,
    }] : [],
  };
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
  const downpaymentDue = typeof invoice.requiredDownpayment === 'string' &&
    /[1-9]/.test(invoice.requiredDownpayment) &&
    !moneyAtLeast(invoice.verifiedDownpaymentAmount, invoice.requiredDownpayment);
  return {
    id: invoice.id, date: formatWorkflowDate(invoice.issuedOn, ''), inv: invoice.reference,
    po: invoice.businessPurchaseOrderReference ?? invoice.purchaseOrderReference ?? '—', client: invoice.companyName || 'Unavailable', item: invoice.itemNames || 'Unavailable', amount: Number(invoice.amount),
    payment: invoice.paymentTermLabel ?? 'Unavailable',
    paymentType: invoice.ledgerSection === 'active-cycle' ? 'BALANCE PAYMENT'
      : invoice.ledgerSection === 'downpayment' && downpaymentDue && ['issued', 'partially_paid'].includes(invoice.status ?? '') ? 'DOWNPAYMENT'
      : invoice.ledgerSection === 'history' ? 'Payment history' : invoice.ledgerSection ? 'Not applicable'
      : types.length === 1 ? types[0].replaceAll('_', ' ') : types.length > 1 ? 'Payment history'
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
  const [invoices, listedPayments, summaryResult, proofs] = await Promise.all([
    listAccountingInvoices(100, signal), listAccountingPayments(100, signal),
    getAccountingLedgerSummary(signal)
      .then(summary => ({ summary, error: '' }))
      .catch(cause => ({
        summary: null,
        error: failureMessage(cause)
      })),
    documentWorkflowApi.paymentProofQueue(signal).then(rows => ({ rows, error: '' }))
      .catch(cause => ({ rows: [] as PaymentProofQueueRow[], error: failureMessage(cause) })),
  ]);
  // Proofs and payments can reference invoices outside the bounded invoice list.
  const missingPayments = proofs.rows.filter(proof => !listedPayments.some(payment => payment.id === proof.id));
  const payments = [...listedPayments, ...await Promise.all(missingPayments.map(proof => getAccountingPayment(proof.id, signal)))];
  const missingInvoiceIds = [...new Set(payments.map(payment => payment.invoiceId))].filter(id => !invoices.some(invoice => invoice.id === id));
  const allInvoices = [...invoices, ...await Promise.all(missingInvoiceIds.map(id => getAccountingInvoice(id, signal)))];
  return {
    invoices: allInvoices,
    payments,
    proofs: proofs.rows,
    proofError: proofs.error,
    summary: summaryResult.summary,
    summaryError: summaryResult.error
  };
}

export function useRealAccounting(enabled: boolean, navigation?:LedgerNavigation, readProtected=false) {
  const [legacySnapshot, setSnapshot] = useState<Awaited<ReturnType<typeof loadAccountingRecords>> | null>(null);
  const [legacyLoading, setLoading] = useState(enabled);
  const [legacyError, setError] = useState('');
  const [reviewError, setReviewError] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [version, setVersion] = useState(0);
  const pages=useAccountingLedgerNavigation(enabled&&!!navigation,navigation,version);
  const snapshot=navigation?pages.snapshot:legacySnapshot;
  const loading=navigation?pages.loading||pages.refreshing:legacyLoading;
  const error=navigation?pages.error:legacyError;
  const latestSnapshot=useRef(snapshot);
  latestSnapshot.current=snapshot;
  const actionLock = useRef(false);
  const reviewRead = useRef<{section:keyof typeof pages.sections;version:number;invoiceId:string;proofId:string;acknowledged:boolean}|null>(null);
  const readInFlight = useRef(false);
  const refreshQueued = useRef(false);
  const automaticRead=useRef({last:0,hidden:false,deferred:false,protected:false});
  automaticRead.current.protected=readProtected;
  const lifecycle = useRef<AbortController | null>(null);
  const refresh = useCallback(() => {
    if (refreshQueued.current) return;
    automaticRead.current.deferred=false;
    refreshQueued.current = true;
    setVersion(value => value + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    lifecycle.current = controller;
    refreshQueued.current = false;
    readInFlight.current = enabled;
    if (!enabled) setSnapshot(null);
    setError('');
    setReviewError('');
    setLoading(enabled);
    if (enabled && !navigation) void loadAccountingRecords(controller.signal)
      .then(result => {
        if (controller.signal.aborted) return;
        setSnapshot(previous=>({...result,summary:result.summary??previous?.summary??null}));
        if (!result.proofError) {
          setUncertain(false);
          actionLock.current = false;
        }
      })
      .catch(cause => { if (!controller.signal.aborted) setError(failureMessage(cause)); })
      .finally(() => {
        if (!controller.signal.aborted) {
          readInFlight.current = false;
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [enabled, version, !!navigation]);

  useEffect(()=>{
    if(!navigation)return;
    readInFlight.current=pages.loading||pages.refreshing;
    const source=reviewRead.current;
    if(uncertain&&!busy&&source&&version>=source.version&&pages.sections[source.section].ready&&pages.snapshot.payments.some(p=>p.id===source.proofId&&p.invoiceId===source.invoiceId&&['verified','rejected'].includes(p.verificationStatus))){
      reviewRead.current=null;
      setUncertain(false);
      actionLock.current=false;
    }
  },[!!navigation,pages.loading,pages.refreshing,pages.sections,version,uncertain,busy]);

  useEffect(() => {
    const source=reviewRead.current;
    if(!enabled||!navigation||!uncertain||busy||!source||version<source.version||
      (!pages.sections[source.section].ready))return;
    const controller=new AbortController();
    // Navigation can leave the section that supplied the proof during a write.
    // Recover through the same Accounting-only proof read in that case.
    void getAccountingPayment(source.proofId,controller.signal).then(proof=>{
      if(controller.signal.aborted||reviewRead.current!==source)return;
      if(proof.id!==source.proofId||proof.invoiceId!==source.invoiceId||
        source.acknowledged&&proof.verificationStatus==='pending'||
        !['verified','rejected'].includes(proof.verificationStatus))throw new Error('Invalid payment review record.');
      // A terminal proof detail cannot reconcile a contradictory page snapshot.
      // Keep its financial actions locked until the invoice page catches up.
      if(latestSnapshot.current?.payments.some(row=>row.id===source.proofId && row.verificationStatus==='pending')){
        setReviewError('Payment review is confirmed; refresh records to reconcile invoice totals.');
        return;
      }
      reviewRead.current=null;
      setUncertain(false);
      actionLock.current=false;
    }).catch(cause=>{
      if(!controller.signal.aborted)setReviewError(`${failureMessage(cause)} Refresh records before another review.`);
    });
    return ()=>controller.abort();
  },[enabled,navigation?.section,version,uncertain,busy,pages.loading,pages.refreshing]);

  useEffect(() => {
    if (!enabled) return;

    const revalidate = () => {
      const automatic=automaticRead.current;
      if(document.visibilityState!=='visible'){automatic.hidden=true;return;}
      if(automatic.protected){automatic.deferred=true;return;}
      if (
        readInFlight.current || loading ||
        refreshQueued.current ||
        actionLock.current ||
        busy ||
        uncertain
      ) return;
      // Returning from a hidden tab catches up immediately. Repeated focus
      // events otherwise share a 15-second throttle and the existing read lock.
      if(!automatic.hidden&&!automatic.deferred&&Date.now()-automatic.last<15_000)return;
      automatic.last=Date.now();automatic.hidden=false;automatic.deferred=false;
      refresh();
    };

    window.addEventListener('focus', revalidate);
    document.addEventListener('visibilitychange', revalidate);
    const timer=window.setInterval(revalidate,60_000);
    if(automaticRead.current.deferred&&!readProtected)revalidate();

    return () => {
      window.removeEventListener('focus', revalidate);
      document.removeEventListener('visibilitychange', revalidate);
      window.clearInterval(timer);
    };
  }, [enabled, busy, uncertain, error, loading, refresh,readProtected]);

  const pendingProof = (id:string) => snapshot?.proofs.find(row => row.id === id && row.verificationStatus === 'pending');
  const canReview = (id: string, decision: 'verify' | 'reject' = 'verify') => {
    const proof=pendingProof(id);
    if(latestSnapshot.current!==snapshot||!enabled||actionLock.current||refreshQueued.current||busy||uncertain||!proof)return false;
    const evidence=(proof as {evidenceComplete?: boolean | number | string}).evidenceComplete;
    if(decision==='verify' && (evidence===false || evidence===0 || evidence==='0'))return false;
    if(!navigation)return !loading&&!error;
    const section=pages.owners.get(proof.invoiceId);
    return !!section&&pages.sections[section].ready;
  };

  const reviewPayment = async (id: string, decision: 'verify' | 'reject', reason = '') => {
    const proof = pendingProof(id);
    const controller = lifecycle.current;
    if (!controller || controller.signal.aborted || !proof || !canReview(id,decision)) return false;
    if(decision==='reject' && paymentReviewReasonError(reason)){setReviewError(paymentReviewReasonError(reason));return false;}
    const section=pages.owners.get(proof.invoiceId);
    reviewRead.current=section?{section,version:version+1,invoiceId:proof.invoiceId,proofId:id,acknowledged:false}:null;
    actionLock.current = true; setBusy(true); setReviewError('');
    try {
      if (decision === 'verify') await documentWorkflowApi.verifyPayment(id, controller.signal);
      else await documentWorkflowApi.rejectPayment(id, reason.trim(), controller.signal);
      if (controller.signal.aborted) return false;
      // Only a fresh read can confirm amounts and status after the server decision.
      if(reviewRead.current)reviewRead.current.acknowledged=true;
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

  const source=reviewRead.current;
  const obsoleteInvoiceId=source?.acknowledged&&(version<source.version||!pages.sections[source.section].ready)
    ? source.invoiceId : null;
  const rows = useMemo(() => enabled && snapshot
    ? snapshot.invoices.filter(invoice=>invoice.id!==obsoleteInvoiceId).map(invoice => accountingInvoiceRow(invoice, snapshot.payments))
    : [], [enabled, snapshot, obsoleteInvoiceId]);
  return {
    rows,
    sections:navigation?pages.sections:undefined,
    invoiceSection:(id:string)=>pages.owners.get(id),
    loading,
    error,
    reviewError,
    proofError: snapshot?.proofError ?? '',
    summary: enabled && !uncertain
      ? snapshot?.summary ?? null : null,
    summaryError: snapshot?.summaryError ?? '',
    busy,
    uncertain,
    refresh,
    reviewPayment,
    canReview
  };
}
