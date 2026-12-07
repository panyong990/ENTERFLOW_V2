import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./ui/accordion";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "./ui/dialog";
import {
  activeProductionJob, groupProductionDeadlines, manilaToday, monthlyProductionCounts, previewDayJobs,
  productionDateLabel, productionMonth, productionProductLabel, productionStatus, rushProductionJob, shiftProductionMonth
} from "./productionCalendarModel.mjs";
import { useProductionCalendarRecords, type CalendarJob } from "./useProductionCalendarRecords";
import { calendarStatusTones, ProductionStatusBadge, productionStatusStyles as statusStyles } from "./productionStatusPresentation";

const filterOptions = ["prepared", "progress", "hold", "overdue", "completed"] as const;
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const toolbarButton = "inline-flex min-h-10 items-center justify-center px-3 text-sm font-semibold text-[#1A2B4A] hover:bg-slate-50 focus-visible:outline-2 focus-visible:-outline-offset-2";

function JobDetails({ job, today, onOpenFloor }: { job: CalendarJob; today: string; onOpenFloor: () => void }) {
  const status = productionStatus(job, today);
  const fields = [
    ["Client", job.clientName || "Not recorded"],
    ["Quantity", job.quantity == null ? "Not recorded" : String(job.quantity)],
    ["Production deadline", productionDateLabel(job.productionDueDate)],
    ...(status === "completed" ? [["Completed on", productionDateLabel(job.completedAt, true)]] : []),
    ...(activeProductionJob(job) && job.currentStageLabel ? [["Current stage", job.currentStageLabel]] : []),
    ...(activeProductionJob(job) && job.paused === true
      ? [["Material shortage", "Unresolved"]] : []),
    ...(activeProductionJob(job) && job.manualHold === true
      ? [
        ["Manual stage hold", "On Hold"],
        ["Hold since", productionDateLabel(job.manualHoldSince, true)],
        ["Hold reason", job.manualHoldReason || "Not recorded"]
      ] : []),
    ...(rushProductionJob(job) ? [["Priority", "Rush"]] : [])
  ];
  return <div className="space-y-4">
    <dl className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
      {fields.map(([label, value]) => <div key={label} className="min-w-0">
        <dt className="text-xs font-medium text-slate-500">{label}</dt>
        <dd className="break-words text-sm font-semibold text-slate-800">{value}</dd>
      </div>)}
    </dl>
    {activeProductionJob(job) && <button type="button" onClick={onOpenFloor} className="rounded-md bg-[#1A2B4A] px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700">Open Production Floor</button>}
  </div>;
}

function JobRecord({ job, today, onOpenFloor }: { job: CalendarJob; today: string; onOpenFloor: () => void }) {
  return <AccordionItem value={job.id}>
    <AccordionTrigger className="items-center gap-2 px-1 py-3 hover:no-underline">
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-1.5">
        <span className="min-w-0">
          <span className="block break-words font-mono-jb text-xs font-bold text-[#1A2B4A]">{job.reference}</span>
          <span className="block break-words text-sm font-semibold text-slate-800">{productionProductLabel(job)}</span>
        </span>
        <ProductionStatusBadge job={job} today={today} calendar />
      </span>
    </AccordionTrigger>
    <AccordionContent><JobDetails job={job} today={today} onOpenFloor={onOpenFloor} /></AccordionContent>
  </AccordionItem>;
}

function MonthlyJobOrders({ label, groups, counts, today, ready, loading, filtered, totalsCached, onOpenFloor }: {
  label: string;
  groups: [string, CalendarJob[]][];
  counts: ReturnType<typeof monthlyProductionCounts> | undefined;
  today: string;
  ready: boolean;
  loading: boolean;
  filtered: boolean;
  totalsCached: boolean;
  onOpenFloor: () => void;
}) {
  const [expanded, setExpanded] = useState("");
  const summaryId = useId();
  const matching = groups.reduce((total, [, jobs]) => total + jobs.length, 0);
  const expandedId = ready && groups.some(([, jobs]) => jobs.some(job => job.id === expanded)) ? expanded : "";
  useEffect(() => {
    if (expanded && !expandedId) setExpanded("");
  }, [expanded, expandedId]);

  return <section aria-label="Monthly Job Orders" className="border-t border-slate-200 px-4 py-4 sm:px-6">
    <Accordion type="single" collapsible onValueChange={value => { if (!value) setExpanded(""); }}>
      <AccordionItem value="monthly" className="border-0">
        <AccordionTrigger aria-label="Monthly Job Orders" aria-describedby={summaryId} className="items-center rounded-lg bg-slate-50 px-4 py-3 hover:bg-slate-100 hover:no-underline">
          <span>
            <span className="block font-syne text-base font-bold text-[#1A2B4A]">Monthly Job Orders</span>
            <span id={summaryId} className="mt-0.5 block text-xs text-slate-600">
              {label} · {ready ? `${matching} ${filtered ? "matching" : "scheduled"} ${matching === 1 ? "order" : "orders"}` : loading ? "Loading orders…" : "Orders unavailable"}
            </span>
          </span>
        </AccordionTrigger>
        <AccordionContent className="pt-4 pb-0">
          <p className="mb-2 text-xs text-slate-600">Full-month totals by production deadline. Overdue jobs are included in Active.{totalsCached && counts ? " Showing the last full-month snapshot during search or refresh." : ""}</p>
          <dl aria-label="Full-month Job Order totals" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {([["Scheduled", "scheduled", "prepared"], ["Active", "active", "progress"], ["Completed", "completed", "completed"], ["Overdue", "overdue", "overdue"]] as const).map(([name, key, tone]) =>
              <div key={key} className={`rounded-lg border px-3 py-2 ${calendarStatusTones[tone]}`}>
                <dt className="text-xs font-semibold">{name}</dt>
                <dd className="font-syne text-lg font-bold">{counts?.[key] ?? "—"}</dd>
              </div>
            )}
          </dl>
          {ready && matching === 0 && <p className="pt-4 text-sm text-slate-600">No matching Job Orders.</p>}
          {ready && matching > 0 && <div role="region" aria-label="Job Orders grouped by deadline" tabIndex={0} className="mt-4 max-h-[min(46dvh,25rem)] overflow-y-auto rounded-md border border-slate-200">
            <Accordion type="single" collapsible value={expandedId} onValueChange={setExpanded}>
              {groups.map(([date, jobs]) => <section key={date} className="border-b border-slate-200 last:border-b-0">
                <h3 className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-xs font-bold text-[#1A2B4A]">
                  <time dateTime={date}>{productionDateLabel(date)}</time>
                  <span className="font-medium text-slate-600">{jobs.length} {jobs.length === 1 ? "job" : "jobs"}</span>
                </h3>
                <div className="px-3">{jobs.map(job => <JobRecord key={job.id} job={job} today={today} onOpenFloor={onOpenFloor} />)}</div>
              </section>)}
            </Accordion>
          </div>}
        </AccordionContent>
      </AccordionItem>
    </Accordion>
  </section>;
}

export function ProductionCalendar({ onOpenFloor }: { onOpenFloor: () => void }) {
  const today = manilaToday();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [status, setStatus] = useState("all");
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const [day, setDay] = useState<string>();
  const [directJobId, setDirectJobId] = useState<string>();
  const [expanded, setExpanded] = useState("");
  const opener = useRef<HTMLButtonElement | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const calendar = useMemo(() => productionMonth(month), [month]);
  const fullMonth = useProductionCalendarRecords("calendar", { month, poll: !search });
  const searchRecords = useProductionCalendarRecords("calendar", { month, search, enabled: Boolean(search && (fullMonth.hasData || fullMonth.error)) });
  const records = search ? searchRecords : fullMonth;
  const byDate = useMemo(() => groupProductionDeadlines(records.jobs, status, today), [records.jobs, status, today]);
  const groups = useMemo(() => Array.from(byDate).sort(([a], [b]) => a.localeCompare(b)), [byDate]);
  const counts = useMemo(() => fullMonth.hasData ? monthlyProductionCounts(fullMonth.jobs, today, calendar) : undefined,
    [fullMonth.hasData, fullMonth.jobs, today, calendar]);
  const tileDate = today.startsWith(month) ? today : calendar.dueFrom;
  const dayJobs: CalendarJob[] = day ? byDate.get(day) ?? [] : [];
  const directJob = dayJobs.find(job => job.id === directJobId);
  const expandedId = dayJobs.some(job => job.id === expanded) ? expanded : "";
  const updatingSearch = input.trim() !== search;
  const loading = records.loading || Boolean(search && fullMonth.loading);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(input.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [input]);

  useEffect(() => {
    if (directJobId && !directJob) setDirectJobId(undefined);
    if (expanded && !expandedId) setExpanded("");
  }, [directJob, directJobId, expanded, expandedId]);

  function openDay(key: string, trigger: HTMLButtonElement, jobId?: string) {
    opener.current = trigger;
    setDay(key);
    setDirectJobId(jobId);
    setExpanded(jobId ?? "");
  }

  function navigateMonth(nextMonth: string) {
    setMonth(nextMonth);
    setDay(undefined);
    setDirectJobId(undefined);
    setExpanded("");
  }

  return <section aria-label="Monthly production deadlines" className="rounded-xl border border-slate-200 bg-white shadow-sm font-dm">
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 border-b border-slate-100 p-4 sm:px-6 sm:py-5">
      <div className="flex items-center gap-3">
        <time dateTime={tileDate} className="flex w-12 shrink-0 flex-col overflow-hidden rounded-lg border border-slate-200 border-t-2 border-t-[#1A2B4A]/70 text-center">
          <span className="sr-only">{tileDate === today ? "Today in Manila" : "First day of displayed month"}, {productionDateLabel(tileDate)}</span>
          <span aria-hidden="true" className="bg-[#E8EDF4] py-0.5 text-[10px] font-bold uppercase tracking-wide text-[#1A2B4A]">{productionDateLabel(tileDate).split(" ")[0]}</span>
          <span aria-hidden="true" className="py-0.5 font-syne text-xl font-bold leading-tight text-[#1A2B4A]">{Number(tileDate.slice(-2))}</span>
        </time>
        <div>
          <h2 className="font-syne text-xl font-extrabold text-[#1A2B4A] sm:text-2xl" aria-live="polite">{calendar.label}</h2>
          <p className="mt-0.5 text-xs text-slate-600 sm:text-sm">{productionDateLabel(calendar.dueFrom)} – {productionDateLabel(calendar.dueTo)}</p>
        </div>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <div role="group" aria-label="Calendar navigation" className="inline-flex divide-x divide-slate-200 overflow-hidden rounded-md border border-slate-200">
          <button type="button" aria-label="Previous month" onClick={() => navigateMonth(shiftProductionMonth(month, -1))} className={toolbarButton}><ChevronLeft size={16} /></button>
          <button type="button" onClick={() => navigateMonth(manilaToday().slice(0, 7))} className={toolbarButton}>Today</button>
          <button type="button" aria-label="Next month" onClick={() => navigateMonth(shiftProductionMonth(month, 1))} className={toolbarButton}><ChevronRight size={16} /></button>
        </div>
        <select aria-label="Filter production status" value={status} onChange={event => setStatus(event.target.value)} className="h-10 rounded-md border border-slate-200 bg-white px-2.5 text-sm text-slate-800">
          <option value="all">All statuses</option>
          {filterOptions.map(value => <option key={value} value={value}>{statusStyles[value].label}</option>)}
        </select>
        <label className="flex h-10 w-full items-center gap-2 rounded-md border border-slate-200 px-3 text-slate-500 focus-within:ring-2 focus-within:ring-slate-500 sm:w-auto">
          <Search size={16} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Search calendar by Job Order, client, or product" maxLength={254} value={input} onChange={event => setInput(event.target.value)} className="w-full min-w-0 text-sm text-slate-900 outline-none" placeholder="JO, client, or product" />
        </label>
      </div>
    </div>

    {records.error && !updatingSearch && <div role="alert" className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      {records.error} {records.hasData && "Showing last available results."}
      <button type="button" onClick={records.retry} className="ml-2 font-semibold underline">Retry calendar</button>
    </div>}
    {search && fullMonth.error && <div role="alert" className="border-b border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      Full-month totals could not be updated. <button type="button" onClick={fullMonth.retry} className="font-semibold underline">Retry full-month totals</button>
    </div>}
    {(loading || updatingSearch) && <p role="status" className="px-4 py-3 text-sm text-slate-600">{updatingSearch ? "Searching production deadlines…" : "Loading production deadlines…"}</p>}
    {records.hasData && !updatingSearch && byDate.size === 0 && <p role="status" className="px-4 py-3 text-sm text-slate-600">No matching production deadlines this month.</p>}

    <div role="region" aria-label="Monthly calendar grid" tabIndex={0} className="overflow-x-auto focus-visible:outline-2 focus-visible:-outline-offset-2">
      <div className="min-w-[700px]">
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50 text-xs font-bold tracking-wide text-slate-600">
          {weekdays.map(weekday => <div key={weekday} className="px-3 py-2.5">{weekday}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-px bg-slate-200/70">
          {calendar.days.map(date => {
            const jobs: CalendarJob[] = date.inMonth && !updatingSearch ? byDate.get(date.key) ?? [] : [];
            const { visible, overflow } = previewDayJobs(jobs);
            return <div key={date.key} className={`h-[148px] min-w-0 p-1.5 sm:px-2.5 ${date.inMonth ? "bg-white" : "bg-slate-50"}`}>
              {date.inMonth ? <button type="button" disabled={!records.hasData || updatingSearch} aria-label={productionDateLabel(date.key)} aria-current={date.key === today ? "date" : undefined} onClick={event => openDay(date.key, event.currentTarget)} className={`mb-1 flex size-7 items-center justify-center rounded-full text-xs font-semibold ${date.key === today ? "bg-[#1A2B4A] text-white" : "text-slate-700 enabled:hover:bg-slate-100"} ${date.key === day ? "ring-1 ring-[#1A2B4A] ring-offset-1" : ""}`}>{date.number}</button>
                : <span className="mb-1 flex size-7 items-center justify-center text-xs text-slate-400">{date.number}</span>}
              <div className="space-y-1">
                {visible.map(job => {
                  const status = productionStatus(job, today);
                  const label = `${job.reference} · ${productionProductLabel(job)} · ${statusStyles[status].label}`;
                  return <button key={job.id} type="button" aria-label={label} title={label} onClick={event => openDay(date.key, event.currentTarget, job.id)} className={`block w-full rounded-md border px-1.5 py-1 text-left text-xs leading-3.5 hover:brightness-95 focus-visible:outline-2 focus-visible:-outline-offset-2 ${calendarStatusTones[status]}`}>
                    <span className="flex min-w-0 items-center gap-1"><span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" /><span className="min-w-0 truncate font-mono-jb text-[11px] font-bold">{job.reference}</span></span>
                    <span className="mt-0.5 block truncate">{productionProductLabel(job)}</span>
                  </button>;
                })}
                {overflow > 0 && <button type="button" onClick={event => openDay(date.key, event.currentTarget)} aria-label={`+${overflow} more on ${productionDateLabel(date.key)}`} className="block px-1.5 text-xs font-semibold text-[#1A2B4A] hover:underline">+{overflow} more</button>}
              </div>
            </div>;
          })}
        </div>
      </div>
    </div>
    <div aria-label="Production status legend" className="flex flex-wrap gap-x-5 gap-y-2 border-t border-slate-200 px-4 py-3 text-xs font-medium text-slate-700 sm:px-6">
      {filterOptions.map(value => <span key={value} className="inline-flex items-center gap-2"><span aria-hidden="true" className={`size-2 rounded-full border-4 ${statusStyles[value].edge}`} />{statusStyles[value].label}</span>)}
    </div>
    <MonthlyJobOrders label={calendar.label} groups={groups} counts={counts} today={today}
      ready={records.hasData && !updatingSearch} loading={loading || updatingSearch}
      filtered={Boolean(search) || status !== "all"} totalsCached={Boolean(search || fullMonth.error)}
      onOpenFloor={onOpenFloor} />

    <Dialog open={Boolean(day)} onOpenChange={open => { if (!open) setDay(undefined); }}>
      <DialogContent className="flex max-h-[85dvh] flex-col gap-0 bg-white p-0 font-dm sm:max-w-xl"
        onCloseAutoFocus={event => {
          event.preventDefault();
          (opener.current?.isConnected ? opener.current : searchInput.current)?.focus();
        }}>
        <DialogHeader className="border-b border-slate-100 p-5 pr-12 text-left">
          <DialogTitle className="font-syne text-lg font-bold text-[#1A2B4A]">{productionDateLabel(day)}</DialogTitle>
          <DialogDescription>{dayJobs.length} matching Job {dayJobs.length === 1 ? "Order" : "Orders"}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 overflow-y-auto px-5 pb-5">
          {dayJobs.length === 0 ? <p className="pt-5 text-sm text-slate-600">No matching production deadlines on this date.</p> :
            <Accordion type="single" collapsible value={expandedId} onValueChange={setExpanded}>
              {(directJob ? [directJob] : dayJobs).map(job => <JobRecord key={job.id} job={job} today={today} onOpenFloor={onOpenFloor} />)}
            </Accordion>}
          {directJob && <button type="button" onClick={() => { setDirectJobId(undefined); setExpanded(""); }} className="mt-4 rounded-md border border-slate-200 px-3 py-2 text-sm font-semibold text-[#1A2B4A] hover:bg-slate-50">View all jobs on this date</button>}
        </div>
      </DialogContent>
    </Dialog>
  </section>;
}
