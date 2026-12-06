import { useEffect, useRef, useState } from "react";
import { X, CheckCircle2, Clock3, AlertCircle, Circle } from "lucide-react";
import { listProductionJobOrders } from "../api/productionJobOrders.js";
import { startProductionAutoRefresh } from "./productionAutoRefresh.js";
import { loadOwnerProductionSchedule } from "./ownerProductionSchedule.mjs";
import { productionDateLabel, productionMonth } from "./productionCalendarModel.mjs";
import type { CalendarJob } from "./useProductionCalendarRecords";
import {productionTimeliness} from "./ownerProductionTimeliness.mjs";

const metrics = [
  {key:"completed", label:"Completed", color:"#15803D"},
  {key:"inProgress", label:"In Progress", color:"#1A2B4A"},
  {key:"pending", label:"Pending", color:"#94A3B8"},
  {key:"overdue", label:"Overdue", color:"#DC2626"}
] as const;

type Category = typeof metrics[number]["key"];
type Mode = "month" | "year";

type Bucket = {
  key:string;
  label:string;
  start:string;
  end:string;
  completed:number;
  inProgress:number;
  pending:number;
  overdue:number;
  onHold:number;
  total:number;
  jobs:{job:CalendarJob; category:Category}[];
};

type Schedule = {
  month:string;
  mode:Mode;
  today:string;
  scheduled:number;
  chartTotal:number;
  buckets:Bucket[];
  exceptions:{job:CalendarJob; reason:string}[];
};

function shortDate(value:string) {
  return new Date(value + "T00:00:00Z")
    .toLocaleDateString("en-US",{
      month:"short",
      day:"numeric",
      timeZone:"UTC"
    });
}

function weekLabel(row:Bucket) {
  return shortDate(row.start) + " - " +
    Number(row.end.slice(-2));
}

export function RealOwnerProduction({month}: {month:string}) {
  const mode = "month" as const;
  const [attempt,setAttempt] = useState(0);

  const [snapshot,setSnapshot] = useState<{
    key:string;
    report:Schedule;
    updated:string;
  } | null>(null);

  const [failure,setFailure] = useState<string|null>(null);

  const [selection,setSelection] = useState<{
    bucket:string;
    category:Category|null;
  } | null>(null);

  const key = month + ":" + mode;

  const report = snapshot?.key === key
    ? snapshot.report : null;

  const hasData = Boolean(report);
  const error = failure === key;

  useEffect(() => {
    const controller = new AbortController();
    let pending = false;

    async function load() {
      if (pending || controller.signal.aborted) return;

      pending = true;

      try {
        const data = await loadOwnerProductionSchedule(
          listProductionJobOrders,
          month,
          mode,
          controller.signal
        );

        if (controller.signal.aborted) return;

        setSnapshot({
          key,
          report:data,
          updated:new Date().toISOString()
        });

        setFailure(null);
      } catch {
        if (!controller.signal.aborted) {
          setFailure(key);
        }
      } finally {
        pending = false;
      }
    }

    void load();

    const stop = startProductionAutoRefresh(() => {
      void load();
    });

    return () => {
      stop();
      controller.abort();
    };
  },[month,mode,key,attempt]);

  const viewport = useRef<HTMLDivElement>(null);

  const drag = useRef<{
    id:number;
    x:number;
    scroll:number;
  } | null>(null);

  const moved = useRef(false);
  const [dragging,setDragging] = useState(false);

  const rows = report?.buckets ?? [];

  const totals = rows.reduce(
    (summary,row) => ({
      completed:summary.completed + row.completed,
      inProgress:summary.inProgress + row.inProgress,
      pending:summary.pending + row.pending,
      overdue:summary.overdue + row.overdue
    }),
    {
      completed:0,
      inProgress:0,
      pending:0,
      overdue:0
    }
  );

  const productionCards = [
    {
      key:"scheduled",
      label:"Scheduled JOs",
      value:report ? report.scheduled : null,
      note:report ? "Official Production Calendar scope" : "Unavailable",
      tone:"bg-slate-100 text-slate-700"
    },
    {
      key:"completed",
      label:"Completed",
      value:report ? totals.completed : null,
      note:report ? "Finished within selected schedule" : "Unavailable",
      tone:"bg-emerald-50 text-emerald-700"
    },
    {
      key:"progress",
      label:"In Progress",
      value:report ? totals.inProgress : null,
      note:report ? "Currently active production work" : "Unavailable",
      tone:"bg-blue-50 text-blue-700"
    },
    {
      key:"overdue",
      label:"Overdue",
      value:report ? totals.overdue : null,
      note:report ? "Unfinished beyond effective deadline" : "Unavailable",
      tone:"bg-rose-50 text-rose-700"
    }
  ];

  const maximum = Math.max(
    0,...rows.map(row => row.total)
  );

  const step = Math.max(1,Math.ceil(maximum/5));
  const axisMax = step*5;

  const ticks = Array.from(
    {length:6},(_,i) => i*step
  );

  const height = 380;
  const baseline = 304;
  const plotHeight = 266;
  const pointWidth = 148;

  useEffect(() => {
    drag.current = null;
    moved.current = false;
    setDragging(false);

    const element = viewport.current;

    if (element && hasData) {
      const index = 0;

      element.scrollLeft = Math.max(
        0,index*pointWidth-element.clientWidth/2
      );
    }
  },[month,mode,hasData]);

  function stopDrag() {
    drag.current = null;
    setDragging(false);
  }

  function choose(bucket:string,category:Category|null) {
    setSelection({bucket,category});
  }

  const selected = rows.find(
    row => row.key === selection?.bucket
  );

  const selectedJobs = selected?.jobs ?? [];

  const panelClass =
    "min-w-0 rounded-xl border border-slate-200 bg-white p-5 xl:p-6";

  return (
    <div className="mx-auto flex w-[96%] min-w-0 flex-col gap-5">

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-syne text-2xl font-bold text-slate-900 xl:text-3xl">
          Production Analytics
        </h2>

        {hasData && snapshot && (
          <time className="font-dm text-xs text-slate-500"
            dateTime={snapshot.updated}>
            Updated {new Date(snapshot.updated)
              .toLocaleTimeString("en-PH",{
                hour:"numeric",
                minute:"2-digit",
                timeZone:"Asia/Manila"
              })}
          </time>
        )}
      </div>

      <section
        aria-label="Production schedule summary"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {productionCards.map(card => (
          <article
            key={card.key}
            className="rounded-xl border border-slate-200 bg-white p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="font-dm text-[11px] font-bold uppercase tracking-[0.14em] text-slate-500">
                  {card.label}
                </p>

                <p className="mt-3 font-syne text-2xl font-bold text-slate-900">
                  {card.value === null
                    ? "?"
                    : card.value.toLocaleString("en-PH")}
                </p>
              </div>

              <span
                aria-hidden="true"
                className={"inline-flex size-8 items-center justify-center rounded-full text-xs font-bold " + card.tone}
              >
                {card.key === "scheduled" ? "JO" :
                 card.key === "completed" ? "C" :
                 card.key === "progress" ? "P" : "!"}
              </span>
            </div>

            <p className="mt-3 font-dm text-xs text-slate-500">
              {card.note}
            </p>
          </article>
        ))}
      </section>

      <section className={panelClass}
        aria-label="Production Schedule Monitoring">

        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
              Production Schedule Monitoring
            </h3>
            <p className="mt-1 font-dm text-sm font-medium text-slate-500">
              {productionMonth(month).label}
            </p>
          </div>


        </div>

        <div className="mt-5 flex flex-wrap gap-x-6 gap-y-3">
          {metrics.map(metric => (
            <span key={metric.key}
              className="flex items-center gap-2 font-dm text-[13px] font-semibold text-slate-700">
              <span className="size-3 rounded-full"
                style={{backgroundColor:metric.color}}/>
              {metric.label}
            </span>
          ))}
        </div>

        {error && (
          <div role="alert"
            className="mt-4 rounded-lg bg-amber-50 p-3 font-dm text-xs text-amber-800">
            Could not refresh Production Calendar records.
            {hasData && " Showing the last available schedule."}
            <button type="button"
              onClick={() => setAttempt(n=>n+1)}
              className="ml-2 font-semibold underline">
              Retry
            </button>
          </div>
        )}

        {!report ? (
          <div role="status"
            className="flex min-h-[330px] items-center justify-center font-dm text-sm text-slate-500">
            {error
              ? "Production schedule unavailable."
              : "Loading Production Calendar records..."}
          </div>
        ) : (
          <>
            <div className="mt-6 flex min-w-0">

              <div className="relative w-16 shrink-0"
                style={{height}}
                aria-hidden="true">

                {ticks.map(tick => (
                  <span key={tick}
                    className="absolute right-4 -translate-y-1/2 font-dm text-[13px] font-bold tabular-nums text-[#1E293B]"
                    style={{
                      top:baseline-tick/axisMax*plotHeight
                    }}>
                    {tick.toLocaleString("en-PH")}
                  </span>
                ))}
              </div>

              <div
                ref={viewport}
                data-testid="owner-production-schedule-viewport"
                tabIndex={0}
                aria-label="Production schedule chart. Drag horizontally or use arrow keys."
                className="w-0 min-w-0 flex-1 select-none overflow-x-auto rounded focus-visible:ring-2 [&::-webkit-scrollbar]:hidden"
                style={{
                  scrollbarWidth:"none",
                  overscrollBehaviorX:"contain",
                  cursor:dragging ? "grabbing" : "grab"
                }}

                onPointerDownCapture={event => {
                  if (
                    event.pointerType!=="mouse" ||
                    event.button!==0
                  ) return;

                  moved.current = false;

                  drag.current = {
                    id:event.pointerId,
                    x:event.clientX,
                    scroll:event.currentTarget.scrollLeft
                  };
                }}

                onPointerMoveCapture={event => {
                  const start = drag.current;

                  if (!start || start.id!==event.pointerId) return;

                  if ((event.buttons&1)===0) {
                    stopDrag();
                    return;
                  }

                  const distance = event.clientX-start.x;

                  if (!moved.current && Math.abs(distance)<5) return;

                  if (!moved.current) {
                    moved.current = true;
                    event.currentTarget.setPointerCapture(
                      event.pointerId
                    );
                    setDragging(true);
                  }

                  event.preventDefault();

                  event.currentTarget.scrollLeft =
                    start.scroll-distance;
                }}

                onPointerUp={stopDrag}
                onPointerCancel={stopDrag}
                onLostPointerCapture={stopDrag}

                onPointerLeave={() => {
                  if (!moved.current) stopDrag();
                }}

                onClickCapture={event => {
                  if (moved.current && event.detail>0) {
                    event.preventDefault();
                    event.stopPropagation();
                    moved.current = false;
                  }
                }}

                onKeyDown={event => {
                  if (event.key==="ArrowLeft" ||
                      event.key==="ArrowRight") {
                    event.preventDefault();

                    event.currentTarget.scrollBy({
                      left:event.key==="ArrowLeft"
                        ? -pointWidth : pointWidth
                    });
                  }
                }}
              >

                <div className="relative flex px-4"
                  style={{
                    height,
                    minWidth:rows.length*pointWidth+32
                  }}>

                  {ticks.map(tick => (
                    <div key={tick}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#B8C4D4]"
                      style={{
                        top:baseline-tick/axisMax*plotHeight
                      }}
                    />
                  ))}

                  {rows.map(row => (
                    <div key={row.key}
                      className="relative flex-1 rounded-md"
                      style={{
                        minWidth:pointWidth,
                        height,
                        backgroundColor:
                          selection?.bucket===row.key
                            ? "rgba(148,163,184,0.10)"
                            : undefined
                      }}>

                      <div
                        className="absolute left-1/2 flex w-[44%] max-w-[96px] -translate-x-1/2 flex-col-reverse overflow-hidden rounded-t-lg"
                        style={{bottom:height-baseline}}>

                        {metrics.map(metric => (
                          row[metric.key]>0 && (
                            <button
                              key={metric.key}
                              type="button"
                              title={
                                row.label + ": " +
                                row[metric.key] + " " +
                                metric.label
                              }
                              aria-label={
                                "View all job orders for " + row.label
                              }
                              onClick={() =>
                                choose(row.key,null)
                              }
                              className="w-full hover:brightness-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset"
                              style={{
                                backgroundColor:metric.color,
                                height:row[metric.key]/axisMax*plotHeight
                              }}
                            />
                          )
                        ))}
                      </div>

                      <button
                        type="button"
                        aria-label={"View all jobs for " + row.label}
                        onClick={() => choose(row.key,null)}
                        className="absolute inset-x-0 text-center font-dm text-sm font-bold text-[#1E293B] hover:underline"
                        style={{top:baseline+12}}>
                        {row.label}

                        <span className="mt-1.5 block text-xs font-medium text-slate-500">
                          {weekLabel(row)}
                        </span>
                      </button>

                    </div>
                  ))}
                </div>
              </div>
            </div>

            {report.chartTotal===0 && (
              <p className="text-center font-dm text-xs text-slate-500">
                {report.scheduled === 0
                  ? "No scheduled job orders in this period."
                  : "No job orders can be displayed in the chart for this period. Review the schedule exceptions below."}
              </p>
            )}

            {report.exceptions.length>0 && (
              <details className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 font-dm text-xs text-amber-900">
                <summary className="cursor-pointer font-semibold">
                  {report.exceptions.length} schedule exceptions
                </summary>

                <div className="mt-2 space-y-2">
                  {report.exceptions.map(({job,reason}) => (
                    <p key={job.id}>
                      {job.reference} - {productionDateLabel(job.productionDueDate)}
                      {" - "}
                      {reason==="weekend_deadline"
                        ? "Weekend deadline"
                        : "Status requires verification"}
                    </p>
                  ))}
                </div>
              </details>
            )}

            {rows.some(row=>row.onHold>0) && (
              <p className="mt-2 font-dm text-xs text-slate-500">
                On-hold jobs are included under their underlying status.
                Overdue jobs remain overdue.
              </p>
            )}

          </>
        )}
      </section>

      {selected && (
        <section
          className={panelClass}
          aria-label="Selected production schedule records"
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h3 className="font-syne text-xl font-bold text-[#1A2B4A]">
                Scheduled Job Orders
              </h3>

              <p className="mt-1 font-dm text-sm text-slate-500">
                {selected.label}
                {" | "}
                {weekLabel(selected)}
                {", " + month.slice(0,4)}
                {" | "}
                {selectedJobs.length} job orders

              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">


              <button
                type="button"
                aria-label="Close scheduled job orders"
                onClick={() => setSelection(null)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 font-dm text-sm font-semibold text-slate-600 transition-colors hover:bg-slate-100 hover:text-[#1A2B4A] focus-visible:ring-2"
              >
                <X size={16} aria-hidden="true" />
                Close
              </button>
            </div>
          </div>

          <div className="mt-5 max-h-[420px] overflow-auto rounded-xl border border-slate-200">
            <table className="w-full min-w-[900px] text-left font-dm text-[13px]">

              <thead className="sticky top-0 z-10 border-b border-slate-200 bg-slate-50">
                <tr>
                  {["Job Order","Client","Deadline","Completed Date","Status","Timeliness"].map(label => (
                    <th
                      key={label}
                      scope="col"
                      className="whitespace-nowrap px-5 py-4 text-xs font-bold uppercase tracking-wide text-slate-600"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-slate-100">
                {selectedJobs.map(({job,category}) => {
    const timing=productionTimeliness(job,category);

    return (
                  <tr
                    key={job.id}
                    className="transition-colors hover:bg-slate-50"
                  >
                    <td className="whitespace-nowrap px-5 py-4 font-bold text-[#1A2B4A]">
                      {job.reference}
                    </td>

                    <td className="px-5 py-4 font-medium text-slate-700">
                      {job.clientName || "Not recorded"}
                    </td>

                    <td className="whitespace-nowrap px-5 py-4 text-slate-600">
    {productionDateLabel(job.productionDueDate)}
  </td>

  <td className="whitespace-nowrap px-5 py-4 text-slate-600">
    {timing.completedDate
      ?productionDateLabel(timing.completedDate)
      :category==="completed"?"Unavailable":"\u2014"}
  </td>

                    <td className="whitespace-nowrap px-5 py-4">
                      <span className={
                        "inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold " +
                        ({
                          completed:"bg-emerald-50 text-emerald-700",
                          inProgress:"bg-blue-50 text-[#1A2B4A]",
                          pending:"bg-slate-100 text-slate-600",
                          overdue:"bg-red-50 text-red-700"
                        }[category])
                      }>
                        {category==="completed"
                          ? <CheckCircle2 size={13} aria-hidden="true" />
                          : category==="inProgress"
                          ? <Clock3 size={13} aria-hidden="true" />
                          : category==="overdue"
                          ? <AlertCircle size={13} aria-hidden="true" />
                          : <Circle size={13} aria-hidden="true" />}

                        {metrics.find(
                          metric=>metric.key===category
                        )?.label}
                      </span>

                      {(job.paused === true || job.manualHold === true) && (
                        <span className="ml-2 text-xs font-medium text-amber-700">
                          On Hold
                        </span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4">
      {timing.status==="not_completed" ? (
        <span className="text-slate-400">{"\u2014"}</span>
      ) : (
        <span
          title="Compared with the currently recorded production deadline in Philippine time."
          className={
            "inline-flex rounded-full px-3 py-1.5 text-xs font-semibold "+
            (timing.status==="on_time"
              ?"bg-emerald-50 text-emerald-700"
              :timing.status==="late"
                ?"bg-red-50 text-red-700"
                :"bg-slate-100 text-slate-600")
          }>
          {timing.status==="on_time"
            ?"On Time"
            :timing.status==="late"?"Late":"Unavailable"}
        </span>
      )}
    </td>
  </tr>
  );
})}

                {selectedJobs.length===0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-10 text-center text-sm text-slate-500"
                    >
                      No job orders for this selection.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
