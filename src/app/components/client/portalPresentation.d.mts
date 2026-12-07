interface PaymentLike { id?: string; submittedAt?: string | null; verificationStatus?: string | null }
export function clientStatusTone(statusId: string): { bg: string; fg: string };
export function latestPayment<T extends PaymentLike>(payments: T[]): T | undefined;
export function clientInvoiceActionState(input: {
  state?: string | null;
  remainingBalance?: number | null;
  currentPaymentType?: string | null;
  payments?: PaymentLike[];
  fulfilled?: boolean;
  canSubmitPayment?: boolean;
  officialReceiptStatus?: string;
}): { showInvoiceAction: boolean; showPaymentAction: boolean; paymentActionLabel: string };
