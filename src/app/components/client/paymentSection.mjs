/** Classify an unpaid invoice using authoritative verified payment totals. */
export function clientPaymentSection(state) {
  if (state?.state === 'FULLY_PAID' || state?.remainingInvoiceBalance === 0) return 'paid';

  const required = Number(state?.requiredDownpaymentAmount);
  const verified = Number(state?.verifiedDownpaymentAmount);
  // Keep incomplete payment data visible and actionable in the conservative
  // Downpayment section until the required initial amount is confirmed.
  if (!Number.isFinite(required) || !Number.isFinite(verified)) return 'downpayment';
  return required > 0 && verified < required ? 'downpayment' : 'cycle';
}
