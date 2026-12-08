import { quotationDecimal, quotationLineCents, quotationUnitCosts, quotationVatLabel, rounded } from '../../../shared/quotationPricing.mjs';
import { MaterialQuantityInput } from './sales/MaterialQuantityInput';
import { isCompleteMaterialQuantity, materialQuantityText, validMaterialConsumption } from './sales/materialQuantity.mjs';
import { useState, useMemo, useEffect, useRef } from "react";
import "../real-sales-quotation.css";
import { Pencil, Plus, Sparkles, Trash2, Info } from "lucide-react";
import { toast } from "sonner";
import {
  useMaterials,
  partCategoryMeta,
  computeUnitPrice,
  autofillBOMForType,
  type PartCategory,
  type BOMLine,
  type CostConfig,
  type RawMaterial,
} from "../store/materials";
import { resolveProductBOM, type Inquiry, type ProductLine } from "../store/orders";
import { assessMaterialStock } from "../store/inventoryModel.js";

/* Categories shown in the chip list — O-Ring and Gasket are now distinct (Section B5). Packaging stays excluded. */
const STANDARD_PART_CATEGORIES: PartCategory[] = [
  "filter_media",
  "endcap",
  "inner_core",
  "outer_core",
  "bonding_adhesive",
  "oring",
  "gasket",
];

/* Reference values shown in the ⓘ tooltip per filter part */
const REFERENCE_NOTES: Partial<Record<PartCategory, string>> = {
  filter_media:
    "Reference — Air Filter Small: ~0.5 kg/filter\nMedium: ~1.0 kg/filter\nLarge: ~3.3 kg/filter\nPocket Bag (depth × pockets ÷ 1000): meters per filter",
  endcap:
    "Reference — Small Air Filter: ~0.020 plates/filter\nMedium: ~0.031 plates/filter\nLarge: ~0.125 plates/filter\nGI 60mm frame: ~0.05 plates/filter (~20 frames per 1220mm plate)",
  inner_core:
    "Reference — Small Air Filter: ~0.083 plates/filter\nMedium: ~0.125 plates/filter\nLarge: ~0.5 plates/filter",
  outer_core:
    "Reference — Small Air Filter: ~0.111 plates/filter\nMedium: ~0.167 plates/filter\nLarge: ~0.5 plates/filter",
  bonding_adhesive:
    "Reference — Small Air Filter: ~0.04 gal/filter (25 filters per gallon)\nMedium: ~0.05 gal (20 per gal)\nLarge: ~0.17 gal (6 per gal)",
  oring:
    "Reference — Air Filter: 0–2 pcs depending on design",
  gasket:
    "Reference — Pocket Bag: 2 pcs (TOP & BOTTOM)",
};

interface Props {
  inquiry: Inquiry;
  qty: number;
  serverCosting?: boolean;
  initialBoms?: Record<number, BOMLine[]>;
  onDraftChange?: (productIndex: number) => void;
  /* Returns the final BOM + cost config + computed prices when user clicks "Apply to Quotation" */
  onApply: (data: { bom: BOMLine[]; costConfig: CostConfig; unitPrice: number; total: number; productIndex: number }) => void;
}

export function CostEstimationPanel({ inquiry, qty, onApply, serverCosting = false, initialBoms, onDraftChange }: Props) {
  const { rawMaterials: allRawMaterials, templates, findBOMTemplate } = useMaterials();
  const rawMaterials = serverCosting
    ? allRawMaterials
        .filter((material) => material.source === "database")
        .map((material) => ({
          ...material,
          unitPrice:
            typeof material.referenceUnitPrice === "number" &&
            Number.isFinite(material.referenceUnitPrice) &&
            material.referenceUnitPrice >= 0
              ? material.referenceUnitPrice
              : Number.NaN,
        }))
    : allRawMaterials;
  const [activeProductIndex, setActiveProductIndex] = useState(0);
  const materialDrafts = useRef<Record<number, BOMLine[]>>({});
  const product = inquiry.products[activeProductIndex] ?? inquiry.products[0];
  const filterType = product?.type ?? "Air Filter";
  const size = inferSize(product);

  /* Resolve a usable BOM before showing availability; empty category placeholders have no consumption quantities. */
  const initial = useMemo(() => {
    if (serverCosting) return materialDrafts.current[activeProductIndex] ?? initialBoms?.[activeProductIndex] ?? [];
    const savedProductBom = resolveProductBOM(inquiry, activeProductIndex);
    if (savedProductBom && savedProductBom.length > 0) return savedProductBom;
    const tpl = findBOMTemplate(filterType, size);
    if (tpl?.bom.length) return tpl.bom;
    const auto = autofillBOMForType(filterType, size, {
      depthMm: num(product?.depth),
      pockets: num(product?.pocketCount),
      heightMm: num(product?.height),
    }, rawMaterials).map((x) => x.line);
    if (auto.length > 0) return auto;
    return [];
  }, [activeProductIndex, filterType, size, inquiry, findBOMTemplate, product, rawMaterials, serverCosting, initialBoms]);

  const [bom, setBom] = useState<BOMLine[]>(initial);
  const [quantityDrafts, setQuantityDrafts] = useState<Record<number, Record<number, string>>>({});
  const quantityText = (line: BOMLine, index: number) => quantityDrafts[activeProductIndex]?.[index] ?? materialQuantityText(line.qtyConsumed);
  const quantitiesValid = bom.every((line, index) => validMaterialConsumption(line.qtyConsumed) && isCompleteMaterialQuantity(quantityText(line, index)));
  const [cfg, setCfg] = useState<CostConfig>(
    inquiry.productsCostConfig?.[activeProductIndex] ?? inquiry.costConfig ?? {
      laborCost: 380,
      markupPct: 30,
      vatType: "Exclusive",
      vatRate: 12,
      includeLabor: true,
      applyMarkup: true,
      applyVAT: true,
    }
  );
  const [editingPriceId, setEditingPriceId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState(0);
  const costingDrafts = useRef<Record<number, CostConfig>>({});
  const editedProducts = useRef<Set<number>>(new Set());
  const lastHydratedProduct = useRef<number | null>(null);

  const markProductEdited = (index: number) => {
    editedProducts.current.add(index);
    onDraftChange?.(index);
  };
  const changeCfg = (next: CostConfig) => {
    setCfg(next);
    if (serverCosting) markProductEdited(activeProductIndex);
  };
  const selectProduct = (index: number) => {
    if (
      serverCosting &&
      editedProducts.current.has(activeProductIndex)
    ) {
      costingDrafts.current[activeProductIndex] = cfg;
      materialDrafts.current[activeProductIndex] = bom.map((line) => ({ ...line }));
    }
    setActiveProductIndex(index);
  };
  /* Section I — tplName/showSaveTpl state removed */

  const matchingTemplate = findBOMTemplate(filterType, size);
  const pricingReady =
    quantitiesValid &&
    bom.some((line) => Number.isFinite(line.qtyConsumed) && line.qtyConsumed > 0) &&
    bom.every((line) =>
      Number.isFinite(line.qtyConsumed) &&
      line.qtyConsumed >= 0 &&
      (line.qtyConsumed === 0 ||
        rawMaterials.some((material) =>
          material.id === line.materialId &&
          Number.isFinite(material.unitPrice) &&
          material.unitPrice >= 0
        ))
    );
const demoCosts = quantitiesValid ? computeUnitPrice(bom, cfg, rawMaterials) : { material: Number.NaN, total: Number.NaN, withMarkup: Number.NaN, afterDiscount: Number.NaN, withVat: Number.NaN };
const selectedQty = product?.qty ?? qty;
let computed = demoCosts;
if (serverCosting && pricingReady) {
  const materialCosts = bom.filter(line => line.qtyConsumed > 0).map(line => {
    const quantity = quotationDecimal(line.qtyConsumed);
    const material = rawMaterials.find(entry => entry.id === line.materialId);
    const price = quotationDecimal(material?.referenceUnitPrice);
    return quantity === undefined || price === undefined ? undefined : rounded(quantity * price, 10_000n);
  });
  const labor = quotationDecimal(cfg.includeLabor ? cfg.laborCost : 0);
  const markup = quotationDecimal(cfg.applyMarkup ? cfg.markupPct : 0);
  const discount = quotationDecimal(cfg.discountPct ?? 0);
  const vat = quotationDecimal(cfg.applyVAT && cfg.vatType === 'Exclusive' ? cfg.vatRate : 0);
  if (labor !== undefined && markup !== undefined && discount !== undefined && discount <= 1_000_000n &&
    vat !== undefined && materialCosts.every(cost => cost !== undefined)) {
    const material = materialCosts.reduce<bigint>((sum, cost) => sum + (cost ?? 0n), 0n);
    const { base, withMarkup, discounted, final } = quotationUnitCosts(material, labor, markup, discount, vat);
    computed = { material: Number(material) / 10_000, total: Number(base) / 10_000, withMarkup: Number(withMarkup) / 10_000,
      afterDiscount: Number(discounted) / 10_000, withVat: Number(final) / 10_000 };
  }
}
const roundedUnitPrice = Number(computed.withVat.toFixed(serverCosting ? 4 : 2));
const scaledUnitPrice = quotationDecimal(roundedUnitPrice);
const orderTotal = serverCosting && scaledUnitPrice !== undefined && Number.isSafeInteger(selectedQty)
  ? Number(quotationLineCents(scaledUnitPrice, BigInt(selectedQty))) / 100 : roundedUnitPrice * selectedQty;

  useEffect(() => {
    const sameProduct =
      lastHydratedProduct.current === activeProductIndex;

    lastHydratedProduct.current = activeProductIndex;

    // Inventory refresh must not replace an edited product draft.
    if (
      serverCosting &&
      sameProduct &&
      editedProducts.current.has(activeProductIndex)
    ) {
      return;
    }

    if (!serverCosting) setQuantityDrafts(previous => Object.keys(previous[activeProductIndex] ?? {}).length ? { ...previous, [activeProductIndex]: {} } : previous);
    setBom(initial);
    setCfg((serverCosting ? costingDrafts.current[activeProductIndex] : undefined) ?? inquiry.productsCostConfig?.[activeProductIndex] ?? inquiry.costConfig ?? {
      laborCost: 380,
      markupPct: 30,
      vatType: "Exclusive",
      vatRate: 12,
      includeLabor: true,
      applyMarkup: true,
      applyVAT: true,
    });
  }, [activeProductIndex, serverCosting ? initialBoms : initial, serverCosting ? undefined : inquiry.productsCostConfig, serverCosting ? undefined : inquiry.costConfig]);

  /* All materials referenced by the current BOM (for the left "Raw Materials" panel) */
  const bomMaterials = bom
    .map((line) => rawMaterials.find((m) => m.id === line.materialId))
    .filter(Boolean) as RawMaterial[];
  const materialAvailability = [...bom.reduce((requirements, line) => {
    if (!Number.isFinite(line.qtyConsumed) || line.qtyConsumed <= 0) return requirements;
    const current = requirements.get(line.materialId);
    requirements.set(line.materialId, (current ?? 0) + line.qtyConsumed * selectedQty);
    return requirements;
  }, new Map<string, number>())].map(([materialId, requiredQuantity]) => ({
    material: rawMaterials.find((item) => item.id === materialId),
    requiredQuantity,
  })).filter((entry): entry is { material: RawMaterial; requiredQuantity: number } => !!entry.material);
  const hasShortage = materialAvailability.some(({ material, requiredQuantity }) =>
    assessMaterialStock(
      requiredQuantity,
      serverCosting && material.quantityStatus !== "verified"
        ? Number.NaN
        : material.qtyInStock
    ).status === "insufficient"
  );

  const updateLine = (idx: number, patch: Partial<BOMLine>) => {
    setBom((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
    if (serverCosting) markProductEdited(activeProductIndex);
  };

  const removeLine = (idx: number) => {
    setBom((prev) => prev.filter((_, i) => i !== idx));
    setQuantityDrafts(previous => ({ ...previous, [activeProductIndex]: Object.fromEntries(Object.entries(previous[activeProductIndex] ?? {}).filter(([index]) => Number(index) !== idx).map(([index, value]) => [Number(index) > idx ? Number(index) - 1 : Number(index), value])) }));
    if (serverCosting) markProductEdited(activeProductIndex);
  };

  const addLine = (category: PartCategory) => {
    const candidate = rawMaterials.find((m) => m.category === category);
    if (!candidate) {
      if (serverCosting) toast.error(`No ${partCategoryMeta[category].label} material is available in the recorded inventory.`);
      return;
    }
    setBom((prev) => [...prev, { materialId: candidate.id, partCategory: category, qtyConsumed: 0 }]);
    if (serverCosting) markProductEdited(activeProductIndex);
  };

  const handleApplyTemplate = (templateId: string) => {
    const tpl = templates.find((t) => t.id === templateId);
    if (!tpl) return;
    setQuantityDrafts(previous => ({ ...previous, [activeProductIndex]: {} }));
    setBom(tpl.bom);
    changeCfg(tpl.costConfig);
    toast.success(`Loaded template: ${tpl.name}`);
  };

  /* Section I — handleSaveTemplate removed (Save Configuration as Template feature deprecated) */

  const handleApply = () => {
    if (!quantitiesValid) { toast.error("Enter complete, finite, non-negative material quantities before applying."); return; }
    if (![cfg.laborCost, cfg.markupPct, cfg.vatRate, cfg.discountPct ?? 0].every(value => Number.isFinite(value) && value >= 0) || cfg.markupPct > 1000 || cfg.vatRate > 100 || (cfg.discountPct ?? 0) > 100) { toast.error("Enter valid non-negative costing inputs."); return; }
    onApply({
      bom,
      costConfig: cfg,
unitPrice: roundedUnitPrice,
total: orderTotal,
      productIndex: activeProductIndex,
    });
    if (!serverCosting) toast.success("Cost configuration applied to quotation");
  };

  return (
    <div className={`flex flex-col gap-4 ${serverCosting ? "real-sales-quotation-typography" : ""}`}>

      {inquiry.products.length > 1 && (
        <div className="rounded-lg p-3 flex flex-wrap items-center gap-2" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
          <span className="font-dm mr-1" style={{ fontSize: 11, fontWeight: 800, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Product</span>
          {inquiry.products.map((p, idx) => (
            <button
              key={p.id}
              onClick={() => selectProduct(idx)}
              className="font-dm px-3 py-1.5 rounded-md"
              style={{ fontSize: 12, fontWeight: 700, backgroundColor: idx === activeProductIndex ? "#1A2B4A" : "white", color: idx === activeProductIndex ? "white" : "#475569", border: "1px solid #CBD5E1" }}
            >
              #{idx + 1} {p.filterName || p.type} · {p.qty} pcs
            </button>
          ))}
        </div>
      )}
      {/* Suggestion banner */}
      {matchingTemplate && initial !== matchingTemplate.bom && (
        <div className="rounded-lg p-3 flex items-center gap-3" style={{ backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE" }}>
          <Sparkles size={16} style={{ color: "#1D4ED8" }} />
          <span className="font-dm flex-1" style={{ fontSize: 12, color: "#1E40AF" }}>
            <strong>Based on similar past orders:</strong> {matchingTemplate.name}
          </span>
          <button
            onClick={() => handleApplyTemplate(matchingTemplate.id)}
            className="font-dm px-3 py-1 rounded-md text-white hover:opacity-90"
            style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#2563EB" }}
          >
            Use this template
          </button>
        </div>
      )}

      <div className="grid gap-4" style={{ gridTemplateColumns: "1fr 1fr" }}>
        {/* ─────────── LEFT PANEL — Raw Materials in this BOM ─────────── */}
        <fieldset className="min-w-0 rounded-xl border border-slate-200 overflow-hidden" style={{ backgroundColor: "white" }}>
          <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between" style={{ backgroundColor: "#F8FAFC" }}>
            <div className="flex items-center gap-2">
              <h4 className="font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A" }}>Raw Materials</h4>
              <span className="font-dm px-2 py-0.5 rounded-full" style={{ fontSize: 10, fontWeight: 700, backgroundColor: "#E2E8F0", color: "#475569" }}>{bom.length} parts</span>
            </div>

          </div>

          {/* Filter Part rows */}
          <div className="flex flex-col">
            {bom.length === 0 && (
              <div className="px-4 py-6 text-center font-dm" style={{ fontSize: 12, color: "#94A3B8" }}>
                {serverCosting ? "No materials selected yet. Add parts below to prepare a draft using Warehouse inventory." : "No filter parts yet. Add parts using the chips below — staff enters quantities manually."}
              </div>
            )}
            {bom.map((line, idx) => {
              const m = rawMaterials.find((mm) => mm.id === line.materialId);
              if (!m) return null;
              const cost = validMaterialConsumption(line.qtyConsumed) && isCompleteMaterialQuantity(quantityText(line, idx)) ? m.unitPrice * line.qtyConsumed : Number.NaN;
              const cat = partCategoryMeta[line.partCategory];
              const inEdit = editingPriceId === m.id;
              const refNote = REFERENCE_NOTES[line.partCategory];
              return (
                <div key={idx} className="px-4 py-3 border-t border-slate-100 flex flex-col gap-1.5">
                  <div className="flex items-center gap-2">
                    <span className="font-dm px-1.5 py-0.5 rounded-full inline-flex items-center gap-1" style={{ fontSize: 9, fontWeight: 700, backgroundColor: "#F1F5F9", color: "#475569", letterSpacing: 0.4, textTransform: "uppercase" }}>
                      {cat.icon} {cat.label}
                    </span>
                    {refNote && (
                      <span className="relative group inline-flex items-center" tabIndex={0}>
                        <Info size={12} style={{ color: "#94A3B8", cursor: "help" }} />
                        <span
                          role="tooltip"
                          className="absolute left-5 top-0 z-20 hidden group-hover:block group-focus-within:block whitespace-pre rounded-md p-2.5 font-dm"
                          style={{ fontSize: 11, color: "#1E40AF", backgroundColor: "#EFF6FF", border: "1px solid #BFDBFE", boxShadow: "0 4px 12px rgba(15,23,42,0.1)", minWidth: 240, lineHeight: 1.5 }}
                        >
                          {refNote}
                        </span>
                      </span>
                    )}
                    <button onClick={() => removeLine(idx)} className="ml-auto text-slate-400 hover:text-red-500" title="Remove this part"><Trash2 size={12} /></button>
                  </div>
                  <div className="flex min-w-0 items-center gap-2">
                    <select
                      title={m.name}
                      value={line.materialId}
                      onChange={(e) => updateLine(idx, { materialId: e.target.value })}
                      className="font-dm block w-full min-w-0 max-w-full px-2 py-1.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
                      style={{ fontSize: 12, textOverflow: "ellipsis" }}
                    >
                      {rawMaterials
                        .filter((mat) => mat.category === line.partCategory)
                        .map((mat) => (
                          <option key={mat.id} value={mat.id}>{mat.name} ({serverCosting && !Number.isFinite(mat.unitPrice) ? "Warehouse price unavailable" : `₱${mat.unitPrice}/${mat.unit}`})</option>
                        ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <div className="flex items-center gap-1">
                      <span className="font-dm" style={{ fontSize: 10, color: "#94A3B8", textTransform: "uppercase", letterSpacing: 0.4, fontWeight: 700 }}>Qty</span>
                      <MaterialQuantityInput key={`${activeProductIndex}:${idx}:${line.materialId}`}
                        label={`${cat.label} quantity per filter ${idx + 1}`} value={quantityText(line, idx)}
                        onChange={value => {
                          setQuantityDrafts(previous => ({ ...previous, [activeProductIndex]: { ...previous[activeProductIndex], [idx]: value } }));
                          // Incomplete text remains editable; only a safe zero placeholder reaches calculations.
                          updateLine(idx, { qtyConsumed: isCompleteMaterialQuantity(value) ? Number(value) : 0 });
                        }} />
                      <span className="font-dm" style={{ fontSize: 11, color: "#475569" }}>{m.unit}/filter</span>
                    </div>
                    <div className="flex items-center gap-1">
                      <span className="font-dm" style={{ fontSize: 10, color: "#94A3B8", textTransform: "uppercase", letterSpacing: 0.4, fontWeight: 700 }}>Price</span>
                      {inEdit ? (
                        <>
                          <input
                            type="number" value={editPrice}
                            onChange={(e) => setEditPrice(Number(e.target.value))}
                            className="font-mono-jb px-2 py-1 rounded border border-slate-200 outline-none focus:border-slate-400 bg-white w-24"
                            style={{ fontSize: 12 }}
                          />
                          <button
                            onClick={() => {
                              /* In a real backend this would PATCH the material; here we mutate via store action — but this demo allows price preview within the BOM. To keep it simple we just exit edit mode. */
                              toast("Price overrides are demo-only — go to Inventory to permanently change unit prices");
                              setEditingPriceId(null);
                            }}
                            className="font-dm px-2 py-0.5 rounded text-white"
                            style={{ fontSize: 10, fontWeight: 700, backgroundColor: "#16A34A" }}
                          >Save</button>
                        </>
                      ) : (
                        <>
                          <span className="font-mono-jb" style={{ fontSize: 12, color: "#0F172A" }}>₱{serverCosting && !Number.isFinite(m.unitPrice) ? "?" : m.unitPrice}</span>
                          <button disabled={serverCosting} onClick={() => { setEditingPriceId(m.id); setEditPrice(m.unitPrice); }} className="text-slate-400 hover:text-slate-700"><Pencil size={10} /></button>
                        </>
                      )}
                    </div>
                    <div className="ml-auto font-syne" style={{ fontSize: 13, fontWeight: 700, color: "#C8102E" }}>
                      ₱{(serverCosting && !pricingReady) || !Number.isFinite(cost) ? "—" : cost.toFixed(2)}
                    </div>
                  </div>
                  {line.wastePct !== undefined && (
                    <div className="flex items-center gap-1 font-dm" style={{ fontSize: 10, color: "#92400E" }}>
                      <Info size={10} /> Estimated waste: {line.wastePct.toFixed(2)}%
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="border-t border-slate-200 px-4 py-3">
            <div className="font-dm mb-2" style={{ fontSize: 11, fontWeight: 800, color: "#1A2B4A", letterSpacing: 0.4, textTransform: "uppercase" }}>
              Current Inventory Availability · {selectedQty} pcs
            </div>
            {materialAvailability.length === 0 ? (
              <div className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>No valid BOM is available for this product. Resolve or add a BOM to check current Inventory availability.</div>
            ) : (
              <div className="flex flex-col gap-2">
                {materialAvailability.map(({ material, requiredQuantity }) => {
                  const assessment = assessMaterialStock(
                    requiredQuantity,
                    serverCosting && material.quantityStatus !== "verified"
                      ? Number.NaN
                      : material.qtyInStock
                  );
                  const shortage = assessment.shortage;
                  const insufficient = assessment.status === "insufficient";
                  const unavailable = assessment.status === "unavailable";
                  const formatQty = (value: number) => value.toLocaleString("en-PH", { maximumFractionDigits: 3 });
                  return (
                    <div key={material.id} className="rounded-md border border-slate-200 px-3 py-2">
                      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1 font-dm" style={{ fontSize: 11 }}>
                        <strong style={{ color: "#0F172A" }}>{material.name}</strong>
                        <span style={{ color: insufficient ? "#B45309" : "#15803D", fontWeight: 800 }}>
                          {unavailable ? "Not recorded" : insufficient ? "⚠ INSUFFICIENT STOCK" : "✓ ON STOCK"}
                        </span>
                      </div>
                      <div className="font-mono-jb mt-1" style={{ fontSize: 10, color: "#475569" }}>
                        Required: {formatQty(requiredQuantity)} {material.unit} · Current Stock: {unavailable ? "Not recorded" : `${formatQty(material.qtyInStock)} ${material.unit}`}
                      </div>
                      {insufficient && shortage !== null && (
                        <div className="mt-2 font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#B45309" }}>
                          Shortage: {formatQty(shortage)} {material.unit}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {hasShortage && (
              <div className="font-dm mt-2" style={{ fontSize: 10, color: "#64748B" }}>
                Current Inventory is shown for Sales review. Use Stock Requests to communicate with Warehouse.
              </div>
            )}
          </div>

          {/* Add Filter Part ? only shows categories not yet added; falls back to custom input */}
          <AddPartFooter bom={bom} onAdd={addLine} />
        </fieldset>

        {/* ─────────── RIGHT PANEL — Cost Estimation Setup ─────────── */}
        <div className="rounded-xl border border-slate-200 overflow-hidden" style={{ backgroundColor: "white" }}>
          <div className="px-4 py-3 border-b border-slate-200" style={{ backgroundColor: "#1A2B4A" }}>
            <h4 className="font-syne text-white" style={{ fontSize: 13, fontWeight: 700 }}>Cost Estimation Setup</h4>
            <p className="font-dm mt-0.5" style={{ fontSize: 10, color: "rgba(255,255,255,0.6)" }}>Labor + Markup · Discount before VAT</p>
          </div>
          <div className="p-4 flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Labor Cost / Unit</label>
                <div className="flex items-center gap-1">
                  <span className="font-mono-jb" style={{ fontSize: 12, color: "#64748B" }}>₱</span>
                  <input aria-label="Labor cost per unit" type="number" value={cfg.laborCost} onChange={(e) => {
      const input = e.currentTarget;
      const normalized = input.value.replace(/^0+(?=\d)/, "");
      if (normalized !== input.value) input.value = normalized;
      changeCfg({ ...cfg, laborCost: Number(normalized) });
    }} className="font-mono-jb flex-1 px-2 py-1.5 rounded border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Markup</label>
                <div className="flex items-center gap-1">
                  <input aria-label="Markup percentage" type="number" value={cfg.markupPct} onChange={(e) => {
      const input = e.currentTarget;
      const normalized = input.value.replace(/^0+(?=\d)/, "");
      if (normalized !== input.value) input.value = normalized;
      changeCfg({ ...cfg, markupPct: Number(normalized) });
    }} className="font-mono-jb flex-1 px-2 py-1.5 rounded border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
                  <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>%</span>
                </div>
              </div>
              <div className="flex flex-col gap-1 col-span-2">
                <label className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Discount (%)</label>
                <div className="flex items-center gap-1">
                  <input
                    aria-label="Discount percentage"
                    type="number"
                    min={0}
                    max={100}
                    step={0.01}
                    value={cfg.discountPct ?? 0}
                    onChange={(e) => {
                      const input = e.currentTarget;
      const normalized = input.value.replace(/^0+(?=\d)/, "");
      if (normalized !== input.value) input.value = normalized;
      const value = Number(normalized);
      changeCfg({
        ...cfg,
        discountPct: Number.isFinite(value)
          ? Math.min(100, Math.max(0, value))
          : 0
      });
                    }}
                    className="font-mono-jb flex-1 px-2 py-1.5 rounded border border-slate-200 outline-none focus:border-slate-400 bg-white"
                    style={{ fontSize: 13 }}
                  />
                  <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>%</span>
                </div>
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>VAT Type</label>
                <select aria-label="VAT Type" value={cfg.vatType} onChange={(e) => changeCfg({ ...cfg, vatType: e.target.value as any })} className="font-dm px-2 py-1.5 rounded border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 13, color: "#0F172A" }}>
                  <option value="Exclusive">Exclusive</option>
                  <option value="Inclusive">Inclusive</option>
                  <option value="Zero-Rated">Zero-Rated</option>
                </select>
              </div>
              <div className="flex flex-col gap-1">
                <label className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>VAT Rate</label>
                <div className="flex items-center gap-1">
                  <input type="number" value={cfg.vatRate} onChange={(e) => {
      const input = e.currentTarget;
      const normalized = input.value.replace(/^0+(?=\d)/, "");
      if (normalized !== input.value) input.value = normalized;
      changeCfg({ ...cfg, vatRate: Number(normalized) });
    }} className="font-mono-jb flex-1 px-2 py-1.5 rounded border border-slate-200 outline-none focus:border-slate-400 bg-white" style={{ fontSize: 13 }} />
                  <span className="font-dm" style={{ fontSize: 12, color: "#64748B" }}>%</span>
                </div>
              </div>
            </div>

            {/* Toggles */}
            <div className="rounded-lg p-3 flex flex-col gap-2" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
              <ToggleRow label="Include labor cost"  on={cfg.includeLabor} onChange={(v) => changeCfg({ ...cfg, includeLabor: v })} />
              <ToggleRow label="Apply markup"        on={cfg.applyMarkup}  onChange={(v) => changeCfg({ ...cfg, applyMarkup: v })} />
              <ToggleRow label="Apply VAT"           on={cfg.applyVAT}     onChange={(v) => changeCfg({ ...cfg, applyVAT: v })} />
            </div>

            {/* Summary */}
            <div className="rounded-lg overflow-hidden" style={{ border: "1.5px solid #1A2B4A" }}>
              <div className="px-3 py-2 flex items-center justify-between font-dm" style={{ fontSize: 12, backgroundColor: "#F8FAFC" }}>
                <span style={{ color: "#475569", fontWeight: 600 }}>Material</span>
                <span className="font-mono-jb" style={{ color: "#0F172A", fontWeight: 700 }}>₱{(serverCosting && !pricingReady) || !Number.isFinite(computed.material) ? "—" : computed.material.toFixed(2)}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between font-dm border-t border-slate-100" style={{ fontSize: 12 }}>
                <span style={{ color: "#475569", fontWeight: 600 }}>Total Cost {cfg.applyMarkup ? "with markup" : ""}</span>
                <span className="font-mono-jb" style={{ color: "#0F172A", fontWeight: 700 }}>₱{(serverCosting && !pricingReady) || !Number.isFinite(computed.withMarkup) ? "—" : computed.withMarkup.toFixed(2)}</span>
              </div>
              {(cfg.discountPct ?? 0) > 0 && (
                <div className="px-3 py-2 flex items-center justify-between font-dm border-t border-slate-100" style={{ fontSize: 12 }}>
                  <span style={{ color: "#475569", fontWeight: 600 }}>After {cfg.discountPct}% discount</span>
                  <span className="font-mono-jb" style={{ color: "#0F172A", fontWeight: 700 }}>₱{(serverCosting && !pricingReady) || !Number.isFinite(computed.afterDiscount) ? "—" : computed.afterDiscount.toFixed(2)}</span>
                </div>
              )}
              <div className="px-3 py-2.5 flex items-center justify-between font-dm border-t border-slate-200" style={{ fontSize: 13, backgroundColor: "#FEF2F2" }}>
                <span style={{ color: "#991B1B", fontWeight: 700, letterSpacing: 0.4, textTransform: "uppercase", fontSize: 11 }}>
  {serverCosting ? quotationVatLabel({ vatType: cfg.vatType, applyVat: cfg.applyVAT }) : cfg.applyVAT ? "With VAT" : "Without VAT"}
</span>
                <span className="font-syne" style={{ fontSize: 18, fontWeight: 800, color: "#C8102E" }}>₱{(serverCosting && !pricingReady) || !Number.isFinite(computed.withVat) ? "—" : computed.withVat.toFixed(serverCosting ? 4 : 2)}</span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between font-dm border-t border-slate-100" style={{ fontSize: 11, backgroundColor: "#1A2B4A", color: "white" }}>
                <span style={{ opacity: 0.7 }}>× {selectedQty} pcs = Product Total</span>
                <span className="font-syne" style={{ fontSize: 16, fontWeight: 800 }}>₱{(serverCosting && !pricingReady) || !Number.isFinite(orderTotal) ? "—" : orderTotal.toLocaleString("en-PH", { maximumFractionDigits: 2 })}</span>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1">
              {/* Section I — "Save Configuration as Template" feature removed per spec */}
              <button onClick={handleApply} className="font-dm flex items-center justify-center gap-2 py-2.5 rounded-md text-white hover:opacity-90" style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}>
                Apply to Quotation →
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ─────────── helpers ─────────── */

function inferSize(p?: ProductLine): "Large" | "Medium" | "Small" | undefined {
  if (!p?.height) return undefined;
  const h = parseFloat(p.height);
  if (isNaN(h)) return undefined;
  if (h >= 400) return "Large";
  if (h >= 200) return "Medium";
  return "Small";
}

function num(v?: string): number | undefined {
  if (!v) return undefined;
  const parsed = parseFloat(v);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function ToggleRow({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-3 cursor-pointer">
      <span className="font-dm" style={{ fontSize: 12, color: "#0F172A", fontWeight: 600 }}>{label}</span>
      <button
        onClick={() => onChange(!on)}
        className="relative w-9 h-5 rounded-full transition-colors"
        style={{ backgroundColor: on ? "#16A34A" : "#CBD5E1" }}
      >
        <span className="absolute top-0.5 w-4 h-4 rounded-full bg-white transition-all" style={{ left: on ? 18 : 2, boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
      </button>
    </label>
  );
}

/* Add Filter Part — chips for unselected standard categories.
   When all standard categories are added, shows only a custom-part text input. */
function AddPartFooter({ bom, onAdd }: { bom: BOMLine[]; onAdd: (c: PartCategory) => void }) {
  const [customName, setCustomName] = useState("");
  const used = new Set(bom.map((l) => l.partCategory));
  const availableChips = STANDARD_PART_CATEGORIES.filter((c) => !used.has(c));
  const allStandardAdded = availableChips.length === 0;

  return (
    <div className="px-4 py-3 border-t border-slate-200" style={{ backgroundColor: "#F8FAFC" }}>
      <div className="font-dm mb-1.5" style={{ fontSize: 11, fontWeight: 700, color: "#475569", letterSpacing: 0.4, textTransform: "uppercase" }}>Add Filter Part</div>
      {allStandardAdded ? (
        <div className="flex items-center gap-2">
          <input
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="Add custom part name (e.g. Heat Shield, Spacer)..."
            className="font-dm flex-1 px-3 py-1.5 rounded-md border border-slate-200 outline-none focus:border-slate-400 bg-white"
            style={{ fontSize: 12 }}
          />
          <button
            disabled={!customName.trim()}
            onClick={() => {
              /* Custom parts go under endcap by default — staff can re-pick the material */
              onAdd("endcap");
              toast.info(`Custom part "${customName.trim()}" added — pick a material below`);
              setCustomName("");
            }}
            className="font-dm flex items-center gap-1 px-3 py-1.5 rounded-md text-white disabled:opacity-40 disabled:cursor-not-allowed"
            style={{ fontSize: 11, fontWeight: 700, backgroundColor: "#1A2B4A" }}
          >
            <Plus size={11} /> Add Custom Part
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {availableChips.map((c) => (
            <button
              key={c}
              onClick={() => onAdd(c)}
              className="font-dm flex items-center gap-1 px-2 py-1 rounded-md hover:bg-white"
              style={{ fontSize: 11, fontWeight: 600, color: "#475569", border: "1px dashed #CBD5E1" }}
            >
              <Plus size={11} /> {partCategoryMeta[c].label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
