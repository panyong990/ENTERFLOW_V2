import { useStockRequestRevalidation } from "./useStockRequestRevalidation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  processStockRequest,
  verifyStockReplenishment
} from "../api/stockRequests.js";
import { useSession } from "../store/session";
import type { ReplenishmentCommand } from "./StockRequestReplenishment";
import {
  createScopedStockReplenishmentRecovery
} from "../lib/stockReplenishmentRecovery.mjs";
import {
  createStockReplenishmentSubmission
} from "../lib/stockReplenishmentSubmission.mjs";
import { StockRequestsModal, type StockRequestPresentation } from "./StockRequestsModal";
import { useMaterials } from "../store/materials";
import { mapStockRequestRecord, type ApiRequest } from "./stockRequestPresentation";

export function RealWarehouseStockRequests({ onClose, initialRequestId }: { onClose: () => void; initialRequestId?: string }) {
  const { rawMaterials, inventoryLoading, synchronizeInventory } = useMaterials();
  const session = useSession();
  const recoveryAccount = String(
    "userId" in session ? session.userId ?? "" : ""
  );

  const recoveryAvailable =
    session.mode === "real" &&
    session.role === "warehouse" &&
    /^[1-9][0-9]*$/.test(recoveryAccount) &&
    typeof navigator.locks?.request === "function";
  const [rows, setRows] = useState<ApiRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const mutationLock = useRef(false);

  const { load, acquire, synchronize } = useStockRequestRevalidation({
    apply: setRows, setLoading, setError,
  });
  const observedInventory = useRef(rawMaterials);
  const inventoryInitialized = useRef(false);
  useEffect(() => {
    if (inventoryLoading) return;
    const changed = observedInventory.current !== rawMaterials;
    observedInventory.current = rawMaterials;
    if (!inventoryInitialized.current) {
      inventoryInitialized.current = true;
      return;
    }
    // Inventory refreshed elsewhere may invalidate these observations. Read
    // the authoritative request graph again; never substitute inventory-store
    // quantities. The existing controller still defers protected drafts/writes.
    if (changed && !mutationLock.current) void load();
  }, [rawMaterials, inventoryLoading, load]);




  const materialUnits = useMemo(() => new Map(
    rawMaterials.flatMap((material) => material.databaseId ? [[material.databaseId, material.unit] as const] : [])
  ), [rawMaterials]);
  const requests = useMemo(() => rows.map((row) => ({
    ...mapStockRequestRecord(row, materialUnits),
    replenishmentMaterials: row.lines.map(line => {
      const unit = line.unit ??
        materialUnits.get(line.materialId) ?? "Not recorded";

      return {
        materialId: line.materialId,
        name: line.materialName,
        unit,
        requiredQuantity: String(line.requiredQuantity),
        currentQuantity:
          line.liveStockQuantity == null || unit === "Not recorded"
            ? null
            : String(line.liveStockQuantity)
      };
    }),
    liveStock: Object.fromEntries(row.lines.map(line => [
      line.materialId,
      line.liveStockQuantity == null ? null : Number(line.liveStockQuantity)
    ]))
  })), [rows, materialUnits]);

  const acquireReplenishmentDraft = useCallback(
    () => acquire("warehouse-replenishment-draft"),
    [acquire]
  );

  const recovery = useMemo(() => {
    if (!recoveryAvailable) return null;

    try {
      return createScopedStockReplenishmentRecovery(
        window.localStorage,
        {
          userId: recoveryAccount,
          environment: "phase2-shared:" + window.location.origin
        }
      );
    } catch {
      return null;
    }
  }, [recoveryAvailable, recoveryAccount]);

  const respond = useCallback(async (
    request: StockRequestPresentation
  ) => {
    if (mutationLock.current) {
      throw new Error("A Stock Request action is already processing.");
    }

    const performResponse = async () => {
      if (recovery?.read(request.requestId)) {
        throw new Error(
          "Verify the previous stock adjustment before sending another response."
        );
      }

      const release = acquire("warehouse-stock-response");

      try {
        await processStockRequest(request.requestId, {
          status: "responded",
          lines: []
        });
      } finally {
        release();
        await load();
      }
    };

    mutationLock.current = true;
    setSaving(true);

    try {
      if (typeof navigator.locks?.request === "function") {
        await navigator.locks.request(
          "enterflow:stock-replenishment:" + request.requestId,
          { ifAvailable: true },
          async lock => {
            if (!lock) {
              throw new Error(
                "This Stock Request is processing in another browser tab."
              );
            }

            await performResponse();
          }
        );
      } else {
        if (recoveryAvailable) {
          throw new Error("Stock Request protection is unavailable.");
        }

        await performResponse();
      }
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  }, [load, acquire, recovery, recoveryAvailable]);

  const latestSynchronization = useRef(synchronizeInventory);
  latestSynchronization.current = synchronizeInventory;

  const coordinator = useMemo(() => {
    if (!recovery) return null;

    return createStockReplenishmentSubmission({
      recovery,
      process: processStockRequest,
      verify: verifyStockReplenishment,
      synchronize: async () => {
        const [requestsLoaded] = await Promise.all([
          synchronize(),
          latestSynchronization.current()
        ]);

        if (requestsLoaded !== true) {
          throw new Error("Stock Request synchronization was not confirmed.");
        }
      }
    });
  }, [recovery, synchronize]);

  const executeReplenishment = useCallback(async (
    requestId: string,
    command?: ReplenishmentCommand
  ) => {
    if (!coordinator || !recoveryAvailable) {
      throw new Error("Secure replenishment recovery is unavailable.");
    }

    if (mutationLock.current) {
      throw new Error("A Stock Request action is already processing.");
    }

    mutationLock.current = true;
    setSaving(true);

    try {
      return await navigator.locks.request(
        "enterflow:stock-replenishment:" + requestId,
        { ifAvailable: true },
        async lock => {
          if (!lock) {
            throw new Error(
              "This Stock Request is processing in another browser tab."
            );
          }

          if (command) {
            return coordinator.submit(requestId, command);
          }

          return coordinator.recover(requestId);
        }
      );
    } finally {
      mutationLock.current = false;
      setSaving(false);
    }
  }, [coordinator, recoveryAvailable]);

  const getRecoveryOperation = (requestId: string): string | null => {
    if (!recovery) return null;

    try {
      return recovery.read(requestId)?.command.operationId ?? null;
    } catch {
      return "unavailable";
    }
  };

  const recoverReplenishment = async (requestId: string) => {
    const result = await executeReplenishment(requestId);

    if (result.state === "completed") {
      return "Stock adjustment verified and synchronized.";
    }

    if (result.state === "idle") {
      return "No unresolved adjustment was found.";
    }

    if (result.state === "synchronization_required") {
      return "Stock adjustment confirmed. Inventory synchronization is still required.";
    }

    if (result.state === "inconsistent") {
      return "Recorded evidence does not match. Contact your administrator before making another adjustment.";
    }

    return "The adjustment is not yet confirmed. Do not submit another adjustment.";
  };

  const replenish = useCallback(async (
    request: StockRequestPresentation,
    command: ReplenishmentCommand
  ) => {
    const result = await executeReplenishment(
      request.requestId, command
    );

    if (result.state === "rejected") {
      throw new Error(
        result.code === "STALE_RECORD"
          ? "Inventory changed before submission. Current stock has been refreshed. Review the quantities and try again."
          : "The stock adjustment was rejected. Review the quantities and reason before trying again."
      );
    }

    if (result.state === "synchronization_required") {
      throw new Error(
        "Stock adjustment was recorded. Verify the previous adjustment to finish synchronization."
      );
    }

    if (result.state === "inconsistent") {
      throw new Error(
        "Recorded adjustment evidence does not match. Contact your administrator before making another adjustment."
      );
    }

    if (result.state !== "completed") {
      throw new Error(
        "Replenishment requires recovery. Do not submit another adjustment."
      );
    }
  }, [executeReplenishment]);

  return (
    <StockRequestsModal
      mode="warehouse"
      onClose={onClose}
      initialRequestId={initialRequestId}
      adapter={{
        requests, loading, error, saving,
        retry: load,
        respond,
        acquireReplenishmentDraft,
        replenish,
        getRecoveryOperation,
        recoverReplenishment,
        replenishmentEnabled: recoveryAvailable && !!recovery && !!coordinator
      }}
    />
  );
}
