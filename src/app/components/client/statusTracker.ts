import { quotationExpiry } from '../../../../shared/quotationValidity.mjs';
import type { ClientView } from './adapters';

export const trackerStages = ['inquiry', 'quotation', 'po', 'invoiced', 'paid', 'jo',
  'in_production', 'quality_inspection', 'ready_for_dispatch', 'delivered'] as const;
export type TrackerState = 'done' | 'current' | 'pending';

const labels = ['Inquiry Submitted', 'Quotation Received', 'PO Validation', 'Invoiced',
  'Payment Cleared', 'Job Order Created', 'In Production', 'Quality Inspection', 'Ready for Dispatch', 'Delivered'];
const normalize = (value: string | null | undefined) => value?.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ') ?? '';
function cents(value: unknown): bigint | null {
  if (typeof value === 'number' && (!Number.isFinite(value) || value > Number.MAX_SAFE_INTEGER / 100)) return null;
  if (!['string', 'number'].includes(typeof value) || !/^\d{1,17}(?:\.\d{1,2})?$/.test(String(value))) return null;
  const [whole, fraction = ''] = String(value).split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

// A current step is the next uncompleted milestone, not a claim that its
// backend event has occurred. Never complete missing financial/job/delivery
// milestones merely because an order has a later, broad status label.
export function liveTrackerProjection(view: ClientView) {
  const source = view.source;
  const po = source.purchaseOrder?.id ? source.purchaseOrder : null;
  const quote = source.quotations.filter(q => q.id && q.sentAt && ['sent', 'accepted', 'rejected', 'expired', 'superseded'].includes(q.status)).at(-1);
  const invoice = po ? source.invoices.filter(i => i.id && i.purchaseOrderId === po.id
    && ['issued', 'partially paid', 'paid'].includes(normalize(i.status))).at(-1) : undefined;
  const required = cents(invoice?.requiredDownpayment);
  // Same approved DOWNPAYMENT aggregate used by the backend JO prerequisite.
  // A pending proof or a verified balance payment cannot clear this milestone.
  const verified = cents(invoice?.verifiedDownpaymentAmount);
  const paymentCleared = required !== null && required > 0n && verified !== null && verified >= required;
  const jobs = source.jobOrders.filter(j => j.id && j.purchaseOrderId === po?.id && normalize(j.statusCode ?? j.status) !== 'cancelled');
  const job = jobs.find(j => j.id === view.sourceJob?.id) ?? jobs.at(-1);
  const jobStatus = normalize(job?.statusCode ?? job?.status);
  const inspection = (['quality inspection', 'quality control'].includes(normalize(job?.productionStageLabel))
    && jobStatus === 'in production') || jobStatus === 'quality inspection';
  const ready = Boolean(job && (job.completed === true || job.completedAt
    || ['ready for dispatch', 'delivered'].includes(jobStatus)));
  const shipments = source.shipments.filter(s => s.jobOrderId === job?.id && normalize(s.statusCode ?? s.status) !== 'cancelled');
  const shipped = shipments.some(s => ['in transit', 'delivered', 'picked up'].includes(normalize(s.statusCode ?? s.status)));
  const delivered = shipments.length > 0 && shipments.every(s => ['delivered', 'picked up'].includes(normalize(s.statusCode ?? s.status)))
    && (jobStatus === 'delivered' || normalize(source.order.stageLabel) === 'delivered');
  const evidence = [Boolean(quote || po), Boolean(po), po?.status === 'validated', Boolean(invoice), paymentCleared,
    Boolean(job), inspection || ready, ready, shipped, delivered];
  const unavailable = !source.order.id || view.stage === 'unavailable' && !quote && !po && !invoice && !job;
  const currentIndex = unavailable ? -1 : evidence.findIndex(done => !done);
  const complete = !unavailable && currentIndex === -1;
  const pendingProof = source.payments.some(p => p.invoiceId === invoice?.id && p.verificationStatus === 'pending');
  // The Client payments read returns receipts in descending receipt ID order.
  const latestProof = source.payments.find(p => p.invoiceId === invoice?.id);
  const rejectedProof = latestProof?.verificationStatus === 'rejected';
  const currentQuotation = quote ? `Quotation ${quote.revisionDisplayReference || quote.reference}` : 'Quotation';
  const currentDetails = [
    'Inquiry received. Awaiting a quotation from Sales.',
    quote?.status === 'accepted' ? `${currentQuotation} accepted. Upload the official PO document for Sales review.`
      : quote?.status === 'rejected' ? `${currentQuotation} rejected. Awaiting a revised quotation.`
      : view.quotationRevisionState === 'requested' ? 'Revision requested. Awaiting Sales review.'
      : view.quotationRevisionState === 'preparing' || quote?.isLatestRevision === false ? 'Sales is preparing the revised quotation.'
      : quote?.status === 'expired' || quote?.status === 'sent' && quotationExpiry(quote.validUntil) === 'Expired' ? `${currentQuotation} expired. Contact Sales for an updated quotation.`
      : quote?.status === 'superseded' ? `${currentQuotation} was superseded. Awaiting the revised quotation.`
      : `${currentQuotation} received. Review and accept it before submitting your PO.`,
    po?.status === 'rejected' ? `PO rejected. ${po.decisionReason || 'Submit a corrected PO document for Sales review.'}`
      : 'PO submitted. Awaiting Sales validation.',
    'PO approved. Awaiting invoice issuance.',
    pendingProof ? 'Payment proof submitted. Awaiting Accounting verification of the required downpayment.'
      : rejectedProof ? `Payment rejected. ${latestProof.rejectionReason || 'Review and resubmit the payment proof in Accounting.'}`
      : required === null || verified === null ? 'Invoice issued. Required downpayment verification could not be confirmed from the available records.'
      : verified > 0n ? 'Accounting has verified part of the required downpayment. The remaining required payment is pending.'
      : 'Invoice issued. Submit the required downpayment proof in Accounting.',
    'Required downpayment verified. Awaiting Job Order creation.',
    jobStatus === 'in production' ? `Production in progress.${job?.productionStageLabel ? ` Current production stage: ${job.productionStageLabel}.` : ''}`
      : 'Job Order created. Awaiting the start of production.',
    'Production has reached quality inspection. Awaiting inspection completion.',
    'Quality inspection complete. The order is ready and awaiting dispatch.',
    'Order dispatched. Awaiting confirmation that delivery is complete.'
  ];
  const quotationReference = po?.acceptedQuotationDisplayReference || po?.acceptedQuotationReference;
  const confirmedDetails = ['Inquiry submitted.', quotationReference ? `Quotation ${quotationReference} accepted and PO submitted.` : 'Quotation accepted and PO submitted.', 'Sales approved the PO.', 'Invoice issued.',
    'Accounting verified the required downpayment.', 'Job Order created.', 'Production completed.', 'Quality inspection completed.', 'Order dispatched.', 'Delivery confirmed.'];
  const steps = labels.map((label, index) => {
    const state: TrackerState = unavailable ? 'pending' : complete || index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'pending';
    return { label, state, date: state === 'done' ? 'Confirmed' : state === 'current' ? (index === 4 && !pendingProof ? 'Pending' : 'In progress') : 'Not started',
      detail: state === 'done' ? confirmedDetails[index] : state === 'current' ? currentDetails[index] : '' };
  });
  const badgeLabel = complete ? 'Delivered' : unavailable ? 'Status unavailable'
    : currentIndex === 3 ? 'Awaiting invoice' : currentIndex === 5 ? 'Awaiting Job Order'
    : currentIndex === 4 ? pendingProof ? 'Awaiting Payment Verification' : rejectedProof ? 'Payment Rejected'
      : required === null || verified === null ? 'Payment Status Unavailable' : 'Awaiting Downpayment'
    : currentIndex === 6 && jobStatus !== 'in production' ? 'Awaiting production'
    : currentIndex === 2 && po?.status === 'rejected' ? 'PO rejected' : labels[currentIndex];
  const tone = trackerTone(complete ? 'done' : unavailable ? 'pending' : 'current');
  const rejected = (currentIndex === 2 && po?.status === 'rejected') || (currentIndex === 4 && rejectedProof);
  const needsPayment = currentIndex === 4 && !pendingProof && !rejected;
  return { steps, badge: {
    label: badgeLabel,
    bg: rejected ? '#FEE2E2' : needsPayment ? '#FEF3C7' : tone.background,
    fg: rejected ? '#991B1B' : needsPayment ? '#92400E' : tone.label,
  } };
}

export function trackerProgress(steps: { state: TrackerState }[]) {
  const completed = steps.filter(step => step.state === 'done').length;
  return { completed, total: steps.length, percent: steps.length ? Math.round(completed / steps.length * 100) : 0 };
}

export function trackerTone(state: TrackerState) {
  return state === 'current'
    ? { marker: '#2563EB', label: '#1E40AF', timeline: '#2563EB', background: '#EFF6FF', border: '#93C5FD' }
    : state === 'done'
      ? { marker: '#16A34A', label: '#166534', timeline: '#16A34A', background: '#F0FDF4', border: '#BBF7D0' }
      : { marker: '#CBD5E1', label: '#64748B', timeline: '#E2E8F0', background: '#F8FAFC', border: '#E2E8F0' };
}
