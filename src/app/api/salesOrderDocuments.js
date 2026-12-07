import { api } from './client';

export function salesQuotationsPath(orderId) {
  return `/api/sales/orders/${encodeURIComponent(orderId)}/quotations`;
}

export function salesPurchaseOrderPath(orderId) {
  return `/api/sales/orders/${encodeURIComponent(orderId)}/purchase-order`;
}

export function listSalesQuotations(orderId, signal) {
  return api(salesQuotationsPath(orderId), { signal });
}

export function getSalesPurchaseOrder(orderId, signal) {
  return api(salesPurchaseOrderPath(orderId), { signal });
}

export function processSalesPurchaseOrder(orderId, body, signal) {
  return api(`/api/sales/orders/${encodeURIComponent(orderId)}/purchase-order/process`, { method: 'POST', body, signal });
}

export function generateSalesInvoice(orderId, signal) {
  return api(`/api/sales/orders/${encodeURIComponent(orderId)}/invoice`, { method: 'POST', body: {}, signal });
}
export function reviewSalesQuotationRevision(orderId, requestId, body) {
  return api(`/api/phase2/sales/orders/${encodeURIComponent(orderId)}/revisions/${encodeURIComponent(requestId)}/review`, {method:'POST',body});
}

function stringId(value) {
  return value == null ? value : String(value);
}

export function mapSalesQuotation(quotation) {
  return {
    ...quotation,
    id: stringId(quotation.id),
    lines: (quotation.lines ?? []).map(line => ({ ...line, id: stringId(line.id), quotationId: stringId(line.quotationId), orderItemId: stringId(line.orderItemId) })),
    costing: (quotation.costing ?? []).map(item => ({ ...item, id: stringId(item.id), quotationId: stringId(item.quotationId), orderItemId: stringId(item.orderItemId) })),
    discounts: quotation.discounts ?? [],
    discountPercent: quotation.discountPercent ?? 0,
    addons: (quotation.addons ?? []).map(addon => ({ ...addon, id: stringId(addon.id), quotationId: stringId(addon.quotationId), materialId: stringId(addon.materialId) })),
    files: (quotation.files ?? []).map(file => ({ ...file, id: stringId(file.id), quotationId: stringId(file.quotationId) })),
  };
}

export function mapSalesPurchaseOrder(purchaseOrder) {
  if (!purchaseOrder) return null;
  const id = stringId(purchaseOrder.id);
  const fileId = stringId(purchaseOrder.fileId);
  const files = (Array.isArray(purchaseOrder.files) ? purchaseOrder.files : []).filter(Boolean).map(file => ({
    ...file,
    id: stringId(file.id),
    ...(file.purchaseOrderId == null ? {} : { purchaseOrderId: stringId(file.purchaseOrderId) }),
  }));
  // Older responses can return the PO's explicit document association
  // separately from the nested file metadata.
  if (validDocumentId(id) && validDocumentId(fileId)) {
    const index = files.findIndex(file => file.id === fileId &&
      (file.purchaseOrderId == null || file.purchaseOrderId === id));
    const ownFile = index >= 0 ? files[index] : undefined;
    const file = {
      ...ownFile, id: fileId, purchaseOrderId: id,
      originalFilename: ownFile?.originalFilename ?? purchaseOrder.originalFilename,
      mimeType: ownFile?.mimeType ?? purchaseOrder.mimeType,
      sizeBytes: ownFile?.sizeBytes ?? purchaseOrder.sizeBytes,
      state: ownFile?.state ?? purchaseOrder.documentStatus,
      ...(purchaseOrder.submittedAt !== undefined && ownFile?.uploadedAt == null
        ? { uploadedAt: purchaseOrder.uploadedAt ?? null } : {}),
    };
    if (ownFile) files[index] = file;
    else if (!files.some(other => other.id === fileId)) files.push(file);
  }
  return {
    ...purchaseOrder,
    id,
    ...(fileId == null ? {} : {fileId}),
    acceptedQuotationId: stringId(purchaseOrder.acceptedQuotationId),
    ...(Array.isArray(purchaseOrder.submissions) ? {submissions: purchaseOrder.submissions.filter(Boolean).map(mapSalesPurchaseOrder)} : {}),
    files,
  };
}

/** @param {unknown} value @returns {value is string} */
export function validDocumentId(value) {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) <= 18446744073709551615n;
}
