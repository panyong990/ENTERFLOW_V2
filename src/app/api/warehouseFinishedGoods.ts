import { api } from "./client";

export type FinishedGoodsSort =
  "orders-desc" | "orders-asc" | "company-asc" | "type-asc";

export type QuantityStatus =
  "unknown" | "provisional_sample" | "verified";

export interface WarehouseFinishedGood {
  fulfillment?: FinishedGoodsFulfillmentQuantities;
  outstandingQuantity?: number;
  fulfillmentStatus?: "Awaiting Dispatch" | "Handed Off" | "In Transit";
  source?: "catalog" | "completed-job";
  originalId?: string;
  id: string;
  itemCode: string;
  enterFilPN: string | null;
  itemName: string;
  client: string;
  clientId: string;
  filterTypeId: string;
  filterTypeLabel: string;
  qtyInStock: number | string | null;
  quantityStatus: QuantityStatus;
  bufferMin: number | string | null;
  thresholdStatus: QuantityStatus;
  demand: string | null;
}

export interface WarehouseFinishedGoodsResponse {
  items: {
    item: WarehouseFinishedGood;
    recurringOrders: number;
    filterTypeLabel: string;
    rank: number;
    highlighted: boolean;
  }[];
  total: number;
  filterOptions: {
    years: string[];
    filterTypes: {
      id: string;
      name: string;
      templateGroup: string;
      isActive: number | boolean;
    }[];
  };
}

export interface FinishedGoodsFilters {
  q: string;
  filterType: string;
  month: string;
  year: string;
  sort: FinishedGoodsSort;
}

function validQuantity(value: unknown) {
  if (value === null) return true;

  return (
    (typeof value === "number" ||
      (typeof value === "string" && /^\d+$/.test(value))) &&
    Number.isSafeInteger(Number(value)) &&
    Number(value) >= 0 &&
    Number(value) <= 4294967295
  );
}

async function listFinishedGoods(
  filters: FinishedGoodsFilters,
  signal?: AbortSignal,
  scope: "warehouse" | "operations" = "warehouse"
) {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) params.set(key, value.trim());
  }

  const result = await api<WarehouseFinishedGoodsResponse>(
    `${scope === "operations"
      ? "/api/phase2/operations/inventory/finished-goods"
      : "/api/phase2/warehouse/inventory/finished-goods/activity"}?${params.toString()}`,
    { signal }
  );

  const statuses = ["unknown", "provisional_sample", "verified"];

  if (
    !result ||
    !Array.isArray(result.items) ||
    result.total !== result.items.length ||
    !Array.isArray(result.filterOptions?.years) ||
    !Array.isArray(result.filterOptions?.filterTypes) ||
    !result.filterOptions.years.every(year =>
      typeof year === "string" && /^[1-9]\d{3}$/.test(year)
    ) ||
    !result.filterOptions.filterTypes.every(type =>
      type &&
      typeof type.id === "string" &&
      /^[1-9]\d*$/.test(type.id) &&
      typeof type.name === "string" &&
      typeof type.templateGroup === "string"
    ) ||
    !result.items.every(row =>
      row?.item &&
      typeof row.item.id === "string" &&
      Number.isSafeInteger(row.item.outstandingQuantity) &&
      Number(row.item.outstandingQuantity) > 0 &&
      ["Awaiting Dispatch", "Handed Off", "In Transit"]
        .includes(row.item.fulfillmentStatus ?? "") &&
      (scope !== "operations" ||
        (
          typeof row.item.originalId === "string" &&
          /^[1-9]\d*$/.test(row.item.originalId) &&
          (
            row.item.source === "catalog" ||
            (
              row.item.source === "completed-job" &&
              row.item.qtyInStock === null &&
              row.item.bufferMin === null &&
              row.item.quantityStatus === "unknown" &&
              row.item.thresholdStatus === "unknown"
            )
          )
        )) &&
      typeof row.item.itemCode === "string" &&
      typeof row.item.itemName === "string" &&
      typeof row.item.client === "string" &&
      (row.item.enterFilPN === null ||
        typeof row.item.enterFilPN === "string") &&
      validQuantity(row.item.qtyInStock) &&
      validQuantity(row.item.bufferMin) &&
      statuses.includes(row.item.quantityStatus) &&
      statuses.includes(row.item.thresholdStatus) &&
      (row.item.quantityStatus === "unknown"
        ? row.item.qtyInStock === null
        : row.item.qtyInStock !== null) &&
      (row.item.thresholdStatus === "unknown"
        ? row.item.bufferMin === null
        : row.item.bufferMin !== null) &&
      Number.isSafeInteger(row.recurringOrders) &&
      row.recurringOrders >= 0 &&
      Number.isSafeInteger(row.rank) &&
      row.rank > 0 &&
      typeof row.highlighted === "boolean"
    )
  ) {
    throw new Error("Invalid finished goods response.");
  }

  for (const row of result.items) {
    const totals = row.item.fulfillment;
    if (!totals) throw new Error("Missing fulfillment quantities.");
    validateFulfillment(totals);

    if (
      fulfillmentUnits(totals.manufactured) -
      fulfillmentUnits(totals.delivered) !==
      BigInt(row.item.outstandingQuantity!) * 10000n
    ) {
      throw new Error("Outstanding inventory does not reconcile.");
    }
  }

  return result;
}

export function listWarehouseFinishedGoods(
  filters: FinishedGoodsFilters,
  signal?: AbortSignal
) {
  return listFinishedGoods(filters, signal, "warehouse");
}

export function listOperationsFinishedGoods(
  filters: FinishedGoodsFilters,
  signal?: AbortSignal
) {
  return listFinishedGoods(filters, signal, "operations");
}

export function warehouseFinishedGoodStatus(
  item: WarehouseFinishedGood
) {
  if (
    item.quantityStatus !== "verified" ||
    item.qtyInStock === null
  ) {
    return {
      label: "Not verified",
      bg: "#F1F5F9",
      fg: "#64748B"
    };
  }

  const quantity = Number(item.qtyInStock);

  if (quantity === 0) {
    return {
      label: "Out of Stock",
      bg: "#FEE2E2",
      fg: "#991B1B"
    };
  }

  if (
    item.thresholdStatus !== "verified" ||
    item.bufferMin === null
  ) {
    return {
      label: "Threshold not verified",
      bg: "#F1F5F9",
      fg: "#64748B"
    };
  }

  return quantity <= Number(item.bufferMin)
    ? { label: "Low Stock", bg: "#FFEDD5", fg: "#C2410C" }
    : { label: "In Stock", bg: "#DCFCE7", fg: "#15803D" };
}

export interface FinishedGoodsFulfillmentQuantities {
  manufactured: string;
  awaitingDispatch: string;
  handedOffPending: string;
  inTransit: string;
  delivered: string;
}

export interface OperationsFinishedGoodsDetail {
  source: "catalog" | "completed-job";
  id: string;
  totals: FinishedGoodsFulfillmentQuantities;
  jobs: (
    FinishedGoodsFulfillmentQuantities & {
      id: string;
      reference: string;
      completedOn: string;
    }
  )[];
}

const fulfillmentKeys = [
  "manufactured",
  "awaitingDispatch",
  "handedOffPending",
  "inTransit",
  "delivered"
] as const;

function fulfillmentUnits(value: unknown): bigint {
  if (typeof value !== "string") {
    throw new Error("Invalid fulfillment quantity.");
  }

  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(value);

  if (!match) {
    throw new Error("Invalid fulfillment quantity.");
  }

  return BigInt(match[1]) * 10000n +
    BigInt((match[2] ?? "").padEnd(4, "0"));
}

function validateFulfillment(
  value: FinishedGoodsFulfillmentQuantities
) {
  if (!value) {
    throw new Error("Missing fulfillment quantities.");
  }

  for (const key of fulfillmentKeys) {
    fulfillmentUnits(value[key]);
  }

  if (
    fulfillmentUnits(value.manufactured) !==
    fulfillmentUnits(value.awaitingDispatch) +
    fulfillmentUnits(value.handedOffPending) +
    fulfillmentUnits(value.inTransit) +
    fulfillmentUnits(value.delivered)
  ) {
    throw new Error("Fulfillment quantities do not reconcile.");
  }
}

export async function getOperationsFinishedGoodsDetail(
  item: WarehouseFinishedGood,
  signal?: AbortSignal,
  scope: "warehouse" | "operations" = "operations"
) {
  const source = item.source;
  const id = item.originalId;

  if (
    (source !== "catalog" && source !== "completed-job") ||
    typeof id !== "string" ||
    !/^[1-9]\d{0,19}$/.test(id) ||
    BigInt(id) > 18446744073709551615n
  ) {
    throw new Error("Invalid finished goods identifier.");
  }

  const result = await api<OperationsFinishedGoodsDetail>(
    `${scope === "warehouse"
      ? "/api/phase2/warehouse/inventory/finished-goods/detail"
      : "/api/phase2/operations/inventory/finished-goods"}/${source}/${id}`,
    { signal }
  );

  if (
    !result ||
    result.source !== source ||
    result.id !== id ||
    !Array.isArray(result.jobs)
  ) {
    throw new Error("Invalid fulfillment response.");
  }

  validateFulfillment(result.totals);

  const ids = new Set<string>();

  for (const job of result.jobs) {
    if (
      !job ||
      typeof job.id !== "string" ||
      !/^[1-9]\d*$/.test(job.id) ||
      ids.has(job.id) ||
      typeof job.reference !== "string" ||
      !job.reference.trim() ||
      typeof job.completedOn !== "string" ||
      !/^\d{4}-\d{2}-\d{2}$/.test(job.completedOn)
    ) {
      throw new Error("Invalid related job order.");
    }

    ids.add(job.id);
    validateFulfillment(job);
  }

  for (const key of fulfillmentKeys) {
    const total = result.jobs.reduce(
      (sum, job) => sum + fulfillmentUnits(job[key]),
      0n
    );

    if (total !== fulfillmentUnits(result.totals[key])) {
      throw new Error("Related job order totals do not reconcile.");
    }
  }

  return result;
}
