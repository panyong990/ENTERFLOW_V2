import { useState, type ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import {
  ownerClientInquiriesPath, ownerInquiryRecordsPath,
  type OwnerHistoryPage, type OwnerInquiry, type OwnerInquiryRecords,
} from "../api/ownerClients";
import { api } from "../api/client";
import { formatWorkflowDate, formatWorkflowTimestamp } from "../workflowTimestamps.mjs";
import { AdminFeedback } from "./admin/AdminFeedback";
import { useOwnerReadResource } from "./owner/useOwnerReadResource";

const sections = {
  products: "Products",
  quotations: "Quotation revisions",
  "purchase-orders": "PO submissions",
  "job-orders": "Job Orders",
} as const;

function statusLabel(status: string | null) {
  const label = status?.replaceAll("_", " ");
  return label ? label[0].toUpperCase() + label.slice(1) : "Status unavailable";
}

function Pagination({ result, noun, onPage }: {
  result: OwnerHistoryPage<unknown>; noun: string; onPage: (page: number) => void;
}) {
  const first = (result.page - 1) * result.pageSize + 1;
  const end = Math.min(result.page * result.pageSize, result.total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
      <span>Showing {first}–{end} of {result.total} {noun}</span>
      <div className="flex items-center gap-2">
        <button type="button" disabled={result.page <= 1} onClick={() => onPage(result.page - 1)} className="rounded border border-slate-200 px-3 py-1.5 disabled:opacity-50">Previous</button>
        <button type="button" disabled={end >= result.total} onClick={() => onPage(result.page + 1)} className="rounded border border-slate-200 px-3 py-1.5 disabled:opacity-50">Next</button>
      </div>
    </div>
  );
}

function RecordLine({ title, children }: { title: string; children: ReactNode }) {
  return <div className="min-w-0 break-words rounded border border-slate-200 bg-white p-2 text-xs text-slate-600">
    <p className="font-semibold text-slate-900">{title}</p>
    {children}
  </div>;
}

const renderers = {
  products: (row: OwnerInquiryRecords["products"]) => {
    const dimensions = [["OD1", row.od1], ["OD2", row.od2], ["ID1", row.id1], ["ID2", row.id2],
      ["Height", row.height], ["Overall height", row.overallHeight]];
    const materials = [["Media", row.media], ["Filtration rating", row.filtrationRating],
      ["Inner core", row.innerCore], ["Outer core", row.outerCore], ["O-ring", row.oRing], ["Gasket", row.gasket]];
    return <RecordLine title={row.name || row.type || "Product name unavailable"}>
      <p>{row.name && row.type && `${row.type} · `}Quantity {row.quantity ?? "—"}</p>
      {(dimensions.some(([, value]) => value != null) || materials.some(([, value]) => value)) &&
        <dl className="mt-2 grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-2">
          {dimensions.map(([label, value]) => value != null && <div key={label}><dt className="inline font-medium">{label} </dt><dd className="inline">{value} mm</dd></div>)}
          {materials.map(([label, value]) => value && <div key={label}><dt className="inline font-medium">{label} </dt><dd className="inline">{value}</dd></div>)}
        </dl>}
    </RecordLine>;
  },
  quotations: (row: OwnerInquiryRecords["quotations"]) => <RecordLine title={row.reference}>
    <p>{row.revisionNumber != null && `Revision ${row.revisionNumber} · `}{row.isCurrent === null ? "Revision currentness unavailable" : row.isCurrent ? "Current revision" : "Past revision"}</p>
    <p>{statusLabel(row.status)} · {row.sentAt ? formatWorkflowTimestamp(row.sentAt) : formatWorkflowDate(row.issuedOn)}</p>
  </RecordLine>,
  "purchase-orders": (row: OwnerInquiryRecords["purchase-orders"]) => <RecordLine title={row.reference}>
    <p>Exact submission · Received {formatWorkflowDate(row.receivedOn, "—")}</p>
    {row.quotationReference && <p>Quotation {row.quotationReference}</p>}
    <p>Review status · {statusLabel(row.reviewStatus)}</p>
  </RecordLine>,
  "job-orders": (row: OwnerInquiryRecords["job-orders"]) => <RecordLine title={row.reference}>
    <p>Source PO submission {row.purchaseOrderReference}</p>
    <p>{statusLabel(row.status)} · {formatWorkflowDate(row.issuedOn)}</p>
    {row.productCount != null && <p>{row.productCount} product lines</p>}
  </RecordLine>,
};

function RecordPage<K extends keyof OwnerInquiryRecords>({ clientId, inquiryId, kind, render, enabled }: {
  clientId: string; inquiryId: string; kind: K; render: (record: OwnerInquiryRecords[K]) => ReactNode; enabled: boolean;
}) {
  const [page, setPage] = useState(1);
  const path = ownerInquiryRecordsPath(clientId, inquiryId, kind, page);
  const resource = useOwnerReadResource(
    path,
    enabled,
    signal => api<OwnerHistoryPage<OwnerInquiryRecords[K]>>(path, { signal }),
    { fallbackError: "Supporting records are unavailable." },
  );
  const { data } = resource;
  return <>
    <AdminFeedback
      loading={resource.loading && !data}
      error={resource.error}
      retry={resource.refresh}
    />
    {data?.total === 0 && <p className="text-xs text-slate-600">No {sections[kind].toLowerCase()} available.</p>}
    {data && data.total > 0 && <div className="space-y-2">
      <ul className="space-y-2">{data.items.map(row => <li key={row.id}>{render(row)}</li>)}</ul>
      {data.total > data.pageSize && <Pagination result={data} noun="records" onPage={setPage} />}
    </div>}
  </>;
}

function RecordSection<K extends keyof OwnerInquiryRecords>({ clientId, inquiryId, kind, render, enabled }: {
  clientId: string; inquiryId: string; kind: K; render: (record: OwnerInquiryRecords[K]) => ReactNode; enabled: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return <details className="rounded border border-slate-200 bg-slate-50 p-2"
    onToggle={event => {
      const isOpen = event.currentTarget.open;
      setExpanded(isOpen);
      if (isOpen) setOpened(true);
    }}>
    <summary className="cursor-pointer text-sm font-medium text-slate-800">{sections[kind]}</summary>
    {opened && <div className="mt-2"><RecordPage clientId={clientId} inquiryId={inquiryId} kind={kind} render={render} enabled={enabled && expanded} /></div>}
  </details>;
}

function InquiryCard({ clientId, inquiry }: { clientId: string; inquiry: OwnerInquiry }) {
  const [expanded, setExpanded] = useState(false);
  return <details className="group rounded-lg border border-slate-200 bg-white" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-start gap-2 p-3 [&::-webkit-details-marker]:hidden">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
          <span className="break-words font-syne text-sm font-bold text-[#1A2B4A]">{inquiry.reference}</span>
          {Number(inquiry.purchaseOrderCount) === 1 && inquiry.businessPurchaseOrderReference &&
            <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-600">{inquiry.businessPurchaseOrderReference}</span>}
        </div>
        <p className="mt-1 text-xs text-slate-700">{statusLabel(inquiry.status)}</p>
        <p className="mt-1 text-xs text-slate-600">
          {formatWorkflowTimestamp(inquiry.submittedAt)}
          {inquiry.productCount != null && ` · ${inquiry.productCount} product lines`}
        </p>
      </div>
      <ChevronDown size={16} aria-hidden className="shrink-0 text-slate-500 group-open:rotate-180" />
    </summary>
    <div className="space-y-2 border-t border-slate-200 p-3">
      {inquiry.businessPurchaseOrderReference && <p className="break-words text-xs text-slate-600">Business PO {inquiry.businessPurchaseOrderReference}</p>}
      <RecordSection clientId={clientId} inquiryId={inquiry.id} kind="products" render={renderers.products} enabled={expanded} />
      <RecordSection clientId={clientId} inquiryId={inquiry.id} kind="quotations" render={renderers.quotations} enabled={expanded} />
      <RecordSection clientId={clientId} inquiryId={inquiry.id} kind="purchase-orders" render={renderers["purchase-orders"]} enabled={expanded} />
      <RecordSection clientId={clientId} inquiryId={inquiry.id} kind="job-orders" render={renderers["job-orders"]} enabled={expanded} />
    </div>
  </details>;
}

export function OwnerClientHistory({ clientId }: { clientId: string }) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const path = ownerClientInquiriesPath(clientId, page, query);
  const resource = useOwnerReadResource(
    path,
    true,
    signal => api<OwnerHistoryPage<OwnerInquiry>>(path, { signal }),
    { fallbackError: "Client order history is unavailable." },
  );
  const result = resource.data;

  return (
    <section aria-label="Client order history" className="min-w-0 space-y-4 font-dm">
      <form className="flex flex-wrap items-center gap-2" onSubmit={event => {
        event.preventDefault();
        setQuery(draft.trim());
        setPage(1);
      }}>
        <input type="search" aria-label="Search transactions or orders" placeholder="Search by reference or product"
          value={draft} maxLength={254} onChange={event => setDraft(event.target.value)}
          className="min-w-0 flex-1 rounded-md border border-slate-200 px-3 py-2 text-sm" />
        <button type="submit" className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-3 py-2 text-sm">
          <Search size={14} aria-hidden /> Search
        </button>
        {(draft || query) && <button type="button" className="px-2 py-2 text-sm text-slate-600" onClick={() => {
          setDraft(""); setQuery(""); setPage(1);
        }}>Clear</button>}
      </form>
      <AdminFeedback
        loading={resource.loading && !result}
        error={resource.error}
        retry={resource.refresh}
      />
      {result?.total === 0 && <p className="text-sm text-slate-600">
        {query ? "No inquiries match your search." : "No order history is available for this client."}
      </p>}
      {result && result.total > 0 && <>
        <ul className="space-y-2">{result.items.map(inquiry => <li key={inquiry.id}><InquiryCard clientId={clientId} inquiry={inquiry} /></li>)}</ul>
        <Pagination result={result} noun="inquiries" onPage={setPage} />
      </>}
    </section>
  );
}
