import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../../api/client";
import { getSalesOrder, mapSalesOrder } from "../../api/salesOrders.js";
import type { SalesOrderDetail, SalesOrderRow } from "../useSalesOrders";

type PendingRead = { controller: AbortController; promise: Promise<void> };
type Details = { records: Record<string, SalesOrderDetail>; errors: Record<string, string>; loading: boolean };

export function usePipelineDetails(rows: SalesOrderRow[] | undefined, enabled: boolean) {
  const [state, setState] = useState<Details>({ records: {}, errors: {}, loading: false });
  const pending = useRef(new Map<string, PendingRead>());
  const readOrder = useCallback((id: string, invalidate = false) => {
    const prior = pending.current.get(id);
    if (prior && !invalidate) return prior.promise;
    prior?.controller.abort();

    const controller = new AbortController();
    const { signal } = controller;
    const promise = getSalesOrder(id, signal)
      .then(result => {
        const detail = mapSalesOrder(result) as SalesOrderDetail;
        if (detail.id !== id || !Array.isArray(detail.items)) throw new Error("Invalid order details");
        if (signal.aborted) return;
        setState(current => {
          if (signal.aborted) return current;
          const errors = { ...current.errors };
          delete errors[id];
          return { ...current, errors, records: { ...current.records, [id]: detail } };
        });
      })
      .catch(cause => {
        if (signal.aborted) return;
        const requestId = cause instanceof ApiError ? cause.requestId : undefined;
        const message = requestId ? `Order details could not be updated. Request ${requestId}.` : "Order details could not be updated.";
        setState(current => signal.aborted ? current : { ...current, errors: { ...current.errors, [id]: message } });
      })
      .finally(() => {
        if (pending.current.get(id)?.controller === controller) pending.current.delete(id);
      });
    pending.current.set(id, { controller, promise });
    return promise;
  }, []);

  useEffect(() => {
    if (!rows || !enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    setState(current => ({ ...current, loading: rows.length > 0 }));
    let next = 0;
    const worker = async () => {
      while (next < rows.length && !signal.aborted) await readOrder(rows[next++].id);
    };
    void Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker)).then(() => {
      if (!signal.aborted) setState(current => ({ ...current, loading: false }));
    });
    return () => controller.abort();
  }, [rows, enabled, readOrder]);

  useEffect(() => () => {
    for (const read of pending.current.values()) read.controller.abort();
    pending.current.clear();
  }, []);

  return { ...state, refreshOrder: (id: string) => readOrder(id, true) };
}
