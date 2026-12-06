import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { listSalesProductionCalendarJobs } from "../api/salesProductionCalendar.js";
import {
  groupProductionDeadlines, manilaToday, productionDateLabel, productionMonth,
  productionProductLabel, productionStatus, shiftProductionMonth
} from "./productionCalendarModel.mjs";
import type { CalendarJob } from "./useProductionCalendarRecords";
import { useSalesReadResource } from "./sales/useSalesReadResource";
import { readProductionCalendarRecords } from "./productionCalendarModel.mjs";
import { calendarStatusTones, productionStatusStyles } from "./productionStatusPresentation";

const weekdays = ["M", "T", "W", "T", "F", "S", "S"];

export function SalesProductionCalendarMini({ dueDate }: { dueDate?: string }) {
  const today = manilaToday();
  const [month, setMonth] = useState(() => dueDate?.slice(0, 7) ?? today.slice(0, 7));
  const [day, setDay] = useState(dueDate || today);
  const remote=useSalesReadResource<CalendarJob[]>(`sales-calendar:${month}`,true,signal=>readProductionCalendarRecords(listSalesProductionCalendarJobs,{mode:"calendar",month,search:""},signal));
  const records={jobs:remote.data??[],hasData:remote.data!==null,loading:remote.loading,error:remote.error,retry:remote.refresh};
  const calendar = useMemo(() => productionMonth(month), [month]);
  const groups = useMemo(() => groupProductionDeadlines(records.jobs, "all", today), [records.jobs, today]);
  const selectedJobs = groups.get(day) ?? [];

  useEffect(() => {
    if (!dueDate) return;
    setMonth(dueDate.slice(0, 7));
    setDay(dueDate);
  }, [dueDate]);

  return <details className="mt-3 min-w-0 rounded-md border border-slate-200 bg-white">
    <summary className="cursor-pointer px-3 py-2.5 text-sm font-semibold text-[#1A2B4A] focus-visible:outline-2 focus-visible:outline-offset-2">
      View Production Calendar
    </summary>
    <div className="min-w-0 border-t border-slate-200 p-3">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-syne text-sm font-bold text-[#1A2B4A]" aria-live="polite">{calendar.label}</h3>
        <div role="group" aria-label="Mini calendar navigation" className="flex gap-1">
          <button type="button" aria-label="Previous month" onClick={() => setMonth(value => shiftProductionMonth(value, -1))} className="rounded border border-slate-200 px-2 py-1 text-sm text-[#1A2B4A] transition-colors duration-150 hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">‹</button>
          <button type="button" onClick={() => { setMonth(today.slice(0, 7)); setDay(today); }} className="rounded border border-slate-200 px-2.5 py-1 text-xs font-semibold text-[#1A2B4A] transition-colors duration-150 hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">Today</button>
          <button type="button" aria-label="Next month" onClick={() => setMonth(value => shiftProductionMonth(value, 1))} className="rounded border border-slate-200 px-2 py-1 text-sm text-[#1A2B4A] transition-colors duration-150 hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700">›</button>
        </div>
      </div>
      <div role="grid" aria-label="Production deadline calendar" className="grid grid-cols-7 gap-px overflow-hidden rounded border border-slate-200 bg-slate-200">
        {weekdays.map((weekday, index) => <div role="columnheader" key={`${weekday}-${index}`} className="bg-slate-50 py-1.5 text-center text-[10px] font-bold uppercase tracking-wide text-slate-600">{weekday}</div>)}
        {calendar.days.map(date => {
          const jobs: CalendarJob[] = date.inMonth && records.hasData ? groups.get(date.key) ?? [] : [];
          const isDue = date.key === dueDate;
          const isToday = date.key === today;
          const isSelected = date.key === day;
          return <button key={date.key} type="button" role="gridcell" disabled={!date.inMonth}
            aria-label={`${productionDateLabel(date.key)}${isDue ? ", production due date" : ""}${jobs.length ? `, ${jobs.length} Job Orders` : ""}`}
            aria-selected={isSelected}
            aria-current={isToday ? "date" : undefined}
            onClick={() => setDay(date.key)}
            className={`relative flex h-10 min-w-0 flex-col items-center justify-center rounded text-xs transition-colors duration-150 focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-700 disabled:cursor-default disabled:rounded-none disabled:bg-slate-50 disabled:text-slate-300 ${date.inMonth ? "cursor-pointer" : ""} ${isToday ? "font-bold" : "font-medium"} ${isSelected ? "border-2 border-[#1A2B4A] bg-blue-100 text-[#1A2B4A] hover:bg-sky-200" : "border-2 border-transparent bg-white text-slate-700 hover:bg-sky-50"} ${isDue ? "ring-2 ring-inset ring-red-600" : ""}`}>
            <span>{date.number}</span>
            {isToday && <span aria-hidden="true" className="absolute left-1 top-1 size-1 rounded-full bg-sky-500" />}
            {jobs.length === 1 && <span aria-hidden="true" className="absolute bottom-1 size-1.5 rounded-full bg-[#1A2B4A]" />}
            {jobs.length > 1 && <span aria-hidden="true" className="absolute right-0.5 top-0.5 min-w-3 rounded-full bg-[#1A2B4A] px-1 text-[9px] font-bold leading-3 text-white">{jobs.length}</span>}
            {jobs.length > 1 && <span className="sr-only">{jobs.length} deadlines</span>}
          </button>;
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-[10px] text-slate-600" aria-label="Mini calendar legend">
        <span className="inline-flex items-center gap-1"><i className="inline-block size-2 rounded-full bg-sky-500" />Today</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block size-2.5 rounded border-2 border-[#1A2B4A] bg-blue-100" />Selected date</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block size-2.5 rounded border-2 border-red-600" />JO due date</span>
        <span className="inline-flex items-center gap-1"><i className="inline-block size-1.5 rounded-full bg-[#1A2B4A]" />JO deadline; number shows count</span>
        <span className="inline-flex items-center gap-1 text-slate-400"><i className="inline-block size-2.5 rounded bg-slate-100" />Adjacent month</span>
      </div>
      {records.loading && <p role="status" className="mt-2 text-xs text-slate-600">Loading production deadlines…</p>}
      {records.error && <p role="alert" className="mt-2 text-xs text-amber-900">Production deadlines unavailable. <button type="button" onClick={records.retry} className="font-semibold underline">Retry</button></p>}
      {records.hasData && records.jobs.length === 0 && <p role="status" className="mt-2 text-xs text-slate-600">No recorded Job Order deadlines for this month.</p>}
      <section aria-label={`Job Orders for ${productionDateLabel(day)}`} className="mt-3 border-t border-slate-100 pt-2">
        <h4 className="font-syne text-xs font-bold text-[#1A2B4A]">{productionDateLabel(day)} · {selectedJobs.length} {selectedJobs.length === 1 ? "Job Order" : "Job Orders"}</h4>
        {records.hasData && selectedJobs.length === 0 && <p className="mt-1 text-xs text-slate-600">No recorded deadlines on this date.</p>}
        {selectedJobs.map(job => {
          const status = productionStatus(job, today);
          const style = productionStatusStyles[status];
          return <article key={job.id} className={`mt-2 min-w-0 rounded-lg border p-2.5 text-xs shadow-sm ${calendarStatusTones[status]}`}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
              <strong className="break-all font-mono-jb text-[#1A2B4A]">{job.reference}</strong><span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${style?.badge ?? "bg-slate-100 text-slate-600"}`}>{style?.label ?? "Status unavailable"}</span>
            </div>
            <p className="mt-1 break-words font-medium">{job.clientName || "Client not recorded"}</p>
            <p className="break-words text-slate-700">{productionProductLabel(job)}</p>
            <p className="mt-1 text-[11px] font-medium">Production due {productionDateLabel(job.productionDueDate)}{job.currentStageLabel ? ` · ${job.currentStageLabel}` : ""}</p>
          </article>;
        })}
        {!records.hasData && records.error && <p className="mt-1 text-xs text-slate-600">Schedule information is unavailable; no availability is implied.</p>}
      </section>
    </div>
  </details>;
}
