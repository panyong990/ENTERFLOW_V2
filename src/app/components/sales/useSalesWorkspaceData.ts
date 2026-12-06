import { useCallback, useEffect, useRef, useState } from "react";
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
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState("");
  const [version, setVersion] = useState(0), sequence = useRef(0);
  const refresh = useCallback(() => setVersion(v => v + 1), []);
  useEffect(() => {
    if (!enabled) { setData(null); setError(""); setLoading(false); return undefined; }
    const controller = new AbortController(), token = ++sequence.current;
    setData(null); setError(""); setLoading(true);
    api<T>(path, { signal: controller.signal }).then(value => {
      const validated = path === '/api/sales/dashboard' ? validateSalesDashboard(value) : value;
      if (token === sequence.current) setData(validated);
    }).catch(cause => {
      if (token === sequence.current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Sales records unavailable.");
    }).finally(() => {
      if (token === sequence.current && !controller.signal.aborted) setLoading(false);
    });
    return () => { ++sequence.current; controller.abort(); };
  }, [enabled, path, version]);
  return { data, loading, error, refresh };
}
