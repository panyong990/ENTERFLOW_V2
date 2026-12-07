import {
  startProductionAutoRefresh
} from "./productionAutoRefresh.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { getProductionJobOrder, listProductionJobOrders, mapProductionJobOrder, validateProductionMonitoringPage } from "../api/productionJobOrders.js";

export interface ProductionJobOrderItem {
  id: string;
  lineNumber: number;
  itemName: string;
  quantity: string | number;
  itemCode?: string | null;
  enterFilPN?: string | null;
  sketchDocumentId?: string | null;
  [key: string]: unknown;
}

export interface ProductionJobOrder {
  items?: ProductionJobOrderItem[];
  jobDate?: string | null;
  deliveryMethodLabel?: string | null;
  createdBy?: string | null;
  id: string; reference: string; orderId: string; clientId: string; clientName: string; inquiryReference: string;
  orderItemId: string; specificationId: string; filterTypeCode: string | null; filterName: string | null;
  quantity: number; productionDueDate: string | null;
  preparedByName?: string | null;
  requestedDeliveryDate?: string | null;
  deliveryMethodId?: string | null;
  createdAt: string | null; status: string; currentStageCursor: number | null;
  currentStageLabel: string | null; paused: boolean | null; pauseReason: string | null; acceptedQuotationId: string | null;
  purchaseOrderId: string | null; purchaseOrderReference: string | null; poDocumentAvailable: boolean;
  manualHold?: boolean;
  manualHoldStageId?: string | null;
  manualHoldSince?: string | null;
  manualHoldReason?: string | null;
  manualHoldBy?: string | null;
  stageCoverage?: string;
  allStagesCompleted?: boolean;
  productSummary?: string | null;
  stages?: {
    id: string;
    position: number;
    label: string;
    status: "pending" | "in_progress" | "completed";
    active: number;
  }[];
  productionEvents?: { id: string; stagePosition: number | null; stageLabel: string | null; action: string; reason: string | null; performedBy: string | null; performedByName?: string | null; stageId?: string | null; recordedAction?: string; occurredAt: string | null }[];
  trace?: { acceptedQuotationReference: string | null; purchaseOrderReference: string | null; poDocumentAvailable: boolean; createdBy?: string | null; createdAt?: string | null };
  [key: string]: unknown;
}

type ProductionAutoRefreshOptions = {
  intervalMs?: number;
  minIntervalMs?: number;
  now?: () => number;
  retainSnapshot?: boolean;
  isProtected?: () => boolean;
};

export function useProductionJobOrders(
  filters: { q: string; status: string; page?: number; pageSize?: number; view?: 'monitoring' | 'floor'; createdFrom?: string; createdTo?: string; stage?: string; jobStatus?: string; dueDate?: string },
  selectedId: string | null,
  enabled = true,
  autoRefresh?: { current: boolean },
  refreshOptions?: ProductionAutoRefreshOptions,
  backgroundProtection?: { current: boolean }
) {
  const [items, setItems] = useState<ProductionJobOrder[]>([]);
  const [total, setTotal] = useState(0);
  const [page,setPage]=useState(filters.page??1);
  const [resultKey,setResultKey]=useState('');
  const [snapshotKey,setSnapshotKey]=useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [detail, setDetail] = useState<ProductionJobOrder | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailVersion, setDetailVersion] = useState(0);
  const [version, setVersion] = useState(0);
  const sequence = useRef(0);
  const detailSequence = useRef(0);

  const retryDetail = useCallback(() => {
    ++detailSequence.current;
    setDetailLoading(true);
    setDetailError("");
    setDetailVersion(value => value + 1);
  }, []);

  const refresh = useCallback(() => {
    ++sequence.current;
    setLoading(true);
    setVersion(value => value + 1);
    retryDetail();
  }, [retryDetail]);

  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      setTotal(0);
      setSnapshotKey('');
      setLoading(false);
      setError("");
      return;
    }

    const controller = new AbortController();
    const token = ++sequence.current;
    let pending = false;

    async function load(background = false) {
      if (pending || controller.signal.aborted ||
          (background && (autoRefresh?.current || backgroundProtection?.current))) return;

      pending = true;
      const current = () =>
        token === sequence.current &&
        !controller.signal.aborted &&
        !(background && (autoRefresh?.current || backgroundProtection?.current));

      if (!background) {
        setLoading(true);
        setError("");
      }

      try {
        const result = await listProductionJobOrders(
          { ...filters, page: filters.page??1, pageSize: filters.pageSize??100 },
          controller.signal
        );

        if (current()) {
          const data = result as {
            items?: ProductionJobOrder[];
            total?: number;
            page?:number;pageSize?:number;
          };

          if(filters.view==='monitoring'||filters.view==='floor')validateProductionMonitoringPage(data,filters.pageSize);

          setItems((data.items ?? []).map(mapProductionJobOrder));
          setTotal(Number(data.total ?? 0));
          setPage(data.page??filters.page??1);
          setResultKey(filterKey);
          setSnapshotKey(filterKey);
          setError("");
        }
      } catch (cause) {
        if (current()) {
          setResultKey(filterKey);
          setError(cause instanceof Error
            ? cause.message
            : "Unable to load Production Job Orders.");
        }
      } finally {
        pending = false;
        if (!background && current()) setLoading(false);
      }
    }

    void load();
    const refreshPolicy = refreshOptions || backgroundProtection
      ? {
          ...refreshOptions,
          isProtected: () => Boolean(autoRefresh?.current || backgroundProtection?.current)
        }
      : undefined;
    const stop = autoRefresh
      ? startProductionAutoRefresh(
        () => load(true),
        window,
        document,
        refreshPolicy
      )
      : undefined;

    return () => {
      ++sequence.current;
      controller.abort();
      stop?.();
    };
    // filterKey tracks both query fields; refreshOptions is stable per view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, filterKey, version, refreshOptions]);

  useEffect(() => {
    if (!enabled || !selectedId) {
      setDetail(null);
      setDetailLoading(false);
      setDetailError("");
      return;
    }

    const controller = new AbortController();
    const token = ++detailSequence.current;
    let pending = false;

    async function load(background = false) {
      if (pending || controller.signal.aborted ||
          (background && (autoRefresh?.current || backgroundProtection?.current))) return;

      pending = true;
      const current = () =>
        token === detailSequence.current &&
        !controller.signal.aborted &&
        !(background && (autoRefresh?.current || backgroundProtection?.current));

      if (!background) {
        if (!refreshOptions?.retainSnapshot) setDetail(null);
        setDetailLoading(true);
        setDetailError("");
      }

      try {
        const result = await getProductionJobOrder(
          selectedId!, controller.signal
        );

        if (!current()) return;

        const mapped = mapProductionJobOrder(
          result as ProductionJobOrder
        );

        if (mapped?.id !== selectedId) {
          throw new Error("Unexpected Job Order identity.");
        }

        setDetail(mapped);
        setDetailError("");
      } catch (cause) {
        if (current()) {
          setDetailError(cause instanceof Error
            ? cause.message
            : "Unable to load Job Order details.");
        }
      } finally {
        pending = false;
        if (!background && current()) setDetailLoading(false);
      }
    }

    void load();
    const refreshPolicy = refreshOptions || backgroundProtection
      ? {
          ...refreshOptions,
          isProtected: () => Boolean(autoRefresh?.current || backgroundProtection?.current)
        }
      : undefined;
    const stop = autoRefresh
      ? startProductionAutoRefresh(
        () => load(true),
        window,
        document,
        refreshPolicy
      )
      : undefined;

    return () => {
      ++detailSequence.current;
      controller.abort();
      stop?.();
    };
    // autoRefresh and refreshOptions are stable for the Production view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, selectedId, detailVersion, refreshOptions]);

  return {
    items:enabled && (filters.view!=='monitoring'||resultKey===filterKey)?items:[],
    hasSnapshot:enabled && snapshotKey===filterKey,
    total:enabled && (filters.view!=='monitoring'||resultKey===filterKey)?total:0,
    page:resultKey===filterKey?page:filters.page??1,
    loading:enabled && (loading || filters.view==='monitoring'&&resultKey!==filterKey),
    error:filters.view!=='monitoring'||resultKey===filterKey?error:'',
    detail, detailLoading, detailError,
    refresh, retryDetail
  };
}
