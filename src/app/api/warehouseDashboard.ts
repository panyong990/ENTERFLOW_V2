import { api } from "./client";

export interface WarehouseDashboardResponse {
  trackedRawMaterialItems: number;

  finishedGoods: {
    recordedItems: number;
    totalQuantity: string;
  };

  lowStock: {
    confirmedItems: number;
    unverifiedItems: number;
    complete: boolean;
  };

  lowStockAlerts: {
    id: string;
    name: string;
    current: string;
    minimum: string | null;
    unit: string;
    status: "low-stock" | "out-of-stock";
  }[];

  topClientsByOrders: {
    total: number;
    items: {
      clientId: string;
      client: string;
      totalOrders: number;
    }[];
  };

  readyForDispatch: {
    total: string;
    items: {
      id: string;
      joNumber: string;
      client: string | null;
      product: string | null;
      totalQuantity: string | null;
      completedAt: string | null;
      status: string;
    }[];
  };

  recentActivity: {
    id: string;
    date: string;
    title: string;
    subject: string;
    kind: "restock" | "consumption" | "adjustment" | "dispatch";
    description?: string | null;
    reference?: string | null;
    oldQty?: string | null;
    newQty?: string | null;
    quantityChange?: string | null;
    reason?: string | null;
    unit?: string | null;
    actorId: string | null;
    actorName?: string | null;
  }[];

  recentActivityComplete?: boolean;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0;
}

function isQuantity(value: unknown): value is string {
  return typeof value === "string" &&
    /^\d+(?:\.\d+)?$/.test(value);
}

function nullableQuantity(value: unknown) {
  return value === null || isQuantity(value);
}

function nullableText(value: unknown) {
  return value === null || typeof value === "string";
}

export function warehouseQuantity(value: string | null | undefined) {
  if (!isQuantity(value)) return "Not recorded";

  const [whole, fraction = ""] = value.split(".");
  const digits = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const decimal = fraction.replace(/0+$/, "");

  return digits + (decimal ? `.${decimal}` : "");
}

export async function getWarehouseDashboard(signal?: AbortSignal) {
  const result = await api<WarehouseDashboardResponse>(
    "/api/warehouse/dashboard",
    { signal }
  );

  const f = result?.finishedGoods;
  const l = result?.lowStock;
  const d = result?.readyForDispatch;
  const c = result?.topClientsByOrders;

  if (
    !result ||
    !isCount(result.trackedRawMaterialItems) ||
    !f ||
    !isCount(f.recordedItems) ||
    !isQuantity(f.totalQuantity) ||
    !l ||
    !isCount(l.confirmedItems) ||
    !isCount(l.unverifiedItems) ||
    typeof l.complete !== "boolean" ||
    l.complete !== (l.unverifiedItems === 0) ||
    !Array.isArray(result.lowStockAlerts) ||
    result.lowStockAlerts.length !== Math.min(l.confirmedItems, 5) ||
    !result.lowStockAlerts.every(row =>
      row &&
      typeof row.id === "string" &&
      typeof row.name === "string" &&
      typeof row.unit === "string" &&
      isQuantity(row.current) &&
      nullableQuantity(row.minimum) &&
      ["low-stock", "out-of-stock"].includes(row.status)
    ) ||
    !c || !isCount(c.total) ||
    !Array.isArray(c.items) ||
    c.items.length !== Math.min(c.total, 5) ||
    !c.items.every(row =>
      row &&
      typeof row.clientId === "string" &&
      typeof row.client === "string" &&
      isCount(row.totalOrders) &&
      row.totalOrders > 0
    ) ||
    !d ||
    typeof d.total !== "string" ||
    !/^\d+$/.test(d.total) ||
    !Array.isArray(d.items) ||
    d.items.length !== (BigInt(d.total) > 5n ? 5 : Number(d.total)) ||
    !d.items.every(row =>
      row &&
      typeof row.id === "string" &&
      typeof row.joNumber === "string" &&
      nullableText(row.client) &&
      nullableText(row.product) &&
      nullableQuantity(row.totalQuantity) &&
      row.status === "ready_for_dispatch"
    ) ||
    !Array.isArray(result.recentActivity) ||
    result.recentActivity.length > 6 ||
    !result.recentActivity.every(row =>
      row &&
      typeof row.id === "string" &&
      typeof row.date === "string" &&
      Number.isFinite(Date.parse(row.date)) &&
      typeof row.title === "string" &&
      typeof row.subject === "string" &&
      nullableText(row.actorId) &&
      (row.actorName === undefined || nullableText(row.actorName)) &&
      (row.reference === undefined || nullableText(row.reference)) &&
      (row.reason === undefined || nullableText(row.reason)) &&
      (row.unit === undefined || nullableText(row.unit)) &&
      (row.description === undefined || nullableText(row.description)) &&
      ["restock", "consumption", "adjustment", "dispatch"].includes(row.kind) &&
      (row.kind === "dispatch" || (
        nullableQuantity(row.oldQty) &&
        nullableQuantity(row.newQty) &&
        (row.oldQty === null || row.newQty === null
          ? row.quantityChange === null
          : typeof row.quantityChange === "string" && /^-?\d+(?:\.\d+)?$/.test(row.quantityChange))
      ))
    )
  ) {
    throw new Error("Invalid Warehouse Dashboard response.");
  }

  return result;
}
