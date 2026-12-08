import { DocumentPreviewButton } from './DocumentViewer';
import { ChevronDown } from 'lucide-react';
import { formatWorkflowTimestamp } from "../workflowTimestamps.mjs";
import { useEffect, useState } from 'react';
import { api } from '../api/client';

type Sketch = { id: string; originalFilename: string; mimeType: string; sizeBytes: number | string; uploadedAt?: string | null };
export function EngineerSketchSection({ orderId, itemId, label, compact = false, showLabel = true }: { orderId: string; itemId: string; label: string; compact?: boolean; showLabel?: boolean }) {
  const [open, setOpen] = useState(false);
  return <details
      className={compact
        ? "group min-w-0"
        : "mt-3 rounded-md border border-slate-200 bg-white p-3"}
      onToggle={event => setOpen(event.currentTarget.open)}
    >
      <summary className={compact
        ? "flex w-fit cursor-pointer list-none items-center gap-1.5 rounded font-dm text-xs font-medium text-blue-700 hover:text-blue-900 focus-visible:outline focus-visible:outline-2 [&::-webkit-details-marker]:hidden"
        : "font-dm text-xs font-semibold"}
      >
        Engineer sketch{showLabel && <> · {label}</>}
        {compact && (
          <ChevronDown
            size={13}
            aria-hidden="true"
            className="shrink-0 group-open:rotate-180"
          />
        )}
      </summary>{open && <EngineerSketches orderId={orderId} itemId={itemId} scope="client" compact={compact} />}</details>;
}
export function EngineerSketches({ orderId, itemId, scope, compact = false }: { orderId: string; itemId: string; scope: 'client' | 'sales'; compact?: boolean }) {
  const [state, setState] = useState<{ files: Sketch[]; loading: boolean; error: string }>({ files: [], loading: true, error: '' });
  const [revision, setRevision] = useState(0);
  const path = `/api/documents/${scope}/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/sketches`;
  useEffect(() => {
    const controller = new AbortController();
    setState({ files: [], loading: true, error: '' });
    api<Sketch[]>(path, { signal: controller.signal }).then(files => {
      if (!Array.isArray(files)) throw new Error('Invalid sketch response.');
      if (!controller.signal.aborted) setState({ files, loading: false, error: '' });
    }).catch(error => { if (!controller.signal.aborted) setState({ files: [], loading: false, error: error.message }); });
    return () => controller.abort();
  }, [path, revision]);
  if (state.loading) return <p role="status" className="mt-2 font-dm text-xs text-slate-500">Loading engineer sketches…</p>;
  if (state.error) return <div role="alert" className="mt-2 font-dm text-xs text-red-700">{state.error} <button type="button" className="underline" onClick={() => setRevision(value => value + 1)}>Retry</button></div>;
  return <div className="mt-2 font-dm text-xs text-slate-600">{state.files.length ? state.files.map((file, index) => <div key={file.id}
      className={compact ? "flex flex-wrap items-center gap-x-3 gap-y-1 py-1" : undefined}>
      {compact && <>
        {state.files.length > 1 && <span className="font-semibold">Sketch {index + 1}</span>}
        <span className="font-dm text-xs text-slate-500" style={{ fontSize: 12 }}>
          Uploaded: {formatWorkflowTimestamp(file.uploadedAt)}
        </span>
      </>}<DocumentPreviewButton file={{ source: `${path}/${encodeURIComponent(file.id)}`, filename: file.originalFilename, title: "Engineer sketch" }} className={compact ? "inline-flex min-h-8 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white px-2.5 py-1 font-dm text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 ml-auto" : "mr-3 inline-block text-blue-700 underline"}
      style={compact ? { fontSize: 12, fontWeight: 600, lineHeight: "18px" } : undefined}>
      {compact
        ? <>View<span className="sr-only"> engineer sketch: {file.originalFilename}</span></>
        : <>View engineer sketch: {file.originalFilename}</>}
    </DocumentPreviewButton>
    {!compact && <span>Uploaded: {formatWorkflowTimestamp(file.uploadedAt)}</span>}</div>) : 'No engineer sketch attached.'}</div>;
}
