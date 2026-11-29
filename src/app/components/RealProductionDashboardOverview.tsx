import { startProductionAutoRefresh } from "./productionAutoRefresh.js";
import { useCallback, useEffect, useState } from "react";
import { getProductionDashboard } from "../api/productionJobOrders.js";

interface OverviewJob {
  id: string;
  reference: string;
  clientName: string;
  productSummary: string | null;
  productionDueDate: string | null;
  currentStageLabel: string | null;
  stageCoverage: string;
  allStagesCompleted: boolean;
}

interface ProductionDashboardData {
  activeJobs: string;
  inProgress: string;
  overdue: string;
  completedThisMonth: string;
  previewLimit: number;
  items: OverviewJob[];
}

export function useProductionDashboard(enabled: boolean) {
  const [data, setData] = useState<ProductionDashboardData | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);

  const refresh = useCallback(() => {
    setLoading(true);
    setError("");
    setVersion(value => value + 1);
  }, []);

  useEffect(() => {
    if (!enabled) {
      setData(null);
      setLoading(false);
      setError("");
      return;
    }

    const controller = new AbortController();
    let pending = false;

    async function load(background = false) {
      if (pending || controller.signal.aborted) return;

      pending = true;

      if (!background) {
        setLoading(true);
        setError("");
      }

      try {
        const result = await getProductionDashboard(controller.signal);

        if (controller.signal.aborted) return;

        const value = result as ProductionDashboardData;
        const counts = [
          value?.activeJobs,
          value?.inProgress,
          value?.overdue,
          value?.completedThisMonth
        ];

        if (!counts.every(count =>
          typeof count === "string" && /^\d+$/.test(count)
        ) || !Array.isArray(value?.items)) {
          throw new Error("Invalid Production Dashboard response.");
        }

        setData(value);
        setError("");
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError("Production Dashboard data is unavailable.");
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();

    const stop = startProductionAutoRefresh(
      () => void load(true)
    );

    return () => {
      stop();
      controller.abort();
    };
  }, [enabled, version]);

  return { data, loading, error, refresh };
}

export function RealProductionOverview({
  data, loading, error
}: {
  data: ProductionDashboardData | null;
  loading: boolean;
  error: string;
}) {
  if (loading) {
    return <p role="status" className="py-5 text-center font-dm text-sm text-slate-500">Loading Production records...</p>;
  }

  if (error || !data) {
    return <p role="alert" className="py-5 text-center font-dm text-sm text-red-800">Production records unavailable.</p>;
  }

  return (
    <div className="flex flex-col">
      {data.items.map(job => (
        <div key={job.id} className="grid grid-cols-1 md:grid-cols-[112px_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 border-b last:border-0 border-slate-100">
          <span className="font-mono-jb text-xs font-bold text-slate-800 break-all">
            {job.reference}
          </span>
          <span className="font-dm text-sm font-semibold text-slate-900">
            {job.clientName}
          </span>
          <span className="font-dm text-sm text-slate-600">
            {job.productSummary ?? "Not recorded"}
          </span>
          <span className="font-dm text-xs font-semibold rounded-full px-3 py-1 bg-slate-100 text-slate-700">
            {job.stageCoverage !== "valid"
              ? "Stage records unavailable"
              : job.allStagesCompleted
                ? "Awaiting Complete JO"
                : job.currentStageLabel ?? "Unavailable"}
          </span>
        </div>
      ))}

      {data.items.length === 0 && (
        <p className="font-dm py-5 text-center text-sm text-slate-500">
          {data.activeJobs === "0" ? "No active job orders." : "Active Job Order preview unavailable."}
        </p>
      )}

      {data.activeJobs !== String(data.items.length) && (
        <p className="mt-3 font-dm text-xs text-slate-500">
          Showing {data.items.length} of {data.activeJobs} active Job Orders.
        </p>
      )}
    </div>
  );
}