import { api } from './client';

export interface SalesTopClientsResponse {
  period: { startDate: string; endExclusive: string; timeZone: 'Asia/Manila' };
  items: { clientId: string; client: string; totalOrders: number; revenue: string; lastOrder: string; status: string; rank: number }[];
  total: number;
}

export async function listSalesTopClients(signal?: AbortSignal): Promise<SalesTopClientsResponse> {
  const result = await api<SalesTopClientsResponse>('/api/sales/top-clients', { signal });
  const date = (value: unknown) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!result || !Array.isArray(result.items) || result.total !== result.items.length ||
      result.period?.timeZone !== 'Asia/Manila' || !date(result.period.startDate) || !date(result.period.endExclusive) ||
      !result.items.every((r, index) => r && /^[1-9]\d*$/.test(r.clientId) && typeof r.clientId === 'string' &&
        typeof r.client === 'string' && Number.isSafeInteger(r.totalOrders) && r.totalOrders > 0 &&
        typeof r.revenue === 'string' && /^\d+\.\d{2}$/.test(r.revenue) && date(r.lastOrder) &&
        typeof r.status === 'string' && r.status.length > 0 && r.rank === index + 1)) {
    throw new Error('Invalid Sales client ranking response.');
  }
  return result;
}

export function formatSalesRevenue(value: string): string {
  const [whole, fraction] = value.split('.');
  return `${BigInt(whole).toLocaleString('en-PH')}.${fraction}`;
}
