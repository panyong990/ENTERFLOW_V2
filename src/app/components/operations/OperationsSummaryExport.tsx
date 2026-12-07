import { useState } from "react";
import { buildOperationsSummaryCsv } from "./operationsSummaryExport.mjs";

type Props = {
  data: Parameters<typeof buildOperationsSummaryCsv>[0];
  disabled?: boolean;
};

export function OperationsSummaryExport({ data, disabled }: Props) {
  const [message, setMessage] = useState("");
  const [failed, setFailed] = useState(false);

  function download() {
    if (!data || disabled) return;

    setMessage("");
    setFailed(false);

    let url: string | undefined;
    let link: HTMLAnchorElement | undefined;

    try {
      const now = new Date();
      const csv = buildOperationsSummaryCsv(data, now);

      const blob = new Blob(["\uFEFF", csv], {
        type: "text/csv;charset=utf-8"
      });

      url = URL.createObjectURL(blob);
      link = document.createElement("a");
      link.href = url;
      link.download =
        `operations-summary-${now.toISOString().slice(0, 10)}.csv`;

      document.body.appendChild(link);
      link.click();

      setMessage("Operational summary export generated.");
    } catch {
      setFailed(true);
      setMessage("Could not export the operational summary. Please retry.");
    } finally {
      link?.remove();

      if (url) {
        const objectUrl = url;
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      }
    }
  }

  return (
    <section
      aria-label="Operational report export"
      className="mb-4 flex flex-wrap items-center gap-3"
    >
      <button
        type="button"
        disabled={disabled || !data}
        onClick={download}
        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Export Operational Summary (CSV)
      </button>

      <span className="text-xs text-slate-500">
        Current displayed snapshot only
      </span>

      {message && (
        <span
          role={failed ? "alert" : "status"}
          className={failed ? "text-sm text-red-700" : "text-sm text-slate-600"}
        >
          {message}
        </span>
      )}
    </section>
  );
}