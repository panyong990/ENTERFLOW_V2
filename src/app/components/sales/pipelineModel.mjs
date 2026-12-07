// Decimal arithmetic is deliberately separate from the Demo number-based
// estimator. Server money is never rounded or passed through Number here.
function decimal(value) {
  if (value == null || !/^\d+(\.\d+)?$/.test(String(value))) return null;
  const [whole, fraction = ''] = String(value).split('.');
  return { integer: BigInt(whole + fraction), scale: fraction.length };
}
export function moneyAtLeast(actual, required) {
  const a = decimal(actual), b = decimal(required);
  if (!a || !b) return false;
  const scale = Math.max(a.scale, b.scale);
  return a.integer * 10n ** BigInt(scale - a.scale) >= b.integer * 10n ** BigInt(scale - b.scale);
}
export function exactLineAmount(unitPrice, quantity) {
  const price = decimal(unitPrice);
  if (!price || !Number.isSafeInteger(quantity) || quantity < 0) return 'Unavailable';
  const digits = (price.integer * BigInt(quantity)).toString().padStart(price.scale + 1, '0');
  return price.scale ? `${digits.slice(0, -price.scale)}.${digits.slice(-price.scale)}` : digits;
}
export function verifiedInvoicePaid(order, invoiceId, required) {
  if (!decimal(required)) return false;
  const values = (order.payments || []).filter(p => String(p.invoiceId) === String(invoiceId) && p.verificationStatus === 'verified').map(p => decimal(p.verifiedAmount));
  if (values.some(value => !value)) return false;
  const scale = Math.max(decimal(required).scale, ...values.map(value => value.scale));
  const total = values.reduce((sum, value) => sum + value.integer * 10n ** BigInt(scale - value.scale), 0n);
  return total >= decimal(required).integer * 10n ** BigInt(scale - decimal(required).scale);
}
/** @param {{purchaseOrders?: import('../useSalesOrderDocuments').SalesPurchaseOrder[];purchaseOrderId?: string | null} | null | undefined} order @param {string | null | undefined} expectedId */
export function currentSalesPurchaseOrder(order, expectedId) {
  const po = order?.purchaseOrders?.[0];
  return po?.id && po.id === expectedId && po.id === order.purchaseOrderId ? po : undefined;
}
export function canDecidePurchaseOrder(po, quotations) {
  return Boolean(po?.id && po.acceptedQuotationId && po.documentStatus === 'available' &&
    ['received', 'pending'].includes(po.status) &&
    quotations?.some(quote => quote.id === po.acceptedQuotationId && quote.status === 'accepted'));
}
export function canGenerateInvoiceForPurchaseOrder(order, po) {
  return Boolean(po?.id && po.status === 'validated' && ['NET15', 'NET30'].includes(po.paymentTermCode) &&
    order.quotations?.some(quote => quote.id === po.acceptedQuotationId && quote.status === 'accepted' &&
      (quote.isCurrent === true || quote.isCurrent === 1 || quote.isLatestRevision === true)));
}
export function readyForJobOrder(order) {
  if (!order || order.archivedAt || order.stageCode !== 'po' || !Array.isArray(order.jobOrders) || order.jobOrders.length || !Array.isArray(order.purchaseOrders) || order.purchaseOrders.length !== 1) return false;
  const po = order.purchaseOrders[0];
  if (!order.id || !po.id || po.id !== order.purchaseOrderId || po.status !== 'validated' || !po.receivedAt || !po.clearedAt || !po.acceptedQuotationId) return false;
  if (!order.quotations?.some(q => q.id === po.acceptedQuotationId && q.status === 'accepted' && (q.isCurrent === true || q.isCurrent === 1))) return false;
  if (!order.invoices?.length) return false;
  return order.invoices.every(invoice => {
    if (!invoice.id || invoice.orderId !== order.id || invoice.purchaseOrderId !== po.id ||
      !['issued', 'partially_paid', 'paid'].includes(invoice.status) || !invoice.issuedAt ||
      !decimal(invoice.amount) || !decimal(invoice.requiredDownpayment)) return false;
    const amount = decimal(invoice.amount);
    if (amount.integer <= 0n) return false;
    const required = decimal(invoice.requiredDownpayment).integer > 0n ? invoice.requiredDownpayment : invoice.amount;
    // The backend aggregate counts only approved DOWNPAYMENT transactions for
    // this invoice. General verified payments cannot substitute for it.
    if (decimal(invoice.requiredDownpayment).integer > 0n && !moneyAtLeast(invoice.verifiedDownpaymentAmount, required)) return false;
    // Only verified amounts assigned to this invoice satisfy its requirement.
    return verifiedInvoicePaid(order, invoice.id, required);
  });
}
export function pipelineColumn(row, detail) {
  if (row.archivedAt || !['inquiry', 'quotation', 'po'].includes(row.stageCode)) return 'other';
  if (row.stageCode === 'inquiry') return 'inquiry';
  return row.id === detail?.id && row.purchaseOrderId === detail?.purchaseOrderId && readyForJobOrder(detail) ? 'ready' : 'quotation';
}
