import { getSalesOrder, mapSalesOrder } from "../../api/salesOrders.js";
import { getSalesDelivery, mapSalesDelivery } from "../../api/salesDelivery.js";
import { mapSalesQuotation, mapSalesPurchaseOrder } from "../../api/salesOrderDocuments.js";
import { mapSalesJobOrder } from "../../api/salesJobOrders.js";
import type { SalesOrderDetail } from "../useSalesOrders";
import type { SalesQuotation, SalesPurchaseOrder } from "../useSalesOrderDocuments";
import type { SalesJobOrder } from "../useSalesJobOrders";
import type { SalesDelivery } from "../useSalesDelivery";
import { useSalesReadResource } from "./useSalesReadResource";

export interface SalesHistorySnapshot {
  detail: SalesOrderDetail;
  quotations: SalesQuotation[];
  purchaseOrder: SalesPurchaseOrder | null;
  jobOrders: SalesJobOrder[];
  delivery: SalesDelivery;
}

// The detail endpoint already returns complete quotations, PO submissions and JO
// histories. Only delivery document metadata needs its separate read endpoint.
export function useSalesHistorySnapshot(enabled: boolean, orderId: string) {
  return useSalesReadResource<SalesHistorySnapshot>(
    `sales-history:${orderId}`,
    enabled,
    async signal => {
      const [raw, rawDelivery] = await Promise.all([
        getSalesOrder(orderId, signal),
        getSalesDelivery(orderId, signal),
      ]);
      const detail = mapSalesOrder(raw) as SalesOrderDetail;
      const delivery = mapSalesDelivery(rawDelivery) as SalesDelivery;
      if (detail.id !== orderId || delivery.orderId !== orderId ||
          !Array.isArray(detail.quotations) || !Array.isArray(detail.purchaseOrders) ||
          !Array.isArray(detail.jobOrders) || !rawDelivery || typeof rawDelivery !== "object" ||
          !["shipments", "waybills", "deliveryReceipts"].every(key =>
            Array.isArray((rawDelivery as Record<string, unknown>)[key]))) {
        throw new Error("Order history could not be confirmed.");
      }
      return {
        detail,
        quotations: detail.quotations.map(mapSalesQuotation),
        purchaseOrder: detail.purchaseOrders.length ? mapSalesPurchaseOrder(detail.purchaseOrders[0]) : null,
        jobOrders: detail.jobOrders.map(mapSalesJobOrder),
        delivery,
      };
    }
  );
}
