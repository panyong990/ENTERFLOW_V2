import { useSalesReadResource } from "./useSalesReadResource";
import { api } from "../../api/client";

export interface SalesDashboardData {
  activePurchaseOrders?: number;
  currentMonthVerifiedRevenue?: string;
  weeklyOrders?: { date: string; orders: number }[];
  productionStages?: { status: string; total: number }[];
  pendingInquiries: number; quotationsSent: number; purchaseOrdersReceived: number;
  verifiedRevenue: string; monthlyVerifiedRevenue: { month: string; amount: string }[];
}
export interface SalesNotification {
  id: string; category: string; title: string; message: string; type: string | null;
  orderId: string | null; createdAt: string; readAt: string | null; isRead: boolean;
}
export interface SalesNotificationResult { items: SalesNotification[]; total: number; page: number; pageSize: number }

export function useSalesWorkspaceData<T>(path: string, enabled = true) {
  return useSalesReadResource<T>(path,enabled,signal=>api<T>(path,{signal}));
}
