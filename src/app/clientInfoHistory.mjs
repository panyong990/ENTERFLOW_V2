const text = value => value == null ? '' : String(value);

export function formatPhilippineTimestamp(value) {
  if (value == null || value === '') return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return text(value);
  return new Intl.DateTimeFormat('en-PH', {
    dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila'
  }).format(date);
}

/** @template T @param {T[]} transactions @param {string} query @returns {T[]} */
export function filterClientOrderHistory(transactions, query) {
  const normalizedQuery = text(query).trim().toLocaleLowerCase();
  if (!normalizedQuery) return transactions;
  return transactions.filter(transaction => [
    transaction.reference, transaction.po, transaction.item, transaction.status, transaction.date,
    ...(transaction.docs ?? []).map(doc => doc.ref)
  ].some(value => text(value).toLocaleLowerCase().includes(normalizedQuery)));
}

/** @template T @param {T[]} transactions @param {number} page @param {number} pageSize */
export function paginateClientOrderHistory(transactions, page, pageSize = 5) {
  const pageCount = Math.max(1, Math.ceil(transactions.length / pageSize));
  const currentPage = Math.min(Math.max(1, page), pageCount);
  const startIndex = (currentPage - 1) * pageSize;
  return {
    items: transactions.slice(startIndex, startIndex + pageSize),
    page: currentPage,
    pageCount,
    total: transactions.length,
    start: transactions.length ? startIndex + 1 : 0,
    end: Math.min(startIndex + pageSize, transactions.length)
  };
}

const identity = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const associated = (row, orderId) => record(row) && identity(row.id) &&
  (row.orderId == null || row.orderId === orderId);

// Nested collections come from an order-scoped API. Explicit relationship IDs
// must also agree; display references never establish an association.
export function mapClientOrderHistory(orderRows, historiesByOrder = {}) {
  const jobs = [];
  const transactions = orderRows.map(order => {
    const history = historiesByOrder[text(order.id)];
    const detail = history?.detail;
    if (!detail || detail.id !== order.id || detail.clientId !== order.clientId) {
      throw new Error('Client order history could not be confirmed.');
    }
    const unavailable = detail.unavailableSections;
    if (unavailable != null && (!Array.isArray(unavailable) || unavailable.length)) {
      throw new Error('Client order documents are unavailable.');
    }
    for (const key of ['quotations', 'jobOrders', 'invoices', 'items', 'payments']) {
      if (!Array.isArray(detail[key])) throw new Error('Client order documents are unavailable.');
    }
    if (!Object.hasOwn(detail, 'purchaseOrder') ||
        (detail.purchaseOrder !== null && !record(detail.purchaseOrder))) {
      throw new Error('Purchase order history is unavailable.');
    }
    const docs = [];
    const add = (type, row, extra = {}) => {
      const ref = text(row.revisionDisplayReference || row.reference).trim();
      if (ref && !docs.some(doc => doc.type === type && doc.id === row.id)) {
        docs.push({ type, id: row.id, ref, ...extra });
      }
    };
    const quotations = detail.quotations.filter(q => associated(q, order.id));
    const quoteIds = new Set(quotations.map(q => q.id));
    quotations.forEach(q => add('QT', q, { kind: 'quotation', record: q }));
    const latestPO = detail.purchaseOrder;
    if (latestPO && !Array.isArray(latestPO.submissions)) throw new Error('Purchase order submissions are unavailable.');
    const purchaseOrders = (latestPO?.submissions ?? []).filter(po => associated(po, order.id) && quoteIds.has(po.acceptedQuotationId));
    const poIds = new Set(purchaseOrders.map(po => po.id));
    purchaseOrders.forEach(po => {
      const file = (po.files ?? []).find(file => file?.id === po.fileId);
      const availableFile = identity(po.fileId) && po.documentStatus === 'available' &&
        (!file || file.purchaseOrderId === po.id && file.state === 'available');
      add('PO', po, { status: po.status, ...(availableFile ? {
        source: `/api/documents/sales/purchase-order-files/${encodeURIComponent(po.fileId)}?purchaseOrderId=${encodeURIComponent(po.id)}`,
        filename: file?.originalFilename || po.originalFilename,
      } : {}) });
    });
    const relatedJobs = detail.jobOrders.filter(job => associated(job, order.id) && poIds.has(job.purchaseOrderId));
    for (const job of relatedJobs) {
      const jobStatus = text(job.statusCode ?? job.status).toLowerCase();
      const completed = Boolean(job.completed || job.completedAt) || ['delivered', 'completed'].includes(jobStatus);
      jobs.push({
        id: job.id, orderId: order.id, purchaseOrderId: job.purchaseOrderId, jo: text(job.reference),
        product: text(job.itemNames) || 'Job order', qty: Number(job.quantity ?? 0),
        stage: text(job.productionStageLabel || job.currentStageLabel) || text(job.status) || 'Status unavailable',
        status: completed ? 'completed' : jobStatus === 'cancelled' ? 'cancelled' : 'active',
      });
      add('JO', job);
    }
    detail.invoices.filter(invoice => associated(invoice, order.id) && invoice.orderId === order.id &&
      poIds.has(invoice.purchaseOrderId) && quoteIds.has(invoice.quotationId) &&
      purchaseOrders.some(po => po.id === invoice.purchaseOrderId && po.acceptedQuotationId === invoice.quotationId))
      .forEach(invoice => add('INV', invoice, { kind: 'invoice', detail, invoiceId: invoice.id }));
    const delivery = history.delivery;
    if (!delivery || delivery.orderId !== order.id ||
        !['shipments', 'waybills', 'deliveryReceipts'].every(key => Array.isArray(delivery[key]))) {
      throw new Error('Delivery document history is unavailable.');
    }
    const jobIds = new Set(relatedJobs.map(job => job.id));
    const shipments = delivery.shipments.filter(shipment => associated(shipment, order.id) &&
      shipment.orderId === order.id && jobIds.has(shipment.jobOrderId));
    const shipmentIds = new Set(shipments.map(shipment => shipment.id));
    delivery.waybills.filter(row => associated(row, order.id) && shipmentIds.has(row.shipmentId)).forEach(row => add('WB', row));
    delivery.deliveryReceipts.filter(row => associated(row, order.id) && shipmentIds.has(row.shipmentId)).forEach(row => add('DR', row));
    return {
      id: order.id, reference: text(order.reference),
      date: formatPhilippineTimestamp(order.createdAt || order.submittedAt),
      po: text(order.businessPurchaseOrderReference || order.purchaseOrderReference),
      item: relatedJobs.map(job => text(job.itemNames)).filter(Boolean).join(', ') || `${Number(order.itemCount ?? 0)} item(s)`,
      amount: order.invoiceAmount ?? null,
      status: text(order.stageLabel || order.status || order.stageCode) || 'Status unavailable',
      paymentInfo: order.paymentTermLabel || order.paymentTermCode || undefined,
      docs,
    };
  });
  return { transactions, jobs };
}

export async function loadClientOrderHistory(clientId, listOrders, getOrder, signal, getDelivery) {
  const orderRows = [];
  const pageSize = 100;
  let page = 1;
  let total = 0;
  do {
    const result = await listOrders({ clientId, status: 'all', stage: 'all', page, pageSize, sort: 'submitted-desc' }, signal);
    if (!Array.isArray(result?.items) || result.items.some(order => !identity(order.id) || order.clientId !== clientId)) {
      throw new Error('Client order history could not be confirmed.');
    }
    orderRows.push(...result.items);
    total = Number(result.total ?? orderRows.length);
    page += 1;
  } while (orderRows.length < total && page <= 100000);

  const histories = {};
  for (let offset = 0; offset < orderRows.length; offset += 8) {
    const batch = await Promise.all(orderRows.slice(offset, offset + 8).map(async order => {
      const [detail, delivery] = await Promise.all([getOrder(order.id, signal), getDelivery(order.id, signal)]);
      return [order.id, { detail, delivery }];
    }));
    Object.assign(histories, Object.fromEntries(batch));
  }
  return mapClientOrderHistory(orderRows, histories);
}
