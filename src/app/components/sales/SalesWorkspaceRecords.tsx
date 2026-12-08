import { useEffect, useRef, useState } from "react";
import type { Inquiry } from "../../store/orders";
import { stageLabel } from "../../store/orders";
import { formatWorkflowTimestamp as timestamp } from "../../workflowTimestamps.mjs";
import type { LiveInquiry } from "./useOriginalSalesAdapter";

export type CancellationCollection = "pending" | "cancelled";
export function SalesWorkspaceRecords({ section, pending, cancelled, completed, onApprove, onDecline, unavailable, busy, onView, collection, onCollectionChange, query, onQueryChange, targetId }: {
  section: "cancellations" | "completed"; pending: Inquiry[]; cancelled: Inquiry[]; completed: Inquiry[];
  onApprove: (inquiry: Inquiry) => void; onDecline: (inquiry: Inquiry) => void;
  unavailable?: string; busy?: boolean; onView?: (inquiry: Inquiry) => void;
  collection: CancellationCollection; onCollectionChange: (value: CancellationCollection) => void;
  query: string; onQueryChange: (value: string) => void; targetId?: string;
}) {
  const [page, setPage] = useState(1);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const appliedTarget = useRef<string | null>(null);
  const isPending = section === "cancellations" && collection === "pending";
  const isCancelled = section === "cancellations" && collection === "cancelled";
  const source = section === "completed" ? completed : isPending ? pending : cancelled;
  const needle = query.trim().toLowerCase();
  const rows = source.filter(row => !needle || [row.code, row.clientName, row.poNumber, row.joNumber, row.pendingCancellation?.reason, row.archiveNote,
    ...((row as LiveInquiry).salesDetail?.quotations ?? []).map((q: any) => q.revisionDisplayReference || q.reference),
  ].some(value => value?.toLowerCase().includes(needle)));
  const pages = Math.max(1, Math.ceil(rows.length / 5)), currentPage = Math.min(page, pages);
  useEffect(() => { setPage(1); }, [section, collection, query]);
  const identities = source.map(row => row.id).join(",");
  useEffect(() => {
    if (!targetId) { appliedTarget.current = null; return; }
    if (appliedTarget.current === targetId) return;
    const index = rows.findIndex(row => row.id === targetId);
    if (index < 0) return;
    appliedTarget.current = targetId;
    setPage(Math.floor(index / 5) + 1);
    setExpanded(current => new Set([...current, targetId]));
  }, [targetId, identities, query, collection]);
  return <section className="sales-cancellation-records px-4 py-5 sm:px-8" aria-labelledby="sales-records-title">
    <style>{`
      .sales-cancellation-records, .sales-cancellation-records * {font-family:Inter,"Segoe UI",sans-serif!important;font-size:12px!important;font-weight:400;line-height:18px;}
      .sales-cancellation-records h2 {font-size:14px!important;font-weight:700!important;}
      .sales-cancellation-records button {font-size:12px!important;font-weight:600!important;line-height:18px!important;}
      .sales-cancellation-records .order-reference {font-size:13px!important;font-weight:700!important;}
      .sales-cancellation-records .status-badge {font-size:11px!important;font-weight:600!important;}
      .sales-cancellation-records .record-company {font-size:13px!important;font-weight:600!important;}
      .sales-cancellation-records select {font-size:12px!important;}
      .sales-cancellation-records .record-reason {white-space:pre-wrap;overflow-wrap:anywhere;}
    `}</style>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <div><h2 id="sales-records-title">{section === "completed" ? "Completed" : "Cancellations"}</h2><span className="text-slate-500">{unavailable ? "Unavailable" : `${rows.length} records`}</span></div>
      {section === "cancellations" && <select aria-label="Cancellation collection" value={collection} onChange={event => onCollectionChange(event.target.value as CancellationCollection)} className="rounded-md border border-slate-200 bg-white px-3 py-2"><option value="pending">Pending Requests</option><option value="cancelled">Cancelled Orders</option></select>}
    </div>
    <input type="search" aria-label="Search cancellation records" placeholder="Search orders..." value={query} onChange={event => onQueryChange(event.target.value)} className="mb-3 w-full max-w-md rounded-md border border-slate-200 bg-white px-3 py-2" />
    {!rows.length ? <p role="status" className="rounded-lg border border-slate-200 bg-white p-5 text-slate-500">{unavailable || (isPending ? "No pending cancellation requests." : isCancelled ? "No cancelled orders found." : "No completed orders found.")}</p> : <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {rows.slice((currentPage - 1) * 5, currentPage * 5).map(inquiry => {
        const isOpen = expanded.has(inquiry.id), history = inquiry.cancellationHistory ?? [];
        const approved = [...history].reverse().find(request => request.resolution === "approved");
        return <article key={inquiry.id} className="min-w-0 rounded-lg border border-slate-200 bg-white p-4">
          <button type="button" aria-expanded={isOpen} aria-label={`Expand ${inquiry.code}`} className="flex w-full items-start justify-between gap-2 text-left" onClick={() => setExpanded(current => { const next = new Set(current); if (next.has(inquiry.id)) next.delete(inquiry.id); else next.add(inquiry.id); return next; })}>
            <span className="order-reference text-slate-800">{inquiry.code}</span><span className={`status-badge rounded-full px-2 py-0.5 ${isPending ? "bg-amber-50 text-amber-800" : isCancelled ? "bg-red-50 text-red-800" : "bg-green-50 text-green-800"}`}>{isPending ? "Pending" : isCancelled ? "Cancelled" : "Completed"}</span>
          </button>
          <p className="record-company mt-2 text-slate-900">{inquiry.clientName}</p>
          <p className="mt-1 text-slate-500">Order status: {(inquiry as LiveInquiry).salesRecord?.stageLabel || stageLabel[inquiry.stage] || inquiry.stage}</p>
          {inquiry.poNumber && <p className="mt-1 text-slate-600">PO: {inquiry.poNumber}</p>}
          {isPending && inquiry.pendingCancellation && <div className="mt-2 text-slate-700"><p className="record-reason">Reason: {inquiry.pendingCancellation.reason}</p><p className="mt-1">Requested {timestamp(inquiry.pendingCancellation.requestedAt)} · by {inquiry.pendingCancellation.requestedBy === "client" ? "Client" : "Management"}</p></div>}
          {isCancelled && <div className="mt-2 text-slate-700"><p className="record-reason">Reason: {inquiry.archiveNote || approved?.reason || "Not recorded"}</p><p className="mt-1">Cancelled {timestamp(inquiry.archiveDate || approved?.resolvedAt)}</p>{inquiry.cancellationType && <p>{inquiry.cancellationType === "direct" ? "Direct Client cancellation" : "Sales-approved request"}</p>}</div>}
          {isOpen && <div className="mt-3 border-t border-slate-100 pt-3 text-slate-600">
            <p>Submitted {timestamp(inquiry.submittedDate)}</p><p>{(inquiry as LiveInquiry).salesRecord && !(inquiry as LiveInquiry).salesDetail ? "Product details unavailable" : `${inquiry.products.length} product(s)`}</p>
            {inquiry.joNumber && <p>JO: {inquiry.joNumber}</p>}
            {inquiry.deliveredDate && <p>Delivered {timestamp(inquiry.deliveredDate)}</p>}
            {history.map((request, index) => <div key={index} className="mt-2"><p>Cancellation {request.resolution} · {timestamp(request.resolvedAt || request.requestedAt)}</p><p className="record-reason">{request.reason}</p>{request.response && <p className="record-reason">Decision: {request.response}</p>}</div>)}
            {onView && <button type="button" className="mt-2 text-red-700 underline" onClick={() => onView(inquiry)}>View documents &amp; history</button>}
          </div>}
          {isPending && <div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => onApprove(inquiry)} className="rounded-md bg-emerald-600 px-3 py-1.5 text-white">Approve Cancellation</button><button type="button" disabled={busy} onClick={() => onDecline(inquiry)} className="rounded-md border border-red-200 px-3 py-1.5 text-red-700">Reject Request</button></div>}
        </article>;
      })}
    </div>}
    {rows.length > 5 && <div aria-label="Cancellation pagination" className="mt-4 flex flex-wrap items-center justify-between gap-2 text-slate-600"><span>Showing {(currentPage - 1) * 5 + 1}–{Math.min(currentPage * 5, rows.length)} of {rows.length}</span><div className="flex gap-2"><button type="button" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)} className="rounded border px-3 py-1.5">Previous</button><span>Page {currentPage} of {pages}</span><button type="button" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)} className="rounded border px-3 py-1.5">Next</button></div></div>}
  </section>;
}
