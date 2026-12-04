// Owner-only financial reporting calculations.
// No database writes or changes to accounting workflows.

const allowedStatuses = new Set([
  'issued',
  'partially_paid',
  'paid'
]);

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function cents(value) {
  requireValid(
    typeof value === 'string' &&
      /^\d+(\.\d{1,2})?$/.test(value),
    'Invalid monetary amount'
  );

  const [whole, fraction = ''] = value.split('.');

  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, '0'));
}

function money(value) {
  requireValid(value >= 0n, 'Negative financial amount');

  return String(value / 100n) + '.' +
    String(value % 100n).padStart(2, '0');
}

function timestamp(value) {
  requireValid(
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
      .test(value),
    'Expected UTC timestamp'
  );

  const result = Date.parse(value);

  requireValid(
    Number.isFinite(result),
    'Invalid timestamp'
  );

  return result;
}

function localDate(value) {
  return new Date(value + 8 * 3600000)
    .toISOString().slice(0, 10);
}

function identity(value) {
  return typeof value === 'string' &&
    /^[1-9]\d*$/.test(value);
}

function percentage(paid, billed) {
  if (billed === 0n) return null;

  const tenths =
    (paid * 1000n + billed / 2n) / billed;

  return Number(tenths) / 10;
}

export function resolvePaymentPeriod(
  month,
  now = new Date()
) {
  const nowMs = now.getTime();

  requireValid(
    Number.isFinite(nowMs),
    'Invalid reporting clock'
  );

  const today = localDate(nowMs);
  const currentMonth = today.slice(0, 7);

  requireValid(
    typeof month === 'string' &&
    /^20\d{2}-(0[1-9]|1[0-2])$/.test(month) &&
    month <= currentMonth,
    'Invalid reporting month'
  );

  const startDate = month + '-01';

  const next = new Date(
    startDate + 'T00:00:00Z'
  );

  next.setUTCMonth(next.getUTCMonth() + 1);

  const nextDate =
    next.toISOString().slice(0, 10);

  const start = Date.parse(
    startDate + 'T00:00:00+08:00'
  );

  const monthEnd = Date.parse(
    nextDate + 'T00:00:00+08:00'
  );

  const end = Math.min(monthEnd, nowMs + 1);

  return {
    month,
    start,
    end,
    nowMs,
    startDate,
    asOfDate: localDate(end - 1),
    monthToDate: month === currentMonth,
    timezone: 'Asia/Manila'
  };
}

function validDateOnly(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) return false;

  const parsed = new Date(value + 'T00:00:00Z');

  return Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0,10) === value;
}

function classifyReceivable(v, remaining, period) {
  let dueOn = null;
  let status = 'unverified';

  if (
    v.dueOn === null &&
    v.cycleStartedOn === null &&
    v.cycleStartedAt == null
  ) {
    status = 'awaiting_due_date';
  } else if (
    validDateOnly(v.dueOn) &&
    validDateOnly(v.cycleStartedOn) &&
    typeof v.cycleStartedAt === 'string'
  ) {
    let started = NaN;

    try {
      started = timestamp(v.cycleStartedAt);
    } catch {
      // Missing or invalid evidence stays unverified.
    }

    if (
      Number.isFinite(started) &&
      started >= v.issuedAtMs &&
      started <= period.nowMs &&
      new Date(started).toISOString().slice(0,10) ===
        v.cycleStartedOn &&
      v.dueOn >= v.cycleStartedOn
    ) {
      if (started >= period.end) {
        status = 'awaiting_due_date';
      } else {
        dueOn = v.dueOn;
        status = dueOn < period.asOfDate
          ? 'overdue'
          : 'not_yet_due';
      }
    }
  }

  return {
    dueOn,
    receivableStatus:
      remaining === 0n ? 'fully_paid' : status
  };
}

export function buildOwnerPaymentReport({
  month,
  now = new Date(),
  invoices,
  payments
}) {
  const period = resolvePaymentPeriod(month, now);

  requireValid(
    Array.isArray(invoices) &&
    Array.isArray(payments),
    'Missing financial records'
  );

  const invoiceMap = new Map();
  const paymentIds = new Set();

  // Validate the source records before calculating totals.

  for (const v of invoices) {
    requireValid(
      identity(v.id) &&
      identity(v.clientId) &&
      identity(v.poId),
      'Invalid invoice identity'
    );

    requireValid(
      !invoiceMap.has(v.id),
      'Duplicate invoice'
    );

    requireValid(
      allowedStatuses.has(v.status),
      'Unsupported historical invoice status'
    );

    requireValid(
      typeof v.clientName === 'string' &&
      v.clientName.trim().length > 0,
      'Missing client identity'
    );

    const issuedAt = timestamp(v.issuedAt);
    const total = cents(v.amount);

    requireValid(
      total > 0n,
      'Invalid invoice amount'
    );

    requireValid(
      issuedAt <= period.nowMs,
      'Future invoice timestamp'
    );

    invoiceMap.set(v.id, {
      ...v,
      issuedAtMs: issuedAt,
      total,
      paidBeforeStart: 0n,
      paidBeforeEnd: 0n,
      totalApproved: 0n
    });
  }

  let collections = 0n;
  const transactions = [];

  for (const p of payments) {
    requireValid(
      identity(p.id) && !paymentIds.has(p.id),
      'Invalid or duplicate payment'
    );

    paymentIds.add(p.id);

    requireValid(
      p.status === 'approved',
      'Unsupported historical payment status'
    );

    const invoice = invoiceMap.get(p.invoiceId);

    requireValid(invoice, 'Missing payment invoice');

    const approvedAt = timestamp(p.approvedAt);
    const amount = cents(p.amount);

    requireValid(amount > 0n, 'Invalid payment amount');

    requireValid(
      approvedAt >= invoice.issuedAtMs &&
      approvedAt <= period.nowMs,
      'Invalid payment chronology'
    );

    invoice.totalApproved += amount;

    if (approvedAt < period.start) {
      invoice.paidBeforeStart += amount;
    }

    if (approvedAt < period.end) {
      invoice.paidBeforeEnd += amount;
    }

    if (
      approvedAt >= period.start &&
      approvedAt < period.end
    ) {
      collections += amount;

      transactions.push({
        paymentId: p.id,
        invoiceId: invoice.id,
        purchaseOrderId: invoice.poId,
        clientId: invoice.clientId,
        clientName: invoice.clientName,
        paymentType: p.paymentType ?? null,
        approvedAt: p.approvedAt,
        approvedDatePHT: localDate(approvedAt),
        amount: money(amount)
      });
    }
  }

  let openingBalance = 0n;
  let newInvoices = 0n;
  let totalBilled = 0n;
  let totalPaid = 0n;
  let fullyPaid = 0;
  let partiallyPaid = 0;
  let unpaid = 0;
  let newInvoiceCount = 0;

  const aging = {
    not_yet_due: { amount: 0n, count: 0 },
    overdue: { amount: 0n, count: 0 },
    awaiting_due_date: { amount: 0n, count: 0 },
    unverified: { amount: 0n, count: 0 }
  };

  const accounts = new Map();
  const invoiceRecords = [];

  for (const v of invoiceMap.values()) {
    requireValid(
      v.totalApproved <= v.total,
      'Overpayment'
    );

    // Current status must reconcile to all approved payments.
    // Historical status is derived separately below.

    const expectedStatus =
      v.totalApproved === v.total ? 'paid' :
      v.totalApproved > 0n ? 'partially_paid' :
      'issued';

    requireValid(
      v.status === expectedStatus,
      'Invoice status mismatch'
    );

    if (v.issuedAtMs >= period.end) continue;

    if (v.issuedAtMs < period.start) {
      openingBalance +=
        v.total - v.paidBeforeStart;
    } else {
      newInvoices += v.total;
      newInvoiceCount++;
    }

    const remaining =
      v.total - v.paidBeforeEnd;

    totalBilled += v.total;
    totalPaid += v.paidBeforeEnd;

    const receivable = classifyReceivable(
      v, remaining, period
    );

    if (remaining > 0n) {
      aging[receivable.receivableStatus].amount += remaining;
      aging[receivable.receivableStatus].count++;
    }

    const paymentStatus =
      remaining === 0n ? 'fully_paid' :
      v.paidBeforeEnd > 0n ? 'partially_paid' :
      'unpaid';

    if (paymentStatus === 'fully_paid') {
      fullyPaid++;
    } else if (
      paymentStatus === 'partially_paid'
    ) {
      partiallyPaid++;
    } else {
      unpaid++;
    }

    const account = accounts.get(v.clientId) || {
      clientId: v.clientId,
      clientName: v.clientName,
      billed: 0n,
      paid: 0n,
      remaining: 0n,
      invoiceCount: 0
    };

    account.billed += v.total;
    account.paid += v.paidBeforeEnd;
    account.remaining += remaining;
    account.invoiceCount++;

    accounts.set(v.clientId, account);

    invoiceRecords.push({
      invoiceId: v.id,
      purchaseOrderId: v.poId,
      clientId: v.clientId,
      clientName: v.clientName,
      issuedAt: v.issuedAt,
      issuedDatePHT: localDate(v.issuedAtMs),
      billed: money(v.total),
      paid: money(v.paidBeforeEnd),
      remaining: money(remaining),
      paymentStatus,
      ...receivable
    });
  }

  const closingBalance = totalBilled - totalPaid;

  requireValid(
    openingBalance + newInvoices - collections ===
      closingBalance,
    'Monthly account reconciliation failed'
  );

  requireValid(
    Object.values(aging).reduce(
      (sum, group) => sum + group.amount, 0n
    ) === closingBalance,
    'Receivables reconciliation failed'
  );

  const accountList = [...accounts.values()];

  requireValid(
    accountList.reduce(
      (sum, a) => sum + a.remaining, 0n
    ) === closingBalance,
    'Client balance reconciliation failed'
  );

  accountList.sort((a, b) =>
    a.remaining > b.remaining ? -1 :
    a.remaining < b.remaining ? 1 :
    a.clientId.localeCompare(b.clientId)
  );

  transactions.sort((a, b) =>
    b.approvedAt.localeCompare(a.approvedAt)
  );

  invoiceRecords.sort((a, b) =>
    b.issuedAt.localeCompare(a.issuedAt)
  );

  return {
    period: {
      month: period.month,
      startDate: period.startDate,
      asOfDate: period.asOfDate,
      monthToDate: period.monthToDate,
      timezone: period.timezone,
      startAt: new Date(period.start).toISOString(),
      endExclusiveAt:
        new Date(period.end).toISOString()
    },

    generatedAt: now.toISOString(),

    calculationBasis: {
      invoice: 'issuance_timestamp',
      payment: 'approval_timestamp',
      historicalAdjustments: 'unsupported'
    },

    monthlySummary: {
      previousUnpaidBalance: money(openingBalance),
      newInvoices: money(newInvoices),
      paymentsApplied: money(collections),
      remainingInvoiceBalance: money(closingBalance),
      newInvoiceCount,
      paymentCount: transactions.length
    },

    overallPosition: {
      totalBilled: money(totalBilled),
      totalPaid: money(totalPaid),
      remainingBalance: money(closingBalance),
      paidPercentage: percentage(totalPaid, totalBilled),
      invoiceCount: invoiceRecords.length,
      clientCount: accountList.length
    },

    receivables: {
      notYetDue: money(aging.not_yet_due.amount),
      notYetDueCount: aging.not_yet_due.count,
      overdue: money(aging.overdue.amount),
      overdueCount: aging.overdue.count,
      awaitingDueDate: money(aging.awaiting_due_date.amount),
      awaitingDueDateCount: aging.awaiting_due_date.count,
      unverified: money(aging.unverified.amount),
      unverifiedCount: aging.unverified.count
    },

    invoiceStatus: {
      fullyPaid,
      partiallyPaid,
      unpaid
    },

    clientAccounts: accountList.map(a => ({
      ...a,
      billed: money(a.billed),
      paid: money(a.paid),
      remaining: money(a.remaining)
    })),

    invoiceRecords,
    paymentTransactions: transactions
  };
}