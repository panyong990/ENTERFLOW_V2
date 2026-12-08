// Decimal strings stay authoritative; unknown money never becomes zero.
const cents = value => {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(String(value ?? ''));
  return match ? BigInt(match[1]) * 100n + BigInt((match[2] ?? '').padEnd(2, '0')) : null;
};
const amount = value => `${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
export function paymentReviewReasonError(reason) {
  if (!reason.trim() || !reason.isWellFormed() || reason.trim().length > 2000) return 'Enter a rejection reason of 1 to 2000 characters.';
  if (new TextEncoder().encode(JSON.stringify({reason:reason.trim()})).length > 4096) return 'The rejection reason exceeds the supported request size. Shorten it before submitting.';
  return '';
}
export function verifiedLedger(invoice, proofs) {
  const source = invoice.verifiedTransactions ?? proofs.filter(p => p.verificationStatus === 'verified' && p.invoiceId === invoice.id && p.orderId === invoice.orderId);
  const unique = new Map();
  let conflict = false;
  for (const row of source) {
    if (row.invoiceId !== invoice.id) { conflict = true; continue; }
    if (unique.has(row.id) && JSON.stringify(unique.get(row.id)) !== JSON.stringify(row)) conflict = true;
    else unique.set(row.id, row);
  }
  const sorted = [...unique.values()].sort((a,b) => (a.paidOn ?? '').localeCompare(b.paidOn ?? '') || (BigInt(a.id.match(/^\d+$/)?.[0] ?? '0') < BigInt(b.id.match(/^\d+$/)?.[0] ?? '0') ? -1 : 1));
  let balance = cents(invoice.amount), total = 0n;
  const entries = sorted.map(payment => {
    const credit = cents(payment.verifiedAmount);
    if (credit === null || balance === null || credit > balance) { conflict = true; balance = null; }
    else { balance -= credit; total += credit; }
    return {payment,balance:balance === null ? null : amount(balance)};
  });
  const reconciled = !conflict && cents(invoice.verifiedAmount) === total && balance !== null && cents(invoice.outstandingAmount) === balance;
  return {entries,reconciled};
}
