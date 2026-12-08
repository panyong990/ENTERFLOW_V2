import { useRef, useState } from "react";
import { ModalShell } from "./QuotationModalShell";
import { QuotationHistoryPanel } from "./QuotationHistoryPanel";
import { QuotationCard } from "./SalesDocumentSections";
import { useSalesReadResource } from "./useSalesReadResource";
import { getSalesOrder, mapSalesOrder } from "../../api/salesOrders.js";
import { reviewSalesQuotationRevision, mapSalesQuotation } from "../../api/salesOrderDocuments.js";
import { formatWorkflowTimestamp as timestamp } from "../../workflowTimestamps.mjs";
import { quotationMoney } from "../../../../shared/quotationPricing.mjs";
import { uncertainWrite } from "./cancellationModel.mjs";
import { reconcileRevisionRequests } from "./revisionRequests.mjs";
import { useSession } from "../../store/session";
import type { LiveInquiry } from "./useOriginalSalesAdapter";
import type { SalesOrderDetail } from "../useSalesOrders";
import type { SalesQuotation } from "../useSalesOrderDocuments";

type Request = { id: string; quotationId?: string; quotationReference?: string; quotationDisplayReference?: string; revisionNumber?: number; reason?: string; status?: string; requestedAt?: string; decidedAt?: string; reviewNote?: string; requesterName?: string; requestedByName?: string; fulfilled?: boolean | number };
type Decision = "approved" | "rejected";
const unresolved = new Map<string, { decision: Decision; response: string; quotationId?: string }>();
const button = "rounded-md border px-3 py-1.5 disabled:opacity-50";
const typography = `.sales-revision-ui,.sales-revision-ui *{font-family:Inter,"Segoe UI",sans-serif!important;font-size:12px!important;line-height:18px;overflow-wrap:anywhere}.sales-revision-ui button{font-size:12px!important;font-weight:600!important;line-height:18px!important}.sales-revision-ui h3{font-size:18px!important;font-weight:700!important}.sales-revision-ui .revision-heading{font-size:13px!important;font-weight:600!important}.sales-revision-ui .revision-badge{font-size:11px!important;font-weight:600!important}.sales-revision-ui textarea{font-size:13px!important}`;

export function SalesRevisionRequests({ inquiry, onSaved, showHistory = true }: { inquiry: LiveInquiry; onSaved: () => void; showHistory?: boolean }) {
  const [review, setReview] = useState<Request | null>(null);
  const requests = reconcileRevisionRequests(inquiry.revisionRequests, inquiry.salesDetail?.revisionRequests) as Request[];
  const pending = showHistory ? requests.filter(request => request.status === "pending") : [];
  const history = showHistory ? requests.filter(request => request.status !== "pending") : [];
  return <div className="sales-revision-ui min-w-0"><style>{typography}</style>
    {pending.map(request => <div key={request.id} data-pending-revision={request.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white p-3">
      <div><span className="revision-badge rounded bg-amber-50 px-2 py-0.5 text-amber-900">Revision Requested</span><p className="mt-1 text-slate-500">{timestamp(request.requestedAt)}</p></div>
      <button type="button" className={button + " border-[#1A2B4A] bg-[#1A2B4A] text-white"} onClick={() => setReview(request)}>Review Request</button>
    </div>)}
    {history.length > 0 && <QuotationHistoryPanel neutral label="Revision History">{history.map(request => <div key={request.id} className="mt-2 text-slate-600"><p className="revision-heading">{request.quotationDisplayReference || request.quotationReference || "Quotation"} · {request.status === "rejected" ? "Revision Request Rejected" : request.status === "approved" && !Number(request.fulfilled) ? "Preparing Revised Quotation" : "Processed"}</p><p>{timestamp(request.decidedAt || request.requestedAt)}</p><button type="button" className="mt-1 text-slate-700 underline" onClick={() => setReview(request)}>View request</button></div>)}</QuotationHistoryPanel>}
    {review && <RevisionReviewDialog inquiry={inquiry} selected={review} onClose={() => setReview(null)} onSaved={onSaved} />}
  </div>;
}

function RevisionReviewDialog({ inquiry, selected, onClose, onSaved }: { inquiry: LiveInquiry; selected: Request; onClose: () => void; onSaved: () => void }) {
  const session = useSession();
  const key = JSON.stringify([session.userId, inquiry.id, selected.id]);
  const [response, setResponse] = useState(unresolved.get(key)?.response ?? "");
  const [uncertain, setUncertain] = useState(unresolved.has(key));
  const [confirmation, setConfirmation] = useState<Decision | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const remote = useSalesReadResource<SalesOrderDetail>(`sales-revision-review:${inquiry.id}:${selected.id}`, true, async signal => {
    const result = mapSalesOrder(await getSalesOrder(inquiry.id, signal)) as SalesOrderDetail;
    if (result.id !== inquiry.id || result.clientId !== inquiry.salesRecord.clientId || !Array.isArray(result.revisionRequests) || !Array.isArray(result.quotations)) throw new Error("Revision review records could not be confirmed.");
    return result;
  });
  const request = remote.data?.revisionRequests?.find(row => row.id === selected.id) as Request | undefined;
  const quote = (remote.data?.quotations as SalesQuotation[] | undefined)?.find(row => row.id === request?.quotationId);
  const close = () => { if (!lock.current) onClose(); };
  const decide = async () => {
    if (lock.current || uncertain || !confirmation || !request || !quote) return;
    if (!response.isWellFormed() || response.length > 5000 || confirmation === "rejected" && !response.trim()) { setError("Enter a recorded Sales response (required for rejection, at most 5000 characters)."); return; }
    lock.current = true; setSaving(true); setError("");
    try {
      const latest = mapSalesOrder(await getSalesOrder(inquiry.id)) as SalesOrderDetail;
      const actual = latest.revisionRequests?.find(row => row.id === selected.id);
      if (latest.id !== inquiry.id || latest.clientId !== inquiry.salesRecord.clientId || actual?.status !== "pending" || actual.quotationId !== request.quotationId || selected.quotationId && actual.quotationId !== selected.quotationId) throw new Error("This request changed or was already decided. Reload the current review before proceeding.");
      const outcome = await reviewSalesQuotationRevision(inquiry.id, selected.id, { decision: confirmation, quotationId: actual.quotationId, ...(confirmation === "rejected" ? { reason: response.trim() } : response.trim() ? { reviewNote: response.trim() } : {}) });
      if (outcome?.id !== selected.id || outcome.quotationId !== actual.quotationId || outcome.status !== confirmation) throw Object.assign(new Error("The revision decision response could not be confirmed."), { code: "INVALID_RESPONSE" });
      onSaved(); onClose();
    } catch (cause) {
      if (uncertainWrite(cause)) { unresolved.set(key, { decision: confirmation, response: response.trim(), quotationId: request.quotationId }); setUncertain(true); }
      setError(cause instanceof Error ? cause.message : "The revision decision could not be confirmed.");
    } finally { lock.current = false; setSaving(false); }
  };
  const reconcile = async () => {
    if (lock.current) return;
    lock.current = true; setSaving(true);
    try {
      const latest = await getSalesOrder(inquiry.id) as SalesOrderDetail;
      const actual = latest.revisionRequests?.find(row => row.id === selected.id) as Request | undefined;
      const expected = unresolved.get(key);
      if (latest.id === inquiry.id && latest.clientId === inquiry.salesRecord.clientId && actual?.quotationId === expected?.quotationId && actual?.status === expected?.decision && (actual?.reviewNote ?? "") === expected?.response) { unresolved.delete(key); onSaved(); onClose(); }
      else setError("No matching completed decision is confirmed. Submission remains disabled; check again before proceeding.");
    } catch { setError("The authoritative decision is unavailable. Submission remains disabled."); }
    finally { lock.current = false; setSaving(false); }
  };
  const canDecide = request?.status === "pending" && Boolean(quote && ["sent", "expired"].includes(quote.status) && quote.isCurrent !== false && quote.isCurrent !== 0 && quote.isLatestRevision !== false) && remote.data?.stageCode === "quotation" && !remote.data.purchaseOrders?.length && !remote.data.requests?.some((row: any) => row.kind === "cancellation" && row.status === "pending") && !remote.error && !saving && !uncertain;
  return <div className="sales-revision-ui"><ModalShell title="Review Quotation Revision" subtitle={inquiry.code} onClose={close} footer={<div className="flex flex-wrap items-center justify-end gap-2">
    <button type="button" className={button + " border-slate-200 text-slate-700"} disabled={saving} onClick={close}>Close</button>
    {confirmation && !uncertain ? <><span role="status">Confirm {confirmation === "approved" ? "approval to prepare a revision" : "rejection of this request"}?</span><button type="button" disabled={saving} className={button} onClick={() => setConfirmation(null)}>Back</button><button type="button" disabled={!canDecide} className={button + " bg-[#1A2B4A] text-white"} onClick={() => void decide()}>Confirm decision</button></> : !uncertain && <><button type="button" disabled={!canDecide} className={button + " border-red-200 text-red-700"} onClick={() => { if (!response.trim()) { setError("A Sales response is required when rejecting."); return; } setError(""); setConfirmation("rejected"); }}>Reject Request</button><button type="button" disabled={!canDecide} className={button + " bg-[#1A2B4A] text-white"} onClick={() => { setError(""); setConfirmation("approved"); }}>Approve Request</button></>}
  </div>}>
    {remote.loading && <p role="status">Loading current revision request…</p>}
    {remote.error && <p role="alert">{remote.error} <button type="button" className="underline" onClick={() => void remote.refresh()}>Retry review</button></p>}
    {remote.data && !request && <p role="alert">This request is unavailable for this order.</p>}
    {request && <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2"><p>Inquiry: {inquiry.code}</p><p>Company: {remote.data?.companyName}</p>{(request.requesterName || request.requestedByName) && <p>Requester: {request.requesterName || request.requestedByName}</p>}<p>Quotation: {quote?.revisionDisplayReference || quote?.reference || request.quotationDisplayReference || request.quotationReference || "Unavailable"}</p><p>Revision: {quote?.revisionNumber ?? request.revisionNumber ?? "Unavailable"}</p><p>Amount: {quotationMoney(quote?.totalAmount)}</p><p>Requested: {timestamp(request.requestedAt)}</p><p>Status: {request.status}</p></div>
      <section aria-label="Client revision request" className="whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-3">{request.reason}</section>
      <p className="text-slate-600">Approval agrees to prepare a revised quotation. Sales must explicitly review and enter any new pricing or terms.</p>
      {quote && <QuotationCard quotation={mapSalesQuotation(quote)} client={{ clientName: remote.data?.companyName || inquiry.clientName, contactPerson: remote.data?.contactPerson || "Unavailable" }} previewOnly renderPreviewTrigger={open => <button type="button" className={button} onClick={open}>View Quotation</button>} />}
      {request.reviewNote && <p className="whitespace-pre-wrap">Recorded Sales response: {request.reviewNote} · {timestamp(request.decidedAt)}</p>}
      <label className="block">Sales response<textarea aria-label="Sales response" className="mt-1 w-full rounded-md border border-slate-200 p-2" rows={4} disabled={saving || uncertain || request.status !== "pending"} value={response} onChange={event => setResponse(event.target.value)} /></label>
    </div>}
    {error && <p role="alert" className="mt-3 text-red-700">{error}</p>}
    {uncertain && <div role="alert" className="mt-3 rounded border border-amber-200 p-3">The previous decision is unconfirmed. Further submission is disabled.<button type="button" disabled={saving} className={button + " mt-2"} onClick={() => void reconcile()}>Check recorded decision</button></div>}
  </ModalShell></div>;
}
