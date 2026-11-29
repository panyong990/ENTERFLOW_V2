import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export function QuotationHistoryPanel({ children }: { children: ReactNode }) {
  const [expanded, setExpanded] = useState(false);
  const contentId = useId();
  return <section className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">
    <button type="button" aria-expanded={expanded} aria-controls={contentId}
      onClick={() => setExpanded(value => !value)}
      className="flex w-full items-center justify-between gap-2 text-left font-dm font-bold">
      Quotation Revision &amp; Document History
      <ChevronDown size={14} aria-hidden="true" className={`shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>
    <div id={contentId} hidden={!expanded} className="mt-2">{children}</div>
  </section>;
}
