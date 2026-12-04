import { useEffect, useRef, useState } from "react";
import {
  X,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  FileText,
  AlertCircle,
} from "lucide-react";
import { api } from "../api/client";

type RecordValue = string | number | null;
type MetricRecord = Record<string, RecordValue>;

type Details = {
  metric: string;
  period: {
    month: string;
    start: string;
    endExclusive: string;
    today: string;
  };
  scope: "period" | "live";
  generatedAt: string;
  total: number;
  metricTotal: string | number;
  page: number;
  pageSize: number;
  items: MetricRecord[];
};

type Column = {
  key: string;
  label: string;
  money?: boolean;
};

const invoiceColumns: Column[] = [
  { key: "reference", label: "Invoice reference" },
  { key: "clientName", label: "Client" },
  { key: "recordDate", label: "Invoice date" },
  { key: "dueDate", label: "Due date" },
  { key: "amount", label: "Invoice amount", money: true },
  { key: "balance", label: "Current balance", money: true },
  { key: "status", label: "Status" },
];

const jobColumns: Column[] = [
  { key: "reference", label: "Job order" },
  { key: "clientName", label: "Client" },
  { key: "recordDate", label: "JO date" },
  { key: "dueDate", label: "Due date" },
  { key: "completedAt", label: "Completed at (PHT)" },
  { key: "status", label: "Status" },
];

const shipmentColumns: Column[] = [
  { key: "id", label: "Shipment ID" },
  { key: "reference", label: "Job order" },
  { key: "clientName", label: "Client" },
  { key: "deliveryMethod", label: "Method" },
  { key: "dispatchedOn", label: "Dispatched" },
  { key: "deliveredOn", label: "Delivered" },
  { key: "status", label: "Status" },
];

const columnsByMetric: Record<string, Column[]> = {
  invoicedSales: invoiceColumns,
  outstandingReceivables: invoiceColumns,
  overdueReceivables: invoiceColumns,

  verifiedCollections: [
    { key: "id", label: "Payment ID" },
    { key: "reference", label: "Invoice reference" },
    { key: "clientName", label: "Client" },
    { key: "paymentType", label: "Transaction type" },
    { key: "recordDate", label: "Payment date" },
    { key: "amount", label: "Amount", money: true },
    { key: "status", label: "Status" },
  ],

  activeJobs: jobColumns,
  overdueJobs: jobColumns,
  completedJobs: jobColumns,
  readyForDispatchJobs: jobColumns,

  deliveredShipments: shipmentColumns,
  inTransitShipments: shipmentColumns,

  unresolvedShortages: [
    { key: "id", label: "Report ID" },
    { key: "reference", label: "Job order" },
    { key: "clientName", label: "Client" },
    { key: "materialName", label: "Material" },
    { key: "quantityNeeded", label: "Quantity needed" },
    { key: "reportedAt", label: "Reported at (PHT)" },
    { key: "status", label: "Status" },
  ],
};

const periodMetrics = new Set([
  "invoicedSales",
  "verifiedCollections",
  "completedJobs",
  "deliveredShipments",
]);

const statusLabels: Record<string, string> = {
  issued: "Issued",
  partially_paid: "Partially paid",
  paid: "Paid",
  approved: "Approved",
  prepared: "Prepared",
  in_production: "In production",
  ready_for_dispatch: "Ready for dispatch",
  pending: "Pending",
  in_transit: "In transit",
  delivered: "Delivered",
  picked_up: "Picked up",
  resolved: "Resolved",
};

function formatValue(
  value: RecordValue | undefined,
  money = false,
) {
  if (value == null || value === "") return "—";

  const text = String(value);

  if (money) {
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return "—";

    const [whole, fraction = ""] = text.split(".");

    return "₱" +
      whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") +
      "." + fraction.padEnd(2, "0");
  }

  return text;
}

export function OwnerMetricDrawer({
  metric,
  month,
  label,
  description,
  money,
  onClose,
}: {
  metric: string;
  month: string;
  label: string;
  description: string;
  money: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [revision, setRevision] = useState(0);

  const [data, setData] = useState<Details | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      dialog.current.showModal();
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setData(null);
    setError("");

    const params = new URLSearchParams({
      metric,
      month,
      page: String(page),
      pageSize: String(pageSize),
    });

    api<Details>(
      `/api/owner/analytics/details?${params.toString()}`,
      { signal: controller.signal },
    )
      .then(result => {
        if (controller.signal.aborted) return;

        if (
          result.metric !== metric ||
          result.period.month !== month ||
          result.page !== page ||
          result.pageSize !== pageSize ||
          !Number.isSafeInteger(result.total) ||
          result.total < 0 ||
          !Array.isArray(result.items) ||
          result.items.length > pageSize
        ) {
          throw new Error("Invalid details response");
        }

        setData(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(
            "Supporting records could not be loaded. Please retry.",
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [metric, month, page, pageSize, revision]);

  const result =
    data?.page === page && data.pageSize === pageSize
      ? data
      : null;

  const columns = columnsByMetric[metric] ?? [];

  const totalPages = Math.max(
    1,
    Math.ceil((result?.total ?? 0) / pageSize),
  );

  const firstRecord =
    result?.items.length ? (page - 1) * pageSize + 1 : 0;

  const lastRecord =
    result?.items.length
      ? firstRecord + result.items.length - 1
      : 0;

  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="owner-metric-drawer-title"
      className="fixed inset-y-0 left-auto right-0 m-0 h-full max-h-none w-full max-w-[900px] overflow-hidden border-0 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/40"
    >
      <div className="flex h-full min-h-0 flex-col">

        <header className="shrink-0 border-b border-slate-200 bg-white px-5 py-5 sm:px-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="font-dm text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Executive Analytics
              </p>

              <h2
                id="owner-metric-drawer-title"
                className="mt-1 font-syne text-xl font-bold"
              >
                {label}
              </h2>

              <p className="mt-1 font-dm text-xs text-slate-500">
                Read-only supporting records
              </p>
            </div>

            <button
              type="button"
              onClick={close}
              aria-label="Close metric details"
              className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-100 focus-visible:ring-2"
            >
              <X size={19} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto bg-[#F4F6F9] p-5 sm:p-6">

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="font-dm text-xs font-semibold text-slate-500">
                  {periodMetrics.has(metric)
                    ? "Reporting period total"
                    : "Live snapshot total"}
                </p>

                <p className="mt-2 break-words font-syne text-3xl font-bold">
                  {result
                    ? formatValue(result.metricTotal, money)
                    : "—"}
                </p>
              </div>

              <div className="rounded-lg bg-slate-100 px-4 py-3">
                <p className="font-dm text-xs text-slate-500">
                  Supporting records
                </p>
                <p className="mt-1 font-syne text-xl font-bold">
                  {result?.total ?? "—"}
                </p>
              </div>
            </div>

            <p className="mt-3 font-dm text-xs text-slate-500">
              {periodMetrics.has(metric)
                ? `Reporting month: ${month}`
                : "Current business state. Independent of reporting month."}
            </p>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h3 className="font-syne text-base font-bold">
                  Supporting Records
                </h3>
                <p className="mt-1 font-dm text-xs text-slate-500">
                  Actual records matching the selected metric
                </p>
              </div>

              <div className="flex items-center gap-2">
                <select
                  aria-label="Records per page"
                  value={pageSize}
                  onChange={event => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                  className="rounded-md border border-slate-200 bg-white px-3 py-2 font-dm text-xs"
                >
                  {[15, 25, 50].map(size => (
                    <option key={size} value={size}>
                      {size} / page
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={loading}
                  onClick={() => setRevision(value => value + 1)}
                  className="flex items-center gap-2 rounded-md border border-slate-200 px-3 py-2 font-dm text-xs hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw
                    size={14}
                    className={loading ? "animate-spin" : ""}
                  />
                  Refresh
                </button>
              </div>
            </div>

            {loading ? (
              <p
                role="status"
                className="p-10 text-center font-dm text-sm text-slate-500"
              >
                Loading supporting records...
              </p>
            ) : error ? (
              <div
                role="alert"
                className="flex flex-col items-center gap-3 p-8 text-center font-dm text-sm text-red-700"
              >
                <AlertCircle size={24} />
                {error}

                <button
                  type="button"
                  onClick={() => setRevision(value => value + 1)}
                  className="rounded-lg border border-red-200 px-3 py-2 text-xs font-semibold"
                >
                  Retry
                </button>
              </div>
            ) : !result?.items.length ? (
              <div className="flex flex-col items-center gap-2 p-10 text-center">
                <FileText size={28} className="text-slate-400" />

                <h4 className="font-dm text-sm font-semibold">
                  {result?.total
                    ? "No records on this page"
                    : "No matching records"}
                </h4>

                <p className="font-dm text-xs text-slate-500">
                  {result?.total
                    ? "Return to a previous page."
                    : "There are no records contributing to this metric."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left font-dm text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      {columns.map(column => (
                        <th
                          scope="col"
                          key={column.key}
                          className={`whitespace-nowrap px-4 py-3 font-semibold ${
                            column.money ? "text-right" : ""
                          }`}
                        >
                          {column.label}
                        </th>
                      ))}
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-100">
                    {result.items.map(record => (
                      <tr
                        key={String(record.id)}
                        className="hover:bg-slate-50"
                      >
                        {columns.map(column => {
                          const value = record[column.key];

                          return (
                            <td
                              key={column.key}
                              className={`whitespace-nowrap px-4 py-3.5 text-slate-700 ${
                                column.money
                                  ? "text-right font-semibold tabular-nums"
                                  : ""
                              }`}
                            >
                              {column.key === "status"
                                ? (
                                  <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium">
                                    {value != null
                                      ? statusLabels[String(value)] ?? String(value)
                                      : "—"}
                                  </span>
                                )
                                : formatValue(value, column.money)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 p-4">
              <p className="font-dm text-xs text-slate-500">
                {result
                  ? `${firstRecord}–${lastRecord} of ${result.total} records`
                  : "Records unavailable"}
              </p>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  aria-label="Previous page"
                  disabled={loading || page <= 1}
                  onClick={() => setPage(value => Math.max(1, value - 1))}
                  className="rounded-md border border-slate-200 p-2 disabled:opacity-30"
                >
                  <ChevronLeft size={16} />
                </button>

                <span className="font-dm text-xs text-slate-600">
                  Page {page}{result ? ` of ${totalPages}` : ""}
                </span>

                <button
                  type="button"
                  aria-label="Next page"
                  disabled={loading || !result || page >= totalPages}
                  onClick={() => setPage(value => value + 1)}
                  className="rounded-md border border-slate-200 p-2 disabled:opacity-30"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="font-syne text-base font-bold">
              Calculation Basis
            </h3>

            <p className="mt-2 font-dm text-sm leading-relaxed text-slate-600">
              {description}
            </p>

            {["invoicedSales", "verifiedCollections",
              "outstandingReceivables", "overdueReceivables"]
              .includes(metric) && (
                <p className="mt-3 font-dm text-xs text-slate-500">
                  Invoice references use the system-generated
                  identifier. Balances reflect current approved
                  payments, not a historical balance snapshot.
                </p>
              )}

            <p className="mt-3 font-dm text-xs text-slate-500">
              {result
                ? `Records retrieved: ${new Date(
                    result.generatedAt,
                  ).toLocaleString("en-PH", {
                    timeZone: "Asia/Manila",
                  })} (PHT)`
                : "Source: authenticated Owner Analytics API"}
            </p>
          </section>
        </div>

        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-4 sm:px-6">
          <span className="font-dm text-xs text-slate-500">
            Executive monitoring only
          </span>

          <button
            type="button"
            onClick={close}
            className="rounded-lg bg-[#1A2B4A] px-5 py-2.5 font-dm text-sm font-semibold text-white hover:opacity-90"
          >
            Close
          </button>
        </footer>
      </div>
    </dialog>
  );
}
