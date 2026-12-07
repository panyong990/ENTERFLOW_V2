import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { Eye, Paperclip } from "lucide-react";
import { api } from "../api/client";
import { DocumentDialog, DocumentPreview, DocumentPreviewButton } from "./DocumentViewer";

interface ProductSketch {
  itemId: string;
  productName: string;
  status: "none" | "available" | "unavailable";
  fileId: string | null;
  originalFilename: string | null;
  mimeType: string | null;
}

const validId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[1-9]\d{0,19}$/.test(value) &&
  BigInt(value) <= 18446744073709551615n;

export function ProductionProductSketches({
  jobOrderId,
  itemId,
  inventoryScope,
  embedded = false,
  onClose
}: {
  jobOrderId: string;
  itemId?: string;
  inventoryScope?: "warehouse" | "operations";
  embedded?: boolean;
  onClose?: () => void;
}) {
  const base = inventoryScope
    ? `/api/phase2/${inventoryScope}/inventory/job-orders`
    : "/api/production/job-orders";

  const [rows, setRows] = useState<ProductSketch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setError(false);
    setRows([]);

    async function load() {
      try {
        if (!validId(jobOrderId)) {
          throw new Error("Invalid Job Order");
        }

        const result = await api<ProductSketch[]>(
          `${base}/${jobOrderId}/sketches`,
          {signal:controller.signal}
        );

        if (
          !Array.isArray(result) ||
          !result.every(row =>
            row &&
            validId(row.itemId) &&
            typeof row.productName === "string" &&
            ["available","none","unavailable"].includes(row.status) &&
            (
              row.status === "available"
                ? validId(row.fileId) &&
                  typeof row.originalFilename === "string" &&
                  ["application/pdf","image/jpeg","image/png"]
                    .includes(row.mimeType ?? "")
                : row.fileId === null
            )
          )
        ) {
          throw new Error("Invalid sketch response");
        }

        if (!controller.signal.aborted) setRows(result);
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();

    return () => controller.abort();
  }, [jobOrderId,reload,base]);

  if (inventoryScope && onClose) {
    return <DocumentDialog title="Product Sketch" onClose={onClose}>
      {header => loading || error ? <>
        <div className="flex items-center justify-between gap-2 border-b px-5 py-3">
          <h2 className="font-syne text-base font-bold">Product Sketch</h2>
          <div className="flex gap-1.5">{header}</div>
        </div>
        {loading ? <p role="status" className="p-5 text-sm text-slate-500">Loading drawing…</p> :
          <p role="alert" className="p-5 text-sm text-slate-600">The drawing could not be loaded. <button type="button" onClick={() => setReload(value => value + 1)} className="rounded border px-3 py-1">Retry</button></p>}
      </> : <DirectInventorySketch
        rows={itemId === undefined ? rows : rows.filter(row => row.itemId === itemId)}
        base={base}
        jobOrderId={jobOrderId}
        header={header}
      />}
    </DocumentDialog>;
  }

  if (loading) {
    return <p role="status" className="rounded-lg border border-slate-200 p-5 text-center text-xs text-slate-500">
      Loading product sketches...
    </p>;
  }

  if (error) {
    return <div role="alert" className="rounded-lg border border-slate-200 p-4 text-center text-xs text-slate-600">
      Product sketches could not be loaded.
      <button type="button"
        className="mt-2 block mx-auto rounded border border-slate-300 px-3 py-1.5"
        onClick={() => setReload(value => value + 1)}>
        Retry
      </button>
    </div>;
  }

  const visibleRows = itemId === undefined
    ? rows
    : rows.filter(row => row.itemId === itemId);

  if (!visibleRows.length) {
    return <p className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-400">
      No Job Order product lines recorded.
    </p>;
  }

  if (embedded && inventoryScope) {
    return (
      <div className="space-y-3">
        {visibleRows.map(row => (
          <div key={row.itemId}>
            {row.status === "available" ? (
              <DrawingButton base={base} jobOrderId={jobOrderId} row={row} />
            ) : (
              <p className="text-xs text-slate-500">
                {row.status === "none"
                  ? "No technical drawing recorded."
                  : "The recorded technical drawing is unavailable."}
              </p>
            )}
          </div>
        ))}
      </div>
    );
  }

  return <div className="flex flex-col gap-2">
    {visibleRows.map(row => <div key={row.itemId}
      className="rounded-lg border border-slate-200 bg-white p-3">
      <p className="break-words text-xs font-semibold text-slate-800">
        {row.productName}
      </p>

      {row.status === "available" ? <>
        <p className="mt-2 flex items-center gap-2 break-all text-xs text-slate-500">
          <Paperclip size={14}/>
          {row.originalFilename}
        </p>
        <DrawingButton base={base} jobOrderId={jobOrderId} row={row} />
      </> : <p className="mt-2 text-xs text-slate-500">
        {row.status === "none"
          ? "No sketch on file for this product."
          : "The linked drawing is currently unavailable."}
      </p>}
    </div>)}
  </div>;
}


function DirectInventorySketch({
  rows,
  base,
  jobOrderId,
  header,
}: {
  rows: ProductSketch[];
  base: string;
  jobOrderId: string;
  header: ReactNode;
}) {
  const [selectedId, setSelectedId] = useState("");

  const available = rows.filter(
    row => row.status === "available" && validId(row.fileId)
  );

  const selected = available.find(
    row => row.itemId === selectedId
  ) ?? available[0];

  if (!selected) {
    return <>
      <div className="flex items-center justify-between border-b px-5 py-3"><h2 className="font-syne font-bold">Product Sketch</h2><div className="flex gap-1.5">{header}</div></div>
      <p className="py-10 text-center text-sm text-slate-500">
        No available technical drawing for this Job Order.
      </p>
    </>;
  }

  const path =
    `${base}/${jobOrderId}/items/${selected.itemId}/sketches/${selected.fileId}`;

  return (
    <>
      {available.length > 1 && (
        <label className="shrink-0 px-4 pt-3 text-sm font-semibold text-slate-700">
          Product drawing
          <select
            value={selected.itemId}
            onChange={event => setSelectedId(event.target.value)}
            className="mt-2 block w-full rounded-lg border border-slate-300 bg-white p-3"
          >
            {available.map(row => (
              <option key={row.itemId} value={row.itemId}>
                {row.productName}
              </option>
            ))}
          </select>
        </label>
      )}

      <DocumentPreview
        header={header}
        file={{ source: path, filename: selected.originalFilename ?? undefined, title: `Product Sketch · ${selected.productName}` }}
      />
    </>
  );
}

function DrawingButton({ base, jobOrderId, row }: { base: string; jobOrderId: string; row: ProductSketch }) {
  return <DocumentPreviewButton
    file={{ source: `${base}/${jobOrderId}/items/${row.itemId}/sketches/${row.fileId}`, filename: row.originalFilename ?? undefined, title: "Product Drawing" }}
    className="mt-2 inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800">
    <Eye size={12} /> View Drawing
  </DocumentPreviewButton>;
}
