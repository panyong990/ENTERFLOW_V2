import { useCallback, useEffect, useRef, useState } from "react";
import { getProductionJobOrder, listProductionJobOrders, mapProductionJobOrder } from "../api/productionJobOrders.js";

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
  createdBy?: string | null;
  id: string; reference: string; orderId: string; clientId: string; clientName: string; inquiryReference: string;
  orderItemId: string; specificationId: string; filterTypeCode: string | null; filterName: string | null;
  quantity: number; productionDueDate: string | null; createdAt: string | null; status: string; currentStageCursor: number | null;
  currentStageLabel: string | null; paused: boolean | null; pauseReason: string | null; acceptedQuotationId: string | null;
  purchaseOrderId: string | null; purchaseOrderReference: string | null; poDocumentAvailable: boolean;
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
  productionEvents?: { id: string; stagePosition: number | null; stageLabel: string | null; action: string; reason: string | null; performedBy: string | null; occurredAt: string | null }[];
  trace?: { acceptedQuotationReference: string | null; purchaseOrderReference: string | null; poDocumentAvailable: boolean; createdBy?: string | null; createdAt?: string | null };
  [key: string]: unknown;
}

export function useProductionJobOrders(filters: { q: string; status: string }, selectedId: string | null, enabled = true) {
  const [items, setItems] = useState<ProductionJobOrder[]>([]);
  const [total, setTotal] = useState(0);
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
    setDetail(null);
    setDetailLoading(true);
    setDetailError("");
    setDetailVersion(value => value + 1);
  }, []);

  const refresh = useCallback(() => {
    setLoading(true);
    setVersion(value => value + 1);
    retryDetail();
  }, [retryDetail]);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    if (!enabled) { setItems([]); setTotal(0); setLoading(false); setError(""); return undefined; }
    const controller = new AbortController(); const token = ++sequence.current;
    setLoading(true); setError("");
    listProductionJobOrders({ ...filters, page: 1, pageSize: 100 }, controller.signal)
      .then(result => { if (token === sequence.current) { const data = result as { items?: ProductionJobOrder[]; total?: number }; setItems((data.items ?? []).map(mapProductionJobOrder)); setTotal(Number(data.total ?? 0)); } })
      .catch(cause => { if (token === sequence.current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Unable to load Production Job Orders."); })
      .finally(() => { if (token === sequence.current && !controller.signal.aborted) setLoading(false); });
    return () => { ++sequence.current; controller.abort(); };
  // filterKey intentionally tracks both query fields.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, filterKey, version]);

  useEffect(() => {
    if (!enabled) { setDetail(null); setDetailLoading(false); setDetailError(""); return undefined; }
    if (!selectedId) { setDetail(null); setDetailLoading(false); setDetailError(""); return undefined; }
    const controller = new AbortController();
    const token = ++detailSequence.current;
    const current = () =>
      token === detailSequence.current && !controller.signal.aborted;

    setDetail(null);
    setDetailLoading(true);
    setDetailError("");

    getProductionJobOrder(selectedId, controller.signal)
      .then(result => {
        if (!current()) return;
        const mapped = mapProductionJobOrder(result as ProductionJobOrder);

        if (mapped?.id !== selectedId) {
          throw new Error("Unexpected Job Order identity.");
        }

        setDetail(mapped);
      })
      .catch(cause => {
        if (current()) {
          setDetailError(cause instanceof Error
            ? cause.message : "Unable to load Job Order details.");
        }
      })
      .finally(() => {
        if (current()) setDetailLoading(false);
      });

    return () => {
      ++detailSequence.current;
      controller.abort();
    };
  }, [enabled, selectedId, detailVersion]);

  return { items, total, loading, error, detail, detailLoading, detailError, refresh, retryDetail };
}
