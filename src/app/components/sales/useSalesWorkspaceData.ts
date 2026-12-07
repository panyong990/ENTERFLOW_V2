import { useSalesReadResource } from "./useSalesReadResource";
import { api } from "../../api/client";
import { validateSalesDashboard } from './dashboardResponse.mjs';

export interface SalesDashboardData {
  activePurchaseOrders: number;
  currentMonthVerifiedRevenue: string;
  weeklyOrders: { date: string; orders: number }[];
  productionStages: { status: string; total: number }[];
  generatedAt: string; timezone: 'Asia/Manila'; reportingMonth: string; weekStart: string; asOfDate: string;
  pendingInquiries: number; quotationsSent: number; purchaseOrdersReceived: number;
  verifiedRevenue: string; monthlyVerifiedRevenue: { month: string; amount: string }[];
}
export interface SalesNotification {
  id: string; category: string; title: string; message: string; type: string | null;
  orderId: string | null; stockRequestId?: string | null; invoiceId?: string | null; deliveryId?: string | null;
  createdAt: string; readAt: string | null; isRead: boolean;
}
export interface SalesNotificationResult { items: SalesNotification[]; total: number; page: number; pageSize: number }

export function useSalesWorkspaceData<T>(path: string, enabled = true) {
  return useSalesReadResource<T>(path, enabled, async signal => {
    const value = await api<T>(path, { signal });
    return path === '/api/sales/dashboard'
      ? validateSalesDashboard(value)
      : value;
  });
}
