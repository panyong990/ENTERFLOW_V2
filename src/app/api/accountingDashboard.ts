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
  const money = (v: unknown) => typeof v === 'string' && /^\d+\.\d{2}$/.test(v);
  const date = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const count = (v: number) => Number.isSafeInteger(v) && v >= 0;
  const row = (r: AccountingInvoiceActivity) => r && typeof r.id === 'string' && /^[1-9]\d*$/.test(r.id) &&
    typeof r.reference === 'string' && typeof r.client === 'string' && typeof r.paymentTermCode === 'string' &&
    [r.amount, r.verifiedAmount, r.outstandingAmount].every(money) &&
    (r.dueOn === null || date(r.dueOn)) && (r.paymentCycleStartedAt === null || date(r.paymentCycleStartedAt)) &&
    (r.daysUntilDue === null || Number.isSafeInteger(r.daysUntilDue)) && typeof r.isOverdue === 'boolean' &&
    Number.isFinite(r.progressPercent) && r.progressPercent >= 0 && r.progressPercent <= 100;
  if (!result || result.period?.timeZone !== 'Asia/Manila' ||
    ![result.period.today, result.period.monthStart, result.period.monthEndExclusive].every(date) ||
    ![result.totalBilled, result.pendingCollection, result.paidAndClosed, result.totalReceivables, result.collectedThisMonth, result.overdueAmount].every(money) ||
    ![result.totalInvoices, result.pendingInvoiceCount, result.fulfillmentCompletedCount, result.partialPaymentsCount, result.overdueCount, result.collectedPaymentCount].every(count) ||
    !Array.isArray(result.upcomingDueDates) || !result.upcomingDueDates.every(row) ||
    !Array.isArray(result.partialPayments) || !result.partialPayments.every(row) ||
    result.partialPayments.length > result.partialPaymentsCount || result.partialPayments.length > 200 || result.upcomingDueDates.length > 200 ||
    new Set(result.upcomingDueDates.map(r => r.id)).size !== result.upcomingDueDates.length ||
    new Set(result.partialPayments.map(r => r.id)).size !== result.partialPayments.length) {
    throw new Error('Invalid Finance dashboard response.');
  }
  return result;
}

export function accountingMoney(value: string): string {
  const [whole, fraction] = value.split('.');
  return `₱${BigInt(whole).toLocaleString('en-PH')}.${fraction}`;
}
