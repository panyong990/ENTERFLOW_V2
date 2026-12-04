import { quotationDecimal, quotationMoney } from '../../../../shared/quotationPricing.mjs';

export const invoiceCents = value => quotationDecimal(String(value).replace(/(\.\d{2})0+$/, '$1'), 2);

export function formatInvoiceCents(value) {
  if (value === undefined) return 'Unavailable';
  return quotationMoney(`${value / 100n}.${String(value % 100n).padStart(2, '0')}`);
}

export function invoicePaymentSummary(invoice) {
  const total = invoiceCents(invoice.amount);
  const required = invoiceCents(invoice.requiredDownpayment);
  const verified = invoiceCents(invoice.verifiedAmount);
  const verifiedDeposit = invoiceCents(invoice.verifiedDownpaymentAmount);
  const outstanding = invoiceCents(invoice.outstandingAmount);
  const outstandingBalance = outstanding ?? (total !== undefined && verified !== undefined
    ? (total > verified ? total - verified : 0n) : undefined);
  const remainingDeposit = required !== undefined && verifiedDeposit !== undefined
    ? (required > verifiedDeposit ? required - verifiedDeposit : 0n) : undefined;
  const afterDeposit = remainingDeposit !== undefined && outstandingBalance !== undefined
    ? (outstandingBalance > remainingDeposit ? outstandingBalance - remainingDeposit : 0n) : undefined;
  return { total, required, verified, outstandingBalance, afterDeposit };
}
