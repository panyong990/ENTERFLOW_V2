import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function QuotationHistoryPanel({ children, neutral = false, label = "Quotation Revision & Document History" }: { children: ReactNode; neutral?: boolean; label?: string }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  return <section className={`rounded-md border p-3 text-xs ${neutral ? "border-slate-200 bg-white text-slate-700" : "border-amber-200 bg-amber-50 text-amber-950"}`}>
    <button type="button" aria-expanded={expanded} aria-controls={contentId}
      onClick={() => setExpanded(value => !value)}
      className="flex w-full items-center justify-between gap-2 text-left font-dm font-bold">
      {label}
      <ChevronDown size={14} aria-hidden="true" className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>
    <div id={contentId} hidden={!expanded} className="mt-2">{children}</div>
  </section>;
}
