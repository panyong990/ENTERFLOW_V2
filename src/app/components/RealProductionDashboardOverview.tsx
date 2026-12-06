import {
  PRODUCTION_AUTO_REFRESH_OPTIONS,
  startProductionAutoRefresh
} from "./productionAutoRefresh.js";
import { useCallback, useEffect, useState } from "react";
import { CalendarDays, ChevronRight, CircleCheck, Factory, type LucideIcon } from "lucide-react";
import { getProductionDashboard } from "../api/productionJobOrders.js";
import { formatWorkflowTimestamp } from "../workflowTimestamps.mjs";
import { manilaToday, productionDateLabel, productionProductLabel, rushProductionJob } from "./productionCalendarModel.mjs";
import { ProductionStatusBadge, productionStatusStyles } from "./productionStatusPresentation";
import type { CalendarJob, useProductionCalendarRecords } from "./useProductionCalendarRecords";

interface OverviewJob {
  id: string;
  reference: string;
  clientName: string;
  productSummary: string | null;
  firstItemName?: string | null;
  itemCount?: number;
  rush?: boolean | number | string;
  productionDueDate: string | null;
  currentStageLabel: string | null;
  status: string;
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
  recentlyCompleted?: Pick<CalendarJob, "id" | "reference" | "clientName" | "productSummary" | "firstItemName" |
    "itemCount" | "quantity" | "status" | "completedAt">[];
}

function ProductionEmptyState({ icon: Icon, title, description }: { icon: LucideIcon; title: string; description: string }) {
  return <div className="flex items-start gap-3 rounded-lg border border-slate-100 bg-slate-50 p-4">
    <span className="grid size-8 shrink-0 place-items-center rounded-md bg-white text-[#1A2B4A]"><Icon size={16} aria-hidden="true" /></span>
    <div>
      <p className="text-sm font-semibold text-[#1A2B4A]">{title}</p>
      <p className="mt-0.5 text-xs text-slate-600">{description}</p>
    </div>
  </div>;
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
          setError("Production Dashboard data is unavailable.");
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();

    const stop = startProductionAutoRefresh(
      () => load(true),
      window,
      document,
      PRODUCTION_AUTO_REFRESH_OPTIONS
    );

    return () => {
      stop();
      controller.abort();
    };
  }, [enabled, version]);

  return { data, loading, error, refresh };
}

export function RealProductionOverview({
  data, loading, activeJobs
}: {
  data: ProductionDashboardData | null;
  loading: boolean;
  activeJobs: CalendarJob[];
}) {
  if (loading && !data) {
    return <p role="status" className="py-5 text-center font-dm text-sm text-slate-500">Loading Production records...</p>;
  }

  if (!data) {
    return <p role="alert" className="py-5 text-center font-dm text-sm text-red-800">Production records unavailable.</p>;
  }

  const today = manilaToday();
  const activeById = new Map(activeJobs.map(job => [job.id, job]));
  const columns = "gap-x-4 gap-y-2 @[320px]:grid-cols-2 @[660px]:grid-cols-[minmax(5rem,0.7fr)_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.5fr)]";
  return <div className="@container font-dm">
    {data.items.length > 0 && <div aria-hidden="true" className={`hidden rounded-md bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600 @[660px]:grid ${columns}`}>
      <span>Job Order</span><span>Product and client</span><span>Deadline</span><span>Production progress</span>
    </div>}
    <ul className="divide-y divide-slate-100">
      {data.items.map(job => {
        const active = activeById.get(job.id);
        const statusJob = { ...job, completedAt: null, paused: active?.paused ?? null };
        const stage = job.stageCoverage !== "valid" ? "Stage records unavailable" :
          job.allStagesCompleted ? "Awaiting Production Handoff" :
          job.status === "in_production" ? job.currentStageLabel : null;
        return <li key={job.id} className={`grid ${columns} items-start px-3 py-3 text-sm`}>
          <div className="flex flex-wrap items-center gap-2">
            <b className="break-all font-mono-jb text-xs text-[#1A2B4A]">{job.reference}</b>
            {rushProductionJob(job.rush == null && active ? active : job) && <span className="rounded bg-red-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#A50D26]">Rush</span>}
          </div>
          <div className="min-w-0">
            <p className="break-words font-semibold text-slate-900">{productionProductLabel(job)}</p>
            <p className="break-words text-xs text-slate-500">{job.clientName}</p>
          </div>
          <p className="text-xs text-slate-600"><span className="@[660px]:sr-only">Due </span>{productionDateLabel(job.productionDueDate)}</p>
          <div>
            <ProductionStatusBadge job={statusJob} today={today} />
            {stage && <p className="mt-1 text-xs text-slate-600">{stage}</p>}
          </div>
        </li>;
      })}
    </ul>
    {data.items.length === 0 && (data.activeJobs === "0"
      ? <ProductionEmptyState icon={Factory} title="No active Job Orders" description="New production jobs will appear here once available." />
      : <p role="status" className="py-4 text-sm text-slate-600">Active Job Order preview unavailable.</p>)}
    {data.items.length > 0 && data.activeJobs !== String(data.items.length) && <p className="mt-3 text-xs text-slate-500">
      Showing {data.items.length} of {data.activeJobs} active Job Orders. Preview limit {data.previewLimit}.
    </p>}
  </div>;
}

export function RecentlyCompletedJobOrders({ data, loading, error }: ReturnType<typeof useProductionDashboard>) {
  const jobs = data?.recentlyCompleted;
  const completed = productionStatusStyles.completed;
  return <section aria-labelledby="production-recently-completed" className="mb-6 rounded-xl border border-slate-200 bg-white font-dm shadow-sm">
    <div className="border-b border-slate-100 px-4 py-4 sm:px-5">
      <h3 id="production-recently-completed" className="flex items-center gap-2 font-syne text-base font-bold text-[#1A2B4A]">
        <CircleCheck size={17} aria-hidden="true" />
        Recently Completed Job Orders
      </h3>
      {jobs && jobs.length > 0 && <p className="mt-1 text-xs text-slate-600">Latest 5 by production completion time</p>}
    </div>
    <div className="px-4 py-4 sm:px-5">
      {jobs && error && <p role="status" className="mb-3 text-sm text-amber-900">Showing last available completions.</p>}
      {loading && !jobs ? <p role="status" className="text-sm text-slate-600">Loading recently completed Job Orders…</p> :
        !Array.isArray(jobs) ? <p role="status" className="text-sm text-slate-600">Recently completed Job Orders are unavailable.</p> :
        jobs.length === 0 ? <ProductionEmptyState icon={CircleCheck} title="No completed Job Orders" description="Jobs will appear here after production completion is recorded." /> :
        <ul aria-label="Recent production completions" className="divide-y divide-slate-100">
          {jobs.map(job => <li key={job.id} className="grid items-start gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_minmax(5rem,0.65fr)_minmax(0,1.45fr)]">
            <b className="break-all font-mono-jb text-xs text-[#1A2B4A]">{job.reference}</b>
            <div className="min-w-0 break-words">
              <p className="text-sm font-semibold text-slate-800">{productionProductLabel(job)}</p>
              <p className="text-xs text-slate-600">{job.clientName || "Client not recorded"}</p>
            </div>
            <p className="text-xs text-slate-600">Quantity <span className="font-semibold text-slate-800">{job.quantity ?? "Not recorded"}</span></p>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${completed.badge}`}>{completed.label}</span>
              <time className="text-xs text-slate-600" dateTime={job.completedAt ?? undefined}>{formatWorkflowTimestamp(job.completedAt)}</time>
            </div>
          </li>)}
        </ul>}
    </div>
  </section>;
}

export function UpcomingProductionDeadlines({ records, onViewCalendar }: {
  records: ReturnType<typeof useProductionCalendarRecords>;
  onViewCalendar: () => void;
}) {
  const today = manilaToday();
  const dated = records.jobs
    .filter(job => job.productionDueDate)
    .sort((a, b) => a.productionDueDate!.localeCompare(b.productionDueDate!) || a.reference.localeCompare(b.reference));
  const overdue = dated.filter(job => job.productionDueDate! < today);
  const upcoming = dated.filter(job => job.productionDueDate! >= today);
  const missing = records.jobs.length - dated.length;
  const limit = 5;
  return <section className="min-w-0 rounded-xl border border-slate-200 bg-white font-dm shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-4 sm:px-5">
      <h3 className="flex items-center gap-2 font-syne text-base font-bold text-[#1A2B4A]"><CalendarDays size={17} aria-hidden="true" />Upcoming Production Deadlines</h3>
      <button type="button" onClick={onViewCalendar} className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-1.5 text-xs font-semibold text-[#1A2B4A] hover:bg-slate-50">
        View Calendar <ChevronRight size={14} aria-hidden="true" />
      </button>
    </div>
    <div className="space-y-4 px-4 py-4 sm:px-5">
      {records.error && <div role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
        {records.error} {records.hasData && "Showing last available deadlines."}
        <button type="button" className="ml-2 font-semibold underline" onClick={records.retry}>Retry deadlines</button>
      </div>}
      {records.loading && <p role="status" className="text-sm text-slate-600">Loading production deadlines…</p>}
      {records.hasData && [{ label: "Overdue", jobs: overdue }, { label: "Upcoming", jobs: upcoming }]
        .filter(group => group.jobs.length > 0 || group.label === "Upcoming")
        .map(({ label, jobs }) => <div key={label}>
          <h4 className={`text-sm font-bold ${label === "Overdue" ? "text-[#A50D26]" : "text-[#1A2B4A]"}`}>{label} ({jobs.length})</h4>
          {jobs.length === 0 ? <div className="mt-2"><ProductionEmptyState icon={CalendarDays} title="No upcoming production deadlines" description="Active Job Order deadlines will appear here when scheduled." /></div> : <ul className="mt-1 divide-y divide-slate-100">
            {jobs.slice(0, limit).map(job => <li key={job.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <b className="break-all font-mono-jb text-xs text-[#1A2B4A]">{job.reference}</b>
                <p className="break-words text-sm font-semibold text-slate-800">{productionProductLabel(job)}</p>
                {job.clientName && <p className="break-words text-xs text-slate-500">{job.clientName}</p>}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <time dateTime={job.productionDueDate ?? undefined}>{productionDateLabel(job.productionDueDate)}</time>
                <ProductionStatusBadge job={job} today={today} />
              </div>
            </li>)}
          </ul>}
          {jobs.length > limit && <p className="mt-1 text-xs text-slate-500">Showing {limit} of {jobs.length} {label.toLowerCase()} jobs.</p>}
        </div>)}
      {missing > 0 && <p className="text-xs text-slate-600">{missing} active {missing === 1 ? "job has" : "jobs have"} no recorded production deadline.</p>}
    </div>
  </section>;
}
