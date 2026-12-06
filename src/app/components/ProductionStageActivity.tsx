import { useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { CheckCircle2, Clock, RotateCcw, Play, X } from "lucide-react";
import type { ProductionJobOrder } from "./useProductionJobOrders";
import { formatProductionEventTime, ProductionDetailStatus } from "./productionJobOrderPresentation";

type ActivityProps = {
  stages: readonly string[];
  realMode: boolean;
  events: ProductionJobOrder["productionEvents"];
  loading: boolean;
  error: string;
  retry: () => void;
};

const actionLabel = (action: string) => action === "done" || action === "completed" ? "Completed" : action === "reverted" ? "Reverted" : action === "started" ? "Started" : action === "held" ? "On Hold" : action === "resumed" ? "Resumed" : action || "Unknown action";

export function ProductionStageActivity({ stages, realMode, events, loading, error, retry }: ActivityProps) {
  const [stageFilter, setStageFilter] = useState("all");
  const [actionFilter, setActionFilter] = useState("all");
  const visible = (Array.isArray(events) ? events : []).filter(e => (stageFilter === "all" || String(e.stagePosition) === stageFilter) && (actionFilter === "all" || actionLabel(e.action) === actionFilter));
  const hasEventsSnapshot = Array.isArray(events);
  const selectClass = "mt-1.5 w-full min-w-0 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100";
  return <section className="font-dm text-slate-900">
    <h3 className="font-syne text-xl font-bold">Activity Records</h3>
    <p className="mt-1 text-sm leading-relaxed text-slate-500">Recorded manufacturing events for this Job Order, latest first.</p>
    {!realMode && <p className="mt-2 text-sm text-slate-600">Demo mode: only locally recorded stage history is shown.</p>}
    <div className="my-5 grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="min-w-0 text-base font-semibold text-slate-600">Manufacturing stage<select className={selectClass} value={stageFilter} onChange={e => setStageFilter(e.target.value)}><option value="all">All stages</option>{stages.map((s, i) => <option key={s} value={String(i)}>{i + 1}. {s}</option>)}</select></label>
      <label className="min-w-0 text-base font-semibold text-slate-600">Activity type<select className={selectClass} value={actionFilter} onChange={e => setActionFilter(e.target.value)}><option value="all">All activities</option><option>Started</option><option>Completed</option><option>Reverted</option><option>On Hold</option><option>Resumed</option></select></label>
    </div>
    {error && hasEventsSnapshot && !loading && <div role="alert" className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">{error} Showing the last successful activity snapshot.<button type="button" onClick={retry} className="ml-3 rounded border px-3 py-1">Retry activity</button></div>}
    {loading || (error && !hasEventsSnapshot) ? <ProductionDetailStatus loading={loading} error={error} retry={retry} /> : !hasEventsSnapshot ? <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">Activity records unavailable.</p> : !visible?.length ? <p role="status" className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">{events.length ? "No activities match these filters." : "No activity recorded yet."}</p> : (
      <ol className="relative space-y-5 border-l border-slate-200 pl-5">
        {visible.map(event => {
          const label = actionLabel(event.action);
          const completed = label === "Completed";
          const reverted = label === "Reverted";
          const Icon = completed ? CheckCircle2 : reverted ? RotateCcw : label === "Started" || label === "Resumed" ? Play : Clock;
          const tone = completed ? "bg-green-50 text-green-700" : reverted || label === "On Hold" ? "bg-amber-50 text-amber-800" : "bg-blue-50 text-blue-700";
          return <li key={event.id} className="relative border-b border-slate-100 pb-4 last:border-0">
            <div className={`absolute -left-[34px] top-0 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white ${tone}`}><Icon size={14} /></div>
            <div className="flex flex-wrap items-center gap-2"><h4 className="min-w-0 break-words text-base font-semibold">{event.stageLabel ?? (event.stagePosition == null ? "Stage unavailable" : stages[event.stagePosition] ?? "Stage unavailable")}</h4><span className={`rounded-md px-2 py-1 text-base font-semibold ${tone}`}>{label}</span></div>
            <p className="mt-1 text-sm text-slate-600">{formatProductionEventTime(event.occurredAt)} · {event.performedBy == null ? "Operator unavailable" : realMode ? `User ID: ${event.performedBy}` : event.performedBy}</p>
            {event.reason && <div className={`mt-3 rounded-lg border p-3 text-sm leading-relaxed ${reverted ? "border-amber-100 bg-amber-50 text-amber-900" : "border-slate-100 bg-slate-50 text-slate-700"}`}><div className="mb-1 font-semibold">{reverted ? "Reversion reason" : completed ? "Completion notes" : "Recorded remarks"}</div><p className="whitespace-pre-wrap break-words">{event.reason}</p></div>}
          </li>;
        })}
      </ol>
    )}
  </section>;
}

export function ProductionActivityDrawer({ open, reference, client, onClose, ...props }: ActivityProps & { open: boolean; reference: string; client: string; onClose: () => void }) {
  return <Dialog.Root open={open} onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ef-activity-overlay fixed inset-0 z-[150] bg-slate-900/50" />
      <Dialog.Content className="ef-activity-panel fixed inset-y-0 right-0 z-[151] flex w-full max-w-2xl flex-col bg-white shadow-2xl outline-none" >
        <div className="shrink-0 bg-[#1A2B4A] p-5 text-white sm:p-6">
          <div className="flex items-start gap-3"><div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white/10"><Clock size={20} /></div><div className="min-w-0 flex-1"><Dialog.Title className="font-syne text-xl font-bold">Production Activity</Dialog.Title><Dialog.Description className="mt-1 break-all font-mono-jb text-sm text-white/80">{reference}</Dialog.Description><p className="mt-1 break-words font-dm text-sm text-white/80">{client}</p></div><Dialog.Close aria-label="Close activity" className="h-10 w-10 shrink-0 rounded-lg border border-white/20 flex items-center justify-center hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white"><X size={18} /></Dialog.Close></div>
        </div>
        <div className="shrink-0 border-b border-slate-200 px-6"><span className="inline-block border-b-2 border-[#C8102E] py-3 font-dm text-base font-semibold text-[#C8102E]">Stage Activity</span></div>
        <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6"><ProductionStageActivity {...props} /></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

export function ProductionStageCompletionDialog({ stageName, nextStage, busy, eligible, onClose, onConfirm }: { stageName: string; nextStage?: string; busy: boolean; eligible: boolean; onClose: () => void; onConfirm: (notes?: string) => Promise<void> }) {
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const lock = useRef(false);
  const pending = busy || submitting;
  async function confirm() {
    if (lock.current || busy || !eligible) return;
    lock.current = true; setSubmitting(true);
    try { await onConfirm(notes.trim() || undefined); }
    finally { lock.current = false; setSubmitting(false); }
  }
  return <Dialog.Root open onOpenChange={open => { if (!open && !pending) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[200] bg-slate-900/60" />
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[201] max-h-[90vh] w-[calc(100%_-_2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-white shadow-2xl outline-none">
        <div className="flex items-start gap-3 border-b border-slate-200 p-5 sm:p-6"><div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-green-50 text-green-700"><CheckCircle2 size={23} /></div><div className="flex-1"><Dialog.Title className="font-syne text-xl font-bold text-slate-900">Complete Stage</Dialog.Title><Dialog.Description className="mt-1 font-dm text-sm text-slate-600">Confirm manufacturing stage completion.</Dialog.Description></div><Dialog.Close disabled={pending} aria-label="Close" className="h-10 w-10 shrink-0 rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100 disabled:opacity-40"><X size={18} /></Dialog.Close></div>
        <div className="space-y-5 p-5 font-dm sm:p-6">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-4"><p className="text-base font-semibold uppercase tracking-wide text-slate-500">Current stage</p><p className="mt-1 font-semibold text-slate-900">{stageName}</p><p className="mt-1 text-sm text-slate-600">{nextStage ? `Next stage: ${nextStage}` : "Final manufacturing stage. Confirming completion automatically hands this Job Order over to Warehouse."}</p></div>
          <label className="block"><span className="flex items-center justify-between gap-2 text-base font-semibold text-slate-700">Completion notes <span className="text-sm font-normal text-slate-500">Optional</span></span><textarea rows={4} value={notes} disabled={pending} onChange={e => setNotes(e.target.value)} placeholder="Enter observations, adjustments or inspection remarks..." className="mt-2 w-full resize-y rounded-lg border border-slate-300 p-3 text-base outline-none focus:border-slate-400 focus:ring-2 focus:ring-slate-100" /><span className="mt-1 block text-sm text-slate-600">Notes are included in the recorded stage activity.</span></label>
          {!eligible && <p role="status" className="text-sm text-amber-800">Stage update unavailable. Review the current Job Order before retrying.</p>}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-4 font-dm sm:px-6"><Dialog.Close disabled={pending} className="rounded-md border border-slate-200 px-4 py-3 text-base font-semibold text-slate-700 disabled:opacity-40">Cancel</Dialog.Close><button type="button" onClick={() => void confirm()} disabled={pending || !eligible} className="flex items-center gap-2 rounded-md bg-[#1A2B4A] px-4 py-3 text-base font-semibold text-white hover:bg-[#243C64] disabled:opacity-40"><CheckCircle2 size={15} /> {pending ? "Saving..." : "Confirm Completion"}</button></div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}


export function ProductionStageHoldDialog({
  stageName,busy,eligible,onClose,onConfirm
}: {
  stageName:string;
  busy:boolean;
  eligible:boolean;
  onClose:()=>void;
  onConfirm:(reason:string,notes:string)=>Promise<void>;
}) {
  const [reason,setReason]=useState("");
  const [notes,setNotes]=useState("");
  const [submitting,setSubmitting]=useState(false);
  const lock=useRef(false);
  const pending=busy || submitting;
  const valid=Boolean(reason && notes.trim() &&
    notes.trim().length<=500);

  async function confirm() {
    if(lock.current || pending || !eligible || !valid) return;
    lock.current=true;
    setSubmitting(true);
    try {
      await onConfirm(reason,notes.trim());
    } finally {
      lock.current=false;
      setSubmitting(false);
    }
  }

  return <Dialog.Root open onOpenChange={open=>{
    if(!open && !pending) onClose();
  }}>
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-[200] bg-slate-900/60"/>
      <Dialog.Content className="fixed left-1/2 top-1/2 z-[201] max-h-[90vh] w-[calc(100%_-_2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl bg-white shadow-2xl outline-none">
        <div className="flex items-start gap-3 border-b border-slate-200 p-5 sm:p-6">
          <div className="rounded-lg bg-amber-50 p-3 text-amber-700">
            <Clock size={23}/>
          </div>
          <div className="flex-1">
            <Dialog.Title className="font-syne text-xl font-bold">
              Put Stage On Hold
            </Dialog.Title>
            <Dialog.Description className="mt-1 font-dm text-sm text-slate-600">
              Temporarily pause the current manufacturing stage.
            </Dialog.Description>
          </div>
          <Dialog.Close disabled={pending} aria-label="Close"
            className="rounded-lg p-2 hover:bg-slate-100">
            <X size={18}/>
          </Dialog.Close>
        </div>

        <div className="space-y-4 p-5 font-dm sm:p-6">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-4">
            <p className="text-sm font-semibold text-slate-500">
              CURRENT STAGE
            </p>
            <p className="mt-1 font-semibold">{stageName}</p>
          </div>

          <label className="block text-sm font-semibold text-slate-700">
            Hold reason (Required)
            <select value={reason}
              disabled={pending}
              onChange={e=>setReason(e.target.value)}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white p-3">
              <option value="">Select a reason</option>
              <option value="end_of_workday">End of workday</option>
              <option value="scheduled_break">Scheduled break</option>
              <option value="equipment_issue">Equipment issue</option>
              <option value="material_shortage">Material shortage</option>
              <option value="other">Other</option>
            </select>
          </label>

          <label className="block text-sm font-semibold text-slate-700">
            Hold notes (Required)
            <textarea rows={4}
              maxLength={500}
              value={notes}
              disabled={pending}
              onChange={e=>setNotes(e.target.value)}
              placeholder="Explain why the stage is being paused..."
              className="mt-2 w-full resize-y rounded-lg border border-slate-300 p-3"/>
            <span className="mt-1 block text-right text-xs font-normal text-slate-500">
              {notes.length}/500
            </span>
          </label>

          <p className="text-sm text-slate-500">
            The reason, notes, operator and hold time will be recorded.
            The production deadline will remain unchanged.
          </p>
          {!eligible && <p role="status" className="text-sm text-amber-800">
            Stage update unavailable. Review the current Job Order.
          </p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 p-4 font-dm">
          <Dialog.Close disabled={pending}
            className="rounded-lg border px-4 py-2.5 text-sm font-semibold">
            Cancel
          </Dialog.Close>
          <button type="button"
            disabled={pending || !eligible || !valid}
            onClick={()=>void confirm()}
            className="rounded-lg bg-amber-700 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-40">
            {pending?"Saving...":"Confirm Hold"}
          </button>
        </div>
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
