import { useEffect, useState, useRef } from "react";
import { X, PackageMinus } from "lucide-react";
import { useMaterials } from "../store/materials";
import {
  listWarehouseShortages,
  supplyWarehouseShortage
} from "../api/warehouseShortages.js";
import { useWarehouseRevalidation } from "./useWarehouseRevalidation";

type Report = {
  id: string;
  jobOrderId: string;
  jobOrderReference: string;
  materialName: string;
  unit: string;
  quantityNeeded: string | number;
  availableQuantity: string | number | null;
  quantityStatus: string;
  description: string;
  status: string;
  jobStatus: string;
  archivedAt?: string | null;
  completedAt?: string | null;
};

function quantity(value: unknown) {
  if (value == null || !Number.isFinite(Number(value))) {
    return "Not verified";
  }
  return Number(value).toLocaleString("en-PH", {
    maximumFractionDigits: 4
  });
}

function eligible(report: Report) {
  return report.status === "pending" &&
    ["prepared", "in_production"].includes(report.jobStatus) &&
    !report.archivedAt &&
    !report.completedAt &&
    report.quantityStatus === "verified" &&
    report.availableQuantity != null &&
    Number.isFinite(Number(report.availableQuantity)) &&
    Number(report.quantityNeeded) > 0 &&
    Number(report.availableQuantity) >= Number(report.quantityNeeded);
}

export function RealWarehouseShortages({
  onClose, initialReportId
}: {
  onClose: () => void; initialReportId?: string
}) {
  const { synchronizeInventory } = useMaterials();

  const [reports, setReports] = useState<Report[]>([]);
  const [filter, setFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const lock = useRef(false);
  const handledInitialReport = useRef<string | undefined>(undefined);

  const revalidation = useWarehouseRevalidation({
    enabled: true,
    refresh: async (signal, { commit }) => {
      const result = await listWarehouseShortages(signal);
      return commit(() => {
        setReports(result as Report[]);
        setError("");
        setLoading(false);
      });
    },
    onError: cause => {
      setLoading(false);
      setError(cause instanceof Error
        ? cause.message
        : "Unable to load material shortages.");
    }
  });

  useEffect(() => {
    if (!saving && !confirming) return;
    return revalidation.protection.acquire(
      saving ? "shortage-supply" : "shortage-confirmation"
    );
  }, [confirming, revalidation.protection, saving]);


  // Consume each navigation target once, after a confirmed read.
  // Background refresh must not reopen a dismissed report.
  useEffect(() => {
    if (!initialReportId) {
      handledInitialReport.current = undefined;
      return;
    }

    if (
      handledInitialReport.current === initialReportId ||
      loading || error || saving || confirming ||
      uncertain || lock.current
    ) return;

    handledInitialReport.current = initialReportId;

    if (reports.some(report => report.id === initialReportId)) {
      setSelectedId(initialReportId);
    }
  }, [
    initialReportId, reports, loading, error,
    saving, confirming, uncertain
  ]);

  const selected = reports.find(r => r.id === selectedId);

  const visible = reports.filter(r =>
    filter === "all" || r.status === filter
  );

  async function supply() {
    if (!selected || !eligible(selected) ||
        lock.current || uncertain || !confirming ||
        loading || error) return;

    lock.current = true;
    setSaving(true);
    setError("");
    setMessage("");

    try {
      await supplyWarehouseShortage(
        selected.jobOrderId,
        selected.id
      );

      setConfirming(false);
      setUncertain(true);
      setMessage("Supply recorded. Verifying current inventory and report status.");
      await synchronizeInventory();
      // The protected report read resumes once the mutation lock is released.
      void revalidation.request(true);
      setMessage("Materials supplied. Inventory refreshed; check the latest report before another supply.");
    } catch (cause) {
      setUncertain(true);
      setConfirming(false);
      setError(cause instanceof Error
        ? cause.message
        : "Supply outcome could not be confirmed.");
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  async function checkLatest() {
    if (lock.current) return;

    lock.current=true;
    try {
      await synchronizeInventory();
      const refreshed = await revalidation.request(true);
      if (refreshed) {
        setUncertain(false); setConfirming(false); setError("");
      }
    } catch (cause) {
      setUncertain(true);
      setError(cause instanceof Error ? cause.message : "Inventory reconciliation could not be confirmed.");
    } finally { lock.current=false; }
  }

  const primary =
    "rounded-md bg-[#1A2B4A] px-4 py-2 text-xs font-bold text-white disabled:opacity-50";

  const secondary =
    "rounded-md border border-slate-300 px-4 py-2 text-xs font-bold text-[#1A2B4A] disabled:opacity-50";

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true"
        aria-label="Production Material Shortages"
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-xl font-dm">

        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-[#1A2B4A]">
              <PackageMinus size={20}/>
              MATERIAL SHORTAGES
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Production requests for additional materials
            </p>
          </div>

          <button type="button" aria-label="Close"
            disabled={saving}
            onClick={onClose}>
            <X size={20}/>
          </button>
        </div>

        <div className="overflow-y-auto p-6">

          {error && (
            <div role="alert" className="mb-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              {error}
                {!uncertain && (
                  <button
                    type="button"
                    className="ml-2 underline"
                    onClick={() => void revalidation.request(true)}
                  >
                    Retry
                  </button>
                )}
            </div>
          )}

          {message && (
            <div role="status" className="mb-4 rounded-md bg-green-50 p-3 text-sm text-green-700">
              {message}
            </div>
          )}

          {uncertain && (
            <div className="mb-4 flex items-center justify-between gap-3 rounded-md bg-amber-50 p-3 text-sm text-amber-800">
              <span>Check the latest report status before attempting another supply.</span>
              <button
                type="button"
                disabled={loading || saving}
                onClick={() => void checkLatest()}
                className={secondary}
              >
                CHECK LATEST
              </button>
            </div>
          )}

          <div className="mb-4 flex flex-wrap items-center gap-2">
            {!selected && ["all","pending","supplied","resolved"].map(status => (
              <button key={status} type="button"
                disabled={saving}
                onClick={() => setFilter(status)}
                className={filter === status ? primary : secondary}>
                {status.toUpperCase()} ({status === "all"
                  ? reports.length
                  : reports.filter(r => r.status === status).length})
              </button>
            ))}

            {selected && (
              <button type="button" disabled={saving}
                onClick={() => {
                  setSelectedId(null);
                  setConfirming(false);
                }}
                className={secondary}>
                BACK TO REPORTS
              </button>
            )}

          </div>

          {loading ? (
            <p className="py-8 text-center text-sm text-slate-500">
              Loading material shortages...
            </p>
          ) : !selected ? (
            <div className="space-y-3">

              {!visible.length && !error && (
                <p className="py-8 text-center text-sm text-slate-500">
                  No material shortage reports found.
                </p>
              )}

              {visible.map(report => (
                <button type="button" key={report.id}
                  onClick={() => {
                    setSelectedId(report.id);
                    setConfirming(false);
                    setMessage("");
                  }}
                  className="w-full rounded-lg border border-slate-200 p-4 text-left hover:bg-slate-50">

                  <div className="flex justify-between gap-3">
                    <span className="font-bold text-[#1A2B4A]">
                      {report.jobOrderReference}
                    </span>
                    <span className={
                      "text-xs font-bold uppercase " +
                      (report.status === "pending"
                        ? "text-amber-700"
                        : report.status === "supplied"
                          ? "text-blue-700"
                          : "text-green-700")
                    }>
                      {report.status}
                    </span>
                  </div>

                  <p className="mt-1 text-xs text-slate-500">
                    Shortage Report #{report.id}
                  </p>

                  <p className="mt-2 text-sm font-medium">
                    {report.materialName}
                  </p>

                  <p className="text-xs text-slate-600">
                    Required: {quantity(report.quantityNeeded)} {report.unit}
                  </p>
                </button>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200">

              <div className="border-b border-slate-200 bg-slate-50 p-4">
                <div className="flex justify-between">
                  <h3 className="font-bold text-[#1A2B4A]">
                    {selected.jobOrderReference}
                  </h3>
                  <span className="text-xs font-bold uppercase text-slate-600">
                    {selected.status}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Shortage Report #{selected.id}
                </p>
              </div>

              <div className="space-y-4 p-4">

                <div>
                  <p className="text-xs font-bold text-slate-500">MATERIAL</p>
                  <p className="mt-1 font-bold text-[#1A2B4A]">
                    {selected.materialName}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md bg-slate-50 p-3">
                    <p className="text-xs text-slate-500">Quantity Needed</p>
                    <p className="mt-1 font-bold">
                      {quantity(selected.quantityNeeded)} {selected.unit}
                    </p>
                  </div>

                  <div className="rounded-md bg-slate-50 p-3">
                    <p className="text-xs text-slate-500">Current Stock</p>
                    <p className="mt-1 font-bold">
                      {quantity(selected.availableQuantity)} {selected.unit}
                    </p>
                  </div>
                </div>

                <div>
                  <p className="text-xs font-bold text-slate-500">
                    REASON FOR SHORTAGE
                  </p>
                  <p className="mt-1 whitespace-pre-wrap text-sm">
                    {selected.description || "Not recorded"}
                  </p>
                </div>

                {selected.status === "pending" && !eligible(selected) && (
                  <div className="rounded-md bg-amber-50 p-3 text-sm text-amber-800">
                    {selected.availableQuantity == null ||
                     selected.quantityStatus !== "verified"
                      ? "Inventory quantity must be verified before supplying materials."
                      : Number(selected.availableQuantity) < Number(selected.quantityNeeded)
                        ? "Insufficient stock. Additional stock needed: " +
                          quantity(Math.max(0,
                            Number(selected.quantityNeeded) -
                            Number(selected.availableQuantity)
                          )) + " " + selected.unit
                        : "This Job Order is not eligible for fulfillment."}
                  </div>
                )}

                {selected.status === "supplied" && (
                  <div className="rounded-md bg-blue-50 p-3 text-sm text-blue-800">
                    Materials supplied. Awaiting Production confirmation.
                  </div>
                )}

                {selected.status === "resolved" && (
                  <div className="rounded-md bg-green-50 p-3 text-sm text-green-800">
                    Production has confirmed receipt.
                  </div>
                )}

                {confirming && eligible(selected) && (
                  <div className="rounded-md border border-amber-200 bg-amber-50 p-4 text-sm">
                    <p className="font-bold text-amber-900">
                      Confirm material supply
                    </p>
                    <p className="mt-2 text-amber-800">
                      This will deduct {quantity(selected.quantityNeeded)} {selected.unit}
                      {" "}from Inventory.
                    </p>
                    <p className="mt-1 text-amber-800">
                      Remaining stock: {quantity(
                        Number(selected.availableQuantity) -
                        Number(selected.quantityNeeded)
                      )} {selected.unit}
                    </p>
                    <p className="mt-2 text-amber-800">
                      Confirm only when the materials have been supplied to Production.
                    </p>
                  </div>
                )}
              </div>

              {selected.status === "pending" && (
                <div className="flex justify-end gap-2 border-t border-slate-200 p-4">

                  {confirming && (
                    <button type="button" disabled={saving}
                      onClick={() => setConfirming(false)}
                      className={secondary}>
                      CANCEL
                    </button>
                  )}

                  <button type="button"
                    disabled={!eligible(selected) || saving ||
                      loading || uncertain || !!error}
                    onClick={() => confirming
                      ? void supply()
                      : setConfirming(true)}
                    className={primary}>
                    {saving ? "SUPPLYING..."
                      : confirming ? "CONFIRM SUPPLY"
                      : "SUPPLY MATERIALS"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
