import { DocumentPreviewButton } from './DocumentViewer';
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
  const compactClientFiles = scope === 'client' && collapsible;
  const recorded = purchaseOrder.submissions?.filter(Boolean) ?? [];
  // The response lists submissions from earliest to latest, by database PO ID.
  const numbered = (recorded.length || compact ? recorded : [purchaseOrder])
    .map((submission, index) => ({ submission, number: submission.submissionNumber ?? index + 1 }));
  const submissions = compact ? numbered.sort((left, right) => right.number - left.number) : numbered;
  if (archivedAccess && !submissions.some(({ submission }) => submission.id !== purchaseOrder.id)) return null;
  const visibleSubmissions = archivedAccess ? submissions.filter(({ submission }) => submission.id !== purchaseOrder.id) : submissions;
  const reference = purchaseOrder.businessReference ?? (recorded.length ? recorded[0].businessReference ?? recorded[0].reference : purchaseOrder.reference);
  const title = <>{compactClientFiles && !compact ? 'PO Submission History' : archivedAccess ? 'View earlier PO submissions' : 'PO submission history'}</>;
  const sectionClass = compactClientFiles && !compact ? 'mt-2 border-t border-slate-200 pt-2 font-dm text-xs' : 'mt-3 rounded-lg border border-slate-200 p-3 text-xs';
  const history = <>
    {submissions.length === 0 && <p className="mt-2 text-slate-500">No submission history is available.</p>}
    <ol className={compactClientFiles && !compact ? "mt-2 space-y-2" : "mt-2 space-y-3"}>
      {visibleSubmissions.map(({ submission, number }) => {
        const decisions = submission.decisions?.length ? submission.decisions
          : ['rejected', 'validated'].includes(submission.status ?? '')
            ? [{ status: submission.status!, reason: submission.decisionReason ?? null, decidedAt: submission.decidedAt ?? null }] : [];
        const submitted = formatWorkflowTimestamp(submission.submittedAt);
        if (compactClientFiles && !compact) {
          const files = (submission.files ?? []).filter(file =>
            file &&
            file.purchaseOrderId === submission.id &&
            /^[1-9]\d{0,19}$/.test(file.id ?? '') &&
            /^[1-9]\d{0,19}$/.test(submission.id) &&
            (!file.state || file.state === 'available')
          );

          const sameTime =
            files.length === 1 &&
            Boolean(submission.submittedAt) &&
            purchaseOrderFileUploadedAt(submission, files[0]) === submission.submittedAt;

          const tone =
            submission.status === 'rejected'
              ? ['#FEE2E2','#991B1B']
              : submission.status === 'validated'
                ? ['#DCFCE7','#166534']
                : ['#F1F5F9','#475569'];

          return (
            <li
              key={submission.id}
              data-client-history-entry="po"
              className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 font-dm text-xs text-slate-600"
              style={{fontSize:12,lineHeight:1.5}}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">

                  <b className="text-[#1A2B4A]">
                    {reference}{" \u00b7 Submission "}{number}
                  </b>

                  <span
                    className="rounded-full px-2 py-0.5 font-semibold"
                    style={{
                      fontSize:11,
                      backgroundColor:tone[0],
                      color:tone[1]
                    }}
                  >
                    {purchaseOrderStatusLabel(submission.status)}
                  </span>

                  {submission.id === purchaseOrder.id && (
                    <span>Latest</span>
                  )}
                </div>

                {files.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {files.map((file,index) => (
                      <div key={file.id} className="flex items-center gap-1.5">

                        {files.length > 1 && (
                          <span>File {index+1}</span>
                        )}

                        <DocumentPreviewButton
                          className="inline-flex min-h-8 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white px-2.5 py-1 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2"
                          style={{
                            fontSize:12,
                            fontWeight:600,
                            lineHeight:'18px'
                          }}
                          file={{
                            source:
                              '/api/documents/' + scope +
                              '/purchase-order-files/' +
                              encodeURIComponent(file.id) +
                              '?purchaseOrderId=' +
                              encodeURIComponent(submission.id),
                            filename:file.originalFilename ?? undefined,
                            title:'Purchase Order'
                          }}
                        >
                          View<span className="sr-only"> / Download {file.originalFilename || 'submitted PO'}</span>
                        </DocumentPreviewButton>

                        {onPreview && (
                          <button
                            type="button"
                            className="font-dm text-xs font-semibold text-blue-700"
                            onClick={()=>onPreview(submission,file)}
                          >
                            Preview upload
                          </button>
                        )}

                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-slate-500">

                <span>
                  {sameTime ? 'Submitted & uploaded:' : 'Submitted:'} {submitted}
                </span>

                {!sameTime && files.map((file,index) => (
                  <span key={file.id}>
                    {files.length > 1
                      ? 'File '+(index+1)+' uploaded:'
                      : 'Uploaded:'}{' '}
                    {formatWorkflowTimestamp(
                      purchaseOrderFileUploadedAt(submission,file)
                    )}
                  </span>
                ))}

                {decisions.map((decision,index) => (
                  <span key={index}>
                    {decisions.length === 1 &&
                      decision.status === submission.status
                        ? 'Decision'
                        : purchaseOrderStatusLabel(decision.status) +
                          ' decision ' + (index+1)}:{' '}
                    {formatWorkflowTimestamp(decision.decidedAt)}
                  </span>
                ))}

              </div>

              {decisions.map((decision,index) =>
                decision.status === 'rejected' && (
                  <p
                    key={index}
                    className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-red-300 pl-2 text-red-800"
                    style={{fontSize:12}}
                  >
                    <b>Rejection reason: </b>

                    {decisions.length > 1 && (
                      <span>Decision {index+1}. </span>
                    )}

                    {decision.reason?.trim()
                      || 'Rejection reason was not recorded for this earlier submission.'}
                  </p>
                )
              )}

            </li>
          );
        }

        const summary = <>
          <b>{reference} · Submission {number}</b>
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
            return <div key={file.id || index}
      className={compactClientFiles ? "mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 font-dm text-xs" : "mt-2"}>
      {compactClientFiles && <>
        {(submission.files?.length ?? 0) > 1 &&
          <span className="font-semibold">File {index + 1}</span>}
        <span className="text-slate-500" style={{ fontSize: 12 }}>
          Uploaded: {formatWorkflowTimestamp(purchaseOrderFileUploadedAt(submission, file))}
        </span>
      </>}
              {canOpen
                ? <DocumentPreviewButton
      className={compactClientFiles ? "inline-flex min-h-8 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white px-2.5 py-1 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 ml-auto" : "block break-all text-left font-semibold text-blue-700 underline"}
      style={compactClientFiles ? { fontSize: 12, fontWeight: 600, lineHeight: "18px" } : undefined}
                    file={{ source: `/api/documents/${scope}/purchase-order-files/${encodeURIComponent(file.id)}?purchaseOrderId=${encodeURIComponent(submission.id)}`, filename: file.originalFilename ?? undefined, title: 'Purchase Order' }}>{compactClientFiles
      ? <>View<span className="sr-only"> / Download {file.originalFilename || 'submitted PO'}</span></>
      : <>View / Download {file.originalFilename || 'submitted PO'}</>}
    </DocumentPreviewButton>
                : <p>{file.originalFilename || 'Submitted PO'} · Preview unavailable</p>}
              {canOpen && onPreview && <button type="button" className="font-semibold text-blue-700 underline"
                onClick={() => onPreview(submission, file)}>Preview upload</button>}
              {!compactClientFiles && <p className="text-slate-500">Uploaded: {formatWorkflowTimestamp(purchaseOrderFileUploadedAt(submission, file))}</p>}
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
      <span>{title}<span className="ml-2 whitespace-nowrap font-normal text-slate-600">{visibleSubmissions.length} {compactClientFiles && !compact && archivedAccess ? 'earlier ' : ''}{visibleSubmissions.length === 1 ? 'submission' : 'submissions'}</span></span>
      <ChevronDown size={16} aria-hidden="true" className="shrink-0 group-open:rotate-180" />
    </summary>
    {history}
  </details>;
  return <section aria-label="PO submission and decision history" className={sectionClass}>
    <h4 className="font-semibold text-slate-800">{title}</h4>
    {history}
  </section>;
}
