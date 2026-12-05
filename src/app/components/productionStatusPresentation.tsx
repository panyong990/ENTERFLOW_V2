import { productionStatus } from "./productionCalendarModel.mjs";
import type { CalendarJob } from "./useProductionCalendarRecords";

export const productionStatusStyles = {
  prepared: { label: "Awaiting Production", badge: "bg-slate-100 text-slate-700", edge: "border-slate-400" },
  progress: { label: "In Production", badge: "bg-[#E8EDF4] text-[#1A2B4A]", edge: "border-[#1A2B4A]" },
  hold: { label: "On Hold", badge: "bg-amber-50 text-amber-900", edge: "border-amber-600" },
  overdue: { label: "Overdue", badge: "bg-red-50 text-[#A50D26]", edge: "border-[#C8102E]" },
  completed: { label: "Completed", badge: "bg-emerald-50 text-emerald-900", edge: "border-emerald-700" },
  cancelled: { label: "Cancelled", badge: "bg-slate-100 text-slate-600", edge: "border-slate-400" },
  unknown: { label: "Status unavailable", badge: "bg-slate-100 text-slate-600", edge: "border-slate-400" }
};

export const calendarStatusTones = {
  prepared: "bg-[#F1F5F9] border-[#CBD5E1] text-slate-700",
  progress: "bg-[#E0EAFA] border-[#A8BFE5] text-[#1A2B4A]",
  hold: "bg-[#FFF4DB] border-[#F2D18C] text-amber-900",
  overdue: "bg-[#FDE8E8] border-[#F0B0B8] text-[#A50D26]",
  completed: "bg-[#E4F6EB] border-[#A7D9B9] text-emerald-900",
  cancelled: "bg-slate-100 border-slate-200 text-slate-600",
  unknown: "bg-slate-100 border-slate-200 text-slate-600"
};

export function ProductionStatusBadge({ job, today, calendar = false }: {
  job: Pick<CalendarJob, "status" | "productionDueDate" | "completedAt" | "paused" | "manualHold">;
  today: string;
  calendar?: boolean;
}) {
  const status = productionStatus(job, today);
  const style = productionStatusStyles[status];
  return <span className={`inline-flex w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${calendar ? `border ${calendarStatusTones[status]}` : style.badge}`}>{style.label}</span>;
}
