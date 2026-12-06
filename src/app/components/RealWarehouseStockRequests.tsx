import { useCallback, useEffect, useMemo, useState } from "react";
import { listStockRequests, processStockRequest } from "../api/stockRequests.js";
import { StockRequestsModal, type StockRequestPresentation } from "./StockRequestsModal";
import { useMaterials } from "../store/materials";
import { mapStockRequestRecord, type ApiRequest } from "./stockRequestPresentation";

export function RealWarehouseStockRequests({ onClose, initialRequestId }: { onClose: () => void; initialRequestId?: string }) {
  const { rawMaterials } = useMaterials();
  const [rows, setRows] = useState<ApiRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await listStockRequests();
      setRows(result as ApiRequest[]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load Stock Requests.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const materialUnits = useMemo(() => new Map(
    rawMaterials.flatMap((material) => material.databaseId ? [[material.databaseId, material.unit] as const] : [])
  ), [rawMaterials]);
  const requests = useMemo(() => rows.map((row) => ({
    ...mapStockRequestRecord(row, materialUnits),
    liveStock: Object.fromEntries(row.lines.map(line => [
      line.materialId,
      line.liveStockQuantity == null ? null : Number(line.liveStockQuantity)
    ]))
  })), [rows, materialUnits]);

  const respond = useCallback(async (request: StockRequestPresentation) => {
    setSaving(true);
    try {
      await processStockRequest(request.requestId, {
        status: "responded",
        lines: []
      });
      await load();
    } finally {
      setSaving(false);
    }
  }, [load]);

  return (
    <StockRequestsModal
      mode="warehouse"
      onClose={onClose}
      initialRequestId={initialRequestId}
      adapter={{ requests, loading, error, saving, retry: load, respond }}
    />
  );
}
