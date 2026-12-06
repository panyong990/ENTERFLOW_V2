import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/client";
import { listProductionJobOrders } from "../api/productionJobOrders.js";
import {
  PRODUCTION_AUTO_REFRESH_OPTIONS,
  startProductionAutoRefresh
} from "./productionAutoRefresh.js";
import { readProductionCalendarRecords } from "./productionCalendarModel.mjs";

export interface CalendarJob {
  id: string;
  reference: string;
  clientName: string | null;
  productSummary: string | null;
  firstItemName?: string | null;
  itemCount?: number;
  quantity: string | number | null;
  productionDueDate: string | null;
  completedAt: string | null;
  status: string;
  paused: boolean | null;
  manualHold?: boolean;
  manualHoldStageId?: string | null;
  manualHoldSince?: string | null;
  manualHoldReason?: string | null;
  manualHoldBy?: string | null;
  rush: boolean | number | string;
  currentStageLabel: string | null;
}

const emptyJobs: CalendarJob[] = [];

export function useProductionCalendarRecords(
  mode: "calendar" | "deadlines", { month = "", search = "", enabled = true, poll = true, list = listProductionJobOrders } = {}
) {
  const key = JSON.stringify([mode, month, search]);
  const [snapshot, setSnapshot] = useState<{ key: string; jobs: CalendarJob[] }>();
  const [failure, setFailure] = useState<{ key: string; message: string }>();
  const [attempt, setAttempt] = useState(0);
  const polling = useRef(poll);

  useEffect(() => {
    polling.current = poll;
  }, [poll]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const { signal } = controller;
    let pending = false;
    async function load() {
      if (pending || signal.aborted) return;
      pending = true;
      try {
        const jobs = await readProductionCalendarRecords(list, { mode, month, search }, signal);
        if (signal.aborted) return;
        setSnapshot({ key, jobs });
        setFailure(undefined);
      } catch (cause) {
        if (signal.aborted) return;
        const requestId = cause instanceof ApiError ? cause.requestId : undefined;
        const subject = mode === "calendar" ? "calendar records" : "production deadlines";
        setFailure({ key, message: `Could not load ${subject}.${requestId ? ` Request ${requestId}.` : ""}` });
      } finally {
        pending = false;
      }
    }
    void load();
    const stop = startProductionAutoRefresh(() => {
      if (polling.current) return load();
    }, window, document, PRODUCTION_AUTO_REFRESH_OPTIONS);
    return () => {
      stop();
      controller.abort();
    };
  }, [attempt, enabled, key, list, mode, month, search]);

  const current = enabled && snapshot?.key === key ? snapshot : undefined;
  const error = enabled && failure?.key === key ? failure.message : "";
  return {
    jobs: current?.jobs ?? emptyJobs, hasData: Boolean(current),
    loading: enabled && !current && !error, error,
    retry: () => {
      setFailure(undefined);
      setAttempt(value => value + 1);
    }
  };
}
