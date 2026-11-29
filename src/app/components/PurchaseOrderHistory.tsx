import { formatWorkflowDate, formatWorkflowTimestamp, purchaseOrderFileUploadedAt } from '../workflowTimestamps.mjs';
import { ChevronDown } from 'lucide-react';

type POHistoryFile = { id: string; purchaseOrderId?: string | null; originalFilename?: string | null; state?: string | null; mimeType?: string | null; sizeBytes?: number | string | null; uploadedAt?: string | null };

export interface POHistoryRecord {
  id: string;
  reference: string;
  businessReference?: string;
  legacyReference?: string;
  status?: string;
  decisionReason?: string | null;
  decidedAt?: string | null;
  submittedAt?: string | null;
  submissionNumber?: number;
  uploadedAt?: string | null;
  fileId?: string | null;
  acceptedQuotationReference?: string | null;
  acceptedQuotationDisplayReference?: string;
  receivedAt?: string | null;
  clearedAt?: string | null;
  decisions?: { status: string; reason: string | null; decidedAt: string | null }[];
  files?: POHistoryFile[];
  submissions?: POHistoryRecord[];
}

export function purchaseOrderStatusLabel(status?: string) {
  return status === 'rejected' ? 'Rejected' : status === 'validated' ? 'Approved'
    : status === 'received' || status === 'pending' ? 'Pending Sales Review' : status || 'Status unavailable';
}
// Both portals render the same read-only, submission-scoped decision history.
// Only safe response fields are rendered; identifiers are used solely in links.
export function PurchaseOrderHistory({ purchaseOrder, scope, compact = false, collapsible = false, archivedAccess = false, onPreview }: { purchaseOrder?: POHistoryRecord | null; scope: 'client' | 'sales'; compact?: boolean; collapsible?: boolean; archivedAccess?: boolean; onPreview?: (submission: POHistoryRecord, file: POHistoryFile) => void }) {
  if (!purchaseOrder) return null;
  const recorded = purchaseOrder.submissions?.filter(Boolean) ?? [];
  // The response lists submissions from earliest to latest, by database PO ID.
  const numbered = (recorded.length || compact ? recorded : [purchaseOrder])
    .map((submission, index) => ({ submission, number: submission.submissionNumber ?? index + 1 }));
  const submissions = compact ? numbered.sort((left, right) => right.number - left.number) : numbered;
  if (archivedAccess && !submissions.some(({ submission }) => submission.id !== purchaseOrder.id)) return null;
  const visibleSubmissions = archivedAccess ? submissions.filter(({ submission }) => submission.id !== purchaseOrder.id) : submissions;
  const reference = purchaseOrder.businessReference || purchaseOrder.reference;
  const title = <>{archivedAccess ? 'View earlier PO submissions' : 'PO submission history'}{!compact && ` · ${reference}`}</>;
  const sectionClass = 'mt-3 rounded-lg border border-slate-200 p-3 text-xs';
  const history = <>
    {submissions.length === 0 && <p className="mt-2 text-slate-500">No submission history is available.</p>}
    <ol className="mt-2 space-y-3">
      {visibleSubmissions.map(({ submission, number }) => {
        const decisions = submission.decisions?.length ? submission.decisions
          : ['rejected', 'validated'].includes(submission.status ?? '')
            ? [{ status: submission.status!, reason: submission.decisionReason ?? null, decidedAt: submission.decidedAt ?? null }] : [];
        const submitted = formatWorkflowTimestamp(submission.submittedAt);
        const summary = <>
          <b>{(compact ? submission.reference : reference) || reference} · Submission {number}</b>
          <span className={submission.status === 'rejected' ? 'ml-2 font-semibold text-red-700' : submission.status === 'validated' ? 'ml-2 font-semibold text-green-700' : 'ml-2 text-slate-600'}>{purchaseOrderStatusLabel(submission.status)}</span>
          {submission.id === purchaseOrder.id && <span className="ml-2 text-slate-600">Latest</span>}
          {compact && <span className="mt-1 block text-slate-500">Submitted: {submitted}</span>}
        </>;
        const content = <>
          {!compact && <p className="mt-1 text-slate-500">Submitted: {submitted}</p>}
          {compact && <div className="mt-2 space-y-1 text-slate-600">
            {(submission.acceptedQuotationDisplayReference || submission.acceptedQuotationReference) && <p title={submission.acceptedQuotationReference ?? undefined}>Accepted quotation: {submission.acceptedQuotationDisplayReference || submission.acceptedQuotationReference}</p>}
            {submission.receivedAt && <p>Received: {formatWorkflowDate(submission.receivedAt)}</p>}
            {submission.clearedAt && <p>Cleared: {formatWorkflowTimestamp(submission.clearedAt)}</p>}
          </div>}
          {decisions.map((decision, decisionIndex) => <div key={decisionIndex} className="mt-2">
            <p className="text-slate-600">{purchaseOrderStatusLabel(decision.status)} · {formatWorkflowTimestamp(decision.decidedAt)}</p>
            {decision.status === 'rejected' && <p className="mt-1 whitespace-pre-wrap rounded bg-red-50 p-2 text-red-800"><b>Rejection reason: </b>{decision.reason?.trim() || 'Rejection reason was not recorded for this earlier submission.'}</p>}
          </div>)}
          {submission.files?.filter(file => file && (file.purchaseOrderId === submission.id || compact && !file.purchaseOrderId)).map((file, index) => {
            const canOpen = file.purchaseOrderId === submission.id && /^[1-9]\d{0,19}$/.test(file.id ?? '') && /^[1-9]\d{0,19}$/.test(submission.id) &&
              (!file.state || file.state === 'available');
            if (!compact && !canOpen) return null;
            return <div key={file.id || index} className="mt-2">
              {canOpen
                ? <a className="block font-semibold text-blue-700 underline" target="_blank" rel="noreferrer"
                    href={`/api/documents/${scope}/purchase-order-files/${encodeURIComponent(file.id)}?purchaseOrderId=${encodeURIComponent(submission.id)}`}>View / Download {file.originalFilename || 'submitted PO'}</a>
                : <p>{file.originalFilename || 'Submitted PO'} · Preview unavailable</p>}
              {canOpen && onPreview && <button type="button" className="font-semibold text-blue-700 underline"
                onClick={() => onPreview(submission, file)}>Preview upload</button>}
              {compact && <p className="text-slate-500">{[file.mimeType, file.sizeBytes != null ? `${file.sizeBytes} bytes` : null, file.state].filter(Boolean).join(' · ')}</p>}
              <p className="text-slate-500">Uploaded: {formatWorkflowTimestamp(purchaseOrderFileUploadedAt(submission, file))}</p>
            </div>;
          })}
        </>;
        return <li key={submission.id} className="rounded border border-slate-200 p-3">
          {compact ? <details><summary className="cursor-pointer">{summary}</summary>{content}</details> : <>{summary}{content}</>}
        </li>;
      })}
    </ol>
  </>;
  if (collapsible) return <details key={purchaseOrder.id} className={`group ${sectionClass}`}>
    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-slate-600 [&::-webkit-details-marker]:hidden">
      <span>{title}<span className="ml-2 whitespace-nowrap font-normal text-slate-600">{visibleSubmissions.length} {visibleSubmissions.length === 1 ? 'submission' : 'submissions'}</span></span>
      <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
    </summary>
    {history}
  </details>;
  return <section aria-label="PO submission and decision history" className={sectionClass}>
    <h4 className="font-semibold text-slate-800">{title}</h4>
    {history}
  </section>;
}
