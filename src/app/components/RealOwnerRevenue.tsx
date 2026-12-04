import { useEffect, useState } from "react";
import {
  AlertCircle, ArrowRight, ChevronLeft,
  ChevronRight, Info, FileText
} from "lucide-react";
import {
  Area, AreaChart, CartesianGrid,
  ResponsiveContainer, Tooltip, XAxis, YAxis
} from "recharts";
import { api } from "../api/client";
import { OwnerRevenueComparison } from "./OwnerRevenueComparison";

type TrendMode = "monthly" | "cumulative";
type Range = "3" | "6" | "12";

type Bucket = {
  month: string;
  startAt: string;
  endExclusiveAt: string;
  monthToDate?: boolean;
  invoicedSales: string;
  approvedCollections: string;
  invoiceCount: number;
  paymentCount: number;
};

type Client = {
  clientId: string;
  clientName: string;
  invoicedSales: string;
  invoiceCount: number;
  contributionPercentage: number;
};

type Invoice = {
  invoiceId: string;
  clientId: string;
  clientName: string;
  issuedDatePHT: string;
  billed: string;
  paid: string;
  remaining: string;
  paymentStatus: "fully_paid" | "partially_paid" | "unpaid";
};

type Report = {
  period: {
    month: string;
    asOfDate: string;
    monthToDate: boolean;
  };
  generatedAt: string;
  months: number;
  summary: {
    invoicedSales: string;
    yearToDateInvoicedSales: string;
    invoiceCount: number;
    averageInvoiceValue: string | null;
    approvedCollections: string;
    clientCount: number;
  };
  series: Bucket[];
  comparison: {
    basis: string;
    current: Bucket;
    previous: Bucket;
    invoicedSalesGrowth: number | null;
    collectionsGrowth: number | null;
  } | null;
  clientContribution: Client[];
  records: {
    section: "invoices";
    clientId: string | null;
    search?: string;
    total: number;
    page: number;
    pageSize: number;
    items: Invoice[];
  };
};

const panelClass =
  "min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6";

const controlClass =
  "rounded-lg border border-slate-200 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-slate-500";

const cellClass =
    "whitespace-nowrap px-4 py-4 font-dm text-sm text-slate-700";

function money(value: string | null): string {
  if (value === null) return "\u2014";

  const [whole, fraction = ""] = value.split(".");

  return "\u20B1" +
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
    "." + fraction.padEnd(2, "0");
}

function monthLabel(month: string): string {
  return new Date(month + "-01T00:00:00Z")
    .toLocaleDateString("en-PH", {
      month: "short",
      year: "2-digit",
      timeZone: "UTC"
    });
}

function dateLabel(value: string): string {
  return new Date(value + "T00:00:00+08:00")
    .toLocaleDateString("en-PH", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Manila"
    });
}

function Card({
  label, value, detail
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <article
      className={panelClass + " flex min-h-[128px] flex-col justify-center"}
      title={detail}
    >
      <p className="font-dm text-xs font-semibold text-slate-600">
        {label}
      </p>

      <p className="mt-3 break-words font-syne text-[clamp(20px,1.5vw,28px)] font-bold tabular-nums text-slate-900">
        {value}
      </p>
    </article>
  );
}

function PaymentStatus({
  status
}: {
  status: Invoice["paymentStatus"];
}) {
  const styles = {
    fully_paid: "bg-emerald-50 text-emerald-700",
    partially_paid: "bg-amber-50 text-amber-700",
    unpaid: "bg-slate-100 text-slate-700"
  };

  const labels = {
    fully_paid: "Fully paid",
    partially_paid: "Partially paid",
    unpaid: "Unpaid"
  };

  return (
    <span className={"inline-flex rounded-md px-2 py-1 text-xs font-semibold " + styles[status]}>
      {labels[status]}
    </span>
  );
}

export function RealOwnerRevenue({
  month, onMonthChange
}: {
  month: string;
  onMonthChange: (month: string) => void;
}) {
  const [range, setRange] = useState<Range>("6");

  const [trendMode, setTrendMode] =
    useState<TrendMode>("monthly");

  const [client, setClient] = useState<Client | null>(null);

  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [revision, setRevision] = useState(0);

  const [result, setResult] = useState<{
    key: string;
    scopeKey: string;
    report: Report;
  } | null>(null);

  const [failure, setFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const clientId = client?.clientId ?? null;

  const scopeKey = JSON.stringify([
    month, range, clientId, search, page, pageSize
  ]);

  const requestKey = JSON.stringify([
    scopeKey, revision
  ]);

  useEffect(() => {
    const controller = new AbortController();

    const query = new URLSearchParams({
      month,
      months: range,
      page: String(page),
      pageSize: String(pageSize)
    });

    if (clientId) query.set("clientId", clientId);
    if (search) query.set("search", search);

    async function load() {
      try {
        const report = await api<Report>(
          "/api/owner/analytics/revenue?" + query.toString(),
          { signal: controller.signal }
        );

        if (controller.signal.aborted) return;

        if (
          report.period.month !== month ||
          report.months !== Number(range) ||
          report.records.section !== "invoices" ||
          report.records.clientId !== clientId ||
          report.records.page !== page ||
          report.records.pageSize !== pageSize ||
          (report.records.search ?? "") !== search ||
          !Array.isArray(report.series) ||
          !Array.isArray(report.clientContribution) ||
          !Array.isArray(report.records.items) ||
          report.series.at(-1)?.month !== month
        ) {
          throw new Error("Revenue report scope mismatch");
        }

        setResult({
          key: requestKey,
          scopeKey,
          report
        });

        setFailure(null);
      } catch {
        if (controller.signal.aborted) return;

        setFailure({
          key: requestKey,
          message:
            "Revenue records could not be loaded or verified. Retrying automatically."
        });
      }
    }

    void load();

    return () => controller.abort();
  }, [
    month, range, clientId, search, page, pageSize,
    requestKey, scopeKey
  ]);

  const error =
    failure?.key === requestKey ? failure.message : "";

  const report =
    result?.report.period.month === month
      ? result.report
      : null;

  const current =
    result?.scopeKey === scopeKey
      ? result.report
      : null;

  const chartReport =
    report?.months === Number(range)
      ? report
      : null;

  const busy = result?.key !== requestKey && !error;

  useEffect(() => {
    if (busy) return;

    const refresh = () => {
      if (document.visibilityState === "visible") {
        setRevision(value => value + 1);
      }
    };

    const timer = window.setInterval(refresh, 30000);

    document.addEventListener("visibilitychange", refresh);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [busy, requestKey]);

  let runningTotal = 0n;

  const chartData = chartReport?.series.map(bucket => {
    const [whole,fraction=""] =
      bucket.invoicedSales.split(".");

    const amount =
      BigInt(whole)*100n +
      BigInt(fraction.padEnd(2,"0"));

    runningTotal += amount;

    const cumulativeSales =
      String(runningTotal/100n) + "." +
      String(runningTotal%100n).padStart(2,"0");

    const displayedAmount =
      trendMode === "monthly"
        ? bucket.invoicedSales
        : cumulativeSales;

    return {
      ...bucket,
      label: monthLabel(bucket.month) +
        (bucket.monthToDate ? "*" : ""),
      cumulativeSales,
      displayedAmount,
      chartValue: Number(displayedAmount)
    };
  }) ?? [];

  function selectClient(row: Client) {
    setClient(row);
    setSearch("");
    setSearchDraft("");
    setPage(1);

    document.getElementById("owner-revenue-records")
      ?.scrollIntoView({ block: "start" });
  }

  function selectMonth(entry: unknown) {
    if (!entry || typeof entry !== "object") return;

    const value = entry as {
      month?: string;
      payload?: { month?: string };
    };

    const target = value.payload?.month ?? value.month;

    if (
      target &&
      chartReport?.series.some(row => row.month === target)
    ) {
      onMonthChange(target);
    }
  }

  const totalPages = current
    ? Math.max(1, Math.ceil(current.records.total / pageSize))
    : 1;

  return (
    <div className="mx-auto flex w-[96%] max-w-none min-w-0 flex-col gap-5">

      <div className="flex flex-wrap items-start justify-between gap-3">
        <h2 className="font-syne text-2xl font-bold tracking-tight text-slate-900 xl:text-3xl">
          Revenue Analytics
        </h2>

        {report && (
          <time
            dateTime={report.generatedAt}
            className="font-dm text-xs font-medium text-slate-500"
          >
            Updated {new Date(report.generatedAt).toLocaleTimeString(
              "en-PH", {
                hour: "numeric",
                minute: "2-digit",
                timeZone: "Asia/Manila"
              }
            )}
          </time>
        )}
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 font-dm text-sm text-red-700">
          <AlertCircle size={18} />
          <span>
            {error}
            {report && " Showing the last successfully loaded totals."}
          </span>
        </div>
      )}

      {!report && busy && (
        <div role="status" className={panelClass}>
          Loading verified financial records...
        </div>
      )}

      {report && (
        <>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label="Revenue Summary">

            <Card
              label="Monthly Invoiced Sales"
              value={money(report.summary.invoicedSales)}
              detail={monthLabel(month)}
            />

            <Card
              label="YTD Invoiced Sales"
              value={money(report.summary.yearToDateInvoicedSales)}
              detail={"January \u2013 " + monthLabel(month)}
            />

            <Card
              label="Invoices Issued This Month"
              value={String(report.summary.invoiceCount)}
              detail="Selected reporting month"
            />

            <Card
              label="Average Invoice Value"
              value={money(report.summary.averageInvoiceValue)}
              detail="Per invoice issued"
            />
          </section>

          <section className={panelClass} aria-label="Revenue Trend">
            <div className="flex flex-wrap items-start justify-between gap-3">

              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-syne text-lg font-bold text-slate-900">
                    Revenue Trend
                  </h3>

                  <details className="relative">
                    <summary
                      aria-label="Calculation basis"
                      className="cursor-pointer list-none text-slate-400 hover:text-slate-700 [&::-webkit-details-marker]:hidden"
                    >
                      <Info size={16} />
                    </summary>

                    <div className="absolute left-0 top-full z-20 mt-2 w-[min(24rem,80vw)] rounded-xl border border-slate-200 bg-white p-4 font-dm text-xs leading-relaxed text-slate-600 shadow-lg">
                      Invoiced sales use verified issuance timestamps.
                      Cumulative sales use the displayed chart range.
                      All reporting periods follow Philippine time.
                      Invoiced sales do not represent profit or recognized accounting revenue.
                    </div>
                  </details>
                </div>

                <p className="mt-1 font-dm text-xs text-slate-500">
                  As of {dateLabel(report.period.asOfDate)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Financial trend range"
                  value={range}
                  className={controlClass}
                  onChange={event =>
                    setRange(event.target.value as Range)
                  }
                >
                  <option value="3">Last 3 months</option>
                  <option value="6">Last 6 months</option>
                  <option value="12">Last 12 months</option>
                </select>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2">
              {([
                ["monthly","Monthly"],
                ["cumulative","Cumulative"]
              ] as const).map(([key,label])=>(
                <button
                  key={key}
                  type="button"
                  aria-pressed={trendMode===key}
                  onClick={()=>setTrendMode(key)}
                  className={
                    "rounded-lg px-3 py-2 font-dm text-xs font-semibold focus-visible:ring-2 " +
                    (trendMode===key
                      ? "bg-slate-800 text-white"
                      : "border border-slate-200 text-slate-600 hover:bg-slate-50")
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            {!chartReport ? (
              <p role="status" className="py-12 text-center font-dm text-sm text-slate-500">
                {error ? "Financial trend unavailable." : "Loading trend..."}
              </p>
            ) : (
              <>
                <div className="mt-4 h-[260px] w-full min-w-0 lg:h-[300px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart
                      data={chartData}
                      margin={{ top: 12, right: 18, bottom: 8, left: 4 }}
                    >
                      <defs>
                        <linearGradient id="revenueInvoiceFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#1A2B4A" stopOpacity={0.22} />
                          <stop offset="100%" stopColor="#1A2B4A" stopOpacity={0.025} />
                        </linearGradient>

                      </defs>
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
                        width={76}
                        domain={[0, "auto"]}
                        tick={{ fontSize: 12, fill: "#64748B" }}
                        tickLine={false}
                        axisLine={false}
                        tickFormatter={value =>
                          "\u20B1" + new Intl.NumberFormat("en-PH", {
                            notation: "compact",
                            maximumFractionDigits: 1
                          }).format(Number(value))
                        }
                      />

                      <Tooltip
                        cursor={{
                          stroke:"#94A3B8",
                          strokeDasharray:"4 4"
                        }}
                        content={({active,payload})=>{
                          const bucket=payload?.[0]?.payload as
                            typeof chartData[number] | undefined;

                          if (!active || !bucket) return null;

                          return (
                            <div className="rounded-lg border border-slate-200 bg-white p-3 font-dm text-xs shadow-lg">
                              <p className="font-semibold text-slate-900">
                                {monthLabel(bucket.month)}
                                {bucket.monthToDate
                                  ? " (Month to date)"
                                  : ""}
                              </p>

                              <p className="mt-2 text-slate-500">
                                {trendMode==="monthly"
                                  ? "Invoiced sales"
                                  : "Cumulative invoiced sales"}
                              </p>

                              <p className="mt-1 font-syne text-base font-bold text-slate-900">
                                {money(bucket.displayedAmount)}
                              </p>

                              {trendMode==="cumulative" && (
                                <p className="mt-2 text-slate-500">
                                  Monthly sales: {money(bucket.invoicedSales)}
                                </p>
                              )}

                              <p className="mt-2 text-slate-500">
                                {bucket.invoiceCount} invoices issued this month
                              </p>
                            </div>
                          );
                        }}
                      />

                      <Area
                        name="Invoiced Sales"
                        type="linear"
                        dataKey="chartValue"
                        stroke="#1A2B4A"
                        strokeWidth={2.5}
                        fill="url(#revenueInvoiceFill)"
                        dot={{
                          r:4,
                          fill:"#1A2B4A",
                          stroke:"#FFFFFF",
                          strokeWidth:1.5
                        }}
                        activeDot={{
                          r:6,
                          cursor:"pointer",
                          onClick:(
                            _event:unknown,
                            entry:unknown
                          )=>selectMonth(entry)
                        }}
                        isAnimationActive={false}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 font-dm text-xs text-slate-500">
                  <span className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-sm bg-[#1A2B4A]"
                      aria-hidden="true"
                    />

                    {trendMode==="monthly"
                      ? "Monthly invoiced sales"
                      : "Cumulative invoiced sales"}
                  </span>

                  {chartReport.period.monthToDate && (
                    <span>* Month to date</span>
                  )}
                </div>

                {trendMode==="cumulative" && (
                  <p className="mt-2 font-dm text-xs text-slate-500">
                    Running total within the displayed chart range.
                  </p>
                )}
              </>
            )}
          </section>

          <div className="grid min-w-0 grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]">

            <OwnerRevenueComparison month={month} />

            <section className={panelClass} aria-label="Client Contribution">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-syne text-lg font-bold text-slate-900">
                  Client Contribution
                </h3>

                <span className="font-dm text-xs text-slate-500">
                  {report.summary.clientCount} clients
                </span>
              </div>

              {report.clientContribution.length === 0 ? (
                <p className="py-10 text-center font-dm text-sm text-slate-500">
                  No invoices issued in this month.
                </p>
              ) : (
                <div className="mt-3 max-h-[360px] divide-y divide-slate-100 overflow-y-auto">
                  {report.clientContribution.map(row => (
                    <button
                      key={row.clientId}
                      type="button"
                      aria-pressed={clientId === row.clientId}
                      onClick={() => selectClient(row)}
                      className={"w-full rounded-lg px-3 py-4 text-left focus-visible:ring-2 focus-visible:ring-slate-500 " +
                        (clientId === row.clientId ? "bg-slate-100" : "hover:bg-slate-50")}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 break-words font-dm text-sm font-semibold text-slate-700">
                          {row.clientName}
                        </span>

                        <span className="flex min-w-0 flex-wrap items-center gap-2 break-words font-syne text-lg font-bold tabular-nums text-slate-900">
                          {money(row.invoicedSales)}
                          <ArrowRight size={14} className="text-slate-400" />
                        </span>
                      </div>

                      <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-slate-800"
                          style={{ width: row.contributionPercentage + "%" }}
                        />
                      </div>

                      <div className="mt-2 flex justify-between gap-2 font-dm text-xs text-slate-500">
                        <span>{row.invoiceCount} invoices</span>
                        <span>{row.contributionPercentage.toFixed(1)}%</span>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section id="owner-revenue-records" className={panelClass} aria-label="Invoice Records">

            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="font-syne text-lg font-bold text-slate-900">
                Invoice Records
              </h3>

              <div className="flex min-w-0 flex-wrap items-center gap-3">

                <form
                  className="flex min-w-0 flex-wrap items-center gap-2"
                  onSubmit={event => {
                    event.preventDefault();
                    setSearch(searchDraft.trim());
                    setPage(1);
                  }}
                >
                  <input
                    type="search"
                    aria-label="Search invoice records"
                    placeholder="Search client or invoice..."
                    value={searchDraft}
                    maxLength={100}
                    onChange={event => setSearchDraft(event.target.value)}
                    className="min-w-0 w-full rounded-lg border border-slate-200 px-3 py-2 font-dm text-sm outline-none focus:ring-2 focus:ring-slate-400 sm:w-72"
                  />

                  <button type="submit" className={controlClass}>
                    Search
                  </button>

                  {(search || searchDraft) && (
                    <button
                      type="button"
                      className={controlClass}
                      onClick={() => {
                        setSearch("");
                        setSearchDraft("");
                        setPage(1);
                      }}
                    >
                      Clear search
                    </button>
                  )}
                </form>

                <label className="flex items-center gap-2 font-dm text-xs text-slate-500">
                  Rows

                  <select
                    aria-label="Rows per page"
                    className={controlClass}
                    value={pageSize}
                    onChange={event => {
                      setPageSize(Number(event.target.value));
                      setPage(1);
                    }}
                  >
                    {[15, 25, 50].map(n => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {client && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3">
                <span className="font-dm text-xs text-slate-700">
                  Client: <strong>{client.clientName}</strong>
                </span>

                <button
                  type="button"
                  className={controlClass}
                  onClick={() => {
                    setClient(null);
                    setPage(1);
                  }}
                >
                  Clear client filter
                </button>
              </div>
            )}

            {search && (
              <p className="mt-3 font-dm text-xs text-slate-500">
                Results for: <strong>{search}</strong>
              </p>
            )}

            {!current ? (
              <p role="status" className="py-10 text-center font-dm text-sm text-slate-500">
                {error
                  ? "Invoice records unavailable."
                  : "Loading invoice records..."}
              </p>
            ) : current.records.items.length > 0 ? (
              <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {[
                        "Invoice", "Client", "Issued",
                        "Invoiced Value", "Collected",
                        "Outstanding", "Payment Status"
                      ].map(label => (
                        <th key={label} scope="col" className="whitespace-nowrap px-4 py-3 font-dm text-xs font-semibold text-slate-600">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {current.records.items.map(row => (
                      <tr key={row.invoiceId} className="hover:bg-slate-50">
                        <td className={cellClass + " font-semibold"}>
                          {"INV-" + row.invoiceId.padStart(3, "0")}
                        </td>

                        <td className={cellClass}>{row.clientName}</td>

                        <td className={cellClass}>
                          {dateLabel(row.issuedDatePHT)}
                        </td>

                        <td className={cellClass + " font-semibold"}>
                          {money(row.billed)}
                        </td>

                        <td className={cellClass + " text-emerald-700"}>
                          {money(row.paid)}
                        </td>

                        <td className={cellClass + " font-semibold text-amber-700"}>
                          {money(row.remaining)}
                        </td>

                        <td className={cellClass}>
                          <PaymentStatus status={row.paymentStatus} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-4 flex flex-col items-center gap-2 rounded-lg border border-dashed border-slate-200 py-8 text-center">
                <FileText size={24} className="text-slate-400" />

                <p className="font-dm text-sm text-slate-600">
                  {page > 1
                    ? "No records on this page."
                    : search || client
                      ? "No matching invoices."
                      : "No invoices issued in this reporting month."}
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="font-dm text-xs text-slate-500">
                {current
                  ? current.records.total + " records \u00B7 Page " + page + " of " + totalPages
                  : error ? "Records unavailable" : "Loading records"}
              </p>

              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label="Previous page"
                  className={controlClass}
                  disabled={busy || !!error || page <= 1}
                  onClick={() => setPage(p => p - 1)}
                >
                  <ChevronLeft size={15} />
                </button>

                <button
                  type="button"
                  aria-label="Next page"
                  className={controlClass}
                  disabled={busy || !!error || page >= totalPages}
                  onClick={() => setPage(p => p + 1)}
                >
                  <ChevronRight size={15} />
                </button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
