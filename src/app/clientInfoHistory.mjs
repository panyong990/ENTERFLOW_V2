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
    transaction.po, transaction.item, transaction.status, transaction.date,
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

export function mapClientOrderHistory(orderRows, jobRowsByOrder = {}) {
  const jobs = [];
  const transactions = orderRows.map(order => {
    const relatedJobs = jobRowsByOrder[text(order.id)] ?? [];
    for (const job of relatedJobs) {
      const jobStatus = String(job.statusCode ?? job.status).toLowerCase();
      const completed = Boolean(job.completed || job.completedAt) || ['delivered', 'completed'].includes(jobStatus);
      jobs.push({
        id: text(job.id), jo: text(job.reference || job.id),
        product: text(job.itemNames) || 'Job order', qty: Number(job.quantity ?? 0),
        stage: text(job.productionStageLabel || job.currentStageLabel) || text(job.status) || 'Status unavailable',
        status: completed ? 'completed' : jobStatus === 'cancelled' ? 'cancelled' : 'active',
        docs: [{ type: 'PO', ref: text(order.businessPurchaseOrderReference || order.purchaseOrderReference || order.reference) },
          { type: 'JO', ref: text(job.reference || job.id) }].filter(doc => doc.ref)
      });
    }
    const status = text(order.stageLabel || order.status || order.stageCode) || 'Status unavailable';
    const refs = relatedJobs.map(job => ({ type: 'JO', ref: text(job.reference || job.id) })).filter(doc => doc.ref);
    const po = text(order.businessPurchaseOrderReference || order.purchaseOrderReference || order.reference || order.id);
    return {
      id: text(order.id), date: formatPhilippineTimestamp(order.createdAt || order.submittedAt), po,
      item: relatedJobs.map(job => text(job.itemNames)).filter(Boolean).join(', ') || `${Number(order.itemCount ?? 0)} item(s)`,
      amount: order.invoiceAmount ?? null, status,
      paymentInfo: order.paymentTermLabel || order.paymentTermCode || undefined,
      docs: [{ type: 'QT', ref: text(order.latestQuotationReference) }, { type: 'PO', ref: po }, ...refs].filter(doc => doc.ref)
    };
  });
  return { transactions, jobs };
}

export async function loadClientOrderHistory(clientId, listOrders, getJobOrders, signal) {
  const orderRows = [];
  const pageSize = 100;
  let page = 1;
  let total = 0;
  do {
    const result = await listOrders({ clientId, status: 'all', stage: 'all', page, pageSize, sort: 'submitted-desc' }, signal);
    orderRows.push(...(result.items ?? []));
    total = Number(result.total ?? orderRows.length);
    page += 1;
  } while (orderRows.length < total && page <= 100000);

  const jobsByOrder = {};
  for (let offset = 0; offset < orderRows.length; offset += 8) {
    const batch = await Promise.all(orderRows.slice(offset, offset + 8).map(async order => {
      const result = await getJobOrders(order.id, signal);
      return [text(order.id), result.jobOrders ?? []];
    }));
    Object.assign(jobsByOrder, Object.fromEntries(batch));
  }
  return mapClientOrderHistory(orderRows, jobsByOrder);
}
