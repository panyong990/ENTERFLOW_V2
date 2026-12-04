import { api, queryString } from './client';

export interface LogisticsJobSummary {
  id: string; reference: string; client: string; itemSummary: string | null;
  currentStage: string | null; dueOn: string | null;
}
export interface LogisticsDashboardData {
  metrics: { activeDeliveries: string; inTransit: string; delivered: string; activeJobs: string };
  activeDeliveries: { id: string; jobReference: string; client: string; itemSummary: string | null; quantity: string | null; method: string; status: 'pending' | 'in_transit' }[];
  deliveryMethods: { id: string; label: string; count: string }[];
  activeJobs: LogisticsJobSummary[];
  previews: { deliveryLimit: number; jobsLimit: number }; asOf: string;
}
export interface LogisticsJobsPage { items: LogisticsJobSummary[]; total: string; page: number; pageSize: number }
const count = (v: unknown) => typeof v === 'string' && /^\d+$/.test(v);
const id = (v: unknown) => typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v) && BigInt(v) <= 18446744073709551615n;
const nullableText = (v: unknown) => v === null || typeof v === 'string';
const job = (r: LogisticsJobSummary) => r && id(r.id) && typeof r.reference === 'string' && typeof r.client === 'string' &&
  nullableText(r.itemSummary) && nullableText(r.currentStage) && (r.dueOn === null || typeof r.dueOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.dueOn));
const uniqueIds = (rows: { id: string }[]) => new Set(rows.map(r => r.id)).size === rows.length;
export async function getLogisticsDashboard(signal?: AbortSignal): Promise<LogisticsDashboardData> {
  const r = await api<LogisticsDashboardData>('/api/logistics/dashboard', { signal });
  if (!r || !r.metrics || !['activeDeliveries','inTransit','delivered','activeJobs'].every(key => count(r.metrics[key as keyof typeof r.metrics])) ||
    !Array.isArray(r.activeJobs) || !r.activeJobs.every(job) || !uniqueIds(r.activeJobs) ||
    !Array.isArray(r.activeDeliveries) || !r.activeDeliveries.every(s => s && id(s.id) && typeof s.jobReference === 'string' && typeof s.client === 'string' &&
      nullableText(s.itemSummary) && (s.quantity === null || typeof s.quantity === 'string' && /^\d+(?:\.\d+)?$/.test(s.quantity)) && typeof s.method === 'string' && ['pending','in_transit'].includes(s.status)) || !uniqueIds(r.activeDeliveries) ||
    !Array.isArray(r.deliveryMethods) || !r.deliveryMethods.every(m => m && id(m.id) && typeof m.label === 'string' && count(m.count)) || !uniqueIds(r.deliveryMethods) ||
    !Number.isSafeInteger(r.previews?.deliveryLimit) || r.previews.deliveryLimit < 1 || !Number.isSafeInteger(r.previews?.jobsLimit) || r.previews.jobsLimit < 1 ||
    r.activeDeliveries.length > r.previews.deliveryLimit || r.activeJobs.length > r.previews.jobsLimit ||
    BigInt(r.metrics.activeDeliveries) < BigInt(r.activeDeliveries.length) || BigInt(r.metrics.activeJobs) < BigInt(r.activeJobs.length) ||
    typeof r.asOf !== 'string' || Number.isNaN(Date.parse(r.asOf))) throw new Error('Invalid Logistics dashboard response.');
  return r;
}
export async function getLogisticsJobs(filters: { q: string; page: number; pageSize: number }, signal?: AbortSignal): Promise<LogisticsJobsPage> {
  const r = await api<LogisticsJobsPage>('/api/logistics/active-jobs?' + queryString(filters), { signal });
  if (!r || !Array.isArray(r.items) || !r.items.every(job) || !uniqueIds(r.items) || !count(r.total) ||
    r.page !== filters.page || r.pageSize !== filters.pageSize || r.items.length > r.pageSize || BigInt(r.total) < BigInt(r.items.length)) throw new Error('Invalid Logistics job summary response.');
  return r;
}
