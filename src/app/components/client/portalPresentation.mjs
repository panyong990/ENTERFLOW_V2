const tones = {
  slate: { bg: "#E2E8F0", fg: "#475569" },
  amber: { bg: "#FEF3C7", fg: "#92400E" },
  blue: { bg: "#DBEAFE", fg: "#1D4E8A" },
  green: { bg: "#DCFCE7", fg: "#166534" },
  emerald: { bg: "#D1FAE5", fg: "#047857" },
  red: { bg: "#FEE2E2", fg: "#991B1B" },
  muted: { bg: "#F1F5F9", fg: "#64748B" },
};

const toneByStatus = {
  unavailable: "muted",
  quotationAccepted: "green",
  quotationRejected: "red",
  cancellationRequested: "amber",
  cancelled: "muted",
  awaitingQuotation: "slate",
  quotationSent: "slate",
  revisionRequested: "amber",
  revisionPreparing: "amber",
  quotationExpired: "muted",
  jobOrder: "blue",
  inProduction: "blue",
  readyForDispatch: "green",
  outForDelivery: "blue",
  delivered: "green",
  balanceDue: "amber",
  awaitingPOVerification: "amber",
  poReceived: "green",
  poRejected: "red",
  invoiceSent: "amber",
  awaitingPaymentVerification: "amber",
  fullPaymentVerified: "emerald",
  downpaymentVerified: "green",
};

export function clientStatusTone(statusId) {
  return { ...(tones[toneByStatus[statusId]] ?? tones.slate) };
}

export function clientInvoiceActionState({ state, remainingBalance, currentPaymentType, payments = [], fulfilled = false, canSubmitPayment = false, officialReceiptStatus }) {
  const pending = payments.some(payment => payment.verificationStatus === "pending");
  const knownBalance = typeof remainingBalance === "number" && Number.isFinite(remainingBalance);
  const hasBalance = knownBalance && remainingBalance > 0;
  const financiallyComplete = state === "FULLY_PAID" && knownBalance && remainingBalance <= 0;
  const latestRejected = latestPayment(payments)?.verificationStatus === "rejected";
  const needsAccounting = pending || (financiallyComplete && officialReceiptStatus !== "issued");
  const paymentNeeded = needsAccounting || hasBalance || Boolean(currentPaymentType) || !knownBalance || !state;
  const showPaymentAction = paymentNeeded && !(fulfilled && financiallyComplete && !pending && officialReceiptStatus === "issued");
  return {
    showInvoiceAction: true,
    showPaymentAction,
    paymentActionLabel: needsAccounting || !canSubmitPayment
      ? "VIEW IN ACCOUNTING"
      : latestRejected && hasBalance ? "RESUBMIT PAYMENT" : "MAKE PAYMENT",
  };
}

export function latestPayment(payments) {
  const identifiedPayments = payments.filter(payment => /^\d+$/.test(payment.id ?? ""));
  if (identifiedPayments.length) {
    return identifiedPayments.reduce((latest, payment) => compareDecimalIds(payment.id, latest.id) > 0 ? payment : latest);
  }
  return payments.reduce((latest, payment) => {
    const timestamp = Date.parse(payment.submittedAt ?? "");
    const latestTimestamp = Date.parse(latest?.submittedAt ?? "");
    if (!Number.isFinite(timestamp)) return latest;
    if (!latest || !Number.isFinite(latestTimestamp) || timestamp > latestTimestamp) return payment;
    if (timestamp === latestTimestamp && compareDecimalIds(payment.id, latest.id) > 0) return payment;
    return latest;
  }, undefined);
}

function compareDecimalIds(left, right) {
  if (!/^\d+$/.test(left ?? "") || !/^\d+$/.test(right ?? "")) return 0;
  const a = BigInt(left), b = BigInt(right);
  return a === b ? 0 : a > b ? 1 : -1;
}
