import { api, queryString } from './client';

export function salesOrdersPath(filters) {
  return `/api/sales/orders?${queryString(filters)}`;
}

export function listSalesOrders(filters, signal) {
  return api(salesOrdersPath(filters), { signal });
}

export function getSalesOrder(id, signal) {
  return api(`/api/sales/orders/${encodeURIComponent(id)}`, { signal });
}

export function getSalesOrderJobOrders(id, signal) {
  return api(`/api/sales/orders/${encodeURIComponent(id)}/job-orders`, { signal });
}

export function getSalesStockAvailability(id, signal) {
  return api(`/api/sales/orders/${encodeURIComponent(id)}/stock-availability`, { signal });
}

export function createSalesQuotation(id, body, signal) {
  return api(`/api/sales/orders/${encodeURIComponent(id)}/quotations`, { method: 'POST', body, signal });
}

export function saveSalesQuotationDraft(id, body, signal) {
  return createSalesQuotation(id, { ...body, status: 'draft', intent: 'save_draft' }, signal);
}

export function sendSalesQuotation(id, body, signal) {
  return createSalesQuotation(id, { ...body, status: 'sent', intent: 'send_to_client' }, signal);
}

export function mapSalesPayment(payment) {
  return {
    ...payment,
    id: payment.id == null ? payment.id : String(payment.id),
    invoiceId: payment.invoiceId == null ? payment.invoiceId : String(payment.invoiceId),
  };
}

function addDecimalStrings(left, right) {
  const [leftWhole, leftFraction = ''] = String(left).split('.');
  const [rightWhole, rightFraction = ''] = String(right).split('.');
  const scale = Math.max(leftFraction.length, rightFraction.length);
  const leftInteger = BigInt(`${leftWhole || '0'}${leftFraction.padEnd(scale, '0')}`);
  const rightInteger = BigInt(`${rightWhole || '0'}${rightFraction.padEnd(scale, '0')}`);
  const total = (leftInteger + rightInteger).toString().padStart(scale + 1, '0');
  return scale === 0 ? total : `${total.slice(0, -scale)}.${total.slice(-scale)}`;
}

export function sumVerifiedPaymentAmounts(payments = []) {
  return payments
    .filter(payment => payment.verificationStatus === 'verified' && payment.verifiedAmount != null)
    .reduce((total, payment) => addDecimalStrings(total, payment.verifiedAmount), '0');
}

export function mapSalesOrder(row) {
  const requests = row.requests ?? [
    ...(row.revisionRequests ?? []).map(request => ({...request,kind:'quotation_revision'})),
    ...(row.cancellationHistory ?? []).map(request => ({...request,kind:'cancellation',status:request.resolution})),
  ];
  return {
    ...row,
    id: String(row.id),
    clientId: row.clientId == null ? null : String(row.clientId),
    archived: row.archived == null ? undefined : Boolean(row.archived),
    urgent: Boolean(row.urgent),
    ...(Array.isArray(row.items) ? {
      requests,
      purchaseOrders: row.purchaseOrders ?? (row.purchaseOrder ? [row.purchaseOrder] : []),
      shipments: row.shipments ?? row.deliveries ?? [],
    } : {}),
    ...(Array.isArray(row.payments) ? { payments: row.payments.map(mapSalesPayment) } : {}),
  };
}

export function rejectSalesInquiry(id, reason, revision) {
  return api(`/api/sales/orders/${encodeURIComponent(id)}/rejection`, {method:'POST',body:{reason,revision}});
}
export function reviewSalesCancellation(id, requestId, decision, reason) {
  if (!['approved', 'declined'].includes(decision)) throw new TypeError('Invalid cancellation decision.');
  return api(`/api/sales/orders/${encodeURIComponent(id)}/cancellation/${encodeURIComponent(requestId)}/${decision === 'approved' ? 'accept' : 'decline'}`, { method: 'POST', body: decision === 'declined' ? { reason } : {} });
}
export function listInquiryRejections(page = 1, signal) {
  return api(`/api/sales/inquiry-rejections?${queryString({page,pageSize:25})}`, {signal});
}
