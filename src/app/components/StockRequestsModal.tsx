import { WarehouseReference } from "./WarehouseReference";
import {
  StockRequestReplenishment,
  type ReplenishmentMaterial,
  type ReplenishmentCommand
} from "./StockRequestReplenishment";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { autofillBOMForType, useMaterials, type BOMLine, type PartCategory } from "../store/materials";
import { resolveProductBOM, type ProductLine, useOrders } from "../store/orders";
import { GROUP_TEMPLATES, groupForType, PART_TO_CATEGORY } from "../store/filterTemplates";
import { useNotifications } from "../store/notifications";
import { useSession } from "../store/session";
import { useStockRequests, type StockRequest, type StockRequestMaterial, type StockResponseMaterial, type StockRequestStatus } from "../store/stockRequests";

type Mode = "sales" | "warehouse";

export type StockRequestPresentation = StockRequest & {
  liveStock?: Record<string, number | null>;
  replenishmentMaterials?: ReplenishmentMaterial[];
  reference?: string;
  quotationReference?: string;
  historyUnavailable?: boolean;
  lineIds?: Record<string, string>;
};

// Data and commands can come from an authenticated adapter while this modal
// remains the single presentation for request lists, reports, and actions.
export interface StockRequestsAdapter {
  requests: StockRequestPresentation[];
  loading?: boolean;
  error?: string;
  saving?: boolean;
  writesUnavailable?: boolean;
  retry?: () => void;
  newRequest?: ReactNode;
  acquireReplenishmentDraft?: () => () => void;
  replenish?: (
    request: StockRequestPresentation,
    command: ReplenishmentCommand
  ) => Promise<void>;
  replenishmentEnabled?: boolean;
  getRecoveryOperation?: (requestId: string) => string | null;
  recoverReplenishment?: (requestId: string) => Promise<string>;
  respond?: (request: StockRequestPresentation, quantities: Record<string, string>, updateInventory: boolean, reason?: string) => Promise<void>;
}

const statusLabel: Record<StockRequestStatus, string> = {
  pending: "PENDING",
  responded: "PENDING",
  update_requested: "PENDING",
  updated: "RESOLVED",
};

const statusColors: Record<StockRequestStatus, { color: string; background: string }> = {
  pending: { color: "#B45309", background: "#FEF3C7" },
  responded: { color: "#B45309", background: "#FEF3C7" },
  update_requested: { color: "#B45309", background: "#FEF3C7" },
  updated: { color: "#15803D", background: "#DCFCE7" },
};

function RequestStatusBadge({ status }: { status: StockRequestStatus }) {
  return (
    <span
      className="inline-flex items-center rounded px-2 py-1 font-dm"
      style={{
        fontSize: 10,
        fontWeight: 800,
        color: statusColors[status].color,
        backgroundColor: statusColors[status].background,
      }}
    >
      {statusLabel[status]}
    </span>
  );
}

const statusFilters: { id: StockRequestStatus | "all"; label: string }[] = [
  { id: "all", label: "ALL" },
  { id: "pending", label: "PENDING" },
  { id: "updated", label: "RESOLVED" },
];

const dateTime = (value?: string) => value ? new Date(value).toLocaleString() : "—";
const quantity = (value: number) => Number.isFinite(value) ? value.toLocaleString("en-PH", { maximumFractionDigits: 4 }) : "Not recorded";

function inferSize(product?: ProductLine): "Large" | "Medium" | "Small" | undefined {
  if (!product?.height) return undefined;
  const height = parseFloat(product.height);
  if (!Number.isFinite(height)) return undefined;
  if (height >= 400) return "Large";
  if (height >= 200) return "Medium";
  return "Small";
}

function productBOM(
  inquiry: ReturnType<typeof useOrders>["inquiries"][number],
  productIndex: number,
  rawMaterials: ReturnType<typeof useMaterials>["rawMaterials"],
  findBOMTemplate: ReturnType<typeof useMaterials>["findBOMTemplate"]
): BOMLine[] | undefined {
  const savedBOM = resolveProductBOM(inquiry, productIndex);
  if (savedBOM?.length) return savedBOM;

  const product = inquiry.products[productIndex];
  if (!product) return undefined;
  const size = inferSize(product);
  const template = findBOMTemplate(product.type, size);
  if (template) return template.bom;

  const autoFilled = autofillBOMForType(product.type, size, {
    depthMm: Number.parseFloat(product.depth ?? "") || undefined,
    pockets: Number.parseFloat(product.pocketCount ?? "") || undefined,
    heightMm: Number.parseFloat(product.height ?? "") || undefined,
  }, rawMaterials).map((entry) => entry.line);
  if (autoFilled.length > 0) return autoFilled;

  const group = groupForType(product.type);
  const seeded: BOMLine[] = [];
  GROUP_TEMPLATES[group].parts.always.forEach((partKey) => {
    const category = PART_TO_CATEGORY[partKey] as PartCategory | undefined;
    if (!category) return;
    const material = rawMaterials.find((item) => item.category === category);
    if (material) seeded.push({ materialId: material.id, partCategory: category, qtyConsumed: 0 });
  });
  return seeded.length > 0 ? seeded : undefined;
}

export function buildStockRequestMaterials(
  inquiry: ReturnType<typeof useOrders>["inquiries"][number],
  rawMaterials: ReturnType<typeof useMaterials>["rawMaterials"],
  findBOMTemplate: ReturnType<typeof useMaterials>["findBOMTemplate"],
  productBomOverrides: (BOMLine[] | null)[] = []
): StockRequestMaterial[] | undefined {
  const requirements = new Map<string, StockRequestMaterial>();
  for (let index = 0; index < inquiry.products.length; index += 1) {
    const product = inquiry.products[index];
    const bom = productBomOverrides[index] ?? productBOM(inquiry, index, rawMaterials, findBOMTemplate);
    if (!bom?.length) return undefined;
    if (!bom.some((line) => Number.isFinite(line.qtyConsumed) && line.qtyConsumed > 0)) return undefined;
    for (const line of bom) {
      if (!line.materialId || !Number.isFinite(line.qtyConsumed) || line.qtyConsumed < 0) return undefined;
      if (line.qtyConsumed === 0) continue;
      const material = rawMaterials.find((item) => item.id === line.materialId);
      if (!material) return undefined;
      const requiredQuantity = (requirements.get(line.materialId)?.requiredQuantity ?? 0) + line.qtyConsumed * product.qty;
      if (!Number.isFinite(requiredQuantity) || requiredQuantity <= 0) return undefined;
      requirements.set(line.materialId, {
        materialId: line.materialId,
        materialName: material.name,
        unit: material.unit,
        requiredQuantity,
      });
    }
  }
  return requirements.size > 0 ? [...requirements.values()] : undefined;
}

export function StockRequestsModal({ mode, onClose, initialRequestId, adapter }: { mode: Mode; onClose: () => void; initialRequestId?: string; adapter?: StockRequestsAdapter }) {
  const { inquiries } = useOrders();
  const { rawMaterials, findBOMTemplate } = useMaterials();
  const { requests: demoRequests, createRequest, respondToRequest } = useStockRequests();
  const { push } = useNotifications();
  const session = useSession();
  const apiMode = !!adapter || session.mode === "real";
  const requests: StockRequestPresentation[] = adapter?.requests ?? (apiMode ? [] : demoRequests);
  const busy = !!adapter?.saving;
  const writesUnavailable = busy || !!adapter?.loading || !!adapter?.writesUnavailable;
  const [showNewRequest, setShowNewRequest] = useState(false);
  const [inquiryId, setInquiryId] = useState("");
  const [selectedRequestId, setSelectedRequestId] = useState<string | null>(initialRequestId ?? null);
  const [warehouseQuery, setWarehouseQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StockRequestStatus | "all">("all");
  const [commandError, setCommandError] = useState("");
  const commandLock = useRef(false);
  const [replenishing, setReplenishing] = useState(false);
  const draftRelease = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    draftRelease.current?.();
    draftRelease.current = null;
  }, []);

  useEffect(() => {
    setCommandError("");
  }, [selectedRequestId, requests]);

  const selectedRequest = requests.find((request) => request.requestId === selectedRequestId);
  const [recoveryMessage, setRecoveryMessage] = useState("");
  const recoveryOperation = selectedRequest
    ? adapter?.getRecoveryOperation?.(selectedRequest.requestId)
    : null;

  useEffect(() => {
    setRecoveryMessage("");
  }, [selectedRequestId]);

  async function verifyPreviousAdjustment() {
    if (!selectedRequest || !adapter?.recoverReplenishment ||
        commandLock.current || busy || replenishing) return;

    commandLock.current = true;

    try {
      setRecoveryMessage(
        await adapter.recoverReplenishment(selectedRequest.requestId)
      );
    } catch (cause) {
      setRecoveryMessage(
        cause instanceof Error
          ? cause.message
          : "Verification is unavailable."
      );
    } finally {
      commandLock.current = false;
    }
  }

  async function submitReplenishment(command: ReplenishmentCommand) {
    if (!selectedRequest || !adapter?.replenish ||
        !adapter.replenishmentEnabled ||
        recoveryOperation ||
        commandLock.current || busy) return;

    commandLock.current = true;

    try {
      draftRelease.current?.();
      draftRelease.current = null;

      await adapter.replenish(selectedRequest, command);

      setRecoveryMessage("Stock updated and response sent.");
    } catch (cause) {
      setRecoveryMessage(
        cause instanceof Error
          ? cause.message
          : "Unable to confirm the stock adjustment."
      );
    } finally {
      setReplenishing(false);
      commandLock.current = false;
    }
  }

  const canReplenish =
    mode === "warehouse" &&
    !!adapter?.replenish &&
    !!adapter.replenishmentEnabled &&
    !recoveryOperation &&
    !!adapter.acquireReplenishmentDraft &&
    !!selectedRequest &&
    ["pending", "responded", "update_requested"].includes(selectedRequest.status) &&
    !!selectedRequest.replenishmentMaterials?.length &&
    selectedRequest.replenishmentMaterials.some(material =>
      material.currentQuantity !== null &&
      material.unit !== "Not recorded"
    );

  function openReplenishment() {
    if (!canReplenish || writesUnavailable ||
        commandLock.current || draftRelease.current) return;

    draftRelease.current =
      adapter!.acquireReplenishmentDraft!();

    setReplenishing(true);
  }

  function cancelReplenishment() {
    if (commandLock.current || busy) return;

    setReplenishing(false);
    draftRelease.current?.();
    draftRelease.current = null;
  }

  const allRequiredStockAvailable =
    !!selectedRequest?.replenishmentMaterials?.length &&
    selectedRequest.replenishmentMaterials.every(material => {
      if (material.currentQuantity == null) return false;

      const current = Number(material.currentQuantity);
      const required = Number(material.requiredQuantity);

      return Number.isFinite(current) &&
        Number.isFinite(required) &&
        required > 0 &&
        current >= required;
    });

  const selectedInquiry = inquiries.find((inquiry) => inquiry.id === selectedRequest?.inquiryId);
  const existingInquiryRequest = requests.find((request) => request.inquiryId === inquiryId);
  const selectedInquiryForRequest = inquiries.find((inquiry) => inquiry.id === inquiryId);
  const inquiryRequirements = selectedInquiryForRequest
    ? buildStockRequestMaterials(selectedInquiryForRequest, rawMaterials, findBOMTemplate)
    : undefined;
  const shortageMaterials = inquiryRequirements?.flatMap((required) => {
    const material = rawMaterials.find((item) => item.id === required.materialId);
    if (!material) return [];
    const shortage = Math.max(0, required.requiredQuantity - material.qtyInStock);
    return shortage > 0 ? [{
      ...required,
      stockAtRequest: material.qtyInStock,
      shortageAtRequest: shortage,
    }] : [];
  });
  const sortedRequests = useMemo(() => [...requests].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [requests]);
  const visibleRequests = sortedRequests.filter((request) => (statusFilter === "all" ||
      (statusFilter === "pending"
        ? request.status !== "updated"
        : request.status === statusFilter)) && (mode !== "warehouse" || !warehouseQuery.trim() || [request.reference, request.requestId, request.inquiryReference, request.quotationReference, request.clientName].some(value => value?.toLowerCase().includes(warehouseQuery.trim().toLowerCase()))));
  const statusCounts = useMemo(() => {
    const counts: Record<StockRequestStatus | "all", number> = {
      all: 0,
      pending: 0,
      responded: 0,
      update_requested: 0,
      updated: 0,
    };

    for (const request of requests) {
      counts.all += 1;
      if (request.status === "updated") {
        counts.updated += 1;
      } else {
        counts.pending += 1;
      }
    }

    return counts;
  }, [requests]);

  const externalRequestSelected = useRef(false);

  useEffect(() => {
    if (initialRequestId && !externalRequestSelected.current) {
      setSelectedRequestId(initialRequestId);
      externalRequestSelected.current = true;
    }
  }, [initialRequestId]);

  const createForInquiry = () => {
    if (apiMode) return;
    const inquiry = inquiries.find((item) => item.id === inquiryId);
    if (!inquiry) {
      toast.error("Select an existing inquiry or order");
      return;
    }
    if (existingInquiryRequest) {
      setSelectedRequestId(existingInquiryRequest.requestId);
      setShowNewRequest(false);
      toast.info("A stock request already exists for this inquiry");
      return;
    }

    const requirements = buildStockRequestMaterials(inquiry, rawMaterials, findBOMTemplate);
    if (!requirements) {
      toast.error("Cannot create a stock request without valid BOM material requirements");
      return;
    }
    const requestedMaterials = requirements.flatMap((required) => {
      const material = rawMaterials.find((item) => item.id === required.materialId);
      if (!material) return [];
      const shortage = Math.max(0, required.requiredQuantity - material.qtyInStock);
      return shortage > 0 ? [{
        ...required,
        stockAtRequest: material.qtyInStock,
        shortageAtRequest: shortage,
      }] : [];
    });
    if (requestedMaterials.length === 0) {
      toast.info("NO STOCK SHORTAGE FOUND", {
        description: "All required materials are currently in stock. Stock Requests are only needed for shortages.",
      });
      return;
    }

    const result = createRequest({
      inquiryId: inquiry.id,
      inquiryReference: inquiry.code,
      clientReference: inquiry.clientName,
      clientName: inquiry.clientName,
      requestedBy: session.name,
      requestedMaterials,
    });
    setSelectedRequestId(result.request.requestId);
    setShowNewRequest(false);
    if (result.created) {
      push({
        dept: "sales",
        title: `Stock shortage request received: ${result.request.requestId}`,
        body: `${result.request.inquiryReference} · ${result.request.clientName} · ${result.request.requestedMaterials.length} raw materials`,
        link: "inventory",
        recipients: ["owner", "operations", "warehouse"],
      });
      toast.success("Stock request sent to Warehouse", { description: result.request.requestId });
    } else {
      toast.info("A stock request already exists for this inquiry");
    }
  };

  const sendStockResponse = (request: StockRequest) => {
    if (apiMode) return;
    const responseMaterials = request.requestedMaterials.map((required) => {
      const material = rawMaterials.find((item) => item.id === required.materialId);
      const currentQuantity = material?.qtyInStock ?? 0;
      const status = material && currentQuantity >= required.requiredQuantity ? "sufficient" as const : "shortage" as const;
      return {
        ...required,
        materialName: material?.name ?? required.materialName,
        unit: material?.unit ?? required.unit,
        currentQuantity,
        status,
        shortageQuantity: status === "shortage" ? Math.max(0, required.requiredQuantity - currentQuantity) : undefined,
      };
    });
    if (!respondToRequest(request.requestId, responseMaterials, session.name)) {
      toast.error("This stock request is no longer awaiting a Warehouse response");
      return;
    }
    push({
      dept: "sales",
      title: `Stock levels received: ${request.requestId}`,
      body: `${request.inquiryReference} · ${request.clientName}`,
      link: "sales",
      recipients: ["owner", "operations", "sales"],
    });
    const allSufficient = responseMaterials.length > 0 && responseMaterials.every((material) => material.status === "sufficient");
    toast.success(allSufficient ? "Shortage resolved; updated stock levels sent to Sales" : "Stock levels sent; remaining shortage is still active");
  };

  const latestResponse = selectedRequest?.latestResponse;
  const hasRemainingShortage = !!latestResponse?.materials.some((material) => material.status === "shortage");

  const submitLiveResponse = async () => {
    if (!selectedRequest || !adapter?.respond ||
        writesUnavailable || replenishing || recoveryOperation ||
        !allRequiredStockAvailable || commandLock.current ||
        !["pending", "responded", "update_requested"].includes(selectedRequest.status)) return;

    commandLock.current = true;
    setCommandError("");

    try {
      await adapter.respond(selectedRequest, {}, false);
      toast.success("Stock levels sent to Sales");
    } catch (cause) {
      setCommandError(cause instanceof Error ? cause.message : "Stock Request update failed.");
    } finally {
      commandLock.current = false;
    }
  };

  const close = () => {
    if (busy || replenishing || commandLock.current) return;
    setSelectedRequestId(null);
    setShowNewRequest(false);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4" style={{ backgroundColor: "rgba(15,23,42,.65)" }} onClick={close}>
      <section className="bg-white rounded-xl w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden" style={{ boxShadow: "0 24px 48px rgba(15,23,42,.3)" }} onClick={(event) => event.stopPropagation()}>
        <header className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h2 className="font-syne" style={{ fontSize: 18, fontWeight: 800, color: "#0F172A" }}>STOCK REQUESTS</h2>
            <p className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>{mode === "sales" ? "Sales ↔ Warehouse · shortage and replenishment requests" : "Shortage requests · update Inventory before sending new stock levels"}</p>
          </div>
          <button onClick={close} disabled={busy || replenishing} aria-label="Close stock requests" className="w-8 h-8 rounded-md hover:bg-slate-100 flex items-center justify-center"><X size={17} /></button>
        </header>

        <div className="p-5 flex flex-col gap-4 min-h-0 flex-1 overflow-hidden">
          {adapter?.loading && <p role="status" className="font-dm text-sm text-slate-500">Loading Stock Requests…</p>}
          {(adapter?.error || commandError) && <div><p role="alert" className="font-dm text-sm text-red-800">{adapter?.error || commandError}</p>{adapter?.retry && <button type="button" disabled={busy || adapter.loading} onClick={adapter.retry} className="mt-2 rounded border border-slate-300 px-3 py-1 font-dm text-xs">Retry Stock Requests</button>}</div>}
          {mode === "warehouse" && !selectedRequest && <input aria-label="Search Stock Requests" value={warehouseQuery} onChange={event => setWarehouseQuery(event.target.value)} placeholder="Search full request, inquiry or quotation reference, or client" className="w-full rounded border border-slate-300 px-3 py-2 text-sm"/>}
          {!selectedRequest ? (
            <>
              {mode === "sales" && !apiMode && (
                <div className="flex justify-end">
                  <button onClick={() => setShowNewRequest((value) => !value)} className="flex items-center gap-2 px-3 py-2 rounded-md text-white font-dm" style={{ backgroundColor: "#C8102E", fontSize: 12, fontWeight: 700 }}>
                    <Plus size={14} /> NEW STOCK REQUEST
                  </button>
                </div>
              )}

              {mode === "sales" && apiMode && adapter?.newRequest}
              {mode === "sales" && !apiMode && showNewRequest && (
                <div className="rounded-lg border border-slate-200 p-4 flex flex-col gap-3">
                  <label className="font-dm flex flex-col gap-1.5" style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>
                    SELECT EXISTING INQUIRY / ORDER
                    <select value={inquiryId} onChange={(event) => setInquiryId(event.target.value)} className="px-3 py-2 rounded-md border border-slate-200 bg-white font-dm" style={{ fontSize: 13 }}>
                      <option value="">Select an inquiry or order</option>
                      {inquiries.filter((item) => !item.archived).map((item) => (
                        <option key={item.id} value={item.id}>{item.code} · {item.clientName}</option>
                      ))}
                    </select>
                  </label>
                  {existingInquiryRequest && <p className="font-dm" style={{ fontSize: 11, color: "#B45309" }}>This inquiry already has {existingInquiryRequest.requestId}; submitting opens that request instead.</p>}
                  {inquiryId && !existingInquiryRequest && (
                    <div className="rounded-md border border-slate-200 p-3">
                      {!inquiryRequirements ? (
                        <p className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>No valid BOM requirements are available for this inquiry. Resolve the BOM before creating a request.</p>
                      ) : shortageMaterials?.length ? (
                        <>
                          <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 800, color: "#92400E" }}>STOCK SHORTAGE REQUEST</div>
                          <div className="flex flex-col gap-1.5">
                            {shortageMaterials.map((material) => (
                              <div key={material.materialId} className="flex flex-wrap justify-between gap-x-3 font-dm" style={{ fontSize: 11, color: "#475569" }}>
                                <strong>{material.materialName}</strong>
                                <span>Required: {quantity(material.requiredQuantity)} {material.unit} · Current: {quantity(material.stockAtRequest ?? 0)} {material.unit} · Shortage: {quantity(material.shortageAtRequest ?? 0)} {material.unit}</span>
                              </div>
                            ))}
                          </div>
                        </>
                      ) : (
                        <p className="font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#15803D" }}>ALL REQUIRED MATERIALS ARE CURRENTLY IN STOCK. A Stock Request is only needed when a shortage exists.</p>
                      )}
                    </div>
                  )}
                  <div className="flex justify-end gap-2">
                    <button onClick={() => setShowNewRequest(false)} className="px-3 py-2 rounded-md font-dm border border-slate-200" style={{ fontSize: 12 }}>Cancel</button>
                    <button onClick={createForInquiry} disabled={!inquiryId} className="px-3 py-2 rounded-md text-white font-dm disabled:opacity-50" style={{ backgroundColor: "#1A2B4A", fontSize: 12, fontWeight: 700 }}>CREATE / OPEN REQUEST</button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {statusFilters.map((filter) => (
                  <button
                    key={filter.id}
                    onClick={() => setStatusFilter(filter.id)}
                    aria-pressed={statusFilter === filter.id}
                    className="rounded-md px-3 py-2 font-dm border transition-colors"
                    style={{
                      backgroundColor: statusFilter === filter.id ? "#1A2B4A" : "white",
                      borderColor: statusFilter === filter.id ? "#1A2B4A" : "#CBD5E1",
                      color: statusFilter === filter.id ? "white" : "#475569",
                      fontSize: 10,
                      fontWeight: 800,
                    }}
                  >
                    {filter.label} ({adapter?.loading || adapter?.error ? "\u2014" : statusCounts[filter.id]})
                  </button>
                ))}
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                {adapter?.loading || adapter?.error ? null : visibleRequests.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center font-dm" style={{ fontSize: 13, color: "#64748B" }}>No stock requests in this view.</div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {visibleRequests.map((request) => {
                      const action = "VIEW REQUEST";
                        return (
                        <div key={request.requestId} className="rounded-lg border border-slate-200 p-4 flex items-center gap-4 flex-wrap">
                          <div className="flex-1 min-w-56">
                            <div className="font-dm" style={{ fontSize: 12, fontWeight: 800, color: "#1A2B4A" }}>{mode === "warehouse" ? <WarehouseReference value={request.reference ?? request.requestId}/> : request.reference ?? request.requestId}</div>
                            <div className="font-dm mt-0.5" style={{ fontSize: 11, color: "#64748B" }}>{mode === "warehouse" ? <WarehouseReference value={request.inquiryReference}/> : request.inquiryReference} · {request.clientName}</div>
                            {apiMode && <div className="font-dm mt-0.5 text-xs text-slate-500">Quotation {mode === "warehouse" ? <WarehouseReference value={request.quotationReference ?? "Not recorded"}/> : request.quotationReference ?? "Not recorded"} · Requested by {request.requestedBy}</div>}
                            <div className="mt-2"><RequestStatusBadge status={request.status} /></div>
                          </div>
                          <div className="font-dm" style={{ fontSize: 10, color: "#64748B" }}>
                            Created: {dateTime(request.createdAt)}
                            <br />Latest response: {dateTime(request.latestResponse?.responseAt)}
                          </div>
                          <button onClick={() => { setSelectedRequestId(request.requestId); setShowNewRequest(false); }} className="px-3 py-2 rounded-md border border-slate-300 font-dm hover:bg-slate-50" style={{ fontSize: 10, fontWeight: 800, color: "#1A2B4A" }}>{action}</button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              <button disabled={busy || replenishing} onClick={() => setSelectedRequestId(null)} className="mb-3 inline-flex items-center gap-1 font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#1A2B4A" }}>
                <ArrowLeft size={14} /> BACK TO REQUESTS
              </button>
              <section className="rounded-lg border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 flex items-start justify-between gap-4" style={{ backgroundColor: "#F8FAFC" }}>
                  <div className="flex-1 min-w-0">
                  <div className="font-syne" style={{ fontSize: 15, fontWeight: 800, color: "#1A2B4A" }}>{mode === "warehouse" ? <WarehouseReference value={selectedRequest.reference ?? selectedRequest.requestId}/> : selectedRequest.reference ?? selectedRequest.requestId}</div>
                  <div className="font-dm mt-1" style={{ fontSize: 11, color: "#64748B" }}>
                    {mode === "warehouse" ? <WarehouseReference value={selectedRequest.inquiryReference}/> : selectedRequest.inquiryReference} · {(!apiMode && selectedInquiry?.clientName) || selectedRequest.clientName} · Requested by {selectedRequest.requestedBy} · {dateTime(selectedRequest.createdAt)}
                  </div>
                  {apiMode && <div className="font-dm mt-1 text-xs text-slate-500">Quotation {mode === "warehouse" ? <WarehouseReference value={selectedRequest.quotationReference ?? "Not recorded"}/> : selectedRequest.quotationReference ?? "Not recorded"}</div>}
                  </div>
                  <div className="shrink-0"><RequestStatusBadge status={selectedRequest.status} /></div>
                </div>

                <div className="p-4 overflow-x-auto">
                  <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 800, color: "#1A2B4A" }}>
                    {selectedRequest.status === "updated" ? "RESOLVED STOCK REPORT" : selectedRequest.latestResponse ? "LATEST STOCK REPORT" : "STOCK SHORTAGE REQUEST"}
                  </div>
                  <table className="w-full text-left">
                    <thead>
                      <tr>{["Material", "Required", ...(apiMode && mode !== "warehouse" ? ["Stock at Request", "Shortage at Request"] : []), selectedRequest.status === "updated" ? "Stock at Resolution" : "Current Stock", "Status", "Shortage"].map((heading) => (
                        <th key={heading} className="px-3 py-2 font-dm" style={{ backgroundColor: "#F1F5F9", fontSize: 10, fontWeight: 800, color: "#64748B" }}>{heading}</th>
                      ))}</tr>
                    </thead>
                    <tbody>
                      {(selectedRequest.latestResponse?.materials ?? selectedRequest.requestedMaterials).map((material: StockRequestMaterial | StockResponseMaterial) => {
                        const response = "currentQuantity" in material ? material : undefined;
                        return (
                          <tr key={material.materialId} style={{ borderTop: "1px solid #E2E8F0" }}>
                            <td className="px-3 py-2 font-dm" style={{ fontSize: 11, color: "#0F172A" }}>{material.materialName}</td>
                            <td className="px-3 py-2 font-mono-jb" style={{ fontSize: 11 }}>{quantity(material.requiredQuantity)} {material.unit}</td>
                            {apiMode && mode !== "warehouse" && <>
                              <td className="px-3 py-2 font-mono-jb text-xs">{material.stockAtRequest == null ? "Not recorded" : `${quantity(material.stockAtRequest)} ${material.unit}`}</td>
                              <td className="px-3 py-2 font-mono-jb text-xs">{material.shortageAtRequest == null ? "Not recorded" : `${quantity(material.shortageAtRequest)} ${material.unit}`}</td>
                            </>}
                            {mode === "warehouse" && adapter ? (() => {
    const resolved = selectedRequest.status === "updated";
    const stock = resolved
      ? response?.currentQuantity
      : selectedRequest.liveStock?.[material.materialId];
    const known = stock != null && Number.isFinite(stock);
    const shortage = resolved
      ? known && Number.isFinite(response?.shortageQuantity)
        ? response!.shortageQuantity!
        : known && response?.status === "sufficient"
          ? 0
          : null
      : known
        ? Math.max(0, material.requiredQuantity - stock!)
        : null;

    return <>
      <td className="px-3 py-2 font-mono-jb text-xs">
        {known ? quantity(stock!) + " " + material.unit : resolved ? "Not recorded" : "Not verified"}
      </td>
      <td className="px-3 py-2 font-dm text-xs font-bold"
          style={{ color: !known || shortage == null ? "#64748B" : shortage > 0 ? "#B45309" : "#15803D" }}>
        {!known || shortage == null ? resolved ? "NOT RECORDED" : "UNVERIFIED" : shortage > 0 ? "SHORTAGE" : "SUFFICIENT"}
      </td>
      <td className="px-3 py-2 font-mono-jb text-xs">
        {shortage == null ? resolved ? "Not recorded" : "Not verified" : shortage > 0 ? quantity(shortage) + " " + material.unit : "-"}
      </td>
    </>;
  })() : <>
  <td className="px-3 py-2 font-mono-jb" style={{ fontSize: 11 }}>
                              {response ? `${quantity(response.currentQuantity)} ${response.unit}` : !apiMode && "stockAtRequest" in material && material.stockAtRequest !== undefined ? `${quantity(material.stockAtRequest)} ${material.unit}` : "Not recorded"}
                            </td>
                            <td className="px-3 py-2 font-dm" style={{ fontSize: 11, fontWeight: 800, color: response ? response.status === "sufficient" ? "#15803D" : "#B45309" : !apiMode && "shortageAtRequest" in material && material.shortageAtRequest !== undefined ? "#B45309" : "#64748B" }}>
                              {response ? response.status === "sufficient" ? "SUFFICIENT" : "SHORTAGE" : !apiMode && "shortageAtRequest" in material && material.shortageAtRequest !== undefined ? "SHORTAGE" : "—"}
                            </td>
                            <td className="px-3 py-2 font-mono-jb" style={{ fontSize: 11 }}>
                              {response?.status === "shortage" ? `${quantity(response.shortageQuantity ?? 0)} ${response.unit}` : !apiMode && !response && "shortageAtRequest" in material && material.shortageAtRequest !== undefined ? `${quantity(material.shortageAtRequest)} ${material.unit}` : "—"}
                            </td>
                          </>}
</tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {selectedRequest.latestResponse && (
                    <div className="font-dm mt-3" style={{ fontSize: 11, color: "#475569" }}>
                      Warehouse response: {dateTime(selectedRequest.latestResponse.responseAt)} · {selectedRequest.latestResponse.respondedBy}
                    </div>
                  )}
                  {selectedRequest.responseHistory.length > 1 && (
                    <details className="mt-3">
                      <summary className="font-dm cursor-pointer" style={{ fontSize: 11, color: "#475569" }}>Previous response history ({selectedRequest.responseHistory.length - 1})</summary>
                      <div className="mt-2 flex flex-col gap-1">
                        {selectedRequest.responseHistory.slice(0, -1).map((response) => (
                          <div key={response.responseAt} className="font-dm" style={{ fontSize: 10, color: "#64748B" }}>{response.type === "initial" ? "Initial response" : "Updated response"} · {dateTime(response.responseAt)} · {response.respondedBy}</div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>

          {mode === "warehouse" && selectedRequest &&
            !replenishing && (recoveryOperation || recoveryMessage) && (
              <section
                role="status"
                className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-slate-700"
              >
                {recoveryOperation && (
                  <>
                    <div className="font-bold text-amber-900">
                      STOCK ADJUSTMENT VERIFICATION
                    </div>
                    <p className="mt-2">
                      Verify the previous adjustment before adding more stock.
                    </p>
                    <p className="mt-2 break-all">
                      Operation: {recoveryOperation}
                    </p>
                    <button
                      type="button"
                      disabled={busy || recoveryOperation === "unavailable"}
                      onClick={() => void verifyPreviousAdjustment()}
                      className="mt-3 rounded-md bg-slate-800 px-3 py-2 font-bold text-white disabled:opacity-50"
                    >
                      {busy ? "VERIFYING..." : "VERIFY PREVIOUS ADJUSTMENT"}
                    </button>
                  </>
                )}
                {recoveryMessage && (
                  <p className="mt-2">{recoveryMessage}</p>
                )}
              </section>
            )}
                {replenishing && selectedRequest.replenishmentMaterials && (
                  <div className="border-t border-slate-200 p-4">
                    <StockRequestReplenishment
                      key={selectedRequest.requestId}
                      materials={selectedRequest.replenishmentMaterials}
                      saving={busy}
                      submissionEnabled={!!adapter?.replenishmentEnabled && !recoveryOperation}
                      onCancel={cancelReplenishment}
                      onSubmit={submitReplenishment}
                    />
                  </div>
                )}

                {mode === "warehouse" && !replenishing &&
                  (!apiMode || selectedRequest.status !== "updated") && (
                  <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-end gap-2 flex-wrap">
                    {adapter?.respond && <>
    <p className="w-full font-dm text-xs text-slate-500">
      Record received stock to address the shortage. Confirm resolution once all required materials are available.
    </p>
    {canReplenish && (
      <button type="button"
        disabled={writesUnavailable}
        onClick={openReplenishment}
        className="rounded-md border border-slate-300 px-4 py-2 font-dm text-xs font-bold disabled:opacity-50">
        REPLENISH STOCK
      </button>
    )}
    {allRequiredStockAvailable &&
      ["pending", "responded", "update_requested"].includes(selectedRequest.status) &&
      <button type="button"
        disabled={writesUnavailable || !!recoveryOperation}
        onClick={() => void submitLiveResponse()}
        className="px-4 py-2 rounded-md text-white font-dm disabled:opacity-50"
        style={{ backgroundColor: "#1A2B4A", fontSize: 11, fontWeight: 800 }}>
        {busy ? "CONFIRMING..." : "CONFIRM RESOLUTION"}
      </button>
    }
  </>}
  {!apiMode && (selectedRequest.status === "pending" || selectedRequest.status === "update_requested" || (selectedRequest.status === "responded" && hasRemainingShortage)) && (
                      <button onClick={() => sendStockResponse(selectedRequest)} className="px-4 py-2 rounded-md text-white font-dm" style={{ backgroundColor: "#1A2B4A", fontSize: 11, fontWeight: 800 }}>
                        SEND UPDATED STOCK LEVELS
                      </button>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
