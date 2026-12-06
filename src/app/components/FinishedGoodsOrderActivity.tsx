import { createPortal as createJOPortal } from "react-dom";
import { api as inventoryJOApi } from "../api/client";
import { api } from "../api/client";
import { mapProductionJobOrder } from "../api/productionJobOrders";
import { ProductionProductSketches } from "./ProductionProductSketches";
import type { ProductionJobOrder } from "./useProductionJobOrders";
import {
  getOperationsFinishedGoodsDetail,
  type OperationsFinishedGoodsDetail,
  type FinishedGoodsFulfillmentQuantities,
  type WarehouseFinishedGood as FulfillmentProduct
} from "../api/warehouseFinishedGoods";
import { WarehouseReference } from "./WarehouseReference";
import { useSession } from "../store/session";
import {
  listWarehouseFinishedGoods,
  listOperationsFinishedGoods,
  warehouseFinishedGoodStatus,
  type WarehouseFinishedGoodsResponse
} from "../api/warehouseFinishedGoods";
import { useEffect, useMemo, useRef, useState } from "react";
import { Boxes, Search, SlidersHorizontal, X } from "lucide-react";
import { getFinishedGoodStockStatus, useMaterials } from "../store/materials";
import { useOrders } from "../store/orders";
import { buildOrderHistory, getFinishedGoodOrderActivity } from "../store/recurringOrders";
import { FILTER_TYPES, GROUP_DISPLAY, labelForType } from "../store/filterTemplates";
import type { FinishedGood } from "../store/materials";
import { useWarehouseRevalidation } from "./useWarehouseRevalidation";

type FinishedGoodsSort = "orders-desc" | "orders-asc" | "company-asc" | "type-asc";

function normalizedText(value: string | undefined): string {
  return (value ?? "").trim().toLocaleLowerCase();
}

function orderCalendarParts(submittedDate: string): { month: string; year: string } | null {
  const isoDate = submittedDate.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoDate) {
    const year = Number(isoDate[1]);
    const monthNumber = Number(isoDate[2]);
    if (monthNumber >= 1 && monthNumber <= 12) {
      return { month: `${year}-${String(monthNumber).padStart(2, "0")}`, year: String(year) };
    }
  }

  const date = new Date(submittedDate);
  if (Number.isNaN(date.getTime())) return null;
  return {
    month: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`,
    year: String(date.getFullYear()),
  };
}

function filterTypeCode(type: string): string {
  const normalizedType = normalizedText(type);
  const byCode = Object.values(FILTER_TYPES).find((filterType) => normalizedText(filterType.code) === normalizedType);
  if (byCode) return byCode.code;
  return Object.values(FILTER_TYPES).find((filterType) => normalizedText(filterType.label) === normalizedType)?.code ?? "";
}

export function FinishedGoodsOrderActivity({ className = "", onItemClick }: {
  className?: string;
  onItemClick?: (item: FinishedGood) => void;
}) {
  const { finishedGoods, inventoryLoading: demoLoading, inventoryError: demoError, refreshInventory: demoRefresh } = useMaterials();
  const { inquiries, completedJOs } = useOrders();
  const [query, setQuery] = useState("");
  const [filterType, setFilterType] = useState("");
  const [monthFilter, setMonthFilter] = useState("");
  const [yearFilter, setYearFilter] = useState("");
  const [sort, setSort] = useState<FinishedGoodsSort>("orders-desc");
  const [filterOpen, setFilterOpen] = useState(false);
  const [draftFilterType, setDraftFilterType] = useState("");
  const [draftMonthFilter, setDraftMonthFilter] = useState("");
  const [draftYearFilter, setDraftYearFilter] = useState("");
  const [draftSort, setDraftSort] = useState<FinishedGoodsSort>("orders-desc");
  const filterContainerRef = useRef<HTMLDivElement>(null);

  const { mode, role } = useSession();
  const realOperations = mode === "real" && role === "operations";
  const realWarehouse = mode === "real" &&
    (role === "warehouse" || role === "operations");
  const [realResult, setRealResult] = useState<WarehouseFinishedGoodsResponse | null>(null);
  const [realResultKey, setRealResultKey] = useState("");
  const [realLoading, setRealLoading] = useState(true);
  const [realError, setRealError] = useState(false);
  const operationsRequestStarted = useRef("");
  const [selectedProductId, setSelectedProductId] =
    useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const warehouseRequestKey = JSON.stringify([mode, role, query.trim(), filterType, monthFilter, yearFilter, sort]);

  useEffect(() => {
    if (realWarehouse && role === "warehouse") return;
    if (!realOperations) {
      setRealResult(null);
      setRealResultKey("");
      setLoadedKey("");
    }
  }, [realOperations, realWarehouse, role]);

  const operationsRevalidation = useWarehouseRevalidation({
    enabled: realOperations,
    scopeKey: warehouseRequestKey,
    initialRequest: false,
    refresh: async (signal, { commit }) => {
      operationsRequestStarted.current = warehouseRequestKey;
      const response = await listOperationsFinishedGoods({
        q: query.trim(),
        filterType,
        month: monthFilter,
        year: yearFilter,
        sort
      }, signal);

      return commit(() => {
        setRealResult(response);
        setRealResultKey(warehouseRequestKey);
        setLoadedKey(warehouseRequestKey);
        setRealError(false);
        setRealLoading(false);
      });
    },
    onError: () => {
      setLoadedKey(warehouseRequestKey);
      setRealError(true);
      setRealLoading(false);
    }
  });

  useEffect(() => {
    if (!realOperations) return;
    const timer = window.setTimeout(
      () => {
        if (operationsRequestStarted.current !== warehouseRequestKey) {
          void operationsRevalidation.request(true);
        }
      },
      250
    );
    return () => window.clearTimeout(timer);
  }, [realOperations, warehouseRequestKey, operationsRevalidation.request]);

  const warehouseRevalidation = useWarehouseRevalidation({
    enabled: realWarehouse && role === "warehouse",
    scopeKey: warehouseRequestKey,
    refresh: async (signal, { commit }) => {
      const response = await listWarehouseFinishedGoods({
        q: query.trim(),
        filterType,
        month: monthFilter,
        year: yearFilter,
        sort
      }, signal);

      return commit(() => {
        setRealResult(response);
        setRealResultKey(warehouseRequestKey);
        setLoadedKey(warehouseRequestKey);
        setRealError(false);
        setRealLoading(false);
      });
    },
    onError: () => {
      setLoadedKey(warehouseRequestKey);
      setRealError(true);
      setRealLoading(false);
    }
  });

  useEffect(() => {
    if (role !== "warehouse" || (!selectedProductId && !filterOpen)) return;
    return warehouseRevalidation.protection.acquire("finished-goods-view");
  }, [filterOpen, role, selectedProductId, warehouseRevalidation.protection]);

  const activeRequestKey = warehouseRequestKey;
  const inventoryLoading = realWarehouse
    ? realLoading || loadedKey !== activeRequestKey
    : demoLoading;

  const inventoryError = realWarehouse ? realError : demoError;

  const refreshInventory = () => {
    if (realWarehouse && role === "warehouse") void warehouseRevalidation.request(true);
    else if (realOperations) void operationsRevalidation.request(true);
    else demoRefresh();
  };

  const orderHistory = useMemo(() => buildOrderHistory(inquiries, completedJOs), [inquiries, completedJOs]);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const finishedGoodsFilterOptions = useMemo(() => GROUP_DISPLAY.map(({ group, label }) => ({
    label,
    types: Object.values(FILTER_TYPES).filter((item) => item.group === group),
  })), []);
  const finishedGoodsFilterValues = useMemo(() => ({
    years: Array.from(new Set(orderHistory.flatMap((order) => {
      const calendar = orderCalendarParts(order.submittedDate);
      return calendar ? [calendar.year] : [];
    }))).sort((a, b) => b.localeCompare(a)),
  }), [orderHistory]);

  const finishedGoodsOrderActivity = useMemo(() => {
    const hasOrderFilters = Boolean(filterType || monthFilter || yearFilter);
    const activity = finishedGoods
      .map((item) => {
        const orderActivity = getFinishedGoodOrderActivity(item, orderHistory, (product) =>
          !filterType || filterTypeCode(product.type) === filterType
        );
        const matchingOrderIndexes = orderActivity.matchingOrders.flatMap((order, index) => {
          const calendar = orderCalendarParts(order.submittedDate);
          return (!monthFilter || calendar?.month.slice(-2) === monthFilter)
            && (!yearFilter || calendar?.year === yearFilter)
            ? [index]
            : [];
        });
        const matchingProducts = matchingOrderIndexes.flatMap((index) => orderActivity.matchingProductsByOrder[index]);
        const orderTypes = Array.from(new Set(matchingProducts
          .map((product) => filterTypeCode(product.type) || product.type)));
        const filterTypeLabel = orderTypes
          .map((type) => labelForType(type))
          .sort((a, b) => a.localeCompare(b))[0] ?? "";
        const matchesSearch = !normalizedQuery ||
          [item.itemCode, item.enterFilPN, item.itemName, item.client].some((value) =>
            normalizedText(value).includes(normalizedQuery)
          ) ||
          orderActivity.matchingOrders.some((order) => normalizedText(order.code).includes(normalizedQuery));
        return { item, recurringOrders: matchingOrderIndexes.length, filterTypeLabel, matchesSearch };
      })
      .filter((row) => row.matchesSearch && (!hasOrderFilters || row.recurringOrders > 0));

    const topDemandIds = new Set(
      [...activity]
        .filter((row) => row.recurringOrders > 0)
        .sort((a, b) => b.recurringOrders - a.recurringOrders || a.item.itemCode.localeCompare(b.item.itemCode))
        .slice(0, 2)
        .map((row) => row.item.id)
    );

    const rows = activity.sort((a, b) => {
      switch (sort) {
        case "orders-asc":
          return a.recurringOrders - b.recurringOrders;
        case "company-asc":
          return a.item.client.localeCompare(b.item.client) || b.recurringOrders - a.recurringOrders;
        case "type-asc":
          return a.filterTypeLabel.localeCompare(b.filterTypeLabel) || b.recurringOrders - a.recurringOrders;
        case "orders-desc":
        default:
          return b.recurringOrders - a.recurringOrders;
      }
    });
    return { rows, topDemandIds };
  }, [finishedGoods, normalizedQuery, orderHistory, filterType, monthFilter, yearFilter, sort]);

  const realFilterGroups = useMemo(() => {
    const groups = new Map<string, {code: string; label: string}[]>();

    for (const type of realResult?.filterOptions.filterTypes ?? []) {
      const types = groups.get(type.templateGroup) ?? [];
      types.push({ code: type.id, label: type.name });
      groups.set(type.templateGroup, types);
    }

    return Array.from(groups, ([label, types]) => ({ label, types }));
  }, [realResult]);

  const displayedFilterGroups = realWarehouse
    ? realFilterGroups
    : finishedGoodsFilterOptions;

  const displayedYears = realWarehouse
    ? realResult?.filterOptions.years ?? []
    : finishedGoodsFilterValues.years;

  const hasWarehouseSnapshot = realResultKey === warehouseRequestKey;
  const hasOperationsSnapshot = realResultKey === warehouseRequestKey;
  const displayedRows = realWarehouse
    ? (role === "warehouse"
      ? hasWarehouseSnapshot ? realResult?.items ?? [] : []
      : hasOperationsSnapshot ? realResult?.items ?? [] : [])
        .map(row => ({
          item: row.item,
          recurringOrders: row.recurringOrders,
          highlighted: row.highlighted,
          rank: row.rank,
          stockStatus: realWarehouse && row.item.source === "completed-job"
            ? { label: row.item.fulfillmentStatus ?? "Unavailable", bg: "#FEF3C7", fg: "#92400E" }
            : warehouseFinishedGoodStatus(row.item),
          quantityLabel: row.item.outstandingQuantity !== undefined
            ? `${row.item.outstandingQuantity} pcs`
            : row.item.qtyInStock === null
            ? "Not recorded"
            : row.item.quantityStatus === "provisional_sample"
              ? `${row.item.qtyInStock} pcs (sample)`
              : `${row.item.qtyInStock} pcs`,
          clickItem: realOperations && row.item.source === "catalog"
            ? finishedGoods.find(item =>
                String(item.id) === row.item.originalId
              ) ?? null
            : null
        }))
    : finishedGoodsOrderActivity.rows.map(({item, recurringOrders}, index) => ({
        item,
        recurringOrders,
        highlighted: finishedGoodsOrderActivity.topDemandIds.has(item.id),
        rank: index + 1,
        stockStatus: getFinishedGoodStockStatus(item),
        quantityLabel: Number.isFinite(item.qtyInStock)
          ? `${item.qtyInStock} pcs`
          : "Not recorded",
        clickItem: item
      }));
  const selectedProduct = realWarehouse &&
    (role === "warehouse"
      ? hasWarehouseSnapshot
      : hasOperationsSnapshot)
      ? realResult?.items.find(
          row => row.item.id === selectedProductId
        ) ?? null
      : null;

  useEffect(() => {
    setSelectedProductId(null);
  }, [mode, role, query, filterType, monthFilter, yearFilter, sort]);

  useEffect(() => {
    if (!selectedProductId) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSelectedProductId(null);
      }
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [selectedProductId]);

  const activeFilterCount = Number(Boolean(filterType)) +
    Number(Boolean(monthFilter)) +
    Number(Boolean(yearFilter)) +
    Number(sort !== "orders-desc");

  const openFilters = () => {
    setDraftFilterType(filterType);
    setDraftMonthFilter(monthFilter);
    setDraftYearFilter(yearFilter);
    setDraftSort(sort);
    setFilterOpen((open) => !open);
  };

  const applyFilters = () => {
    setFilterType(draftFilterType);
    setMonthFilter(draftMonthFilter);
    setYearFilter(draftYearFilter);
    setSort(draftSort);
    setFilterOpen(false);
  };

  const resetFilters = () => {
    setDraftFilterType("");
    setDraftMonthFilter("");
    setDraftYearFilter("");
    setDraftSort("orders-desc");
    setFilterType("");
    setMonthFilter("");
    setYearFilter("");
    setSort("orders-desc");
  };

  useEffect(() => {
    if (!filterOpen) return;

    const closeOnOutsideClick = (event: MouseEvent) => {
      if (!filterContainerRef.current?.contains(event.target as Node)) setFilterOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilterOpen(false);
    };

    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [filterOpen]);

  return (

    <section className={`flex min-w-0 flex-col gap-4 ${className}`}>
      <div>
        <h2 className="font-syne" style={{ fontSize: 18, fontWeight: 800, color: "#0F172A" }}>{realWarehouse ? "Finished Goods Inventory" : "Finished Goods Order Activity"}</h2>
        <p className="font-dm mt-0.5" style={{ fontSize: 12, color: "#64748B" }}>{realWarehouse ? "Completed products awaiting delivery" : "Products ranked by recurring orders"}</p>
        {realWarehouse && (
          <p className="font-dm mt-1 text-xs text-slate-500">
            Completed production remains visible until delivery is confirmed.
            {(!inventoryLoading && !inventoryError) || (realOperations && hasOperationsSnapshot) ? (
              <span className="ml-2 font-semibold text-slate-700">
                {displayedRows.length} matching products
              </span>
            ) : null}
          </p>
        )}
        {realOperations && inventoryError && hasOperationsSnapshot && (
          <p role="alert" className="mt-2 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Refresh failed. Showing the last confirmed finished-goods snapshot.
            <button type="button" onClick={refreshInventory} className="ml-2 underline">
              Retry
            </button>
          </p>
        )}
        {realWarehouse && role === "warehouse" && inventoryError && hasWarehouseSnapshot && (
          <p role="alert" className="mt-2 rounded border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
            Refresh failed. Showing the last confirmed finished-goods snapshot.
            <button type="button" onClick={refreshInventory} className="ml-2 underline">
              Retry
            </button>
          </p>
        )}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: "#94A3B8" }} />
          <input
            value={query} maxLength={realWarehouse ? 200 : undefined}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search item code, PN, name, client, order code..."
            className="font-dm w-full pl-9 pr-4 py-2 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
            style={{ fontSize: 13 }}
          />
        </div>

        <div ref={filterContainerRef} className="relative flex-none">
          <button
            type="button"
            aria-label="Filter"
            aria-expanded={filterOpen}
            onClick={openFilters}
            className="font-dm inline-flex h-[38px] items-center gap-2 rounded-md border border-slate-200 bg-white px-3 text-slate-600 outline-none hover:bg-slate-50 focus:border-slate-400"
            style={{ fontSize: 13, fontWeight: 600 }}
          >
            <SlidersHorizontal size={15} />
            <span>Filter</span>
            {activeFilterCount > 0 && (
              <span className="inline-flex min-w-5 h-5 items-center justify-center rounded-full px-1" style={{ fontSize: 10, fontWeight: 700, color: "#FFFFFF", backgroundColor: "#1A2B4A" }}>
                {activeFilterCount}
              </span>
            )}
          </button>

          {filterOpen && (
            <div className="absolute right-0 top-[calc(100%+8px)] z-30 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200 bg-white p-4 shadow-xl">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="fg-filter-type" className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Filter Type</label>
                  <select id="fg-filter-type" aria-label="Filter by filter type" value={draftFilterType} onChange={(event) => setDraftFilterType(event.target.value)} className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                    <option value="">All Filter Types</option>
                    {displayedFilterGroups.map(({ label, types }) => (
                      <optgroup key={label} label={label}>
                        {types.map((filterType) => <option key={filterType.code} value={filterType.code}>{filterType.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="fg-filter-month" className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Month</label>
                    <select id="fg-filter-month" aria-label="Filter by month" value={draftMonthFilter} onChange={(event) => setDraftMonthFilter(event.target.value)} className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                      <option value="">All Months</option>
                      {Array.from({ length: 12 }, (_, monthIndex) => {
                        const month = String(monthIndex + 1).padStart(2, "0");
                        return <option key={month} value={month}>{new Date(2026, monthIndex, 1).toLocaleDateString(undefined, { month: "long" })}</option>;
                      })}
                    </select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label htmlFor="fg-filter-year" className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Year</label>
                    <select id="fg-filter-year" aria-label="Filter by year" value={draftYearFilter} onChange={(event) => setDraftYearFilter(event.target.value)} className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                      <option value="">All Years</option>
                      {displayedYears.map((year) => <option key={year} value={year}>{year}</option>)}
                    </select>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="fg-filter-sort" className="font-dm" style={{ fontSize: 11, fontWeight: 700, color: "#475569" }}>Sort By</label>
                  <select id="fg-filter-sort" aria-label="Sort finished goods order activity" value={draftSort} onChange={(event) => setDraftSort(event.target.value as FinishedGoodsSort)} className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                    <option value="orders-desc">Recurring Orders — Highest to Lowest</option>
                    <option value="orders-asc">Recurring Orders — Lowest to Highest</option>
                    <option value="company-asc">Company Name — A to Z</option>
                    <option value="type-asc">Filter Type — A to Z</option>
                  </select>
                </div>
              </div>
              <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button type="button" onClick={resetFilters} className="font-dm rounded-md border border-slate-200 bg-white px-3 py-2 hover:bg-slate-50" style={{ fontSize: 12, fontWeight: 600, color: "#475569" }}>Reset</button>
                <button type="button" onClick={applyFilters} className="font-dm rounded-md px-3 py-2 text-white hover:opacity-90" style={{ fontSize: 12, fontWeight: 700, backgroundColor: "#1A2B4A" }}>Apply Filters</button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200/70 overflow-hidden" style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px]" style={{ fontFamily: '"Inter", "Segoe UI", Roboto, Helvetica, Arial, sans-serif' }}>
            <thead style={{ backgroundColor: "#F4F6F9" }}>
              <tr>
                {(realWarehouse ? ["Item Code", "Enter-Fil PN", "Item Name", "Client", "Outstanding Qty", "Status"] : ["Rank", "Item Code", "Enter-Fil PN", "Item Name", "Client", "Qty in Stock", "Status", "Recurring Orders"]).map((heading) => (
                  <th key={heading} className="text-left px-4 py-3" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{heading}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map(({ item, recurringOrders, highlighted, rank, stockStatus, quantityLabel, clickItem }) => {
                return (
                  <tr
                    key={item.id}
                    onClick={() => {
                      if (realWarehouse) {
                        setSelectedProductId(item.id);
                      } else if (clickItem) {
                        onItemClick?.(clickItem);
                      }
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        if (realWarehouse) {
                          event.preventDefault();
                          setSelectedProductId(item.id);
                        } else if (clickItem && onItemClick) {
                          event.preventDefault();
                          onItemClick(clickItem);
                        }
                      }
                    }}
                    role={realWarehouse || (clickItem && onItemClick) ? "button" : undefined}
                    tabIndex={realWarehouse || (clickItem && onItemClick) ? 0 : undefined}
                    className="border-t border-slate-200/70 transition-colors hover:bg-slate-50"
                    style={{ backgroundColor: !realWarehouse && highlighted ? "#FFF1F2" : "#FFFFFF", cursor: realWarehouse || (clickItem && onItemClick) ? "pointer" : undefined }}
                  >
                    {!realWarehouse && (<td className="px-4 py-3">
                      <span
                        className="inline-flex min-w-7 h-7 items-center justify-center rounded-full"
                        style={{
                          backgroundColor: highlighted ? "#FEE2E2" : "#F1F5F9",
                          color: highlighted ? "#C8102E" : "#64748B",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {rank}
                      </span>
                    </td>)}
                    <td className="px-4 py-3" style={{ fontSize: 12, fontWeight: 600, color: "#334155" }}>{realWarehouse && !item.itemCode?.trim()
                        ? "Not recorded"
                        : realWarehouse
                          ? <WarehouseReference value={item.itemCode}/>
                          : item.itemCode}</td>
                    <td className="px-4 py-3" style={{ fontSize: 12, color: "#475569" }}>{item.enterFilPN || "Not recorded"}</td>
                    <td className="px-4 py-3" style={{ fontSize: 13, fontWeight: 600, color: "#0F172A" }}>{item.itemName || "Not provided"}</td>
                    <td className="px-4 py-3" style={{ fontSize: 12, color: "#475569" }}>{item.client}</td>
                    <td className="px-4 py-3" style={{ fontSize: 12, fontWeight: 700, color: realWarehouse ? "#334155" : stockStatus.fg }}>{quantityLabel}</td>
                    <td className="px-4 py-3"><span className="rounded-full px-2 py-1 text-[10px] font-bold" style={{ backgroundColor: stockStatus.bg, color: stockStatus.fg }}>{stockStatus.label}</span></td>
                    {!realWarehouse && (<td className="px-4 py-3" style={{ fontSize: 13, fontWeight: highlighted ? 700 : 500, color: highlighted ? "#C8102E" : "#334155" }}>{recurringOrders}</td>)}
                  </tr>
                );
              })}
              {displayedRows.length === 0 && (
                <tr>
                  <td colSpan={realWarehouse ? 6 : 8} className="px-6 py-10 text-center font-dm" style={{ fontSize: 13, color: "#94A3B8" }}>
                    <Boxes size={28} style={{ color: "#CBD5E1", margin: "0 auto 8px" }} />
                    <p role={inventoryError && !inventoryLoading ? "alert" : "status"}>
                      {inventoryLoading && !(realOperations && hasOperationsSnapshot)
                        ? "Loading authenticated finished-good inventory…"
                        : inventoryError && !(realOperations && hasOperationsSnapshot)
                          ? "Finished-good inventory is unavailable."
                          : !realWarehouse && finishedGoods.length === 0
                            ? "No finished-good inventory records are available."
                            : realWarehouse && !query.trim() && !activeFilterCount
                              ? "No completed products are awaiting delivery."
                              : "No finished goods match the selected search and filters."}
                    </p>
                    {inventoryError && !inventoryLoading && !(realOperations && hasOperationsSnapshot) && (
                      <button type="button" onClick={refreshInventory} className="mt-3 rounded border border-slate-300 px-3 py-1.5 font-semibold text-slate-700 hover:bg-slate-50">
                        Retry inventory
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {selectedProduct && (
        <OperationsFinishedGoodDetails
          row={selectedProduct}
          scope={realOperations ? "operations" : "warehouse"}
          onClose={() => setSelectedProductId(null)}
        />
      )}
    </section>
  );
}


function OperationsFinishedGoodDetails({
  row,
  scope,
  onClose
}: {
  row: WarehouseFinishedGoodsResponse["items"][number];
  scope: "warehouse" | "operations";
  onClose: () => void;
}) {
  const item = row.item;
  const stockStatus = {
    label: item.fulfillmentStatus ?? "Unavailable",
    bg: "#FEF3C7",
    fg: "#92400E"
  };

  const fields = [
    ["Item Code", item.itemCode || "Not recorded"],
    ["Enter-Fil PN", item.enterFilPN || "Not recorded"],
    ["Client", item.client || "Not recorded"],
    ["Filter Type", item.filterTypeLabel || "Not recorded"],
    ["Outstanding Quantity", `${item.outstandingQuantity ?? "Unavailable"} pcs`]
  ];

  return (
    <div className="fixed inset-0 z-[100] flex justify-end">
      <button
        type="button"
        aria-label="Close product details"
        className="absolute inset-0 bg-slate-900/30"
        onClick={onClose}
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Finished goods details"
        className="relative h-full w-full max-w-[480px] overflow-y-auto bg-slate-50 shadow-2xl"
      >
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-200 bg-white p-6">
          <div>
            <p className="font-dm text-xs font-semibold text-slate-500">
              Finished Goods - Read Only
            </p>
            <h2 className="font-syne mt-1 text-xl font-bold text-slate-900">
              {item.itemName || "Unnamed product"}
            </h2>
            <span
              className="mt-2 inline-flex rounded-full px-2 py-1 text-xs font-semibold"
              style={{
                backgroundColor: stockStatus.bg,
                color: stockStatus.fg
              }}
            >
              {stockStatus.label}
            </span>
          </div>

          <button
            type="button"
            autoFocus
            aria-label="Close details"
            onClick={onClose}
            className="rounded-lg border border-slate-200 p-2 text-slate-500 hover:bg-slate-100"
          >
            <X size={18} />
          </button>
        </header>

        <div className="space-y-4 p-5 font-dm">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <h3 className="mb-4 text-sm font-bold text-slate-900">
              Product Information
            </h3>

            <dl className="space-y-4">
              {fields.map(([label, value]) => (
                <div
                  key={label}
                  className="flex items-start justify-between gap-4"
                >
                  <dt className="text-xs text-slate-500">
                    {label}
                  </dt>
                  <dd className="max-w-[60%] break-words text-right text-xs font-semibold text-slate-800">
                    {value}
                  </dd>
                </div>
              ))}
            </dl>
          </section>



          <OperationsProductFulfillment
            key={`${scope}:${item.id}`}
            item={item}
            scope={scope}
          />


        </div>
      </aside>
    </div>
  );
}

const fulfillmentFields: {
  key: keyof FinishedGoodsFulfillmentQuantities;
  label: string;
}[] = [
  { key: "manufactured", label: "Manufactured" },
  { key: "awaitingDispatch", label: "Awaiting Dispatch" },
  { key: "handedOffPending", label: "Handed Off - Pending" },
  { key: "inTransit", label: "In Transit" },
  { key: "delivered", label: "Delivered / Picked Up" }
];

function OperationsProductFulfillment({
  item,
  scope
}: {
  item: FulfillmentProduct;
  scope: "warehouse" | "operations";
}) {
  const { role } = useSession();
  const warehouseDetailKey = `${item.source}:${item.originalId}:${scope}`;
  const [dataSnapshot, setData] =
    useState<OperationsFinishedGoodsDetail | null>(null);
  const [dataKey, setDataKey] = useState("");
  const [errorState, setError] = useState(false);
  const [errorKey, setErrorKey] = useState("");
  const [retry, setRetry] = useState(0);

  const warehouseRevalidation = useWarehouseRevalidation({
    enabled: scope === "warehouse" && role === "warehouse",
    scopeKey: warehouseDetailKey,
    refresh: async (signal, { commit }) => {
      const result = await getOperationsFinishedGoodsDetail(item, signal, scope);
      return commit(() => {
        setData(result);
        setDataKey(warehouseDetailKey);
        setError(false);
        setErrorKey("");
      });
    },
    onError: () => setErrorKey(warehouseDetailKey)
  });

  useEffect(() => {
    if (scope === "warehouse" && role === "warehouse") return;
    const controller = new AbortController();
    let pending = false;

    const load = async () => {
      if (pending || controller.signal.aborted) return;

      pending = true;

      try {
        const result = await getOperationsFinishedGoodsDetail(
          item,
          controller.signal,
          scope
        );

        if (!controller.signal.aborted) {
          setData(result);
          setError(false);
        }
      } catch {
        if (!controller.signal.aborted) {
          setData(null);
          setError(true);
        }
      } finally {
        pending = false;
      }
    };

    setData(null);
    setError(false);

    void load();

    const refresh = () => {
      if (document.visibilityState === "visible") {
        void load();
      }
    };

    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);

    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [item.source, item.originalId, role, scope, retry]);

  const isWarehouseRevalidation = scope === "warehouse" && role === "warehouse";
  const data = isWarehouseRevalidation
    ? dataKey === warehouseDetailKey ? dataSnapshot : null
    : dataSnapshot;
  const error = isWarehouseRevalidation
    ? errorKey === warehouseDetailKey
    : errorState;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <h3 className="text-sm font-bold text-slate-900">
        Production &amp; Fulfillment
      </h3>

      <p className="mt-1 text-xs leading-relaxed text-slate-500">
        Completed production and delivery quantities for this product.
        Only undelivered quantities remain in active inventory.
      </p>

      {error && !data ? (
        <div role="alert" className="mt-4 rounded-lg bg-red-50 p-3">
          <p className="text-xs text-red-700">
            Unable to load fulfillment records.
          </p>
          <button
            type="button"
            className="mt-2 text-xs font-semibold text-red-700 underline"
            onClick={() => {
              if (isWarehouseRevalidation) {
                void warehouseRevalidation.request(true);
              } else {
                setError(false);
                setRetry(value => value + 1);
              }
            }}
          >
            Retry
          </button>
        </div>
      ) : !data ? (
        <p role="status" className="mt-4 text-xs text-slate-500">
          Loading fulfillment records...
        </p>
      ) : (
        <>
          {error && <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-xs text-amber-900">
            Refresh failed. Showing the last confirmed fulfillment records.
            <button type="button" className="ml-2 underline"
              onClick={() => void warehouseRevalidation.request(true)}>
              Retry
            </button>
          </p>}
          <div className="mt-4 grid grid-cols-2 gap-3">
            {fulfillmentFields.map(({ key, label }) => (
              <div
                key={key}
                className="rounded-lg border border-slate-200 bg-slate-50 p-3"
              >
                <p className="text-xs text-slate-500">
                  {label}
                </p>
                <p className="mt-1 text-xl font-bold text-slate-900">
                  {data.totals[key]}
                  <span className="ml-1 text-xs font-normal text-slate-500">
                    pcs
                  </span>
                </p>
              </div>
            ))}
          </div>

          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
            <p className="text-xs text-slate-500">
              Outstanding Quantity
            </p>
            <p className="mt-1 text-xl font-bold text-slate-900">
              {Number(data.totals.manufactured) - Number(data.totals.delivered)} pcs
            </p>
          </div>

          <div className="mt-5 border-t border-slate-200 pt-4">
            <h4 className="text-xs font-bold text-slate-900">
              Related Completed Job Orders ({data.jobs.length})
            </h4>

            {data.jobs.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">
                No completed job orders recorded.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {data.jobs.map(job => (
                  <details
                    key={job.id}
                    className="rounded-lg border border-slate-200"
                  >
                    <summary className="cursor-pointer p-3">
                      <span className="text-xs font-bold text-slate-800">
                        {job.reference}
                      </span>
                      <span className="ml-2 text-xs text-slate-500">
                        {Number(job.manufactured) - Number(job.delivered)} pcs outstanding
                      </span>
                      <p className="mt-1 text-xs text-slate-500">
                        Completed: {job.completedOn}
                      </p>
                    </summary>

                    <dl className="space-y-2 border-t border-slate-200 p-3">
                      {fulfillmentFields.map(({ key, label }) => (
                        <div
                          key={key}
                          className="flex justify-between gap-3 text-xs"
                        >
                          <dt className="text-slate-500">{label}</dt>
                          <dd className="font-semibold text-slate-800">
                            {job[key]} pcs
                          </dd>
                        </div>
                      ))}
                    </dl>
                    <InventoryJobDocuments
                      jobOrderId={job.id}
                      scope={scope}
                    />
                  </details>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function InventoryJobDocuments({
  jobOrderId,
  scope
}: {
  jobOrderId: string;
  scope: "warehouse" | "operations";
}) {
  const [showJO,setShowJO] = useState(false);
  const [showSketch,setShowSketch] = useState(false);



  return (
    <div className="border-t border-slate-200 p-3">
      <div className="grid grid-cols-2 gap-2">
        <button type="button"
          className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50"
          onClick={() => setShowJO(true)}>
          View JO File
        </button>
        <button type="button"
          className="rounded-md border border-slate-300 px-3 py-2 text-xs font-semibold hover:bg-slate-50"
          onClick={() => setShowSketch(true)}>
          View Sketch
        </button>
      </div>

      {showSketch && (
        <div className="mt-3">
          <ProductionProductSketches
          key={scope + ":" + jobOrderId}
          jobOrderId={jobOrderId}
          inventoryScope={scope}
          onClose={() => setShowSketch(false)}
        />
        </div>
      )}

      {showJO && (
      <SimpleInventoryJO
        key={scope + ":" + jobOrderId}
        jobOrderId={jobOrderId}
        scope={scope}
        onClose={() => setShowJO(false)}
      />
    )}
    </div>
  );
}


function SimpleInventoryJO({
  jobOrderId,
  scope,
  onClose
}: {
  jobOrderId: string;
  scope: "warehouse" | "operations";
  onClose: () => void;
}) {
  const [record, setRecord] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    setLoading(true);
    setError(false);
    setRecord(null);

    async function load() {
      try {
        if (!/^[1-9][0-9]{0,19}$/.test(jobOrderId)) {
          throw new Error("Invalid Job Order");
        }

        const result = await inventoryJOApi<any>(
          `/api/phase2/${scope}/inventory/job-orders/${jobOrderId}`,
          { signal: controller.signal }
        );

        if (
          !result ||
          String(result.id) !== jobOrderId ||
          !Array.isArray(result.items)
        ) {
          throw new Error("Invalid Job Order response");
        }

        if (!controller.signal.aborted) {
          setRecord(result);
        }
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();

    return () => controller.abort();
  }, [jobOrderId, scope, retry]);

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }

    window.addEventListener("keydown", handleKey);

    return () =>
      window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  function display(value: unknown) {
    if (value === null || value === undefined || value === "") {
      return "Not recorded";
    }

    return typeof value === "string" ||
      typeof value === "number"
      ? String(value)
      : "Not recorded";
  }

  function date(value: unknown) {
    if (!value) return "Not recorded";

    const parsed = new Date(String(value));

    return Number.isNaN(parsed.getTime())
      ? "Not recorded"
      : parsed.toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: "Asia/Manila"
        });
  }

  function field(label: string, value: unknown) {
    return (
      <div className="min-w-0">
        <p className="mb-1 text-xs text-slate-500">{label}</p>
        <p className="break-words text-sm font-semibold text-slate-900">
          {display(value)}
        </p>
      </div>
    );
  }

  const dimensions = [
    ["od1", "OD 1"],
    ["od2", "OD 2"],
    ["id1", "ID 1"],
    ["id2", "ID 2"],
    ["height", "Height"],
    ["overallHeight", "Overall Height"],
    ["length", "Length"],
    ["width", "Width"],
    ["thickness", "Thickness"],
    ["depth", "Depth"],
    ["diameter", "Diameter"],
    ["clothCuttingWidth", "Cloth Cutting Width"],
    ["clothCuttingLength", "Cloth Cutting Length"],
    ["springPlateCenterToCenter", "Spring Plate Center to Center"],
    ["springPlateWidth", "Spring Plate Width"],
    ["springPlateLength", "Spring Plate Length"],
    ["padOd", "Pad OD"],
    ["padId", "Pad ID"]
  ];

  const specifications = [
    ["pocketCount", "Pocket Count"],
    ["media", "Filter Media"],
    ["innerCore", "Inner Core"],
    ["outerCore", "Outer Core"],
    ["oring", "O-Ring"],
    ["gasket", "Gasket"],
    ["endCap", "End Cap"],
    ["oemPartNumber", "OEM Part Number"],
    ["brand", "Brand"],
    ["filtrationRating", "Filtration Rating"],
    ["others", "Other Specifications"],
    ["notes", "Notes"]
  ];

  function present(value: unknown) {
    return value !== null &&
      value !== undefined &&
      value !== "";
  }

  function dimension(value: unknown) {
    const text = display(value);
    return /^-?[0-9]+(?:\.[0-9]+)?$/.test(text)
      ? Number(text).toString() + " mm"
      : text;
  }

  return createJOPortal(
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/70 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Job Order Details"
        className="flex w-full max-w-4xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl"
        style={{ maxHeight: "95vh" }}
        onClick={event => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 className="font-syne text-lg font-bold text-slate-900">
              Job Order {record?.reference
                ? " - " + record.reference
                : ""}
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Recorded Job Order - Read Only
            </p>
          </div>

          <button
            type="button"
            aria-label="Close Job Order"
            onClick={onClose}
            className="rounded-md px-3 py-2 text-xl hover:bg-slate-100"
          >
            &times;
          </button>
        </div>

        <div className="min-h-0 overflow-auto bg-slate-50 p-6">
          {loading ? (
            <p role="status" className="py-10 text-center text-sm text-slate-500">
              Loading Job Order...
            </p>
          ) : error ? (
            <div role="alert" className="py-8 text-center text-sm text-slate-600">
              Job Order could not be loaded.
              <button
                type="button"
                onClick={() => setRetry(value => value + 1)}
                className="mx-auto mt-3 block rounded border px-4 py-2"
              >
                Retry
              </button>
            </div>
          ) : record && (
            <div className="space-y-5">
              <section className="rounded-xl border border-slate-200 bg-white p-5">
                <h3 className="mb-4 text-sm font-bold text-slate-900">
                  Job Order Information
                </h3>

                <div className="grid grid-cols-2 gap-5">
                  {field("Company", record.clientName)}
                  {field("JO Reference", record.reference)}
                  {field("JO Date", date(record.jobDate ?? record.createdAt))}
                  {field("PO Reference", record.purchaseOrderReference)}
                  {field("Requested Delivery", date(record.requestedDeliveryDate))}
                  {field("Production Due", date(record.productionDueDate))}
                  {field("Delivery Method", record.deliveryMethodLabel)}
                  {field("Prepared By", record.preparedByName)}
                </div>
              </section>

              {record.items.map((item: any, index: number) => {
                const specs = item.specs ?? item;

                const recordedDimensions = dimensions.filter(
                  ([key]) => present(specs[key])
                );

                const recordedSpecs = specifications.filter(
                  ([key]) => present(specs[key])
                );

                return (
                  <section
                    key={String(item.id ?? index)}
                    className="rounded-xl border border-slate-200 bg-white p-5"
                  >
                    <h3 className="mb-4 text-sm font-bold text-slate-900">
                      {display(item.itemName)}
                    </h3>

                    <div className="grid grid-cols-2 gap-4">
                      {field("Item Code", item.itemCode)}
                      {field("Enter-Fil PN", item.enterFilPN)}
                      {field("Quantity", item.quantity)}
                    </div>

                    <div className="mt-5 border-t border-slate-200 pt-4">
                      <h4 className="mb-3 text-sm font-bold text-slate-900">
                        Technical Specifications
                      </h4>

                      {!recordedDimensions.length &&
                       !recordedSpecs.length && (
                        <p className="text-sm text-slate-500">
                          No technical specifications recorded.
                        </p>
                      )}

                      <div className="divide-y divide-slate-100">
                        {recordedDimensions.map(([key, label]) => (
                          <div
                            key={key}
                            className="flex justify-between gap-4 py-2 text-sm"
                          >
                            <span className="text-slate-600">{label}</span>
                            <span className="font-medium text-slate-900">
                              {dimension(specs[key])}
                            </span>
                          </div>
                        ))}

                        {recordedSpecs.map(([key, label]) => (
                          <div
                            key={key}
                            className="flex justify-between gap-4 py-2 text-sm"
                          >
                            <span className="text-slate-600">{label}</span>
                            <span className="text-right font-medium text-slate-900">
                              {display(specs[key])}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </section>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    window.document.body
  );
}
