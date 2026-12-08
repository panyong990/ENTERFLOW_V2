import { useRef, useState } from 'react';
import type { Inquiry } from '../../store/orders';
import type { LiveInquiry } from './useOriginalSalesAdapter';
import { ModalShell } from './QuotationModalShell';
import { OrderDetail } from './SalesDocumentSections';
import { useSalesHistorySnapshot } from './useSalesHistorySnapshot';
import { formatWorkflowTimestamp as timestamp } from '../../workflowTimestamps.mjs';

type Decision = 'approved' | 'declined';
type Request = { id: string; kind?: string; status: string; requestedAt?: string; reason?: string; requesterName?: string; requestedByName?: string; requestedBy?: string };
export function SalesCancellationReview({ inquiry, onClose, onDecision, actionError }: { inquiry: Inquiry; onClose: () => void; onDecision: (decision: Decision, reason: string, requestId: string) => Promise<boolean>; actionError?: string }) {
  const selected = inquiry as LiveInquiry;
  const demo = !selected.salesRecord;
  const [requestId] = useState(() => demo ? inquiry.id : ((selected.salesDetail?.requests ?? selected.salesRecord?.pipelineRequests ?? []) as Request[]).find(request => request.kind === 'cancellation' && request.status === 'pending')?.id);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const history = useSalesHistorySnapshot(!demo, inquiry.id);
  const detail = history.data?.detail;
  const request: Request | undefined = demo ? inquiry.pendingCancellation ? { ...inquiry.pendingCancellation, id: inquiry.id, status: 'pending' } : undefined : (detail?.requests as Request[] | undefined)?.find(row => row.kind === 'cancellation' && row.id === requestId);
  const eligible = Boolean(request && request.status === 'pending' && (demo || detail?.id === inquiry.id && detail.clientId === selected.salesRecord.clientId) && !history.error && !history.loading && !saving);
  const close = () => { if (!lock.current) onClose(); };
  const confirm = async () => {
    if (lock.current || !eligible || !decision || !requestId) return;
    if (decision === 'declined' && (!reason.trim() || !reason.isWellFormed() || [...reason.trim()].length > 5000)) { setError('Enter a decision reason of 1 to 5000 Unicode characters.'); return; }
    lock.current = true; setSaving(true); setError('');
    try {
      if (await onDecision(decision, reason, requestId)) onClose();
      else setError('The decision could not be confirmed. Check the latest order history before retrying.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The decision could not be confirmed.'); }
    finally { lock.current = false; setSaving(false); }
  };
  const button = 'rounded-md border px-3 py-1.5 disabled:opacity-50';
  return <div className="sales-cancellation-review"><style>{`
    .sales-cancellation-review,.sales-cancellation-review *{font-family:Inter,"Segoe UI",sans-serif!important;font-size:13px!important;line-height:18px;overflow-wrap:anywhere}
    .sales-cancellation-review h3{font-size:13px!important;font-weight:600!important}
    .sales-cancellation-review [role="dialog"] > div:first-child h3{font-size:18px!important;font-weight:700!important}
    .sales-cancellation-review button{font-size:12px!important;font-weight:600!important;line-height:18px!important}
  `}</style><ModalShell title="Review Cancellation Request" subtitle={`${inquiry.code} · ${inquiry.clientName}`} onClose={close} size="lg" footer={<div className="flex flex-col gap-2">
    {decision ? <><p role="status">{decision === 'approved' ? 'Approve this recorded cancellation request? Eligibility will be checked again before saving.' : "Reject this cancellation request and retain the order's current workflow status."}</p><div className="flex justify-end"><button type="button" className={button + ' whitespace-nowrap bg-[#1A2B4A] text-white'} disabled={!eligible || decision === 'declined' && !reason.trim()} onClick={() => void confirm()}>{saving ? 'Saving...' : 'Confirm decision'}</button></div></> : <div className="flex flex-wrap justify-end gap-2"><button type="button" disabled={!eligible} className={button + ' border-red-200 text-red-700'} onClick={() => setDecision('declined')}>Reject Request</button><button type="button" disabled={!eligible} className={button + ' bg-emerald-600 text-white'} onClick={() => setDecision('approved')}>Approve Cancellation</button></div>}
  </div>}>
    {history.loading && <p role="status">Loading cancellation request and order…</p>}
    {history.error && <p role="alert">{history.error} <button type="button" className="underline" onClick={() => void history.refresh()}>Retry review</button></p>}
    {detail && !request && <p role="alert">The selected cancellation request is unavailable. Reopen the current request before deciding.</p>}
    {request && <section aria-label="Cancellation request information" className="space-y-2 rounded-md border border-slate-200 p-4">
      <p>Inquiry: {detail?.reference ?? inquiry.code} · Company: {detail?.companyName ?? inquiry.clientName}</p><p>Order status: {detail?.stageLabel ?? inquiry.stage} · Request status: {request.status}</p>
      <p>Requested: {timestamp(request.requestedAt)} · Requester: {(request as any).requesterName || (request as any).requestedByName || (request as any).requestedBy || inquiry.pendingCancellation?.requestedBy || 'Not recorded'}</p>
      <p className="whitespace-pre-wrap">{request.reason || 'Reason unavailable'}</p>
    </section>}
    {demo && <section aria-label="Associated order information" className="mt-4 space-y-3">{inquiry.products.map(product => <details key={product.id}><summary>{product.filterName || product.type} · Qty {product.qty}</summary>{Object.entries(product).filter(([key, value]) => !['id', 'qty', 'filterName', 'type'].includes(key) && typeof value === 'string' && value).map(([key, value]) => <p key={key}>{key}: {String(value)}</p>)}</details>)}</section>}
    {history.data && <OrderDetail embedded readOnly detail={detail ?? null} loading={history.loading} error="" backgroundError={history.error} historySnapshot={history.data} retry={history.refresh} onClose={close} />}
    {decision === 'declined' && <label className="mt-3 block">Decision reason<textarea autoFocus aria-label="Cancellation decision reason" value={reason} onChange={event => setReason(event.target.value)} disabled={saving} className="form-input mt-1" /></label>}
    {error && <div role="alert" className="mt-3 text-red-700">{actionError || error}<button type="button" className="ml-2 underline" disabled={saving} onClick={() => void history.refresh()}>Check latest request</button></div>}
  </ModalShell></div>;
}
