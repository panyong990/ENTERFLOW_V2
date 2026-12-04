import { useEffect, useState } from "react";
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Info,
  Wallet,
  AlertCircle,
} from "lucide-react";
import { api } from "../api/client";

type Section = "clients" | "invoices" | "payments";

type ReceivableFilter =
  | "not_yet_due"
  | "overdue"
  | "awaiting_due_date"
  | "unverified";

type ReceivableStatus =
  ReceivableFilter | "fully_paid";

const receivableLabels: Record<ReceivableStatus,string> = {
  not_yet_due: "Not Yet Due",
  overdue: "Overdue",
  awaiting_due_date: "Awaiting Due Date",
  unverified: "Unverified",
  fully_paid: "Settled"
};

type Receivables = {
  notYetDue: string;
  notYetDueCount: number;
  overdue: string;
  overdueCount: number;
  awaitingDueDate: string;
  awaitingDueDateCount: number;
  unverified: string;
  unverifiedCount: number;
};

type ClientRecord = {
  clientId: string;
  clientName: string;
  billed: string;
  paid: string;
  remaining: string;
  invoiceCount: number;
};

type InvoiceRecord = {
  invoiceId: string;
  purchaseOrderId: string;
  clientId: string;
  clientName: string;
  issuedDatePHT: string;
  billed: string;
  paid: string;
  remaining: string;
  paymentStatus: "fully_paid" | "partially_paid" | "unpaid";
  dueOn: string | null;
  receivableStatus: ReceivableStatus;
};

type PaymentRecord = {
  paymentId: string;
  invoiceId: string;
  purchaseOrderId: string;
  clientId: string;
  clientName: string;
  approvedDatePHT: string;
  paymentType: string | null;
  amount: string;
};

type Report = {
  period: {
    month: string;
    startDate: string;
    asOfDate: string;
    monthToDate: boolean;
    timezone: string;
  };
  generatedAt: string;
  monthlySummary: {
    previousUnpaidBalance: string;
    newInvoices: string;
    paymentsApplied: string;
    remainingInvoiceBalance: string;
    newInvoiceCount: number;
    paymentCount: number;
  };
  overallPosition: {
    totalBilled: string;
    totalPaid: string;
    remainingBalance: string;
    paidPercentage: number | null;
    invoiceCount: number;
    clientCount: number;
  };
  receivables: Receivables;
  invoiceStatus: {
    fullyPaid: number;
    partiallyPaid: number;
    unpaid: number;
  };
  records: {
    section: Section;
    clientId: string | null;
    receivableStatus?: ReceivableFilter;
    search?: string;
    total: number;
    page: number;
    pageSize: number;
    items: (ClientRecord | InvoiceRecord | PaymentRecord)[];
  };
};

const money = (value: string) => {
  const [whole, fraction = ""] = value.split(".");
  return "₱" +
    whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
    "." + fraction.padEnd(2, "0");
};

const dateLabel = (value: string) =>
  new Date(value + "T00:00:00+08:00").toLocaleDateString(
    "en-PH",
    {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "Asia/Manila",
    }
  );

const invoiceRef = (id: string) =>
  "INV-" + id.padStart(3, "0");

const statusLabels = {
  fully_paid: "Fully paid",
  partially_paid: "Partially paid",
  unpaid: "Unpaid",
};

const controlClass =
  "rounded-lg border border-slate-200 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-slate-500";

const panelClass =
  "min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6";

function AmountCard({
  label,
  value,
  detail,
  color = "text-slate-900",
}: {
  label: string;
  value: string;
  detail: string;
  color?: string;
}) {
  return (
    <article className={`${panelClass} flex min-h-[128px] flex-col justify-center`} title={detail}>
      <p className="font-dm text-xs font-semibold text-slate-600">
        {label}
      </p>
      <p className={`mt-3 break-words font-syne text-[clamp(20px,1.5vw,28px)] font-bold tabular-nums ${color}`}>
        {money(value)}
      </p>
    </article>
  );
}

function SectionTitle({
  title,
}: {
  title: string;
}) {
  return (
    <div className="mb-3">
      <h2 className="font-syne text-lg font-bold text-slate-900">
        {title}
      </h2>
    </div>
  );
}

function PaymentStatus({
  status,
}: {
  status: InvoiceRecord["paymentStatus"];
}) {
  const style =
    status === "fully_paid"
      ? "bg-emerald-50 text-emerald-700"
      : status === "partially_paid"
        ? "bg-amber-50 text-amber-700"
        : "bg-slate-100 text-slate-700";

  return (
    <span className={`inline-flex whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ${style}`}>
      {statusLabels[status]}
    </span>
  );
}

export function RealOwnerPayments({
  month,
}: {
  month: string;
}) {
  const [section, setSection] = useState<Section>("clients");
  const [receivableStatus, setReceivableStatus] =
    useState<ReceivableFilter | null>(null);

  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);

  const [client, setClient] = useState<{
    id: string;
    name: string;
  } | null>(null);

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

  const clientId =
    section === "clients" ? null : client?.id ?? null;

  const scopeKey = JSON.stringify([
    month, section, page, pageSize, clientId,
    receivableStatus, search
  ]);

  const requestKey = JSON.stringify([
    month, section, page, pageSize, clientId, revision, receivableStatus, search
  ]);

  useEffect(() => {
    const controller = new AbortController();

    const query = new URLSearchParams({
      month,
      section,
      page: String(page),
      pageSize: String(pageSize),
    });

    if (clientId) query.set("clientId", clientId);
    if (search) query.set("search", search);

    if (section === "invoices" && receivableStatus) {
      query.set("receivableStatus", receivableStatus);
    }

    async function load() {
      try {
        const report = await api<Report>(
          `/api/owner/analytics/payments?${query.toString()}`,
          { signal: controller.signal }
        );

        if (controller.signal.aborted) return;

        if (
          report.period.month !== month ||
          report.records.section !== section ||
          report.records.page !== page ||
          report.records.pageSize !== pageSize ||
          report.records.clientId !== clientId ||
          (report.records.search ?? "") !== search ||
          (report.records.receivableStatus ?? null) !== receivableStatus ||
          !report.receivables ||
          !Array.isArray(report.records.items)
        ) {
          throw new Error("Payment report scope mismatch");
        }

        setResult({ key: requestKey, scopeKey, report });
        setFailure(null);
      } catch {
        if (controller.signal.aborted) return;

        // Retain the last successful response.
        // Its scope and freshness are checked before rendering.

        setFailure({
          key: requestKey,
          message:
            "Payment records could not be loaded or verified. Retrying automatically.",
        });
      }
    }

    void load();

    return () => controller.abort();
  }, [
    month, section, page, pageSize, clientId, receivableStatus, search, requestKey, scopeKey
  ]);

  const error =
    failure?.key === requestKey ? failure.message : "";

  const current =
    result?.key === requestKey
      ? result.report
      : result?.scopeKey === scopeKey
        ? result.report
        : null;

  const report =
    result?.report.period.month === month
      ? result.report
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

    document.addEventListener(
      "visibilitychange", refresh
    );

    return () => {
      window.clearInterval(timer);
      document.removeEventListener(
        "visibilitychange", refresh
      );
    };
  }, [busy, requestKey]);

  function chooseSection(next: Section) {
    setSearch("");
    setSearchDraft("");
    setReceivableStatus(null);
    setPage(1);
    setSection(next);

    if (next === "clients") {
      setClient(null);
    }
  }

  function inspectClient(record: ClientRecord) {
    setSearch("");
    setSearchDraft("");
    setReceivableStatus(null);
    setClient({
      id: record.clientId,
      name: record.clientName,
    });
    setSection("invoices");
    setPage(1);
  }

  function inspectReceivables(status: ReceivableFilter) {
    setSearch("");
    setSearchDraft("");
    setClient(null);
    setSection("invoices");
    setReceivableStatus(status);
    setPage(1);

    document.getElementById("owner-payment-records")
      ?.scrollIntoView({ block: "start" });
  }

  const headers =
    section === "clients"
      ? [
          "Client",
          "Invoices",
          "Total Billed",
          "Total Collected",
          "Outstanding",
          "Details",
        ]
      : section === "invoices"
        ? [
            "Invoice",
            "Client",
            "Issued",
            "Due Date",
            "Billed",
            "Paid",
            "Outstanding",
            "Payment Status",
            "Due Status",
          ]
        : [
            "Approved date",
            "Invoice",
            "Client",
            "Payment type",
            "Amount",
          ];

  const cellClass =
    "whitespace-nowrap px-4 py-4 font-dm text-sm text-slate-700";

  const totalPages = current
    ? Math.max(1, Math.ceil(current.records.total / pageSize))
    : 1;

  const percentage =
    report?.overallPosition.paidPercentage ?? null;

  return (
    <div
      className="mx-auto flex w-[96%] max-w-none min-w-0 flex-col gap-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-syne text-2xl font-bold tracking-tight text-slate-900 xl:text-3xl">
            Payments &amp; Receivables
          </h2>

        </div>

        {report && (
          <time
            dateTime={report.generatedAt}
            title={new Date(report.generatedAt).toLocaleString(
              "en-PH", { timeZone: "Asia/Manila" }
            )}
            className="font-dm text-xs font-medium text-slate-500"
          >
            Updated {new Date(report.generatedAt).toLocaleTimeString(
              "en-PH",
              {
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
            {report && " Showing the last successfully loaded company totals."}
          </span>
        </div>
      )}

      {!report && busy && (
        <div role="status" className={panelClass}>
          <p className="font-dm text-sm text-slate-500">
            Loading verified financial records...
          </p>
        </div>
      )}

      {report && (
        <>

          <section aria-label="Monthly Summary">

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <AmountCard
                label="Opening Balance"
                value={report.monthlySummary.previousUnpaidBalance}
                detail="Carried over from previous months"
              />
              <AmountCard
                label="New Billings"
                value={report.monthlySummary.newInvoices}
                detail={`${report.monthlySummary.newInvoiceCount} invoices issued this month`}
              />
              <AmountCard
                label="Collections"
                value={report.monthlySummary.paymentsApplied}
                detail={`${report.monthlySummary.paymentCount} verified payments this month`}
                color="text-emerald-700"
              />
              <AmountCard
                label="Closing Balance"
                value={report.monthlySummary.remainingInvoiceBalance}
                detail={`As of ${dateLabel(report.period.asOfDate)}`}
                color="text-amber-700"
              />
            </div>
          </section>

          <section className={panelClass} aria-label="Overall Receivables">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2 className="font-syne text-lg font-bold text-slate-900">
                  Overall Receivables
                </h2>

                <details className="relative">
                  <summary
                    aria-label="Calculation basis"
                    title="Calculation basis"
                    className="flex h-6 w-6 cursor-pointer list-none items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 focus-visible:ring-2 focus-visible:ring-slate-400 [&::-webkit-details-marker]:hidden"
                  >
                    <Info size={15} />
                  </summary>

                  <div className="absolute left-0 top-full z-20 mt-2 w-[min(24rem,80vw)] rounded-xl border border-slate-200 bg-white p-4 shadow-lg">
                    <p className="mb-2 font-dm text-sm font-semibold text-slate-900">
                      Calculation basis
                    </p>
                    <p className="mt-2 leading-relaxed">
            Invoices are counted by issuance time. Collections are counted
            by Accounting approval time in Philippine time. Unpaid balances
            carry forward. Historical cancellations and adjustments require
            separate review. Due-date classifications use the
            stored invoice deadline at the selected reporting cutoff.
            </p>
                  </div>
                </details>
              </div>
              <span className="font-dm text-xs font-medium text-slate-500">
                As of {dateLabel(report.period.asOfDate)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              {[
                {
                  label: "Total Billed",
                  value: report.overallPosition.totalBilled,
                  color: "text-slate-900",
                },
                {
                  label: "Total Collected",
                  value: report.overallPosition.totalPaid,
                  color: "text-emerald-700",
                },
                {
                  label: "Outstanding",
                  value: report.overallPosition.remainingBalance,
                  color: "text-amber-700",
                },
              ].map(item => (
                <div key={item.label} className="min-w-0">
                  <p className="font-dm text-xs text-slate-500">
                    {item.label}
                  </p>
                  <p className={`mt-2 break-words font-syne text-2xl font-bold tabular-nums ${item.color}`}>
                    {money(item.value)}
                  </p>
                </div>
              ))}
            </div>

            {percentage === null ? (
              <p className="mt-4 rounded-lg bg-slate-50 p-3 font-dm text-xs text-slate-500">
                No invoices have been issued through this reporting date.
              </p>
            ) : (
              <div className="mt-4">
                <div
                  role="progressbar"
                  aria-label="Overall paid invoice value"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percentage}
                  className="flex h-3.5 overflow-hidden rounded-full bg-amber-500"
                >
                  <div
                    className="h-full bg-emerald-600"
                    style={{ width: `${percentage}%` }}
                  />
                </div>

                <div className="mt-2 flex flex-wrap justify-between gap-2 font-dm text-xs font-semibold">
                  <span className="text-emerald-700">
                    {percentage.toFixed(1)}% collected
                  </span>
                  <span className="text-amber-700">
                    {(100 - percentage).toFixed(1)}% outstanding
                  </span>
                </div>
              </div>
            )}

          </section>

          <div className="grid min-w-0 grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
            <section className={panelClass} aria-label="Receivables Breakdown">
            <SectionTitle title="Receivables Breakdown" />

            <div className="divide-y divide-slate-100">
              {([
                {
                  status: "not_yet_due",
                  amount: report.receivables.notYetDue,
                  count: report.receivables.notYetDueCount,
                  color: "text-slate-900",
                  border: "border-slate-200"
                },
                {
                  status: "overdue",
                  amount: report.receivables.overdue,
                  count: report.receivables.overdueCount,
                  color: "text-red-700",
                  border: "border-red-200"
                },
                {
                  status: "awaiting_due_date",
                  amount: report.receivables.awaitingDueDate,
                  count: report.receivables.awaitingDueDateCount,
                  color: "text-amber-700",
                  border: "border-amber-200"
                }
              ] as const).map(item => (
                <button
                  key={item.status}
                  type="button"
                  aria-pressed={receivableStatus === item.status}
                  onClick={() => inspectReceivables(item.status)}
                  className={
                    "flex w-full min-w-0 flex-wrap items-center gap-3 rounded-md px-3 py-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-slate-500 " +
                    (receivableStatus === item.status
                      ? "bg-slate-100"
                      : "hover:bg-slate-50")
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      "h-2.5 w-2.5 shrink-0 rounded-full " +
                      (item.status === "overdue"
                        ? "bg-red-500"
                        : item.status === "awaiting_due_date"
                          ? "bg-amber-500"
                          : "bg-slate-400")
                    }
                  />

                  <div className="min-w-0 flex-1">
                    <p className="font-dm text-sm font-semibold text-slate-700">
                      {receivableLabels[item.status]}
                    </p>

                    <p className="mt-1 font-dm text-xs text-slate-500">
                      {item.count} {item.count === 1 ? "invoice" : "invoices"}
                    </p>
                  </div>

                  <span className={
                    "break-words font-syne text-lg font-bold tabular-nums " +
                    item.color
                  }>
                    {money(item.amount)}
                  </span>

                  <ArrowRight
                    size={15}
                    className="shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>

            {report.receivables.unverifiedCount > 0 && (
              <button
                type="button"
                aria-pressed={receivableStatus === "unverified"}
                onClick={() => inspectReceivables("unverified")}
                className="mt-3 flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-left font-dm text-xs text-amber-900 focus-visible:ring-2"
              >
                <span className="flex items-center gap-2">
                  <AlertCircle size={16} />
                  Unverified due dates
                  ({report.receivables.unverifiedCount})
                </span>
                <strong>{money(report.receivables.unverified)}</strong>
              </button>
            )}
          </section>

            <section className={panelClass} aria-label="Invoice Status">
            <SectionTitle title="Invoice Status" />

            {(() => {
              const items = [
                {
                  label: "Fully Paid",
                  value: report.invoiceStatus.fullyPaid,
                  color: "#059669"
                },
                {
                  label: "Partially Paid",
                  value: report.invoiceStatus.partiallyPaid,
                  color: "#F59E0B"
                },
                {
                  label: "Unpaid",
                  value: report.invoiceStatus.unpaid,
                  color: "#94A3B8"
                }
              ];

              const total = items.reduce(
                (sum,item) => sum + item.value,0
              );

              return (
                <div className="flex flex-wrap items-center justify-center gap-6 py-4">
                  <svg
                    viewBox="0 0 160 160"
                    className="h-40 w-40 shrink-0 2xl:h-48 2xl:w-48"
                    role="img"
                    aria-label={
                      total + " invoices: " +
                      items.map(item =>
                        item.value + " " + item.label
                      ).join(", ")
                    }
                  >
                    <circle
                      cx="80"
                      cy="80"
                      r="64"
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="18"
                    />

                    {total > 0 && items.map((item,index) => {
                      if (item.value === 0) return null;

                      const share = item.value / total * 100;

                      const previous = items
                        .slice(0,index)
                        .reduce((sum,row) => sum + row.value,0);

                      return (
                        <circle
                          key={item.label}
                          cx="80"
                          cy="80"
                          r="64"
                          fill="none"
                          stroke={item.color}
                          strokeWidth="18"
                          pathLength="100"
                          strokeDasharray={share + " " + (100-share)}
                          strokeDashoffset={-previous / total * 100}
                          transform="rotate(-90 80 80)"
                        />
                      );
                    })}

                    <text
                      x="80"
                      y="78"
                      textAnchor="middle"
                      className="fill-slate-900 font-syne text-3xl font-bold"
                    >
                      {total}
                    </text>

                    <text
                      x="80"
                      y="98"
                      textAnchor="middle"
                      className="fill-slate-500 font-dm text-xs"
                    >
                      {total === 1 ? "Invoice" : "Invoices"}
                    </text>
                  </svg>

                  <div className="min-w-[140px] flex-1 divide-y divide-slate-100">
                    {items.map(item => (
                      <div
                        key={item.label}
                        className="flex items-center gap-3 py-4"
                      >
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.color }}
                        />

                        <span className="flex-1 font-dm text-sm text-slate-600">
                          {item.label}
                        </span>

                        <span className="font-syne text-lg font-bold tabular-nums text-slate-900">
                          {item.value}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </section>
          </div>

          <section id="owner-payment-records" className={panelClass} aria-label="Account Details">
            <SectionTitle
              title="Account Details"
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-2">
              {([
                ["clients", "Clients"],
                ["invoices", "Invoices"],
                ["payments", "Payment History"],
              ] as const).map(([key,label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={section === key}
                  className={`rounded-lg px-3 py-2 font-dm text-xs font-semibold focus-visible:ring-2 ${
                    section === key
                      ? "bg-slate-800 text-white"
                      : "border border-slate-200 text-slate-600 hover:bg-slate-50"
                  }`}
                  onClick={() => chooseSection(key)}
                >
                  {label}
                </button>
              ))}
            </div>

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
                aria-label="Search account records"
                placeholder={
                  section === "clients"
                    ? "Search client..."
                    : "Search client or invoice..."
                }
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
                  {[15,25,50].map(n => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </label>
              </div>
            </div>



            {search && (
              <p className="mt-2 font-dm text-xs text-slate-500">
                Results for: <strong>{search}</strong>
              </p>
            )}

            {receivableStatus && section === "invoices" && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="font-dm text-xs font-semibold text-slate-700">
                  {receivableLabels[receivableStatus]}
                </span>
                <button
                  type="button"
                  className={controlClass}
                  onClick={() => {
                    setReceivableStatus(null);
                    setPage(1);
                  }}
                >
                  Clear filter
                </button>
              </div>
            )}

            {client && section !== "clients" && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="font-dm text-xs text-slate-700">
                  Client: <strong>{client.name}</strong>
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

            {section === "payments" && (
              <p className="mt-2 font-dm text-xs text-slate-500">
                Approved during the selected month
              </p>
            )}

            {error && !current ? (
              <div role="alert" className="py-8 text-center font-dm text-sm text-slate-600">
                Account records unavailable. Retrying automatically.
              </div>
            ) : busy && !current ? (
              <div role="status" className="py-8 text-center font-dm text-xs text-slate-500">
                Loading supporting records...
              </div>
            ) : current && current.records.items.length ? (
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left">
                  <thead className="bg-slate-50">
                    <tr>
                      {headers.map(header => (
                        <th
                          key={header}
                          scope="col"
                          className="whitespace-nowrap px-4 py-3 font-dm text-xs font-semibold text-slate-600"
                        >
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {section === "clients" &&
                      (current.records.items as ClientRecord[]).map(row => (
                        <tr key={row.clientId} className="hover:bg-slate-50">
                          <td className={`${cellClass} font-semibold`}>
                            {row.clientName}
                          </td>
                          <td className={cellClass}>{row.invoiceCount}</td>
                          <td className={cellClass}>{money(row.billed)}</td>
                          <td className={`${cellClass} text-emerald-700`}>{money(row.paid)}</td>
                          <td className={`${cellClass} font-semibold text-amber-700`}>{money(row.remaining)}</td>
                          <td className={cellClass}>
                            <button
                              type="button"
                              className={`${controlClass} inline-flex items-center gap-1`}
                              onClick={() => inspectClient(row)}
                            >
                              View invoices <ArrowRight size={12} />
                            </button>
                          </td>
                        </tr>
                      ))}

                    {section === "invoices" &&
                      (current.records.items as InvoiceRecord[]).map(row => (
                        <tr key={row.invoiceId} className="hover:bg-slate-50">
                          <td className={cellClass}>
                            <strong>{invoiceRef(row.invoiceId)}</strong>
                          </td>
                          <td className={cellClass}>{row.clientName}</td>
                          <td className={cellClass}>{dateLabel(row.issuedDatePHT)}</td>
                          <td className={cellClass}>
                            {row.dueOn ? dateLabel(row.dueOn) : "\u2014"}
                          </td>
                          <td className={cellClass}>{money(row.billed)}</td>
                          <td className={`${cellClass} text-emerald-700`}>{money(row.paid)}</td>
                          <td className={`${cellClass} font-semibold text-amber-700`}>{money(row.remaining)}</td>
                          <td className={cellClass}>
                            <PaymentStatus status={row.paymentStatus} />
                          </td>
                          <td className={cellClass}>
                            <span className={
                              "font-semibold " +
                              (row.receivableStatus === "overdue"
                                ? "text-red-700"
                                : row.receivableStatus === "awaiting_due_date" ||
                                  row.receivableStatus === "unverified"
                                  ? "text-amber-700"
                                  : row.receivableStatus === "fully_paid"
                                    ? "text-emerald-700"
                                    : "text-slate-600")
                            }>
                              {receivableLabels[row.receivableStatus]}
                            </span>
                          </td>
                        </tr>
                      ))}

                    {section === "payments" &&
                      (current.records.items as PaymentRecord[]).map(row => (
                        <tr key={row.paymentId} className="hover:bg-slate-50">
                          <td className={cellClass}>{dateLabel(row.approvedDatePHT)}</td>
                          <td className={`${cellClass} font-semibold`}>{invoiceRef(row.invoiceId)}</td>
                          <td className={cellClass}>{row.clientName}</td>
                          <td className={cellClass}>
                            {row.paymentType === "DOWNPAYMENT"
                              ? "Down payment"
                              : row.paymentType === "BALANCE"
                                ? "Balance payment"
                                : row.paymentType ?? "Not specified"}
                          </td>
                          <td className={`${cellClass} font-semibold text-emerald-700`}>{money(row.amount)}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="mt-3 flex flex-col items-center gap-2 rounded-lg border border-dashed border-slate-200 py-7 text-center">
                <Wallet size={23} className="text-slate-400" />
                <p className="font-dm text-sm font-medium text-slate-700">
                  {page > 1
                    ? "No records on this page."
                    : search
                      ? "No matching records."
                    : section === "payments"
                      ? "No verified collections for this selection."
                      : receivableStatus === "overdue"
                        ? report.receivables.unverifiedCount > 0
                          ? "No confirmed overdue invoices."
                          : "No overdue invoices."
                        : "No account records for this selection."}
                </p>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <p className="font-dm text-xs text-slate-500">
                {current
                  ? `${current.records.total} ${current.records.total === 1 ? "record" : "records"} · Page ${page} of ${totalPages}`
                  : error ? "Records unavailable" : "Loading records"}
              </p>

              <div className="flex items-center gap-2">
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