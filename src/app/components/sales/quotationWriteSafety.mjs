// Preserve an uncertainty lock across modal close/reopen in this page session.
// Do not store quotation contents, credentials or Real Mode data in localStorage.
const unresolvedOrders = new Set();
export const quotationWriteBlocked = orderId => unresolvedOrders.has(orderId);
export function quarantineQuotationWrite(orderId) { unresolvedOrders.add(orderId); }
// A history read alone cannot prove that an in-flight request has finished.
// Deliberately no automatic unlock or retry.
