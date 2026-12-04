import { api } from "./client";

import type {
  FinishedGoodsFilters,
  WarehouseFinishedGoodsResponse,
  WarehouseFinishedGood
} from "./warehouseFinishedGoods";

export type SalesFinishedGood = Pick<
  WarehouseFinishedGood,
  "id" | "enterFilPN" | "itemName" |
  "client" | "clientId" | "filterTypeId" | "filterTypeLabel"
> & { itemCode: string | null; source: 'catalog' | 'completed-job' };

export interface SalesFinishedGoodsResponse {
  items: {
    item: SalesFinishedGood;
    recurringOrders: number;
    filterTypeLabel: string;
    rank: number;
    highlighted: boolean;
  }[];
  total: number;
  filterOptions: WarehouseFinishedGoodsResponse["filterOptions"];
}

export async function listSalesFinishedGoods(
  filters: FinishedGoodsFilters,
  signal?: AbortSignal
): Promise<SalesFinishedGoodsResponse> {
  const params = new URLSearchParams();

  for (const [key, value] of Object.entries(filters)) {
    if (value.trim()) params.set(key, value.trim());
  }

  const result = await api<SalesFinishedGoodsResponse>(
    "/api/sales/finished-goods?" + params.toString(),
    { signal }
  );

  if (
    !result ||
    !Array.isArray(result.items) ||
    result.total !== result.items.length ||
    !Array.isArray(result.filterOptions?.years) ||
    !Array.isArray(result.filterOptions?.filterTypes) ||
    !result.filterOptions.years.every(year =>
      typeof year === "string" && /^[1-9][0-9]{3}$/.test(year)
    ) ||
    !result.filterOptions.filterTypes.every(type =>
      type &&
      typeof type.id === "string" &&
      typeof type.name === "string" &&
      typeof type.templateGroup === "string"
    ) ||
    !result.items.every(row =>
      row?.item &&
      typeof row.item.id === "string" &&
      (row.item.itemCode === null || typeof row.item.itemCode === "string") &&
      ['catalog', 'completed-job'].includes(row.item.source) &&
      typeof row.item.itemName === "string" &&
      typeof row.item.client === "string" &&
      (row.item.enterFilPN === null ||
        typeof row.item.enterFilPN === "string") &&
      Number.isSafeInteger(row.recurringOrders) &&
      row.recurringOrders >= 0 &&
      Number.isSafeInteger(row.rank) &&
      row.rank > 0 &&
      typeof row.highlighted === "boolean"
    )
  ) {
    throw new Error("Invalid Sales finished goods response.");
  }

  return result;
}
