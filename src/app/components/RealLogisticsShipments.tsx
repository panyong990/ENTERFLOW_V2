import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { getLogisticsShipment, listLogisticsShipments, pageLogisticsShipments, type ShipmentFilters, type LogisticsShipment } from "../api/logisticsShipments";
import type { Inquiry } from "../store/orders";
import { useSession } from "../store/session";
import { createRevalidationController } from "../lib/revalidationController.mjs";
import { createRevalidationProtection } from "../lib/revalidationProtection.mjs";

// A read projection, not an Inquiry inserted into the Demo order store.
export type LogisticsRecord = (Inquiry & { shipment?: never }) | (
  Partial<Omit<Inquiry, "deliveryMethod">> & Pick<Inquiry, "id" | "clientName" | "products"> & {
    shipment: LogisticsShipment;
    deliveryMethod?: string;
  }
);

export function toLogisticsRecord(shipment: LogisticsShipment): LogisticsRecord {
  const receipt = shipment.deliveryReceiptReference
    ? shipment.deliveryReceipts?.find(row => row.reference === shipment.deliveryReceiptReference)
    : undefined;
  return {
    shipment,
    id: shipment.id,
    code: shipment.orderReference,
    joNumber: shipment.jobOrderReference,
    clientName: shipment.companyName,
    products: [], // Item and quantity data are absent from this API contract.
    deliveryMethod: shipment.deliveryMethodLabel ?? undefined,
    trackingRef: shipment.trackingReference ?? undefined,
    deliveryTrackingLink: shipment.trackingLink ?? undefined,
    dispatchedAt: shipment.dispatchedAt ?? undefined,
    deliveredDate: shipment.deliveredAt ?? undefined,
    waybillNumber: shipment.waybillReference ?? undefined,
    waybillPrintedAt: shipment.waybillPrintedAt ?? undefined,
    deliveryReceiptNumber: shipment.deliveryReceiptReference ?? undefined,
    deliveryReceiptGeneratedAt: shipment.deliveryReceiptGeneratedAt ?? undefined,
    deliveryReceiptSentToLogisticsAt: shipment.deliveryReceiptSentToLogisticsAt ?? undefined,
    deliveryReceiptSentAt: shipment.deliveryReceiptSentToClientAt ?? receipt?.sentToClientAt ?? undefined,
    fulfillmentCompletedAt: shipment.fulfillmentCompletedAt ?? undefined,
    paymentCycleStartedAt: shipment.paymentCycleStartedAt ?? undefined,
    invoiceDueDate: shipment.invoiceDueDate ?? undefined,
  };
}

export function shipmentDate(shipment: LogisticsShipment, history = false): string | undefined {
  return (history ? shipment.completedAt ?? shipment.deliveredAt : shipment.deliveryReceiptSentToLogisticsAt) ?? undefined;
}

export function shipmentStatus(shipment: Pick<LogisticsShipment, 'status'>): { label: string; tone: string } {
  switch (shipment.status) {
    case "delivered": return { label: "DELIVERED", tone: "bg-green-50 text-green-800 ring-green-200" };
    case "in_transit": return { label: "IN TRANSIT", tone: "bg-blue-50 text-blue-800 ring-blue-200" };
    case "picked_up": return { label: "PICKED UP", tone: "bg-blue-50 text-blue-800 ring-blue-200" };
    case "pending": return { label: "PENDING", tone: "bg-amber-50 text-amber-800 ring-amber-200" };
    case "cancelled": return { label: "CANCELLED", tone: "bg-slate-100 text-slate-700 ring-slate-200" };
    default: return { label: shipment.status || "Unavailable", tone: "bg-slate-100 text-slate-700 ring-slate-200" };
  }
}

export function matchesShipmentFilters(shipment: LogisticsShipment, query: string, dateFilter: string, history: boolean, now = new Date()): boolean {
  const term = query.trim().toLocaleLowerCase();
  if (term && ![
    shipment.orderReference, shipment.jobOrderReference, shipment.companyName, shipment.deliveryMethodLabel,
    shipment.trackingReference, shipment.waybillReference, shipment.deliveryReceiptReference,
  ].some(value => value?.toLocaleLowerCase().includes(term))) return false;
  if (dateFilter === "all") return true;
  const value = shipmentDate(shipment, history);
  if (!value) return false;
  const timestamp = new Date(value);
  const cutoff = new Date(now);
  cutoff.setHours(0, 0, 0, 0);
  const tomorrow = new Date(cutoff);
  tomorrow.setDate(tomorrow.getDate() + 1);
  cutoff.setDate(cutoff.getDate() - (dateFilter === "7days" ? 6 : dateFilter === "30days" ? 29 : 0));
  return !Number.isNaN(timestamp.getTime()) && timestamp >= cutoff && timestamp < tomorrow;
}

function message(cause: unknown): string {
  return cause instanceof ApiError ? cause.message : "Logistics shipments are unavailable.";
}

function bindAutomaticRefresh(controller: ReturnType<typeof createRevalidationController>) {
  const refresh = () => {
    if (document.visibilityState === "hidden") {
      controller.defer();
      return;
    }
    if (controller.pending) void controller.resume();
    else void controller.request();
  };
  const changed = () => {
    if (document.visibilityState === "hidden") {
      controller.defer();
      return;
    }
    void controller.request({ force: true });
  };
  const timer = window.setInterval(refresh, 60_000);
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("enterflow:logistics-changed", changed);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", refresh);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("enterflow:logistics-changed", changed);
  };
}

export function useRealLogisticsShipments(enabled: boolean, selectedId: string | null = null, filters?: ShipmentFilters) {
  const { userId, role } = useSession();
  const scope = enabled ? JSON.stringify([userId, role]) : "";
  const protectionRef = useRef(createRevalidationProtection());
  const protection = protectionRef.current;
  const filterKey = JSON.stringify(filters);
  const listKey = JSON.stringify([scope, filterKey]);
  const detailScope = JSON.stringify([scope, selectedId]);
  const [list, setList] = useState<{
    key: string;
    rows: LogisticsShipment[];
    total?: number;
    page?: number;
    loaded: boolean;
    loading: boolean;
    error: string;
  }>({ key: "", rows: [], loaded: false, loading: true, error: "" });
  const [detail, setDetail] = useState<{
    key: string;
    row: LogisticsShipment | null;
    loaded: boolean;
    loading: boolean;
    error: string;
  }>({ key: "", row: null, loaded: false, loading: true, error: "" });
  const listController = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const detailController = useRef<ReturnType<typeof createRevalidationController> | null>(null);
  const refresh = useCallback(() => listController.current?.request({ force: true }) ?? Promise.resolve(false), []);
  const retryDetail = useCallback(() => detailController.current?.request({ force: true }) ?? Promise.resolve(false), []);

  useEffect(() => {
    if (!enabled) {
      setList({ key: "", rows: [], loaded: false, loading: false, error: "" });
      return;
    }
    const controller = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: () => document.visibilityState !== "hidden",
      protection,
      refresh: async (signal, context) => {
        setList(current => ({
          key: listKey,
          rows: current.key === listKey ? current.rows : [],
          total: current.key === listKey ? current.total : undefined,
          page: current.key === listKey ? current.page : undefined,
          loaded: current.key === listKey && current.loaded,
          loading: true,
          error: "",
        }));
        const result = filters
          ? await pageLogisticsShipments(filters, signal)
          : await listLogisticsShipments({ limit: 100, signal }).then(rows => ({ items: rows, total: rows.length, page: 1 }));
        return context.commit(() => setList({
          key: listKey,
          rows: result.items,
          total: result.total,
          page: result.page,
          loaded: true,
          loading: false,
          error: "",
        }));
      },
      onError: cause => setList(current => ({
        key: listKey,
        rows: current.key === listKey ? current.rows : [],
        total: current.key === listKey ? current.total : undefined,
        page: current.key === listKey ? current.page : undefined,
        loaded: current.key === listKey && current.loaded,
        loading: false,
        error: message(cause),
      })),
    });
    listController.current = controller;
    const unbind = bindAutomaticRefresh(controller);
    void controller.request({ force: true });
    return () => {
      unbind();
      controller.dispose();
      if (listController.current === controller) listController.current = null;
    };
  }, [enabled, listKey, protection]);

  useEffect(() => {
    if (!enabled || selectedId === null) {
      setDetail({ key: "", row: null, loaded: false, loading: false, error: "" });
      return;
    }
    const controller = createRevalidationController({
      minIntervalMs: 15_000,
      isVisible: () => document.visibilityState !== "hidden",
      protection,
      refresh: async (signal, context) => {
        setDetail(current => ({
          key: detailScope,
          row: current.key === detailScope ? current.row : null,
          loaded: current.key === detailScope && current.loaded,
          loading: true,
          error: "",
        }));
        const row = await getLogisticsShipment(selectedId, signal);
        return context.commit(() => setDetail({ key: detailScope, row, loaded: true, loading: false, error: "" }));
      },
      onError: cause => setDetail(current => ({
        key: detailScope,
        row: current.key === detailScope ? current.row : null,
        loaded: current.key === detailScope && current.loaded,
        loading: false,
        error: message(cause),
      })),
    });
    detailController.current = controller;
    const unbind = bindAutomaticRefresh(controller);
    void controller.request({ force: true });
    return () => {
      unbind();
      controller.dispose();
      if (detailController.current === controller) detailController.current = null;
    };
  }, [enabled, selectedId, detailScope, protection]);

  return {
    total: enabled && list.key === listKey && list.loaded ? list.total ?? 0 : 0,
    page: enabled && list.key === listKey && list.loaded ? list.page ?? filters?.page ?? 1 : filters?.page ?? 1,
    rows: enabled && list.key === listKey && list.loaded ? list.rows : [],
    hasSnapshot: enabled && list.key === listKey && list.loaded,
    loading: enabled && (list.key !== listKey || list.loading && !list.loaded),
    refreshing: enabled && list.key === listKey && list.loading && list.loaded,
    error: enabled && list.key === listKey ? list.error : "",
    detail: enabled && selectedId !== null && detail.key === detailScope && detail.loaded ? detail.row : null,
    detailLoading: enabled && selectedId !== null && (detail.key !== detailScope || detail.loading && !detail.loaded),
    detailError: enabled && selectedId !== null && detail.key === detailScope ? detail.error : "",
    refresh,
    retryDetail,
    protection,
  };
}
