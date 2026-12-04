import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Calculator,
  CheckCircle2,
  Clock3,
  Factory,
  Package,
  RefreshCw,
  Truck,
  Wallet,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";
import { api } from "../api/client";
import { OwnerMetricDrawer } from "./OwnerMetricDrawer";
import { OwnerFinancialTrend } from "./OwnerFinancialTrend";
import { OwnerDepartmentHighlights, type DepartmentView } from "./OwnerDepartmentHighlights";

type PeriodMetrics = {
  invoicedSales: string;
  verifiedCollections: string;
  completedJobs: number;
  deliveredShipments: number;
};

type LiveSnapshot = {
  outstandingReceivables: string;
  overdueReceivables: string;
  activeJobs: number;
  overdueJobs: number;
  unresolvedShortages: number;
  readyForDispatchJobs: number;
  inTransitShipments: number;
};

type Overview = {
  period: {
    month: string;
    start: string;
    endExclusive: string;
    today: string;
  };
  generatedAt: string;
  periodMetrics: PeriodMetrics;
  liveSnapshot: LiveSnapshot;
};

type MetricKey = keyof PeriodMetrics | keyof LiveSnapshot;

type Metric = {
  key: MetricKey;
  label: string;
  icon: LucideIcon;
  money?: boolean;
  description: string;
  color: string;
};

const navy = "#1A2B4A";
const red = "#C8102E";
const green = "#15803D";
const amber = "#B45309";

const periodCards: Metric[] = [
  {
    key: "invoicedSales",
    label: "Invoiced Sales",
    icon: TrendingUp,
    money: true,
    color: navy,
    description:
      "Total value of issued, partially paid and paid invoices dated within the selected reporting period. This is invoiced sales, not profit.",
  },
  {
    key: "verifiedCollections",
    label: "Verified Collections",
    icon: Wallet,
    money: true,
    color: green,
    description:
      "Approved payment transactions dated within the selected period. Payments may relate to invoices issued in earlier months.",
  },
  {
    key: "completedJobs",
    label: "Completed Job Orders",
    icon: CheckCircle2,
    color: green,
    description:
      "Non-archived, non-cancelled job orders with production completion timestamps within the selected reporting period.",
  },
  {
    key: "deliveredShipments",
    label: "Completed Shipments",
    icon: Truck,
    color: navy,
    description:
      "Shipments recorded as delivered or picked up with a delivery date inside the selected reporting period.",
  },
];

const snapshotCards: Metric[] = [
  {
    key: "outstandingReceivables",
    label: "Outstanding Receivables",
    icon: Calculator,
    money: true,
    color: navy,
    description:
      "Current outstanding invoice balances after subtracting approved payment transactions.",
  },
  {
    key: "activeJobs",
    label: "Active Job Orders",
    icon: Factory,
    color: navy,
    description:
      "Current non-archived, unfinished job orders with prepared or in-production status.",
  },
  {
    key: "readyForDispatchJobs",
    label: "Ready for Dispatch",
    icon: Package,
    color: navy,
    description:
      "Completed production jobs marked ready for dispatch with a pending shipment.",
  },
  {
    key: "inTransitShipments",
    label: "In Transit",
    icon: Truck,
    color: navy,
    description:
      "Current shipments recorded as in transit.",
  },
];

const exceptions: Metric[] = [
  {
    key: "overdueJobs",
    label: "Overdue Job Orders",
    icon: Clock3,
    color: red,
    description:
      "Active job orders whose production deadline is earlier than the current business date.",
  },
  {
    key: "unresolvedShortages",
    label: "Material Shortages",
    icon: AlertTriangle,
    color: amber,
    description:
      "Unresolved material shortage reports associated with active job orders. This counts reports, not unique materials.",
  },
  {
    key: "overdueReceivables",
    label: "Overdue Receivables",
    icon: Calculator,
    money: true,
    color: red,
    description:
      "Current outstanding invoice balances with a recorded due date earlier than today's business date.",
  },
];

function moneyText(value: string | number) {
  const [whole, fraction = ""] = String(value).split(".");
  return "₱" +
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
    "." + fraction.padEnd(2, "0");
}

function displayValue(metric: Metric, data: Overview | null) {
  if (!data) return "—";

  const values = {
    ...data.periodMetrics,
    ...data.liveSnapshot,
  };

  const value = values[metric.key];

  return metric.money
    ? moneyText(value)
    : Number(value).toLocaleString("en-PH");
}

function MetricButton({
  metric,
  data,
  selected,
  onSelect,
}: {
  metric: Metric;
  data: Overview | null;
  selected: boolean;
  onSelect: () => void;
}) {
  const Icon = metric.icon;

  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className={`min-w-0 rounded-xl border bg-white p-3.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
        selected
          ? "border-slate-700 ring-1 ring-slate-700"
          : "border-slate-200 hover:border-slate-400"
      }`}
    >
      <span className="flex items-start justify-between gap-3">
        <span className="font-dm text-[11px] font-bold uppercase tracking-wide text-slate-500">
          {metric.label}
        </span>
        <span
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
          style={{
            color: metric.color,
            backgroundColor: `${metric.color}12`,
          }}
        >
          <Icon size={16} aria-hidden="true" />
        </span>
      </span>

      <span className="mt-2 block break-words font-syne text-[clamp(18px,1.5vw,25px)] font-bold text-slate-900">
        {displayValue(metric, data)}
      </span>

      <span className="mt-1.5 flex items-center justify-between font-dm text-xs text-slate-500">
        Metric details
        <ArrowRight size={13} aria-hidden="true" />
      </span>
    </button>
  );
}

export function RealOwnerOverview({
  month,
  onNavigate,
}: {
  month: string;
  onNavigate: (view: DepartmentView) => void;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<MetricKey>("invoicedSales");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerMonth, setDrawerMonth] = useState(month);

  const openMetric = (metric: Metric, targetMonth = month) => {
    setSelected(metric.key);
    setDrawerMonth(targetMonth);
    setDrawerOpen(true);
  };

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;

    const load = async () => {
      if (controller.signal.aborted || inFlight) return;

      inFlight = true;
      setBusy(true);

      try {
        const result = await api<Overview>(
          `/api/owner/analytics/overview?month=${encodeURIComponent(month)}`,
          { signal: controller.signal },
        );

        if (controller.signal.aborted) return;

        if (result.period.month !== month) {
          throw new Error("Reporting period mismatch");
        }

        setData(result);
        setError("");
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError(
            "Analytics could not be loaded. Refresh to retry.",
          );
        }
      } finally {
        inFlight = false;

        if (!controller.signal.aborted) {
          setBusy(false);
        }
      }
    };

    void load();

    const refreshVisible = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };

    const timer = window.setInterval(refreshVisible, 30000);

    window.addEventListener("focus", refreshVisible);

    document.addEventListener(
      "visibilitychange",
      refreshVisible,
    );

    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener(
        "visibilitychange",
        refreshVisible,
      );
    };
  }, [month, revision]);

  const metrics = [
    ...periodCards,
    ...snapshotCards,
    ...exceptions,
  ];

  const selectedMetric =
    metrics.find(metric => metric.key === selected) ??
    periodCards[0];



  return (
    <div
      className="mx-auto flex min-w-0 flex-col gap-4"
      style={{ width: "min(100%, max(1200px, 90%))" }}
    >
      <section aria-labelledby="executive-performance">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2
              id="executive-performance"
              className="font-syne text-xl font-bold text-slate-900"
            >
              Company Performance
            </h2>
            <p className="mt-1 font-dm text-xs text-slate-500">
              Executive metrics for the selected reporting month.
            </p>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => setRevision(value => value + 1)}
            className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              className={busy ? "animate-spin" : ""}
              aria-hidden="true"
            />
            {busy ? "Updating..." : "Refresh"}
          </button>
        </div>

        {error && (
          <p
            role="alert"
            className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 font-dm text-sm text-red-700"
          >
            {error}
          </p>
        )}

        {busy && !data && !error && (
          <p role="status" className="mb-3 font-dm text-sm text-slate-500">
            Loading company analytics...
          </p>
        )}

        <p className="mb-3 font-dm text-xs text-slate-500">
          {data
            ? `Reporting period: ${data.period.start} to ${
                new Date(
                  new Date(`${data.period.endExclusive}T00:00:00Z`).getTime()
                  - 86400000
                ).toISOString().slice(0, 10)
              }`
            : `Reporting month: ${month}`}
        </p>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {periodCards.map(metric => (
            <MetricButton
              key={metric.key}
              metric={metric}
              data={data}
              selected={selected === metric.key}
              onSelect={() => openMetric(metric)}
            />
          ))}
        </div>
      </section>


      {/* Executive operational snapshot */}
      <section aria-labelledby="live-snapshot">
        <div className="mb-3">
          <h2
            id="live-snapshot"
            className="font-syne text-xl font-bold text-slate-900"
          >
            Live Business Snapshot
          </h2>
          <p className="mt-1 font-dm text-xs text-slate-500">
            Current business state, independent of the reporting month.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {snapshotCards.map(metric => (
            <MetricButton
              key={metric.key}
              metric={metric}
              data={data}
              selected={selected === metric.key}
              onSelect={() => openMetric(metric)}
            />
          ))}
        </div>
      </section>

      {/* Compact business exceptions */}
      <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
          <h3 className="font-syne text-base font-bold text-slate-900">
            Requires Attention
          </h3>
          <p className="mt-1 font-dm text-xs text-slate-500">
            Current operational and financial exceptions
          </p>

          <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
            {exceptions.map(metric => {
              const Icon = metric.icon;

              return (
                <button
                  key={metric.key}
                  type="button"
                  aria-pressed={selected === metric.key}
                  onClick={() => openMetric(metric)}
                  className={`flex w-full items-center gap-3 rounded-lg border border-slate-200 px-3 py-2.5 text-left focus:outline-none focus-visible:ring-2 ${
                    selected === metric.key
                      ? "bg-slate-100"
                      : "hover:bg-slate-50"
                  }`}
                >
                  <Icon
                    size={17}
                    className="shrink-0"
                    style={{ color: metric.color }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 font-dm text-sm text-slate-600">
                    {metric.label}
                  </span>
                  <strong className="font-syne text-sm text-slate-900">
                    {displayValue(metric, data)}
                  </strong>
                  <ArrowRight size={14} className="shrink-0 text-slate-400" />
                </button>
              );
            })}
          </div>
        </section>

      {/* Independent full-width financial trends */}
      <OwnerFinancialTrend
          month={month}
          onOpen={(metric, targetMonth) => {
            const definition = periodCards.find(
              item => item.key === metric,
            );

            if (definition) {
              openMetric(definition, targetMonth);
            }
          }}
        />

      {/* Responsive departmental highlights */}
      <OwnerDepartmentHighlights
          values={Object.fromEntries(
            metrics.map(metric => [
              metric.key,
              displayValue(metric, data),
            ]),
          )}
          revision={revision}
          onNavigate={onNavigate}
        />
      {drawerOpen && (
        <OwnerMetricDrawer
          key={`${drawerMonth}:${selected}`}
          metric={selected}
          month={drawerMonth}
          label={selectedMetric.label}
          description={selectedMetric.description}
          money={Boolean(selectedMetric.money)}
          onClose={() => setDrawerOpen(false)}
        />
      )}

      <p className="font-dm text-xs text-slate-500">
        {data
          ? `Last updated: ${new Date(data.generatedAt).toLocaleString("en-PH", {
              timeZone: "Asia/Manila",
            })} · Philippine time · Auto-refresh every 30 seconds while visible`
          : "Data source: authenticated Owner Analytics API"}
      </p>
    </div>
  );
}
