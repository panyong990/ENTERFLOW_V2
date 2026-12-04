import { createPortal } from "react-dom";
import { useEffect, useState } from "react";
import { Eye, Paperclip, X } from "lucide-react";
import { api } from "../api/client";
import { SecureDocumentPreview } from "./SecureDocumentPreview";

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
  const [expandedDrawing, setExpandedDrawing] =
    useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setError(false);
    setRows([]);
    setExpandedDrawing(null);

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
    return createPortal(
      <div
        className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/70 p-4"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Product Sketch"
          className="flex w-full max-w-6xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
          style={{ maxHeight: "95vh" }}
          onClick={event => event.stopPropagation()}
        >
          <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4">
            <h2 className="font-syne text-base font-bold text-slate-900">
              Product Sketch
            </h2>
            <button
              type="button"
              aria-label="Close sketch"
              onClick={onClose}
              className="rounded-md p-2 hover:bg-slate-100"
            >
              <X size={18}/>
            </button>
          </div>

          <div className="min-h-0 overflow-auto p-6">
            {loading ? (
              <p role="status" className="py-10 text-center text-sm text-slate-500">
                Loading drawing...
              </p>
            ) : error ? (
              <div role="alert" className="py-8 text-center text-sm text-slate-600">
                The drawing could not be loaded.
                <button
                  type="button"
                  onClick={() => setReload(value => value + 1)}
                  className="mx-auto mt-3 block rounded border px-4 py-2"
                >
                  Retry
                </button>
              </div>
            ) : (
              <DirectInventorySketch
                rows={itemId === undefined
                  ? rows
                  : rows.filter(row => row.itemId === itemId)}
                base={base}
                jobOrderId={jobOrderId}
              />
            )}
          </div>
        </div>
      </div>,
      window.document.body
    );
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
              <SecureDocumentPreview
                key={row.fileId}
                path={`${base}/${jobOrderId}/items/${row.itemId}/sketches/${row.fileId}`}
                label={row.originalFilename ?? "Technical drawing"}
              />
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
        {inventoryScope ? (
          <>
            <button
              type="button"
              onClick={() => setExpandedDrawing(
                `${base}/${jobOrderId}/items/${row.itemId}/sketches/${row.fileId}`
              )}
              className="mt-2 inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800">
              <Eye size={12}/> View Drawing
            </button>

            {expandedDrawing ===
              `${base}/${jobOrderId}/items/${row.itemId}/sketches/${row.fileId}` && (
              <div
                className="fixed inset-0 z-[250] flex items-center justify-center p-4"
                style={{ backgroundColor: "rgba(15,23,42,0.75)" }}
                onClick={() => setExpandedDrawing(null)}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Product Sketch"
                  className="bg-white rounded-xl w-full flex flex-col"
                  style={{
                    maxWidth: 1000,
                    maxHeight: "95vh",
                    boxShadow: "0 24px 48px rgba(0,0,0,0.35)"
                  }}
                  onClick={event => event.stopPropagation()}
                >
                  <div className="px-6 py-3 border-b border-slate-200 flex items-center justify-between shrink-0">
                    <div className="min-w-0">
                      <h3 className="font-syne text-sm font-bold text-slate-900">
                        Product Sketch - {row.productName}
                      </h3>
                      <p className="mt-1 break-all text-xs text-slate-500">
                        {row.originalFilename}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Close drawing"
                      onClick={() => setExpandedDrawing(null)}
                      className="w-8 h-8 rounded-md hover:bg-slate-100 flex items-center justify-center shrink-0"
                    >
                      <X size={16}/>
                    </button>
                  </div>
                  <div className="overflow-auto min-h-0">
                    <SecureDocumentPreview
                      key={expandedDrawing}
                      path={expandedDrawing}
                      label={row.originalFilename ?? "Product drawing"}
                    />
                  </div>
                </div>
              </div>
            )}
          </>
        ) : (
        <a
          href={`${base}/${jobOrderId}/items/${row.itemId}/sketches/${row.fileId}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800">
          <Eye size={12}/> View Drawing
        </a>
        )}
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
  jobOrderId
}: {
  rows: ProductSketch[];
  base: string;
  jobOrderId: string;
}) {
  const [selectedId, setSelectedId] = useState("");

  const available = rows.filter(
    row => row.status === "available" && validId(row.fileId)
  );

  const selected = available.find(
    row => row.itemId === selectedId
  ) ?? available[0];

  if (!selected) {
    return (
      <p className="py-10 text-center text-sm text-slate-500">
        No available technical drawing for this Job Order.
      </p>
    );
  }

  const path =
    `${base}/${jobOrderId}/items/${selected.itemId}/sketches/${selected.fileId}`;

  return (
    <div>
      {available.length > 1 && (
        <label className="mb-4 block text-sm font-semibold text-slate-700">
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

      <div className="mb-3">
        <h3 className="text-sm font-semibold text-slate-900">
          {selected.productName}
        </h3>
        <p className="break-all text-xs text-slate-500">
          {selected.originalFilename}
        </p>
      </div>

      <SecureDocumentPreview
        key={path}
        path={path}
        label={selected.originalFilename ?? "Technical drawing"}
      />
    </div>
  );
}
