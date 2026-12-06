import { api } from './client';

export interface AccountingInvoiceActivity {
  id: string; reference: string; client: string; amount: string; verifiedAmount: string;
  outstandingAmount: string; dueOn: string | null; paymentCycleStartedAt: string | null;
  paymentTermCode: string; daysUntilDue: number | null; isOverdue: boolean; progressPercent: number;
}
export interface AccountingDashboardData {
  period: { today: string; monthStart: string; monthEndExclusive: string; timeZone: 'Asia/Manila' };
  totalInvoices: number; totalBilled: string; pendingCollection: string; paidAndClosed: string;
  pendingInvoiceCount: number; fulfillmentCompletedCount: number;
  totalReceivables: string; collectedThisMonth: string; overdueAmount: string;
  partialPaymentsCount: number; overdueCount: number; collectedPaymentCount: number;
  upcomingDueDates: AccountingInvoiceActivity[]; partialPayments: AccountingInvoiceActivity[];
}

export async function getAccountingDashboard(signal?: AbortSignal): Promise<AccountingDashboardData> {
  const result = await api<AccountingDashboardData>('/api/accounting/dashboard', { signal });
  const money = (v: unknown): v is string =>
    typeof v === 'string' && /^[0-9]+[.][0-9]{2}$/.test(v);

  const date = (v: unknown): v is string =>
    typeof v === 'string' &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) &&
    Number.isFinite(Date.parse(v + 'T00:00:00Z')) &&
    new Date(v + 'T00:00:00Z').toISOString().slice(0, 10) === v;

  const count = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

  const cents = (v: string) => BigInt(v.replace('.', ''));

  const reject = () => {
    throw new Error('Invalid Finance dashboard response.');
  };

  if (!result || result.period?.timeZone !== 'Asia/Manila' ||
      ![result.period.today, result.period.monthStart,
        result.period.monthEndExclusive].every(date) ||
      ![result.totalReceivables, result.collectedThisMonth,
        result.overdueAmount, result.totalBilled,
        result.pendingCollection, result.paidAndClosed].every(money) ||
      ![result.partialPaymentsCount, result.overdueCount,
        result.collectedPaymentCount, result.totalInvoices,
        result.pendingInvoiceCount, result.fulfillmentCompletedCount].every(count) ||
      !Array.isArray(result.upcomingDueDates) ||
      !Array.isArray(result.partialPayments)) {
    reject();
  }

  const { today, monthStart, monthEndExclusive } = result.period;

  const expectedEnd = new Date(monthStart + 'T00:00:00Z');
  expectedEnd.setUTCMonth(expectedEnd.getUTCMonth() + 1);

  if (monthStart !== today.slice(0, 7) + '-01' ||
      monthEndExclusive !== expectedEnd.toISOString().slice(0, 10)) {
    reject();
  }

  const row = (r: AccountingInvoiceActivity) => {
    if (!r || typeof r.id !== 'string' || !/^[1-9][0-9]*$/.test(r.id) ||
        typeof r.reference !== 'string' || !r.reference.trim() ||
        typeof r.client !== 'string' || !r.client.trim() ||
        typeof r.paymentTermCode !== 'string' || !r.paymentTermCode.trim() ||
        ![r.amount, r.verifiedAmount, r.outstandingAmount].every(money) ||
        !(r.dueOn === null || date(r.dueOn)) ||
        !(r.paymentCycleStartedAt === null || date(r.paymentCycleStartedAt)) ||
        !(r.daysUntilDue === null || Number.isSafeInteger(r.daysUntilDue)) ||
        typeof r.isOverdue !== 'boolean' ||
        !Number.isFinite(r.progressPercent)) {
      return false;
    }

    const total = cents(r.amount);
    const paid = cents(r.verifiedAmount);
    const remaining = cents(r.outstandingAmount);

    if (total <= 0n || remaining <= 0n ||
        paid + remaining !== total ||
        r.progressPercent !== Number(paid * 10000n / total) / 100) {
      return false;
    }

    if (r.daysUntilDue === null) return !r.isOverdue;

    if (!r.dueOn || !r.paymentCycleStartedAt ||
        !['NET15', 'NET30'].includes(r.paymentTermCode)) {
      return false;
    }

    const expectedDays = (
      Date.parse(r.dueOn + 'T00:00:00Z') -
      Date.parse(today + 'T00:00:00Z')
    ) / 86400000;

    return r.daysUntilDue === expectedDays &&
      r.isOverdue === (expectedDays < 0);
  };

  const upcoming = result.upcomingDueDates;
  const partial = result.partialPayments;

  if (!upcoming.every(row) || !partial.every(row) ||
      partial.length > result.partialPaymentsCount ||
      partial.length > 200 || upcoming.length > 200 ||
      (result.pendingInvoiceCount <= 200 &&
        result.partialPaymentsCount !== partial.length) ||
      new Set(upcoming.map(r => r.id)).size !== upcoming.length ||
      new Set(partial.map(r => r.id)).size !== partial.length ||
      upcoming.some(r => r.daysUntilDue === null ||
        r.daysUntilDue < 0 || r.daysUntilDue > 7) ||
      partial.some(r => cents(r.verifiedAmount) <= 0n)) {
    reject();
  }

  const upcomingById = new Map(upcoming.map(r => [r.id, r]));
  const partialById = new Map(partial.map(r => [r.id, r]));

  const fields: (keyof AccountingInvoiceActivity)[] = [
    'id', 'reference', 'client', 'amount', 'verifiedAmount',
    'outstandingAmount', 'dueOn', 'paymentCycleStartedAt',
    'paymentTermCode', 'daysUntilDue', 'isOverdue', 'progressPercent'
  ];

  for (const r of upcoming) {
    const other = partialById.get(r.id);

    if ((cents(r.verifiedAmount) > 0n && !other) ||
        (other && !fields.every(key => r[key] === other[key]))) {
      reject();
    }
  }

  for (const r of partial) {
    if (r.daysUntilDue !== null &&
        r.daysUntilDue >= 0 && r.daysUntilDue <= 7 &&
        !upcomingById.has(r.id)) {
      reject();
    }
  }

  const total = cents(result.totalReceivables);
  const overdue = cents(result.overdueAmount);
  const collected = cents(result.collectedThisMonth);

  const uniqueRows = new Map(
    [...upcoming, ...partial].map(r => [r.id, r])
  );

  const visibleBalance = [...uniqueRows.values()].reduce(
    (sum, r) => sum + cents(r.outstandingAmount), 0n
  );

  const overdueRows = partial.filter(r => r.isOverdue);
  const visibleOverdue = overdueRows.reduce(
    (sum, r) => sum + cents(r.outstandingAmount), 0n
  );

  const billed = cents(result.totalBilled);
  const closed = cents(result.paidAndClosed);

  if (result.pendingCollection !== result.totalReceivables ||
      total > billed || closed > billed - total ||
      result.pendingInvoiceCount > result.totalInvoices ||
      result.partialPaymentsCount > result.pendingInvoiceCount ||
      result.overdueCount > result.pendingInvoiceCount ||
      uniqueRows.size > Math.min(200, result.pendingInvoiceCount) ||
      overdue > total || visibleBalance > total ||
      visibleOverdue > overdue ||
      overdueRows.length > result.overdueCount ||
      (overdue === 0n) !== (result.overdueCount === 0) ||
      (collected === 0n) !== (result.collectedPaymentCount === 0)) {
    reject();
  }

  return result;
}

export function accountingMoney(value: string): string {
  const [whole, fraction] = value.split('.');
  return `₱${BigInt(whole).toLocaleString('en-PH')}.${fraction}`;
}
