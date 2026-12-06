import { clientStatusTone } from "./client/portalPresentation.mjs";
import { useEffect, useRef, useState } from "react";
import {
  AlertCircle, ChevronLeft, ChevronRight,
  FileText, Inbox, ShoppingCart,
  CheckCircle2
} from "lucide-react";
import {
  Bar, BarChart, CartesianGrid, ResponsiveContainer,
  Tooltip, XAxis, YAxis
} from "recharts";
import { api } from "../api/client";


type Section =
  | "inquiries"
  | "quotations"
  | "purchaseOrders";

type Metric =
  | "inquiries"
  | "quotationsSent"
  | "purchaseOrdersReceived"
  | "confirmedOrders";

type Summary = {
  inquiries: number;
  quotationsSent: number;
  purchaseOrdersReceived: number;
  confirmedOrders: number;
  purchaseOrdersRejected: number;
  confirmedOrderValue: string;
};

type Bucket = Summary & {
  month: string;
  monthToDate: boolean;
};

type Pipeline = {
  basis: "inquiry_creation_cohort";
  inquiries: number;
  quoted: number;
  poReceived: number;
  confirmed: number;
  inquiryToQuotation: number | null;
  quotationToPO: number | null;
  overallConversion: number | null;
};

type SalesRow = {
  id: string;
  clientId?: string;
  clientName: string;
  inquiryReference: string;
  currentStatus: string | null;
  workflowStatus?: { id: string; label: string };
  quotationReference?: string;
  purchaseOrderReference?: string;
  revisionNumber?: number | string | null;
  submittedAt?: string;
  sentAt?: string;
  receivedAt?: string;
  validatedAt?: string | null;
  rejectedAt?: string | null;
  receivedInPeriod?: boolean;
  validatedInPeriod?: boolean;
  rejectedInPeriod?: boolean;
  decisionStatus?: "validated" | "rejected" | "pending";
  amount?: string;
};

type Report = {
  period: {
    month: string;
    monthToDate: boolean;
    timezone: string;
  };
  generatedAt: string;
  months: number;
  summary: Summary;
  pipeline: Pipeline;
  series: Bucket[];
  records: {
    section: Section;
    search?: string;
    total: number;
    unfilteredTotal: number;
    page: number;
    pageSize: number;
    statusBasis: "current_status" | "workflow_status";
    status?: string;
    items: SalesRow[];
  };
};

const panelClass =
  "min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6";

const controlClass =
  "rounded-lg border border-slate-200 bg-white px-3 py-2 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-slate-500";

const cellClass =
  "whitespace-nowrap px-4 py-4 font-dm text-sm text-slate-700";

const metricOptions: {
  key: Metric;
  label: string;
  color: string;
}[] = [
  { key: "inquiries", label: "Inquiries", color: "#94A3B8" },
  { key: "quotationsSent", label: "Quotations Sent", color: "#1A2B4A" },
  { key: "purchaseOrdersReceived", label: "PO Received", color: "#D97706" },
  { key: "confirmedOrders", label: "Confirmed Orders", color: "#15803D" }
];

const workflowOptions = [
  [
    "awaitingQuotation",
    "Awaiting Quotation"
  ],
  [
    "quotationSent",
    "Quotation Received - Awaiting Review"
  ],
  [
    "quotationAccepted",
    "Quotation Accepted"
  ],
  [
    "quotationRejected",
    "Quotation Rejected"
  ],
  [
    "quotationExpired",
    "Quotation Expired"
  ],
  [
    "revisionRequested",
    "Revision Requested"
  ],
  [
    "revisionPreparing",
    "Preparing Revised Quotation"
  ],
  [
    "awaitingPOVerification",
    "Purchase Order Submitted"
  ],
  [
    "poReceived",
    "PO Approved"
  ],
  [
    "poRejected",
    "PO Rejected - Resubmission Required"
  ],
  [
    "invoiceSent",
    "Invoice Issued - Awaiting Downpayment"
  ],
  [
    "awaitingPaymentVerification",
    "Awaiting Payment Verification"
  ],
  [
    "downpaymentVerified",
    "Downpayment Verified"
  ],
  [
    "fullPaymentVerified",
    "Full Payment Verified"
  ],
  [
    "jobOrder",
    "Job Order Created"
  ],
  [
    "inProduction",
    "In Production"
  ],
  [
    "readyForDispatch",
    "Ready for Dispatch"
  ],
  [
    "outForDelivery",
    "Out for Delivery"
  ],
  [
    "delivered",
    "Delivered"
  ],
  [
    "balanceDue",
    "Delivered - Balance Due"
  ],
  [
    "cancellationRequested",
    "Cancellation Requested"
  ],
  [
    "cancelled",
    "Cancelled"
  ],
  [
    "unavailable",
    "Status Unavailable"
  ]
];

function money(value: string | null | undefined): string {
  if (value == null) return "\u2014";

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

function dateLabel(value?: string | null): string {
  if (!value) return "\u2014";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "\u2014";

  return date.toLocaleDateString("en-PH", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "Asia/Manila"
  });
}

function percent(value: number | null): string {
  return value === null
    ? "\u2014"
    : value.toFixed(1) + "%";
}

function statusLabel(value?: string | null): string {
  if (!value) return "\u2014";

  return value.replace(/_/g, " ")
    .replace(/\b\w/g, letter => letter.toUpperCase());
}

function Status({ value }: { value?: string | null }) {
  const styles =
    value === "validated"
      ? "bg-emerald-50 text-emerald-700"
      : value === "rejected"
        ? "bg-red-50 text-red-700"
        : "bg-slate-100 text-slate-700";

  return (
    <span className={"inline-flex rounded-md px-2 py-1 text-xs font-semibold " + styles}>
      {statusLabel(value)}
    </span>
  );
}

function Card({
  label, value, detail
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <article className={panelClass + " flex min-h-[128px] flex-col justify-center"}>
      <p className="font-dm text-xs font-semibold text-slate-600">
        {label}
      </p>

      <p className="mt-3 break-words font-syne text-[clamp(20px,1.5vw,28px)] font-bold tabular-nums text-slate-900">
        {value}
      </p>

      <p className="mt-2 font-dm text-xs text-slate-500">
        {detail}
      </p>
    </article>
  );
}

function validCount(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) && value >= 0;
}

function validMoney(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d+\.\d{2}$/.test(value);
}

function validSummary(value: Summary): boolean {
  return !!value &&
    validCount(value.inquiries) &&
    validCount(value.quotationsSent) &&
    validCount(value.confirmedOrders) &&
    validCount(value.purchaseOrdersReceived) &&
    validCount(value.purchaseOrdersRejected) &&
    validMoney(value.confirmedOrderValue);
}

function validRate(value: unknown): boolean {
  return value === null ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 && value <= 100);
}

function validPipeline(value: Pipeline): boolean {
  return !!value &&
    value.basis === "inquiry_creation_cohort" &&
    validCount(value.inquiries) &&
    validCount(value.quoted) &&
    validCount(value.poReceived) &&
    validCount(value.confirmed) &&
    validRate(value.inquiryToQuotation) &&
    validRate(value.quotationToPO) &&
    validRate(value.overallConversion);
}

function validRow(row: SalesRow, section: Section): boolean {
  if (
    !row ||
    typeof row.id !== "string" ||
    typeof row.clientName !== "string" ||
    typeof row.inquiryReference !== "string"
  ) return false;

  if (section === "inquiries") {
    return typeof row.submittedAt === "string";
  }

  if (
    typeof row.quotationReference !== "string" ||
    !validMoney(row.amount)
  ) return false;

  if (section === "quotations") {
    return typeof row.sentAt === "string";
  }

  return typeof row.purchaseOrderReference === "string" &&
    typeof row.receivedAt === "string" &&
    typeof row.receivedInPeriod === "boolean" &&
    typeof row.validatedInPeriod === "boolean" &&
    typeof row.rejectedInPeriod === "boolean";
}



function SalesPipeline({ pipeline }: { pipeline: Pipeline }) {
  const total = pipeline.inquiries;

  const stages = [
    { label: "Inquiries", count: total, color: "#1A2B4A" },
    { label: "Quotations", count: pipeline.quoted, color: "#405675" },
    { label: "PO Received", count: pipeline.poReceived, color: "#71849E" },
    { label: "Confirmed", count: pipeline.confirmed, color: "#15803D" }
  ];

  const formatRate = (value: number | null) =>
    value === null
      ? "\u2014"
      : new Intl.NumberFormat("en-PH", {
          maximumFractionDigits: 1
        }).format(value) + "%";

  const baseline = 160;
  const maxHeight = 132;
  const barWidth = 72;
  const centers = [70, 197, 323, 450];

  const heights = stages.map(stage =>
    total > 0 ? stage.count / total * maxHeight : 0
  );

  return (
    <section
      className={panelClass + " flex flex-col"}
      aria-label="Sales Conversion"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-syne text-lg font-bold text-slate-900">
            Sales Conversion
          </h3>

          <p className="mt-1 font-dm text-xs text-slate-500">
            Inquiry to confirmed order
          </p>
        </div>

        <div className="text-right">
          <p className="font-syne text-3xl font-bold tracking-tight tabular-nums text-emerald-700">
            {formatRate(pipeline.overallConversion)}
          </p>

          <p className="mt-1 font-dm text-xs text-slate-500">
            Conversion rate
          </p>
        </div>
      </div>

      <div className="flex min-h-[280px] flex-1 items-center justify-center py-5">
        {total > 0 ? (
          <svg
            viewBox="0 0 520 245"
            className="block w-full max-w-[640px] font-dm"
            role="img"
            aria-label={
              "Sales conversion: " +
              stages.map(stage =>
                stage.label + " " + stage.count
              ).join(", ")
            }
          >

            {stages.slice(0, -1).map((stage, index) => {
              const x1 = centers[index] + barWidth / 2;
              const x2 = centers[index + 1] - barWidth / 2;
              const y1 = baseline - heights[index];
              const y2 = baseline - heights[index + 1];
              const mid = (x1 + x2) / 2;

              const path = [
                "M", x1, y1,
                "C", mid, y1, mid, y2, x2, y2,
                "L", x2, baseline,
                "L", x1, baseline,
                "Z"
              ].join(" ");

              return (
                <path
                  key={stage.label}
                  d={path}
                  fill="#CBD5E1"
                  opacity="0.55"
                />
              );
            })}

            {stages.map((stage, index) => {
              const x = centers[index];
              const height = heights[index];
              const rate = stage.count / total * 100;

              return (
                <g key={stage.label}>
                  {height > 0 && (
                    <rect
                      x={x - barWidth / 2}
                      y={baseline - height}
                      width={barWidth}
                      height={height}
                      rx="4"
                      fill={stage.color}
                    />
                  )}

                  <text
                    x={x}
                    y="183"
                    textAnchor="middle"
                    fontSize="12"
                    fontWeight="500"
                    fill="#64748B"
                  >
                    {stage.label}
                  </text>

                  <text
                    x={x}
                    y="212"
                    textAnchor="middle"
                    fontSize={Math.min(
                      25,
                      130 / Math.max(
                        1,
                        stage.count.toLocaleString("en-PH").length
                      )
                    )}
                    fontWeight="700"
                    fill={index === 3 ? "#15803D" : "#0F172A"}
                    className="tabular-nums"
                  >
                    {stage.count.toLocaleString("en-PH")}
                  </text>

                  <text
                    x={x}
                    y="234"
                    textAnchor="middle"
                    fontSize="13"
                    fontWeight="600"
                    fill={index === 3 ? "#15803D" : "#475569"}
                  >
                    {formatRate(rate)}
                  </text>

                  <title>
                    {stage.label}: {stage.count} inquiries,
                    {" "}{formatRate(rate)}
                  </title>
                </g>
              );
            })}

            <line
              x1="20"
              x2="500"
              y1={baseline + 1}
              y2={baseline + 1}
              stroke="#E2E8F0"
            />

          </svg>
        ) : (
          <div className="text-center font-dm text-sm text-slate-500">
            No inquiries in this reporting month.
          </div>
        )}
      </div>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
        <span className="font-dm text-xs text-slate-600">
          {total > 0
            ? pipeline.confirmed.toLocaleString("en-PH") + " of " + total.toLocaleString("en-PH") + " inquiries confirmed"
            : "No conversion data"}
        </span>

        <span className="font-dm text-[11px] text-slate-400">
          Selected-month inquiries
        </span>
      </div>
    </section>
  );
}


type InquiryDrawerRecord = {
  id: string;
  name?: string | null;
  quantity?: string | null;
  reference?: string | null;
};

type InquiryDrawerResult = {
  label: string;
  items: InquiryDrawerRecord[];
  total: number;
  unavailable: boolean;
};

type InquirySummary = {
  inquiryId: string;
  status: {
    id: string;
    label: string;
  };
  value: { label: string; amount: string | null } | null;
  invoiceUnavailable: boolean;
  invoices: {
    id: string;
    reference: string | null;
    amount: string | null;
    verifiedAmount: string | null;
    outstandingAmount: string | null;
  }[];
  groups: InquiryDrawerResult[];
};

function SalesInquiryDrawer({
  row, onClose
}: {
  row: SalesRow;
  onClose: () => void;
}) {
  const [summary, setSummary] =
    useState<InquirySummary | null>(null);
  const [failed, setFailed] = useState(false);
  const records = summary?.groups ?? null;

  useEffect(() => {
    const controller = new AbortController();
    setSummary(null);
    setFailed(false);

    api<InquirySummary>(
      "/api/owner/analytics/sales/inquiries/" +
      encodeURIComponent(row.id) + "/summary",
      { signal: controller.signal }
    ).then(result => {
      if (
        result.inquiryId !== row.id ||
        !Array.isArray(result.groups) ||
        !Array.isArray(result.invoices)
      ) throw new Error("Invalid inquiry summary");

      if (!controller.signal.aborted)
        setSummary(result);
    }).catch(() => {
      if (!controller.signal.aborted)
        setFailed(true);
    });

    return () => controller.abort();
  }, [row.id]);

  const products = records?.find(
    section => section.label === "Product Summary"
  );

  const documents = records?.filter(
    section => section.label !== "Product Summary" &&
      (section.unavailable || section.items.length > 0)
  ) ?? [];

  return (
    <dialog
      ref={element => {
        if (element && !element.open) element.showModal();
      }}
      onClose={onClose}
      aria-labelledby="sales-inquiry-drawer-title"
      className="fixed inset-y-0 left-auto right-0 m-0 h-full max-h-none w-full max-w-[520px] overflow-hidden border-0 bg-slate-100 p-0 text-slate-900 shadow-2xl backdrop:bg-slate-900/35"
    >
      <div className="flex h-full min-h-0 flex-col">
        <header className="flex shrink-0 items-center justify-between gap-4 bg-[#1A2B4A] px-6 py-6 text-white">
          <div>
            <div className="font-dm text-xs font-medium uppercase tracking-widest text-slate-300">
              Inquiry Details
            </div>
            <h2 id="sales-inquiry-drawer-title"
              className="mt-2 font-syne text-2xl font-bold">
              {row.inquiryReference}
            </h2>
          </div>
          <button type="button"
            aria-label="Close inquiry details"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/25 hover:bg-white/10"
            onClick={event => event.currentTarget.closest("dialog")?.close()}>
            <svg width="18" height="18" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2">
              <path d="m18 6-12 12M6 6l12 12"/>
            </svg>
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5 font-dm">

          <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs text-slate-500">Client</div>
                <div className="mt-1 break-words font-syne text-lg font-bold">
                  {row.clientName}
                </div>
              </div>
              <span
    className="inline-flex rounded-md px-2 py-1 text-xs font-semibold"
    style={summary?.status ? {
      backgroundColor: clientStatusTone(summary.status.id).bg,
      color: clientStatusTone(summary.status.id).fg
    } : {
      backgroundColor: "#F1F5F9",
      color: "#64748B"
    }}
  >
    {summary?.status?.label ??
      (failed ? "STATUS UNAVAILABLE" : "LOADING STATUS")}
  </span>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-200 pt-4">
              <div>
                <div className="text-xs text-slate-500">Submitted Date</div>
                <div className="mt-1 text-sm font-semibold">
                  {dateLabel(row.submittedAt)}
                </div>
              </div>
              {summary?.value && (
                <div>
                  <div className="text-xs text-slate-500">
                    {summary.value.label}
                  </div>
                  <div className="mt-1 text-sm font-bold text-[#1A2B4A]">
                    {summary.value.amount == null
                      ? "Unavailable" : money(summary.value.amount)}
                  </div>
                </div>
              )}
            </div>
          </section>

          {failed ? (
            <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">
              Inquiry details could not be loaded.
            </p>
          ) : records === null ? (
            <p role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-500">
              Loading inquiry details...
            </p>
          ) : (
            <>
              {products && (
                products.unavailable || products.items.length > 0
              ) && (
                <section>
                  <h3 className="mb-3 font-syne text-sm font-bold">
                    Products
                  </h3>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-4 shadow-sm">
                    {products.unavailable ? (
                      <p className="py-4 text-sm text-slate-500">
                        Product records unavailable.
                      </p>
                    ) : products.items.map((item,index) => (
                      <div key={item.id}
                        className="flex items-center gap-3 py-4">
                        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-slate-100 font-syne text-xs font-bold text-[#1A2B4A]">
                          #{index + 1}
                        </div>
                        <div className="min-w-0 flex-1 break-words text-sm font-semibold">
                          {item.name || "Unavailable"}
                        </div>
                        <div className="shrink-0 text-sm text-slate-600">
                          Qty: {item.quantity ?? "Unavailable"}
                        </div>
                      </div>
                    ))}
                    {products.total > products.items.length && (
                      <p className="py-3 text-xs text-slate-500">
                        Showing {products.items.length} of {products.total} products.
                      </p>
                    )}
                  </div>
                </section>
              )}

              {documents.length > 0 && (
                <section>
                  <h3 className="mb-3 font-syne text-sm font-bold">
                    Related Records
                  </h3>
                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white px-4 shadow-sm">
                    {documents.map(group => (
                      <div key={group.label} className="py-3.5">
                        <div className="flex items-start gap-3">
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#1A2B4A]">
                            <svg width="17" height="17" viewBox="0 0 24 24"
                              fill="none" stroke="currentColor" strokeWidth="1.7">
                              <rect x="5" y="3" width="14" height="18" rx="2"/>
                              <path d="M8 8h8M8 12h8M8 16h5"/>
                            </svg>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-slate-500">
                              {group.label}
                            </div>
                            {group.unavailable ? (
                              <p className="mt-1 text-xs text-slate-500">
                                Records unavailable.
                              </p>
                            ) : group.items.map(item => (
                              <div key={item.id}
                                className="mt-1 break-words text-sm font-semibold text-[#1A2B4A]">
                                {item.reference || "Unavailable"}
                              </div>
                            ))}
                            {group.total > group.items.length && (
                              <p className="mt-2 text-xs text-slate-500">
                                Showing {group.items.length} of {group.total} records.
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}

          {summary && (
            summary.invoiceUnavailable ||
            summary.invoices.length > 0
          ) && (
            <section>
              <h3 className="mb-3 font-syne text-sm font-bold">
                Payment Summary
              </h3>
              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white px-4 shadow-sm">
                {summary.invoiceUnavailable ? (
                  <p className="py-4 text-sm text-slate-500">
                    Invoice and payment totals unavailable.
                  </p>
                ) : summary.invoices.map(invoice => (
                  <div key={invoice.id} className="space-y-3 py-4">
                    <div className="text-xs font-semibold text-slate-500">
                      {invoice.reference ?? "Invoice"}
                    </div>
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-slate-500">Invoice amount</span>
                      <span className="font-semibold">
                        {invoice.amount == null ? "Unavailable" : money(invoice.amount)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-slate-500">Verified payments</span>
                      <span className="font-semibold text-emerald-700">
                        {invoice.verifiedAmount == null ? "Unavailable" : money(invoice.verifiedAmount)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-3 border-t border-slate-200 pt-3 text-sm">
                      <span className="font-medium">Outstanding balance</span>
                      <span className="font-bold text-[#1A2B4A]">
                        {invoice.outstandingAmount == null ? "Unavailable" : money(invoice.outstandingAmount)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}


function RecordTable({
  section, items
}: {
  section: Section;
  items: SalesRow[];
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = section === "inquiries"
    ? items.find(row => row.id === selectedId)
    : undefined;

  useEffect(() => setSelectedId(null), [section]);

  const columns = section === "inquiries"
    ? ["Inquiry", "Client", "Submitted", "Current Status"]
    : section === "quotations"
      ? ["Quotation", "Inquiry", "Client", "Sent", "Quotation Value", "Current Status"]
      : ["Purchase Order", "Quotation", "Inquiry", "Client", "Received", "Decision Date", "Order Value", "Period Activity", "Current Decision"];

  return (
    <>
    <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200">
      <table className="w-full text-left">
        <thead className="bg-slate-50">
          <tr>
            {columns.map(label => (
              <th key={label} scope="col" className="whitespace-nowrap px-4 py-3 font-dm text-xs font-semibold text-slate-600">
                {label}
              </th>
            ))}
          </tr>
        </thead>

        <tbody className="divide-y divide-slate-100">
          {items.map(row => (
            <tr key={row.id}
    className={section === "inquiries"
      ? "cursor-pointer transition-colors hover:bg-slate-100"
      : "hover:bg-slate-50"}
    onClick={section === "inquiries"
      ? () => setSelectedId(row.id)
      : undefined}>
              {section === "inquiries" && (
                <>
                  <td className={cellClass + " font-semibold"}>
    <button type="button"
      className="text-left hover:underline focus-visible:outline focus-visible:outline-2"
      onClick={event => {
        event.stopPropagation();
        setSelectedId(row.id);
      }}>
      {row.inquiryReference}
    </button>
  </td>
                  <td className={cellClass}>{row.clientName}</td>
                  <td className={cellClass}>{dateLabel(row.submittedAt)}</td>
                  <td className={cellClass}><span
    className="inline-flex rounded-md px-2 py-1 text-xs font-semibold"
    style={{
      backgroundColor: clientStatusTone(row.workflowStatus?.id ?? "unavailable").bg,
      color: clientStatusTone(row.workflowStatus?.id ?? "unavailable").fg
    }}
  >
    {row.workflowStatus?.label ?? "STATUS UNAVAILABLE"}
  </span></td>
                </>
              )}

              {section === "quotations" && (
                <>
                  <td className={cellClass + " font-semibold"}>{row.quotationReference}</td>
                  <td className={cellClass}>{row.inquiryReference}</td>
                  <td className={cellClass}>{row.clientName}</td>
                  <td className={cellClass}>{dateLabel(row.sentAt)}</td>
                  <td className={cellClass + " font-semibold"}>{money(row.amount)}</td>
                  <td className={cellClass}><Status value={row.currentStatus} /></td>
                </>
              )}

              {section === "purchaseOrders" && (
                <>
                  <td className={cellClass + " font-semibold"}>{row.purchaseOrderReference}</td>
                  <td className={cellClass}>{row.quotationReference}</td>
                  <td className={cellClass}>{row.inquiryReference}</td>
                  <td className={cellClass}>{row.clientName}</td>
                  <td className={cellClass}>{dateLabel(row.receivedAt)}</td>
                  <td className={cellClass}>{dateLabel(row.validatedAt ?? row.rejectedAt)}</td>
                  <td className={cellClass + " font-semibold"}>{money(row.amount)}</td>
                  <td className={cellClass}>
                    {[
                      row.receivedInPeriod ? "Received" : "",
                      row.validatedInPeriod ? "Validated" : "",
                      row.rejectedInPeriod ? "Rejected" : ""
                    ].filter(Boolean).join(", ") || "\u2014"}
                  </td>
                  <td className={cellClass}><Status value={row.decisionStatus} /></td>
                </>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    {selected && (
      <SalesInquiryDrawer
        key={selected.id}
        row={selected}
        onClose={() => setSelectedId(null)}
      />
    )}
    </>
  );
}

type DailySalesBucket = Omit<
  Bucket, "month" | "monthToDate"
> & {
  date: string;
  partial: boolean;
};

type DailySalesReport = Report & {
  period: Report["period"] & {
    startAt: string;
    endExclusiveAt: string;
  };
  dailySeries: DailySalesBucket[];
};

function validDailySales(report: DailySalesReport) {
  const rows = report.dailySeries;
  const day = 86400000;
  const offset = 8 * 3600000;

  const start = Date.parse(report.period.startAt);
  const end = Date.parse(report.period.endExclusiveAt);

  if (
    !Array.isArray(rows) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    start !== Date.parse(
      report.period.month + "-01T00:00:00+08:00"
    ) ||
    rows.length !== Math.ceil((end-start)/day) ||
    rows.length < 1 ||
    rows.length > 31
  ) return false;

  if (!rows.every((row,index) => {
    const date = new Date(start + index * day + offset)
      .toISOString().slice(0,10);

    return row &&
      row.date === date &&
      row.date.startsWith(report.period.month + "-") &&
      row.partial === (start + (index+1)*day > end) &&
      validSummary(row);
  })) return false;

  const keys = [
    "inquiries",
    "quotationsSent",
    "purchaseOrdersReceived",
    "confirmedOrders",
    "purchaseOrdersRejected"
  ] as const;

  if (!keys.every(key =>
    rows.reduce((sum,row) => sum + row[key],0)
      === report.summary[key]
  )) return false;

  const cents = (value: string) => {
    const [whole,fraction=""] = value.split(".");
    return BigInt(whole)*100n +
      BigInt(fraction.padEnd(2,"0"));
  };

  return rows.reduce(
    (sum,row) => sum + cents(row.confirmedOrderValue),
    0n
  ) === cents(report.summary.confirmedOrderValue);
}

export function RealOwnerSales({ month }: { month: string }) {
  const range = "6";
  const section: Section = "inquiries";
  const [status, setStatus] = useState("");

  const [searchDraft, setSearchDraft] = useState("");
  const [search, setSearch] = useState("");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const [revision, setRevision] = useState(0);

  const [result, setResult] = useState<{
    key: string;
    scope: string;
    report: DailySalesReport;
  } | null>(null);

  const [failure, setFailure] = useState<{
    key: string;
    message: string;
  } | null>(null);

  const scope = JSON.stringify([
    month, range, section, search, status, page, pageSize
  ]);

  const requestKey = JSON.stringify([scope, revision]);

  useEffect(() => {
    const controller = new AbortController();

    const query = new URLSearchParams({
      month,
      months: range,
      section,
      page: String(page),
      pageSize: String(pageSize)
    });

    if (search) query.set("search", search);
    if (status) query.set("status", status);

    async function load() {
      try {
        const report = await api<DailySalesReport>(
          "/api/owner/analytics/sales/workflow-records?" + query.toString(),
          { signal: controller.signal }
        );

        if (controller.signal.aborted) return;

        const records = report.records;

        if (
          report.period.month !== month ||
          report.period.timezone !== "Asia/Manila" ||
          report.months !== Number(range) ||
          records.section !== section ||
          records.page !== page ||
          records.pageSize !== pageSize ||
          records.statusBasis !== "workflow_status" ||
          (records.status ?? "") !== status ||
          (records.search ?? "") !== search ||
          !validSummary(report.summary) ||
          !validDailySales(report) ||
          !validPipeline(report.pipeline) ||
          !validCount(records.total) ||
          !validCount(records.unfilteredTotal) ||
          records.total > records.unfilteredTotal ||
          !Array.isArray(report.series) ||
          report.series.at(-1)?.month !== month ||
          !report.series.every(validSummary) ||
          !Array.isArray(records.items) ||
          records.items.length > pageSize ||
          !records.items.every(row =>
            validRow(row, section) &&
            typeof row.workflowStatus?.label === "string" &&
            workflowOptions.some(([id]) =>
              id === row.workflowStatus?.id
            ) &&
            (!status || row.workflowStatus?.id === status)
          )
        ) {
          throw new Error("Sales reporting scope mismatch");
        }

        setResult({ key: requestKey, scope, report });
        setFailure(null);

      } catch {
        if (controller.signal.aborted) return;

        setFailure({
          key: requestKey,
          message: "Sales records could not be loaded or verified."
        });
      }
    }

    void load();

    return () => controller.abort();
  }, [month, range, section, search, status, page, pageSize, scope, requestKey]);

  const error = failure?.key === requestKey
    ? failure.message
    : "";

  const report =
    result?.report.period.month === month &&
    result.report.months === Number(range)
      ? result.report
      : null;

  const current =
    result?.scope === scope
      ? result.report.records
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

  const [activityMode, setActivityMode] =
    useState<"month" | "year">("month");

  const [activityMetrics, setActivityMetrics] =
    useState<Metric[]>(metricOptions.map(item => item.key));

  const [annualResult, setAnnualResult] = useState<{
    end: string;
    key: string;
    series: Bucket[];
  } | null>(null);

  const [annualFailure, setAnnualFailure] =
    useState<string | null>(null);

  const year = month.slice(0, 4);

  const latestMonth = new Date(
    Date.now() + 8 * 60 * 60 * 1000
  ).toISOString().slice(0, 7);

  const december = year + "-12";

  const yearEnd = december > latestMonth
    ? latestMonth
    : december;

  const annualKey = yearEnd + ":" + revision;

  useEffect(() => {
    if (activityMode !== "year") return;

    const controller = new AbortController();

    setAnnualFailure(null);

    const query = new URLSearchParams({
      month: yearEnd,
      months: "12"
    });

    async function loadAnnual() {
      try {
        const data = await api<
          Pick<Report, "period" | "months" | "series">
        >(
          "/api/owner/analytics/sales?" + query.toString(),
          { signal: controller.signal }
        );

        if (controller.signal.aborted) return;

        if (
          data.period.month !== yearEnd ||
          data.period.timezone !== "Asia/Manila" ||
          data.months !== 12 ||
          !Array.isArray(data.series) ||
          !data.series.every(validSummary)
        ) {
          throw new Error("Annual Sales scope mismatch");
        }

        const series = data.series.filter(
          row => row.month.startsWith(year + "-")
        );

        const expectedMonths = Array.from(
          { length: Number(yearEnd.slice(5)) },
          (_, index) =>
            year + "-" + String(index + 1).padStart(2, "0")
        );

        if (
          series.length !== expectedMonths.length ||
          series.some(
            (row, index) => row.month !== expectedMonths[index]
          )
        ) {
          throw new Error("Incomplete annual activity");
        }

        setAnnualResult({
          end: yearEnd,
          key: annualKey,
          series
        });

      } catch {
        if (!controller.signal.aborted) {
          setAnnualFailure(annualKey);
        }
      }
    }

    void loadAnnual();

    return () => controller.abort();

  }, [activityMode, year, yearEnd, annualKey]);

  const annualSeries = annualResult?.end === yearEnd
    ? annualResult.series
    : null;

  const annualError = annualFailure === annualKey;

  const annualBusy =
    activityMode === "year" &&
    annualResult?.key !== annualKey &&
    !annualError;

  const activeMetrics = metricOptions.filter(
    item => activityMetrics.includes(item.key)
  );

  const activityRows = activityMode === "month"
    ? (report?.dailySeries ?? []).map(row => ({
        ...row,
        month: month,
        monthToDate: row.partial
      }))
    : (annualSeries ?? []).map(row => ({
        ...row,
        date: null
      }));

  const activityPointWidth = 124;

  const chartData = activityRows.map(row => ({
    ...row,
    label: (
      row.date
        ? new Date(row.date + "T00:00:00Z")
            .toLocaleDateString("en-PH", {
              month: "short",
              day: "numeric",
              timeZone: "UTC"
            })
        : monthLabel(row.month)
    ) + (row.monthToDate ? "*" : "")
  }));

  const hasActivityRows = chartData.length > 0;

  const activityViewportRef = useRef<HTMLDivElement>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startScroll: number;
    dragging: boolean;
  } | null>(null);

  const [isActivityDragging, setIsActivityDragging] =
    useState(false);

  const activityChartHeight = 380;

  const annualMaximum = Math.max(
    0,
    ...chartData.flatMap(row =>
      metricOptions.map(item => Number(row[item.key]))
    )
  );

  const annualTickStep = Math.max(
    1, Math.ceil(annualMaximum / 4)
  );

  const annualAxisMax = annualTickStep * 4;

  const annualTicks = Array.from(
    { length: 5 },
    (_, index) => index * annualTickStep
  );

  useEffect(() => {
    dragRef.current = null;
    setIsActivityDragging(false);

    if (!hasActivityRows) return;

    const element = activityViewportRef.current;

    if (element) {
      element.scrollLeft =
        element.scrollWidth - element.clientWidth;
    }
  }, [activityMode, month, yearEnd, hasActivityRows]);

  function stopActivityDrag() {
    dragRef.current = null;
    setIsActivityDragging(false);
  }

  function toggleActivityMetric(key: Metric) {
    setActivityMetrics(previous => {
      if (previous.includes(key)) {
        return previous.length === 1
          ? previous
          : previous.filter(item => item !== key);
      }

      return [...previous, key];
    });
  }

  const totalPages = current
    ? Math.max(1, Math.ceil(current.total / pageSize))
    : 1;

  return (
    <div className="mx-auto flex w-[96%] max-w-none min-w-0 flex-col gap-5">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-syne text-2xl font-bold tracking-tight text-slate-900 xl:text-3xl">
            Sales Analytics
          </h2>

        </div>

        <div className="flex flex-wrap items-center gap-3">
          {report && (
            <time dateTime={report.generatedAt} className="font-dm text-xs text-slate-500">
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
      </div>

      {error && (
        <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-3 font-dm text-sm text-red-700">
          <AlertCircle size={18} />
          <span>
            {error}
            {report && " Showing the last verified totals for this reporting period."}
            {" Retrying automatically."}
          </span>
        </div>
      )}

      {!report && (
        <div role="status" className={panelClass + " font-dm text-sm text-slate-600"}>
          {error ? "Sales report unavailable." : "Loading verified Sales records..."}
        </div>
      )}

      {report && (
        <>
          <section aria-label="Sales Summary" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card
              label="Total Inquiries"
              value={String(report.summary.inquiries)}
              detail="Created in reporting period"
            />

            <Card
              label="Quotations Sent"
              value={String(report.summary.quotationsSent)}
              detail="Verified quotation sending activity"
            />

            <Card
              label="Confirmed Orders"
              value={String(report.summary.confirmedOrders)}
              detail="Validated purchase orders"
            />

            <Card
              label="Confirmed Order Value"
              value={money(report.summary.confirmedOrderValue)}
              detail="Gross validated quotation value"
            />
          </section>

          <div className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
          
<section
  className={panelClass + " flex flex-col"}
  aria-label="Sales Activity"
>
  <div className="flex flex-wrap items-start justify-between gap-3">
    <div>
      <h3 className="font-syne text-lg font-bold text-slate-900">
        Sales Activity
      </h3>

      <p className="mt-1 font-dm text-xs text-slate-500">
        {activityMode === "month"
          ? monthLabel(month) +
            (report.period.monthToDate ? " (MTD)" : "")
          : year + (yearEnd === latestMonth ? " (YTD)" : "")}
      </p>
    </div>

    <div className="inline-flex rounded-lg bg-slate-100 p-1">
      {(["month", "year"] as const).map(mode => (
        <button
          key={mode}
          type="button"
          aria-pressed={activityMode === mode}
          onClick={() => setActivityMode(mode)}
          className={
            "rounded-md px-4 py-1.5 font-dm text-xs font-semibold transition-colors " +
            (activityMode === mode
              ? "bg-white text-slate-900 shadow-sm"
              : "text-slate-500 hover:text-slate-900")
          }
        >
          {mode === "month" ? "Month" : "Year"}
        </button>
      ))}
    </div>
  </div>

  <div className="mt-5 flex flex-wrap gap-x-4 gap-y-2">
    {metricOptions.map(item => {
      const enabled = activityMetrics.includes(item.key);

      return (
        <button
          key={item.key}
          type="button"
          aria-pressed={enabled}
          disabled={enabled && activityMetrics.length === 1}
          onClick={() => toggleActivityMetric(item.key)}
          className={
            "flex items-center gap-1.5 rounded font-dm text-xs text-slate-600 focus-visible:ring-2 " +
            (enabled ? "" : "opacity-40 line-through")
          }
        >
          <span
            className="h-2.5 w-2.5 rounded-sm"
            style={{ backgroundColor: item.color }}
          />
          {item.label}
        </button>
      );
    })}
  </div>

  {activityMode === "year" && annualError && (
    <p role="alert" className="mt-4 font-dm text-xs text-red-600">
      Annual activity could not be refreshed.
      {annualSeries ? " Showing the last verified figures." : ""}
    </p>
  )}

  {chartData.length > 0 ? (
    <div className="mt-7 flex min-w-0 flex-1 items-start">

        <svg
          width="64"
          height={activityChartHeight}
          className="shrink-0 font-dm"
          aria-hidden="true"
        >
          {annualTicks.map(tick => (
            <text
              key={tick}
              x="54"
              y={334 - tick / annualAxisMax * 302 + 4}
              textAnchor="end"
              fontSize="12" fontWeight="600" fill="#334155"
            >
              {tick}
            </text>
          ))}
        </svg>

      <div
        ref={activityViewportRef}
        tabIndex={0}
        aria-label="Sales Activity. Drag or use arrow keys to navigate."
        className="w-0 min-w-0 flex-1 overflow-x-auto select-none rounded focus-visible:ring-2 [&::-webkit-scrollbar]:hidden"
        style={{
          scrollbarWidth: "none",
          overscrollBehaviorX: "contain",
          cursor: isActivityDragging ? "grabbing" : "grab"
        }}

        onPointerDownCapture={event => {
          if (
            event.pointerType !== "mouse" ||
            event.button !== 0
          ) return;

          dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startScroll: event.currentTarget.scrollLeft,
            dragging: false
          };
        }}

        onPointerMoveCapture={event => {
          const drag = dragRef.current;

          if (!drag || drag.pointerId !== event.pointerId) return;

          if ((event.buttons & 1) === 0) {
            stopActivityDrag();
            return;
          }

          const distance = event.clientX - drag.startX;

          if (!drag.dragging && Math.abs(distance) < 5) return;

          if (!drag.dragging) {
            drag.dragging = true;
            event.currentTarget.setPointerCapture(event.pointerId);
            setIsActivityDragging(true);
          }

          event.preventDefault();

          event.currentTarget.scrollLeft =
            drag.startScroll - distance;
        }}

        onPointerUp={stopActivityDrag}
        onPointerCancel={stopActivityDrag}
        onLostPointerCapture={stopActivityDrag}

        onPointerLeave={() => {
          if (!dragRef.current?.dragging) {
            stopActivityDrag();
          }
        }}

        onKeyDown={event => {
          if (
            event.key === "ArrowLeft" ||
            event.key === "ArrowRight"
          ) {
            event.preventDefault();

            event.currentTarget.scrollBy({
              left: event.key === "ArrowLeft" ? -activityPointWidth : activityPointWidth
            });
          }
        }}
      >
        <div
          style={{
            height: activityChartHeight,
            width: "100%",
            minWidth: chartData.length * activityPointWidth + 40
          }}
        >
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={chartData}
            barGap={3}
            barCategoryGap="20%"
            margin={{ top: 32, right: 20, bottom: 16, left: 20 }}
          >
            <CartesianGrid
              stroke="#B8C4D4"
              vertical={false}
              strokeDasharray="4 4"
            />

            <XAxis
              dataKey="label"
              height={30}
              tickLine={false}
              axisLine={false}
              interval={0}
              tick={{ fontSize: 12, fill: "#334155", fontWeight: 600 }}
            />

            <YAxis
              width={0}
              hide
              allowDecimals={false}
              domain={[0, annualAxisMax]}
              ticks={annualTicks}
              allowDataOverflow
              axisLine={false}
              tickLine={false}
            />

            <Tooltip
              active={isActivityDragging ? false : undefined}
              cursor={{ fill: "#F8FAFC" }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as
                  typeof chartData[number] | undefined;

                if (!active || !row) return null;

                return (
                  <div className="rounded-xl border border-slate-200 bg-white p-4 font-dm text-xs shadow-lg">
                    <p className="mb-3 font-bold text-slate-900">
                      {row.date
                        ? new Date(row.date + "T00:00:00Z")
                            .toLocaleDateString("en-PH", {
                              month: "long",
                              day: "numeric",
                              year: "numeric",
                              timeZone: "UTC"
                            })
                        : monthLabel(row.month)}
                      {row.monthToDate
                        ? row.date ? " (Today)" : " (MTD)"
                        : ""}
                    </p>

                    <div className="space-y-2">
                      {activeMetrics.map(item => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-6"
                        >
                          <span className="flex items-center gap-2 text-slate-600">
                            <span
                              className="h-2.5 w-2.5 rounded-sm"
                              style={{ backgroundColor: item.color }}
                            />
                            {item.label}
                          </span>

                          <strong>{row[item.key]}</strong>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              }}
            />

            {activeMetrics.map(item => (
              <Bar
                key={item.key}
                name={item.label}
                dataKey={item.key}
                fill={item.color}
                radius={[5, 5, 0, 0]}
                maxBarSize={22}
                label={false}
                isAnimationActive={false}
              />
            ))}
          </BarChart>
        </ResponsiveContainer>
        </div>
      </div>
    </div>
  ) : (
    <div
      role="status"
      className="flex min-h-[380px] flex-1 items-center justify-center font-dm text-sm text-slate-500"
    >
      {annualError
        ? "Annual Sales activity unavailable."
        : annualBusy
          ? "Loading annual activity..."
          : "No activity available."}
    </div>
  )}

  <div className="mt-auto border-t border-slate-100 pt-3">
    <p className="font-dm text-[11px] leading-relaxed text-slate-500">
      Quotation counts include sent revisions.
      {chartData.some(row => row.monthToDate)
        ? activityMode === "month" ? " * Today to date." : " * Month to date."
        : ""}
      {annualBusy && annualSeries ? " Refreshing..." : ""}
    </p>
  </div>
</section>

          <SalesPipeline pipeline={report.pipeline} />
          </div>

          <section
            id="owner-sales-records"
            className={panelClass}
            aria-label="Sales Records"
            aria-busy={busy}
          >
            <h3 className="font-syne text-lg font-bold text-slate-900">
              Sales Records
            </h3>

            <p className="mt-1 font-dm text-xs text-slate-500">
              Inquiries with activity in the reporting period. Status reflects the current workflow.
            </p>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="ml-auto flex min-w-0 flex-wrap items-center gap-3">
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
                  aria-label="Search Sales Records"
                  placeholder="Search inquiry or client..."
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

              <select
                aria-label="Filter workflow status"
                className={controlClass + " max-w-[280px]"}
                value={status}
                onChange={event => {
                  setStatus(event.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Statuses</option>
                {workflowOptions.map(([id,label]) => (
                  <option key={id} value={id}>{label}</option>
                ))}
              </select>

              <label className="flex items-center gap-2 font-dm text-xs text-slate-500">
                Rows
                <select
                  aria-label="Sales rows per page"
                  className={controlClass}
                  value={pageSize}
                  onChange={event => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                >
                  {[15, 25, 50].map(value => (
                    <option key={value} value={value}>{value}</option>
                  ))}
                </select>
              </label>
              </div>
            </div>

            {search && (
              <p className="mt-3 font-dm text-xs text-slate-500">
                Results for: <strong>{search}</strong>
              </p>
            )}

            {!current ? (
              <p role="status" className="py-10 text-center font-dm text-sm text-slate-500">
                {error ? "Sales records unavailable." : "Loading Sales records..."}
              </p>
            ) : current.items.length > 0 ? (
              <RecordTable section={section} items={current.items} />
            ) : (
              <div className="mt-4 flex flex-col items-center gap-2 rounded-lg border border-dashed border-slate-200 py-8 text-center">
                <FileText size={24} className="text-slate-400" />
                <p className="font-dm text-sm text-slate-600">
                  {page > 1
                    ? "No records on this page."
                    : search || status
                      ? "No matching Sales records."
                      : "No records for this reporting month."}
                </p>
              </div>
            )}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p className="font-dm text-xs text-slate-500">
                {current
                  ? current.total + " records" +
                    " \u00B7 Page " + page + " of " + totalPages +
                    (busy ? " \u00B7 Refreshing" : "")
                  : error ? "Records unavailable" : "Loading records"}
              </p>

              <div className="flex gap-2">
                <button
                  type="button"
                  aria-label="Previous Sales records page"
                  className={controlClass}
                  disabled={busy || !!error || page <= 1}
                  onClick={() => setPage(value => value - 1)}
                >
                  <ChevronLeft size={15} />
                </button>

                <button
                  type="button"
                  aria-label="Next Sales records page"
                  className={controlClass}
                  disabled={busy || !!error || page >= totalPages}
                  onClick={() => setPage(value => value + 1)}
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
export { SalesPipeline as OwnerSalesConversion, validPipeline as isOwnerSalesPipeline };
