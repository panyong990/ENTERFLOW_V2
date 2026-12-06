import { useMemo, useRef, useState } from "react";

export type ReplenishmentMaterial = {
  materialId: string;
  name: string;
  unit: string;
  requiredQuantity: string;
  currentQuantity: string | null;
};

export type ReplenishmentCommand = {
  confirmed: true;
  operationId: string;
  reason: string;
  items: {
    materialId: string;
    expectedQuantity: string;
    addedQuantity: string;
  }[];
};

type Props = {
  materials: ReplenishmentMaterial[];
  saving?: boolean;
  submissionEnabled?: boolean;
  onSubmit: (command: ReplenishmentCommand) => Promise<void>;
  onCancel: () => void;
};

const wholeUnits = new Set([
  "pc", "pcs", "sheet", "plate", "box",
  "bag", "sack", "set", "sets", "bundle",
  "roll", "pc/gal"
]);

function decimal(value: string): bigint | null {
  if (!/^\d{1,11}(?:\.\d{1,4})?$/.test(value)) {
    return null;
  }

  const [whole, fraction = ""] = value.split(".");

  return BigInt(whole) * 10000n +
    BigInt(fraction.padEnd(4, "0"));
}

function format(value: bigint): string {
  const whole = String(value / 10000n);
  const fraction = String(value % 10000n)
    .padStart(4, "0").replace(/0+$/, "");

  return fraction ? whole + "." + fraction : whole;
}

export function StockRequestReplenishment({
  materials,
  saving = false,
  submissionEnabled = false,
  onSubmit,
  onCancel
}: Props) {
  // Freeze the stock baseline for the entire editing session.
  const [baseline] = useState(() =>
    materials.map(material => ({ ...material }))
  );

  const [quantities, setQuantities] =
    useState<Record<string, string>>({});

  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);

  const lock = useRef(false);
  const operation = useRef<ReplenishmentCommand | null>(null);

  const busy = saving || submitting;

  const rows = useMemo(() => baseline.map(material => {
    const input = quantities[material.materialId] ?? "";
    const added = input === "" ? 0n : decimal(input);

    const current = material.currentQuantity === null
      ? null
      : decimal(material.currentQuantity);

    const required = decimal(material.requiredQuantity);

    const whole = wholeUnits.has(
      material.unit.trim().toLowerCase()
    );

    const next = current !== null && added !== null
      ? current + added
      : null;

    const exceedsLimit =
      next !== null && next > 999999999999999n;

    const invalid =
      exceedsLimit ||
      added === null ||
      required === null ||
      (added !== null && added > 0n && current === null) ||
      (whole && added !== null && added % 10000n !== 0n) ||
      (whole && added !== null && added > 0n &&
        next !== null && next % 10000n !== 0n);

    const shortage = next !== null && required !== null
      ? (required > next ? required - next : 0n)
      : null;

    return {
      ...material,
      input,
      added,
      current,
      next,
      shortage,
      exceedsLimit,
      invalid
    };
  }), [baseline, quantities]);

  const changes = rows.filter(row =>
    row.added !== null && row.added > 0n
  );

  const valid =
    baseline.length > 0 &&
    changes.length > 0 &&
    rows.every(row => !row.invalid) &&
    reason.trim().length > 0 &&
    reason.trim().length <= 150 &&
    confirmed;

  const sufficient = rows.every(row =>
    row.shortage !== null && row.shortage === 0n
  );

  function editQuantity(materialId: string, value: string) {
    if (busy || uncertain) return;

    setQuantities(previous => ({
      ...previous,
      [materialId]: value
    }));

    setConfirmed(false);
    setError("");
  }

  async function submit() {
    if (!submissionEnabled || !valid || busy || lock.current || uncertain) return;

    lock.current = true;
    setSubmitting(true);
    setError("");

    try {
      const command: ReplenishmentCommand = {
        confirmed: true,
        operationId: crypto.randomUUID(),
        reason: reason.trim(),
        items: changes.map(row => ({
          materialId: row.materialId,
          expectedQuantity: format(row.current!),
          addedQuantity: format(row.added!)
        }))
      };

      operation.current = command;

      await onSubmit(command);

    } catch (cause) {
      // Never generate another operation automatically
      // after a submission whose outcome is uncertain.
      setUncertain(true);

      setError(
        cause instanceof Error
          ? cause.message
          : "The stock adjustment could not be confirmed."
      );
    } finally {
      lock.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section
      className="rounded-lg border border-slate-200 bg-white p-4 font-dm"
      aria-label="Stock replenishment"
    >
      <h3 className="text-sm font-bold text-slate-800">
        Replenish Stock
      </h3>

      <p className="mt-1 text-xs text-slate-500">
        Record only additional materials physically received.
        This does not reserve or deduct materials for production.
      </p>

      <div className="mt-4 space-y-3">
        {rows.map(row => (
          <div
            key={row.materialId}
            className="rounded-md border border-slate-200 p-3"
          >
            <div className="text-xs font-bold text-slate-800">
              {row.name}
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Required</div>
                <div className="font-semibold">
                  {row.requiredQuantity} {row.unit}
                </div>
              </div>

              <div>
                <div className="text-slate-500">Current stock</div>
                <div className="font-semibold">
                  {row.current === null
                    ? "Unverified"
                    : `${format(row.current)} ${row.unit}`}
                </div>
              </div>
            </div>

            <label className="mt-3 block text-xs font-semibold">
              Additional stock ({row.unit})
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={row.input}
                disabled={busy || uncertain || row.current === null}
                onChange={event =>
                  editQuantity(row.materialId, event.target.value)
                }
                placeholder="0"
                className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-100"
              />
            </label>

            {row.invalid && (
              <p className="mt-1 text-xs text-red-600">
                {row.exceedsLimit
                  ? "Resulting stock exceeds the maximum supported quantity."
                  : "Enter a valid positive quantity for this unit."}
              </p>
            )}

            <div className="mt-3 grid grid-cols-2 gap-3 rounded-md bg-slate-50 p-3 text-xs">
              <div>
                <div className="text-slate-500">New stock</div>
                <div className="font-bold text-slate-800">
                  {row.next === null
                    ? "Unavailable"
                    : `${format(row.next)} ${row.unit}`}
                </div>
              </div>

              <div>
                <div className="text-slate-500">
                  Remaining shortage
                </div>
                <div className={
                  row.shortage === 0n
                    ? "font-bold text-green-700"
                    : "font-bold text-amber-700"
                }>
                  {row.shortage === null
                    ? "Unavailable"
                    : `${format(row.shortage)} ${row.unit}`}
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      <label className="mt-4 block text-xs font-semibold">
        Reason for adjustment
        <textarea
          rows={2}
          maxLength={150}
          value={reason}
          disabled={busy || uncertain}
          onChange={event => {
            setReason(event.target.value);
            setConfirmed(false);
          }}
          placeholder="Describe the stock received..."
          className="mt-1 block w-full rounded-md border border-slate-300 p-2 text-xs"
        />
      </label>

      <div className="mt-3 flex items-center justify-between rounded-md bg-slate-50 p-3 text-xs">
        <span>Expected request status</span>
        <span className={
          sufficient
            ? "font-bold text-green-700"
            : "font-bold text-amber-700"
        }>
          {sufficient ? "RESOLVED" : "AWAITING STOCK"}
        </span>
      </div>

      <label className="mt-4 flex items-start gap-2 text-xs text-slate-700">
        <input
          type="checkbox"
          checked={confirmed}
          disabled={busy || uncertain}
          onChange={event => setConfirmed(event.target.checked)}
        />
        I confirm that these quantities represent actual
        additional stock received by Warehouse.
      </label>

      {error && (
        <div
          role="alert"
          className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"
        >
          <div>{error}</div>
          <div className="mt-2">
            Submission requires verification before another
            stock adjustment can be attempted.
          </div>
          {operation.current && (
            <div className="mt-2 break-all">
              Operation: {operation.current.operationId}
            </div>
          )}
        </div>
      )}

      {!submissionEnabled && (
        <p role="status" className="mt-3 text-xs text-slate-500">
          Preview mode: stock adjustment submission is not yet enabled.
        </p>
      )}

      <div className="mt-4 flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={busy || uncertain}
          onClick={onCancel}
          className="rounded-md border border-slate-300 px-4 py-2 text-xs font-bold disabled:opacity-50"
        >
          CANCEL
        </button>

        <button
          type="button"
          disabled={!submissionEnabled || !valid || busy || uncertain}
          onClick={() => void submit()}
          className="rounded-md px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
          style={{ backgroundColor: "#1A2B4A" }}
        >
          {busy
            ? "SENDING..."
            : "UPDATE STOCK & SEND RESPONSE"}
        </button>
      </div>
    </section>
  );
}
