import { quotationExpiry, quotationRevisionState } from '../../../../shared/quotationValidity.mjs';
import { verifiedInvoicePaid, readyForJobOrder } from './pipelineModel.mjs';

export function salesQuotationFollowUp(row, detail) {
  const current = detail?.quotations?.find(quote => Number(quote.isCurrent ?? quote.isLatestRevision) === 1);
  const requests = detail?.revisionRequests ?? detail?.requests?.filter(request => ['quotation_revision', 'revision'].includes(request.kind));
  const revision = quotationRevisionState(requests, current?.id);
  if (revision === 'requested' || requests?.some(request => request.status === 'pending' && !request.quotationId))
    return 'revisionRequested';
  if (revision === 'preparing' || current?.status === 'draft' &&
    requests?.some(request => request.status === 'approved' && !Number(request.fulfilled ?? 0))) return 'revisionPreparing';
  if (row.purchaseOrderId || detail?.purchaseOrderId || !['quotation', 'po'].includes(row.stageCode)) return undefined;
  const status = current?.status ?? row.latestQuotationStatus;
  if (status === 'accepted') return 'quotationAwaitingPO';
  if (status === 'expired' || status === 'sent' && quotationExpiry(current?.validUntil) === 'Expired') return 'quotationExpired';
  if (status === 'sent') return 'quotationAwaitingDecision';
}
export function matchesOriginalSalesStatus(row, detail, status) {
  const requests = detail?.requests ?? [];
  if (status === 'all') return true;
  if (status === 'newInquiry') return row.stageCode === 'inquiry';
  if (['quotationAwaitingPO', 'quotationAwaitingDecision', 'quotationExpired', 'revisionRequested', 'revisionPreparing'].includes(status))
    return salesQuotationFollowUp(row, detail) === status;
  if (status === 'readyForJobOrder') return readyForJobOrder(detail);
  if (status === 'cancellationRequested') return requests.some(request => request.kind === 'cancellation' && request.status === 'pending');
  const po = detail?.purchaseOrders?.find(po => po.id === row.purchaseOrderId);
  if (status === 'poApproved') return po?.status === 'validated';
  if (status === 'poPending') return ['received', 'pending'].includes(po?.status);
  if (status === 'poRejected') return po?.status === 'rejected';
  return (detail?.invoices ?? []).some(invoice => {
    if (status === 'invoiceDraft') return invoice.status === 'draft';
    if (!['invoiceAwaitingPayment', 'downpaymentPending'].includes(status) || !['issued', 'partially_paid'].includes(invoice.status)) return false;
    const required = status === 'downpaymentPending' ? invoice.requiredDownpayment : invoice.amount;
    if (!/^\d+(\.\d+)?$/.test(String(required)) || !/[1-9]/.test(String(required))) return false;
    return !verifiedInvoicePaid(detail, invoice.id, required);
  });
}
