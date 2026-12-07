import { DocumentPreviewButton } from "./DocumentViewer";
import { useEffect, useState } from "react";
import { Eye, Paperclip } from "lucide-react";
import { api } from "../api/client";
import { useWarehouseRevalidation } from "./useWarehouseRevalidation";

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

export function WarehouseProductSketches({
  deliveryId
}: {
  deliveryId: string;
}) {
  const [rows, setRows] = useState<ProductSketch[]>([]);
  const [snapshotKey, setSnapshotKey] = useState("");
  const [settledKey, setSettledKey] = useState("");
  const [errorKey, setErrorKey] = useState("");

  const revalidation = useWarehouseRevalidation({
    enabled: true,
    scopeKey: deliveryId,
    refresh: async (signal, { commit }) => {
      if (!validId(deliveryId)) throw new Error("Invalid shipment");

      const result = await api<ProductSketch[]>(
        `/api/warehouse/shipments/${deliveryId}/sketches`,
        { signal }
      );

      if (
        !Array.isArray(result) ||
        !result.every(row =>
          row &&
          validId(row.itemId) &&
          typeof row.productName === "string" &&
          ["available", "none", "unavailable"].includes(row.status) &&
          (
            row.status === "available"
              ? validId(row.fileId) &&
                typeof row.originalFilename === "string" &&
                ["application/pdf", "image/jpeg", "image/png"]
                  .includes(row.mimeType ?? "")
              : row.fileId === null
          )
        )
      ) {
        throw new Error("Invalid sketch response");
      }

      return commit(() => {
        setRows(result);
        setSnapshotKey(deliveryId);
        setSettledKey(deliveryId);
        setErrorKey("");
      });
    },
    onError: () => {
      setSettledKey(deliveryId);
      setErrorKey(deliveryId);
    }
  });

  const visibleRows = snapshotKey === deliveryId ? rows : [];
  const hasSnapshot = snapshotKey === deliveryId;
  const pending = settledKey !== deliveryId;
  const error = errorKey === deliveryId;

  if (pending && !hasSnapshot) {
    return <p role="status" className="rounded-lg border border-slate-200 p-5 text-center text-xs text-slate-500">
      Loading product sketches...
    </p>;
  }

  if (error && !hasSnapshot) {
    return <div role="alert" className="rounded-lg border border-slate-200 p-4 text-center text-xs text-slate-600">
      Product sketches could not be loaded.
      <button type="button"
        className="mt-2 block mx-auto rounded border border-slate-300 px-3 py-1.5"
        onClick={() => void revalidation.request(true)}>
        Retry
      </button>
    </div>;
  }

  if (!visibleRows.length && !error) {
    return <p className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-400">
      No delivered product lines recorded.
    </p>;
  }

  return <>
    {error && <div role="alert" className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
      Showing the last confirmed product sketches.
      <button type="button"
        className="ml-2 rounded border border-amber-300 bg-white px-3 py-1.5"
        onClick={() => void revalidation.request(true)}>
        Retry
      </button>
    </div>}
    {visibleRows.length ? <div className="flex flex-col gap-2">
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
        <DocumentPreviewButton
          file={{ source: `/api/warehouse/shipments/${deliveryId}/items/${row.itemId}/sketches/${row.fileId}`, filename: row.originalFilename ?? undefined, title: "Product Drawing" }}
          className="mt-2 inline-flex items-center gap-2 rounded border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-800">
          <Eye size={12}/> View Drawing
        </DocumentPreviewButton>
      </> : <p className="mt-2 text-xs text-slate-500">
        {row.status === "none"
          ? "No sketch on file for this product."
          : "The linked drawing is currently unavailable."}
      </p>}
    </div>)}
    </div> : <p className="rounded-lg border border-dashed border-slate-300 p-5 text-center text-xs text-slate-400">
      No delivered product lines recorded.
    </p>}
  </>;
}