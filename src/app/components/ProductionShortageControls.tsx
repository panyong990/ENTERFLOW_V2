import { useEffect, useState } from "react";
import { api } from "../api/client";
import type { ProductionJobOrder } from "./useProductionJobOrders";

interface Material {
  id: string;
  name: string;
  itemCode?: string | null;
  unit: string;
}

interface Shortage {
  id: string;
  materialName: string;
  quantityNeeded: string | number;
  unit?: string;
  status: string;
  description: string;
  resolvedAt: string | null;
  supplied?: boolean | number | string;
}

const validId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[1-9]\d{0,19}$/.test(value) &&
  BigInt(value) <= 18446744073709551615n;

export function ProductionShortageControls({
  record, busy, onMutation, leadingAction, onProtectionChange, targetShortageId
}: {
  record: ProductionJobOrder;
  busy: boolean;
  onMutation: (request: () => Promise<unknown>) => Promise<boolean>;
  leadingAction?: React.ReactNode;
  onProtectionChange?: (active: boolean) => void;
  targetShortageId?: string;
}) {
  const [reporting, setReporting] = useState(false);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [reload, setReload] = useState(0);
  const [materialId, setMaterialId] = useState("");
  const [quantity, setQuantity] = useState("");
  const [description, setDescription] = useState("");
  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState("");

  useEffect(() => {
    onProtectionChange?.(reporting || resolvingId !== null);
    return () => onProtectionChange?.(false);
  }, [onProtectionChange, reporting, resolvingId]);

  useEffect(() => {
    if (!reporting) return;

    const controller = new AbortController();

    setMaterials([]);
    setMaterialId("");
    setLoading(true);
    setLoadError("");

    api<{ materials: Material[] }>(`/api/production/job-orders/${encodeURIComponent(record.id)}/materials`, {
      signal: controller.signal
    }).then(result => {
      if (controller.signal.aborted) return;

      if (!Array.isArray(result?.materials) ||
          !result.materials.every(row =>
            validId(row.id) &&
            typeof row.name === "string" &&
            typeof row.unit === "string")) {
        throw new Error("Invalid material catalog response.");
      }

      setMaterials(result.materials);
    }).catch(cause => {
      if (!controller.signal.aborted) {
        setLoadError(cause instanceof Error
          ? cause.message : "Unable to load materials.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });

    return () => controller.abort();
  }, [reporting,reload,record.id]);

  const reports = Array.isArray(record.shortages)
    ? record.shortages as Shortage[] : null;

  useEffect(() => {
    if (!targetShortageId || !reports?.some(row => row.id === targetShortageId)) return;
    const target = document.getElementById(`production-shortage-${targetShortageId}`);
    target?.scrollIntoView({block: "center"});
    target?.focus();
  }, [targetShortageId, reports]);

  const selectedMaterial = materials.find(
    row => row.id === materialId
  );

  const active = ["prepared","in_production"].includes(record.status);

  const recordsAvailable = reports !== null &&
    reports.every(row => validId(row.id)) &&
    typeof record.paused === "boolean";

  const unresolved = reports?.filter(
    row => row.status !== "resolved" || !row.resolvedAt
  ) ?? [];

  const consistent = recordsAvailable &&
    record.paused === (unresolved.length > 0);

  const available = active && consistent && validId(record.id);

  const quantityValid =
    /^\d{1,10}(?:\.\d{1,4})?$/.test(quantity.trim()) &&
    Number(quantity) > 0;

  async function reportShortage() {
    if (busy || !available || loading || loadError ||
        !selectedMaterial || !quantityValid ||
        !description.trim()) return;

    const currentStage = record.stageCoverage === "valid"
      ? record.stages?.find(
          row => row.position === record.currentStageCursor
        )
      : undefined;

    const success = await onMutation(() =>
      api("/api/phase2/production/shortages", {
        method: "POST",
        body: {
          jobOrderId: record.id,
          materialId: selectedMaterial.id,
          quantity: quantity.trim(),
          description: description.trim(),
          ...(validId(currentStage?.id)
            ? { stageId: currentStage.id } : {})
        }
      })
    );

    if (success) {
      setReporting(false);
      setMaterialId("");
      setQuantity("");
      setDescription("");
    }
  }

  async function resolveShortage() {
    const target = unresolved.find(row =>
      row.id === resolvingId &&
      row.status === "pending" &&
      row.resolvedAt == null &&
      (row.supplied === true || row.supplied === 1 || row.supplied === "1")
    );

    if (!target || busy || !available ||
        !confirmed || !reason.trim()) return;

    const success = await onMutation(() =>
      api(
        `/api/phase2/production/job-orders/${record.id}/shortages/${target.id}/resolve`,
        {
          method: "POST",
          body: {
            confirmedReceived: true,
            reason: reason.trim()
          }
        }
      )
    );

    if (success) {
      setResolvingId(null);
      setConfirmed(false);
      setReason("");
    }
  }

  return (
    <section className="mt-4 font-dm text-sm">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {leadingAction}


        <button
          type="button"
          disabled={!available || busy}
          onClick={() => setReporting(value => !value)}
          className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-40"
        >
          {reporting ? "Cancel Report" : "Report Material Shortage"}
        </button>
      </div>

      {!consistent ? (
        <p role="alert" className="mt-3 text-slate-500">
          Shortage records are unavailable or inconsistent.
          Refresh Job Order details before making changes.
        </p>
      ) : unresolved.length > 0 ? (
        <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 font-semibold text-amber-900">
          MATERIAL SHORTAGE - PRODUCTION PAUSED
          <p className="mt-1 text-xs font-normal">
            {unresolved.length} unresolved shortage(s)
          </p>
        </div>
      ) : null}

      {reporting && available && (
        <div className="mt-4 space-y-3 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <p className="text-xs text-amber-900">
            Reporting a shortage pauses this Job Order.
            Inventory quantities will not be changed.
          </p>

          {loading && <p role="status">Loading raw materials...</p>}

          {loadError && <div role="alert">
            {loadError}
            <button type="button"
              onClick={() => setReload(value => value + 1)}
              className="ml-2 rounded border px-2 py-1">
              Retry
            </button>
          </div>}

          {!loading && !loadError && materials.length === 0 &&
            <p>No raw materials recorded for this Job Order.</p>}

          <label className="block">
            Raw Material
            <select
              value={materialId}
              disabled={loading || Boolean(loadError) || busy}
              onChange={event => setMaterialId(event.target.value)}
              className="mt-1 w-full rounded-md border bg-white p-2"
            >
              <option value="">Select material</option>
              {materials.map(row => (
                <option key={row.id} value={row.id}>
                  {row.itemCode ? `${row.itemCode} - ` : ""}
                  {row.name} ({row.unit})
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            Missing quantity {selectedMaterial
              ? `(${selectedMaterial.unit})` : ""}
            <input
              type="text"
              inputMode="decimal"
              value={quantity}
              disabled={busy}
              onChange={event => setQuantity(event.target.value)}
              className="mt-1 w-full rounded-md border bg-white p-2"
            />
          </label>

          <label className="block">
            Shortage reason
            <textarea
              value={description}
              disabled={busy}
              maxLength={250}
              rows={3}
              onChange={event => setDescription(event.target.value)}
              className="mt-1 w-full rounded-md border bg-white p-2"
            />
          </label>

          <button
            type="button"
            disabled={busy || loading || Boolean(loadError) ||
              !selectedMaterial || !quantityValid || !description.trim()}
            onClick={() => void reportShortage()}
            className="rounded-md bg-amber-700 px-4 py-2 font-semibold text-white disabled:opacity-40"
          >
            Confirm Shortage and Pause
          </button>
        </div>
      )}

      {unresolved.map(row => (
        <div id={`production-shortage-${row.id}`} key={row.id} tabIndex={-1} aria-current={targetShortageId === row.id ? "location" : undefined} className={`mt-3 rounded-lg border p-3 ${targetShortageId === row.id ? "border-blue-500 ring-2 ring-blue-200" : "border-slate-200"}`}>
          <p className="font-semibold">{row.materialName}</p>
          <p className="mt-1 text-slate-600">
            Missing: {row.quantityNeeded} {row.unit ?? ""}
          </p>
          <p className="break-words text-slate-600">
            {row.description}
          </p>
          <p className="mt-1 text-xs">
            Status: {row.status}
          </p>

          {row.status === "pending" && row.resolvedAt == null && (
    <p className="mt-2 text-xs font-semibold"
      style={{color: row.supplied === true || row.supplied === 1 || row.supplied === "1" ? "#1D4ED8" : "#B45309"}}>
      {row.supplied === true || row.supplied === 1 || row.supplied === "1"
        ? "Materials supplied by Warehouse - awaiting receipt confirmation"
        : "Awaiting material supply from Warehouse"}
    </p>
  )}

  {row.status === "pending" && row.resolvedAt == null &&
    (row.supplied === true || row.supplied === 1 || row.supplied === "1") &&
            available && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setResolvingId(row.id);
                  setConfirmed(false);
                  setReason("");
                }}
                className="mt-2 rounded-md border border-green-300 px-3 py-2 font-semibold text-green-700"
              >
                Confirm Material Receipt
              </button>
          )}

          {resolvingId === row.id && available &&
            row.status === "pending" && (
            <div className="mt-3 space-y-3 rounded-md bg-green-50 p-3">
              <label className="flex items-start gap-2">
                <input
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={event => setConfirmed(event.target.checked)}
                />
                I confirm that the missing materials have been
                physically received and checked.
              </label>

              <label className="block">
                Resolution reason
                <textarea
                  rows={3}
                  maxLength={500}
                  value={reason}
                  disabled={busy}
                  onChange={event => setReason(event.target.value)}
                  className="mt-1 w-full rounded border bg-white p-2"
                />
              </label>

              <p className="text-xs text-green-800">
                Production resumes only when every shortage is resolved. Inventory was already deducted during Warehouse supply.
                No inventory quantity will be changed.
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy || !confirmed || !reason.trim()}
                  onClick={() => void resolveShortage()}
                  className="rounded bg-green-700 px-3 py-2 text-white disabled:opacity-40"
                >
                  Confirm Resolution
                </button>

                <button type="button" disabled={busy}
                  onClick={() => setResolvingId(null)}
                  className="rounded border px-3 py-2">
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
    </section>
  );
}
