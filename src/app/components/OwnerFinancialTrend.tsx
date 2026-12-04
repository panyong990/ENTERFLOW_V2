import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  RefreshCw,
  TrendingUp,
  TrendingDown,
  Minus,
  ArrowRight,
} from "lucide-react";
import { api } from "../api/client";

type FinancialMetric =
  | "invoicedSales"
  | "verifiedCollections";

type Range = "3" | "6" | "12";
type DisplaySeries = "both" | FinancialMetric;

type Bucket = {
  month: string;
  start: string;
  endExclusive: string;
  partial?: boolean;
  invoicedSales: string;
  verifiedCollections: string;
};

type TrendData = {
  period: {
    month: string;
    start: string;
    endExclusive: string;
    today: string;
  };
  months: number;
  generatedAt: string;
  series: Bucket[];
  comparison: {
    current: Bucket;
    previous: Bucket;
    basis: "elapsed_days" | "full_month";
  };
};

const financialSeries: {
  key: FinancialMetric;
  label: string;
  color: string;
}[] = [
  {
    key: "invoicedSales",
    label: "Invoiced Sales",
    color: "#1A2B4A",
  },
  {
    key: "verifiedCollections",
    label: "Verified Collections",
    color: "#15803D",
  },
];

function validAmount(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d+(?:\.\d{1,2})?$/.test(value);
}

function cents(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");

  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, "0"));
}

function peso(value: bigint): string {
  const negative = value < 0n;
  const absolute = negative ? -value : value;

  const whole = (absolute / 100n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");

  const decimal = (absolute % 100n)
    .toString()
    .padStart(2, "0");

  return `${negative ? "-" : ""}₱${whole}.${decimal}`;
}

function money(value: string): string {
  return peso(cents(value));
}

function percentageChange(
  current: bigint,
  previous: bigint,
): string {
  if (previous === 0n) return "N/A";

  const difference = current - previous;
  const absolute = difference < 0n
    ? -difference
    : difference;

  const scaled = (
    absolute * 10000n + previous / 2n
  ) / previous;

  const whole = scaled / 100n;

  const decimal = (scaled % 100n)
    .toString()
    .padStart(2, "0");

  const sign = difference < 0n
    ? "-"
    : difference > 0n
      ? "+"
      : "";

  return `${sign}${whole}.${decimal}%`;
}

function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`)
    .toLocaleDateString("en-US", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC",
    });
}

function dateRange(bucket: Bucket): string {
  const end = new Date(
    Date.parse(`${bucket.endExclusive}T00:00:00Z`) -
    86400000,
  ).toISOString().slice(0, 10);

  return `${bucket.start} to ${end}`;
}

function validBucket(bucket: Bucket): boolean {
  return Boolean(
    bucket &&
    /^\d{4}-(0[1-9]|1[0-2])$/.test(bucket.month) &&
    /^\d{4}-\d{2}-\d{2}$/.test(bucket.start) &&
    /^\d{4}-\d{2}-\d{2}$/.test(bucket.endExclusive) &&
    validAmount(bucket.invoicedSales) &&
    validAmount(bucket.verifiedCollections),
  );
}

function clickedMonth(entry: unknown): string | null {
  if (!entry || typeof entry !== "object") return null;

  const record = entry as {
    month?: unknown;
    payload?: { month?: unknown };
  };

  const month = record.payload?.month ?? record.month;

  return typeof month === "string" ? month : null;
}

function ComparisonCard({
  metric,
  data,
}: {
  metric: typeof financialSeries[number];
  data: TrendData;
}) {
  const current = cents(
    data.comparison.current[metric.key],
  );

  const previous = cents(
    data.comparison.previous[metric.key],
  );

  const difference = current - previous;

  const Icon = difference > 0n
    ? TrendingUp
    : difference < 0n
      ? TrendingDown
      : Minus;

  const color = difference > 0n
    ? "text-emerald-700"
    : difference < 0n
      ? "text-red-700"
      : "text-slate-500";

  const changeText = previous === 0n
    ? current === 0n
      ? "No recorded change"
      : "No prior-period baseline"
    : percentageChange(current, previous);

  return (
    <div className="min-w-0 rounded-lg border border-slate-200 bg-slate-50/50 p-3">
      <p className="font-dm text-xs font-semibold text-slate-600">
        {metric.label} Change
      </p>

      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <p className="break-words font-syne text-lg font-bold text-slate-900">
          {difference > 0n ? "+" : ""}
          {peso(difference)}
        </p>

        <span className={`inline-flex items-center gap-1 font-dm text-xs font-semibold ${color}`}>
          <Icon size={14} aria-hidden="true" />
          {changeText}
        </span>
      </div>

      <p className="mt-2 font-dm text-xs text-slate-500">
        Previous: {peso(previous)}
      </p>

      {previous === 0n && current !== 0n && (
        <p className="mt-1 font-dm text-[11px] text-slate-500">
          Percentage change unavailable
        </p>
      )}
    </div>
  );
}

export function OwnerFinancialTrend({
  month,
  onOpen,
}: {
  month: string;
  onOpen: (
    metric: FinancialMetric,
    month: string,
  ) => void;
}) {
  const [range, setRange] = useState<Range>("6");
  const [chartWidth, setChartWidth] = useState(600);
  const [series, setSeries] =
    useState<DisplaySeries>("both");

  const [data, setData] = useState<TrendData | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;

    setError("");

    const load = async () => {
      if (inFlight || controller.signal.aborted) return;

      inFlight = true;
      setBusy(true);

      try {
        const params = new URLSearchParams({
          month,
          months: range,
        });

        const result = await api<TrendData>(
          `/api/owner/analytics/trends?${params}`,
          { signal: controller.signal },
        );

        if (controller.signal.aborted) return;

        if (
          result.period.month !== month ||
          result.months !== Number(range) ||
          !Array.isArray(result.series) ||
          result.series.length !== Number(range) ||
          !result.series.every(validBucket) ||
          result.series.at(-1)?.month !== month ||
          !validBucket(result.comparison.current) ||
          !validBucket(result.comparison.previous) ||
          !["elapsed_days", "full_month"].includes(
            result.comparison.basis,
          )
        ) {
          throw new Error("Unexpected trend response");
        }

        setData(result);
        setError("");
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError(
            "Financial trends could not be loaded. Please retry.",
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

    const timer = window.setInterval(
      refreshVisible,
      30000,
    );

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
  }, [month, range, revision]);

  const result =
    data?.period.month === month &&
    data.months === Number(range)
      ? data
      : null;

  const visibleSeries = financialSeries.filter(
    item => series === "both" || series === item.key,
  );

  const groupWidth =
    Math.max(0, chartWidth - 76) / Number(range);

  const barWidth = Math.max(
    4,
    Math.min(
      36,
      Math.floor(
        (
          groupWidth * 0.65 -
          (visibleSeries.length - 1) * 4
        ) / visibleSeries.length
      ),
    ),
  );

  // Preserve original decimal strings for displayed money.
  // Number conversions are used only for chart coordinates.
  const chartData = result?.series.map(bucket => ({
    ...bucket,
    label: monthLabel(bucket.month) +
      (bucket.partial ? "*" : ""),
    invoiceValue: Number(bucket.invoicedSales),
    collectionValue: Number(bucket.verifiedCollections),
  })) ?? [];

  function openBar(
    metric: FinancialMetric,
    entry: unknown,
  ) {
    const targetMonth = clickedMonth(entry);

    if (
      targetMonth &&
      result?.series.some(
        bucket => bucket.month === targetMonth,
      )
    ) {
      onOpen(metric, targetMonth);
    }
  }

  return (
    <section className="min-w-0 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-syne text-base font-bold text-slate-900">
            Financial Performance Trend
          </h3>

          <p className="mt-1 font-dm text-xs text-slate-500">
            Monthly invoiced sales and verified collections
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            aria-label="Financial trend range"
            value={range}
            onChange={event => {
              setRange(event.target.value as Range);
            }}
            className="rounded-md border border-slate-200 bg-white px-3 py-2 font-dm text-xs font-semibold"
          >
            <option value="3">Last 3 months</option>
            <option value="6">Last 6 months</option>
            <option value="12">Last 12 months</option>
          </select>

          <button
            type="button"
            aria-label="Refresh financial trends"
            disabled={busy}
            onClick={() => setRevision(value => value + 1)}
            className="rounded-md border border-slate-200 p-2 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw
              size={14}
              className={busy ? "animate-spin" : ""}
            />
          </button>
        </div>
      </div>

      {error ? (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-200 bg-red-50 p-4 font-dm text-sm text-red-700"
        >
          {error}

          <button
            type="button"
            onClick={() => setRevision(value => value + 1)}
            className="ml-3 font-semibold underline"
          >
            Retry
          </button>
        </div>
      ) : !result ? (
        <p
          role="status"
          className="py-12 text-center font-dm text-sm text-slate-500"
        >
          Loading financial trends...
        </p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {([
              { key: "both", label: "Both" },
              { key: "invoicedSales", label: "Invoiced" },
              { key: "verifiedCollections", label: "Collected" },
            ] as const).map(option => (
              <button
                type="button"
                key={option.key}
                aria-pressed={series === option.key}
                onClick={() => setSeries(option.key)}
                className={`rounded-md border px-3 py-1.5 font-dm text-xs font-semibold ${
                  series === option.key
                    ? "border-[#1A2B4A] bg-[#1A2B4A] text-white"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="mt-4 h-[260px] w-full min-w-0 lg:h-[320px]">
            <ResponsiveContainer
              width="100%"
              height="100%"
              onResize={width => {
                if (width > 0) setChartWidth(width);
              }}
            >
              <BarChart
                data={chartData}
                margin={{
                  top: 12,
                  right: 5,
                  bottom: 8,
                  left: 4,
                }}
                barCategoryGap="25%"
                barGap={4}
              >
                <CartesianGrid
                  stroke="#E2E8F0"
                  strokeDasharray="4 4"
                  vertical={false}
                />

                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                  interval={range === "12" ? 1 : 0}
                />

                <YAxis
                  width={70}
                  tick={{ fontSize: 12, fill: "#64748B" }}
                  tickLine={false}
                  axisLine={false}
                  domain={[0, "auto"]}
                  tickFormatter={value =>
                    "₱" + new Intl.NumberFormat("en-PH", {
                      notation: "compact",
                      maximumFractionDigits: 1,
                    }).format(Number(value))
                  }
                />

                <Tooltip
                  cursor={{ fill: "#F1F5F9" }}
                  content={({ active, payload }) => {
                    const bucket = payload?.[0]?.payload as
                      Bucket | undefined;

                    if (!active || !bucket) return null;

                    return (
                      <div className="rounded-lg border border-slate-200 bg-white p-3 font-dm text-xs shadow-lg">
                        <p className="mb-2 font-bold">
                          {monthLabel(bucket.month)}
                          {bucket.partial ? " · Month to date" : ""}
                        </p>

                        {visibleSeries.map(item => (
                          <p
                            key={item.key}
                            className="mt-1"
                            style={{ color: item.color }}
                          >
                            {item.label}: {money(bucket[item.key])}
                          </p>
                        ))}
                      </div>
                    );
                  }}
                />

                {visibleSeries.map(item => (
                  <Bar
                    key={item.key}
                    name={item.label}
                    dataKey={
                      item.key === "invoicedSales"
                        ? "invoiceValue"
                        : "collectionValue"
                    }
                    fill={item.color}
                    radius={[4, 4, 0, 0]}
                    barSize={barWidth}
                    cursor="pointer"
                    isAnimationActive={false}
                    onClick={(entry: unknown) =>
                      openBar(item.key, entry)
                    }
                  />
                ))}
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="flex flex-wrap justify-center gap-4">
            {visibleSeries.map(item => (
              <span
                key={item.key}
                className="flex items-center gap-2 font-dm text-xs text-slate-600"
              >
                <span
                  className="h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: item.color }}
                />
                {item.label}
              </span>
            ))}
          </div>

          {result.series.some(bucket => bucket.partial) && (
            <p className="mt-3 font-dm text-xs text-slate-500">
              * Month to date. The current month is incomplete.
            </p>
          )}

          {result.series.every(
            bucket =>
              cents(bucket.invoicedSales) === 0n &&
              cents(bucket.verifiedCollections) === 0n,
          ) && (
            <p className="mt-3 rounded-lg bg-slate-50 p-3 text-center font-dm text-xs text-slate-500">
              No recorded financial activity in this reporting window.
            </p>
          )}

          <p className="mt-4 font-dm text-xs text-slate-500">
            Click a bar to inspect its supporting records.
            Values are in PHP.
          </p>

          <section className="mt-4 border-t border-slate-200 pt-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-syne text-sm font-bold text-slate-900">
                Period Comparison
              </h4>

              <span className="font-dm text-xs text-slate-500">
                {result.comparison.basis === "elapsed_days"
                  ? "Month to date"
                  : "Full month"}
              </span>
            </div>

            <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1 font-dm text-xs text-slate-500">
              <span>
                Current: {dateRange(result.comparison.current)}
              </span>

              <span>
                Previous: {dateRange(result.comparison.previous)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {financialSeries.map(metric => (
                <ComparisonCard
                  key={metric.key}
                  metric={metric}
                  data={result}
                />
              ))}
            </div>
          </section>

          <details className="mt-4 rounded-lg border border-slate-200">
            <summary className="cursor-pointer p-3 font-dm text-xs font-semibold text-slate-700">
              View monthly values and supporting records
            </summary>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-dm text-xs">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th scope="col" className="p-3">Month</th>

                    {visibleSeries.map(item => (
                      <th
                        key={item.key}
                        scope="col"
                        className="p-3 text-right"
                      >
                        {item.label}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-slate-100">
                  {result.series.map(bucket => (
                    <tr key={bucket.month}>
                      <th scope="row" className="p-3 font-medium whitespace-nowrap">
                        {monthLabel(bucket.month)}
                        {bucket.partial ? "*" : ""}
                      </th>

                      {visibleSeries.map(item => (
                        <td key={item.key} className="p-3 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onOpen(item.key, bucket.month)
                            }
                            className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-[#1A2B4A] hover:underline focus-visible:ring-2"
                          >
                            {money(bucket[item.key])}
                            <ArrowRight size={12} />
                          </button>
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>

          <p className="mt-3 font-dm text-[11px] text-slate-500">
            Updated: {new Date(result.generatedAt)
              .toLocaleString("en-PH", {
                timeZone: "Asia/Manila",
              })} (PHT)
          </p>
        </>
      )}
    </section>
  );
}
