import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createRealReadOnlyProvider } from "./realMode.js";
import { useSession } from "./session";
import { createInventoryReadCoordinator } from "../lib/inventoryReadCoordinator.mjs";
import { getInventory } from "../api/inventory";
import { mergeInventoryCatalog, operationalInventoryNumber } from "./inventoryModel.js";
import materialIdentities from "../../../config/material-catalog-ids.json";

/* ─────────── Types ─────────── */

export type PartCategory =
  | "filter_media"
  | "endcap"
  | "inner_core"
  | "outer_core"
  | "bonding_adhesive"
  | "oring"
  | "gasket"
  | "packaging";

export const partCategoryMeta: Record<PartCategory, { label: string; icon: string }> = {
  filter_media:     { label: "Filter Media",        icon: "🧻" },
  endcap:           { label: "End Cap / Frame",     icon: "🔲" },
  inner_core:       { label: "Inner Core",          icon: "⚙️" },
  outer_core:       { label: "Outer Core",          icon: "⛓️" },
  bonding_adhesive: { label: "Bonding / Adhesive",  icon: "🧴" },
  oring:            { label: "O-Ring",              icon: "⭕" },
  gasket:           { label: "Gasket",              icon: "🟫" },
  packaging:        { label: "Packaging",           icon: "📦" },
};

export type Unit = "roll" | "plate" | "sheet" | "kg" | "gal" | "pcs" | "set" | "m";

export interface AuditEntry {
  id: string;
  date: string;            // ISO timestamp
  user: string;            // "F. Santos · Warehouse" / "System (auto-deduct)"
  oldQty: number;
  newQty: number;
  reason: string;          // free-form / from preset list
  reference?: string;      // PO ref / JO number
  changes?: { field: string; oldValue: string; newValue: string }[];
}

export interface RawMaterial {
  databaseId?: string;
  uomId?: string;
  itemCode?: string | null;
  catalogCode?: string;
  source?: "catalog_reference" | "database";
  id: string;
  name: string;
  category: PartCategory | null;
  unit: string;
  unitPrice: number;       // ₱ per unit
  referenceUnitPrice?: number;
  approvedCostingPrice?: number;
  referencePriceText?: string | null;
  referencePriceSource?: string | null;
  referencePricePage?: number | null;
  referencePriceRow?: number | null;
  referencePriceStatus?: "unreviewed" | "needs_review" | "reviewed";
  quantityStatus?: "unknown" | "provisional_sample" | "verified";
  thresholdStatus?: "unknown" | "provisional_sample" | "verified";
  qtyInStock: number;      // fractional
  threshold: number;
  supplier?: string;
  history: AuditEntry[];
}

export interface RawMaterialStockStatus {
  key: "out-of-stock" | "low-stock" | "in-stock" | "unavailable";
  label: string;
  bg: string;
  fg: string;
}

export function getRawMaterialStockStatus(material: RawMaterial): RawMaterialStockStatus {
  const persisted = material.source === "database" || material.source === "catalog_reference";
  if (!Number.isFinite(material.qtyInStock) || (persisted && !Number.isFinite(operationalInventoryNumber(material.qtyInStock, material.quantityStatus)))) {
    return { key: "unavailable", label: "Not recorded", bg: "#F1F5F9", fg: "#64748B" };
  }
  if (material.qtyInStock <= 0) {
    return { key: "out-of-stock", label: "🔴 Out of Stock", bg: "#FEE2E2", fg: "#991B1B" };
  }
  if (persisted && !Number.isFinite(operationalInventoryNumber(material.threshold, material.thresholdStatus))) {
    return { key: "unavailable", label: "Not recorded", bg: "#F1F5F9", fg: "#64748B" };
  }
  if (material.qtyInStock <= material.threshold) {
    return { key: "low-stock", label: "🟠 Low Stock", bg: "#FFEDD5", fg: "#C2410C" };
  }
  return { key: "in-stock", label: "🟢 In Stock", bg: "#DCFCE7", fg: "#15803D" };
}

export interface FinishedGood {
  id: string;
  itemCode: string;
  enterFilPN: string;
  itemName: string;
  client: string;
  qtyInStock: number;
  bufferMin: number;
  lastUpdated: string;
  updatedBy: string;
  demand: "HIGH DEMAND" | "MONITOR" | "STABLE";
  specs: { od1?: string; od2?: string; id1?: string; height?: string; media?: string; innerCore?: string };
  history: { id: string; date: string; user: string; oldQty: number; newQty: number; reason: string }[];
}

export function getFinishedGoodStockStatus(item: FinishedGood): RawMaterialStockStatus {
  if (!Number.isFinite(item.qtyInStock)) return { key: "unavailable", label: "Not recorded", bg: "#F1F5F9", fg: "#64748B" };
  if (item.qtyInStock <= 0) {
    return { key: "out-of-stock", label: "🔴 Out of Stock", bg: "#FEE2E2", fg: "#991B1B" };
  }
  if (item.qtyInStock <= item.bufferMin) {
    return { key: "low-stock", label: "🟠 Low Stock", bg: "#FFEDD5", fg: "#C2410C" };
  }
  return { key: "in-stock", label: "🟢 In Stock", bg: "#DCFCE7", fg: "#15803D" };
}

const seedFinishedGoods: FinishedGood[] = import.meta.env.DEV ? [
  { id: "f1", itemCode: "OILSEP-00001", enterFilPN: "KF-OS.107.65.252", itemName: "Air Filter", client: "B.E. Aerospace", qtyInStock: 12, bufferMin: 30, lastUpdated: "Apr 26, 2026", updatedBy: "F. Santos", specs: { od1: "115", od2: "103", id1: "64.6", height: "500", media: "Microglass Fiber" }, demand: "HIGH DEMAND", history: [] },
  { id: "f2", itemCode: "OILSEP-00002", enterFilPN: "KF-OS.200/167.108.160", itemName: "Oil Separator Filter", client: "G.U. Engineering", qtyInStock: 18, bufferMin: 15, lastUpdated: "Apr 24, 2026", updatedBy: "F. Santos", specs: { od1: "200", od2: "167", id1: "108", height: "160", media: "Microglass Fiber" }, demand: "STABLE", history: [] },
  { id: "f3", itemCode: "OILFIL-00181", enterFilPN: "KF-OF.175.20.87", itemName: "Pleated Filter ZS20", client: "Maynilad", qtyInStock: 80, bufferMin: 100, lastUpdated: "Apr 25, 2026", updatedBy: "F. Santos", specs: { od1: "175", id1: "20", height: "87", media: "Pleated ZS20" }, demand: "HIGH DEMAND", history: [] },
  { id: "f4", itemCode: "OILFIL-00182", enterFilPN: "KF-OF.180.41.115", itemName: "Column Filter", client: "Emerald Vinyl", qtyInStock: 5, bufferMin: 10, lastUpdated: "Apr 22, 2026", updatedBy: "F. Santos", specs: { od1: "180", id1: "41", height: "115", media: "Round Fiberglass H13" }, demand: "MONITOR", history: [] },
] : [];

export interface BOMLine {
  materialId: string;
  partCategory: PartCategory;
  qtyConsumed: number;     // per filter unit
  wastePct?: number;       // informational only
}

export interface GeneratedJOMaterialRequirements {
  joNumber: string;
  quantity: number;
  bom?: BOMLine[] | null;
  alreadyDeducted?: boolean;
}

export interface GeneratedJODeductionResult {
  joNumber: string;
  status: "ready" | "deducted" | "already-deducted" | "no-bom" | "insufficient" | "missing-material" | "invalid-bom" | "invalid-quantity" | "batch-aborted";
  details?: string[];
}

export type VatType = "Exclusive" | "Inclusive" | "Zero-Rated";

export interface CostConfig {
  laborCost: number;
  markupPct: number;
  discountPct?: number;
  vatType: VatType;
  vatRate: number;         // default 12
  includeLabor: boolean;
  applyMarkup: boolean;
  applyVAT: boolean;
}

export interface BOMTemplate {
  id: string;
  name: string;            // "Pocket Bag 610×610×560 8P"
  filterType: string;      // "Pocket Bag" | "Air Filter" | "Oil Separator" ...
  size?: "Large" | "Medium" | "Small";
  bom: BOMLine[];
  costConfig: CostConfig;
  notes?: string;
}

/* ─────────── Pure compute helpers ─────────── */

export function computeUnitPrice(
  bom: BOMLine[],
  cfg: CostConfig,
  materials: RawMaterial[]
): { material: number; total: number; withMarkup: number; afterDiscount: number; withVat: number } {
  const material = bom.reduce((sum, line) => {
    const m = materials.find((mm) => mm.id === line.materialId);
    if (!m) return sum;
    return sum + m.unitPrice * line.qtyConsumed;
  }, 0);
  const total = material + (cfg.includeLabor ? cfg.laborCost : 0);
  const withMarkup = cfg.applyMarkup ? total * (1 + cfg.markupPct / 100) : total;
  const discountPct = Math.min(100, Math.max(0, cfg.discountPct ?? 0));
  const afterDiscount = withMarkup * (1 - discountPct / 100);
  let withVat = afterDiscount;
  if (cfg.applyVAT) {
    if (cfg.vatType === "Exclusive") withVat = afterDiscount * (1 + cfg.vatRate / 100);
    /* Inclusive / Zero-Rated leave the value as-is (Inclusive: VAT already inside; Zero-Rated: no VAT) */
  }
  return { material, total, withMarkup, afterDiscount, withVat };
}

/**
 * Auto-fill BOM lines for a given filter type + size based on the formulas
 * spec'd by the client. Returns suggestions; staff can override any value.
 */
/**
 * Real formulas per "RAW MATERIALS COMPUTATION" doc (Section B of the master prompt).
 *
 * Cylindrical air filters use:
 *   - height-based size bucket: Large ≥ 400mm, Medium ≥ 200mm, else Small.
 *   - filter media (kg/filter), adhesive (gal/filter), inner/outer core (plates/filter), end cap (plates/filter).
 *
 * Pocket-bag filters use a meter-based formula where filter media is metered (m), not kg.
 */
export function autofillBOMForType(
  filterType: string,
  size: "Large" | "Medium" | "Small" | undefined,
  dims: { depthMm?: number; pockets?: number; heightMm?: number },
  materials: RawMaterial[]
): { line: BOMLine; note?: string }[] {
  const find = (cat: PartCategory, hint?: string) =>
    materials.find((m) => m.category === cat && (!hint || m.name.toLowerCase().includes(hint.toLowerCase())));

  const out: { line: BOMLine; note?: string }[] = [];
  const ft = filterType.toLowerCase();
  const isPocketBag = ft.includes("pocket") || ft.includes("secfil") || ft.includes("bag");
  const isCylindrical = ft.includes("air") || ft.includes("oil") || ft.includes("hyd") || ft.includes("fuel") || ft.includes("water") || ft.includes("solvent") || ft.includes("coalescence") || ft.includes("separator") || /^(oilsep|watsep|solfil|hydfil|airfil|oilfil|fuelfil|coalfil|sepfil)$/i.test(filterType);

  if (isPocketBag) {
    /* Pocket bag: filter media in meters (special-case unit). */
    const depth = dims.depthMm ?? 560;
    const pockets = dims.pockets ?? 8;
    const meters = (depth / 1000) * pockets;
    const rollLength = 100;
    const filtersPerRoll = Math.max(1, Math.floor(rollLength / meters));
    const wastePct = ((rollLength - filtersPerRoll * meters) / rollLength) * 100;
    const media = find("filter_media", "POCKET FILTER MEDIA F8") ?? find("filter_media", "POCKET");
    if (media) {
      out.push({
        line: { materialId: media.id, partCategory: "filter_media", qtyConsumed: meters, wastePct },
        note: `Pocket bag formula · ${meters.toFixed(2)} m per filter · ${filtersPerRoll} filters per 100m roll · waste ${wastePct.toFixed(2)}%`,
      });
    }
    const frame = find("endcap", "PERFORATED G.I 0.8") ?? find("endcap");
    if (frame) {
      out.push({ line: { materialId: frame.id, partCategory: "endcap", qtyConsumed: 0.05 }, note: "1 frame per filter (~20 frames/sheet)" });
    }
  } else if (isCylindrical) {
    /* Determine size from height if provided, else use the override, else Medium. */
    const h = dims.heightMm ?? 0;
    const sz = size ?? (h >= 400 ? "Large" : h >= 200 ? "Medium" : "Small");
    /* Filter media (kg) per Section B */
    const mediaKg = sz === "Large" ? 3.3 : sz === "Small" ? 0.5 : 1.0;
    const media = find("filter_media", "PK-120300HX") ?? find("filter_media", "FILTER MEDIA");
    if (media) out.push({ line: { materialId: media.id, partCategory: "filter_media", qtyConsumed: mediaKg }, note: `Air filter ${sz} · ${mediaKg} kg/filter` });

    /* Adhesive (gal/filter) */
    const adhGal = sz === "Large" ? 0.17 : sz === "Small" ? 0.04 : 0.05;
    const adhMat = find("bonding_adhesive", "PIONEER EPOXY LV") ?? find("bonding_adhesive");
    if (adhMat) out.push({ line: { materialId: adhMat.id, partCategory: "bonding_adhesive", qtyConsumed: adhGal }, note: `${(1 / adhGal).toFixed(0)} filters per gallon` });

    /* Inner core (plates/filter) */
    const inner = sz === "Large" ? 0.5 : sz === "Small" ? 0.083 : 0.125;
    const innerMat = find("inner_core", "EXPANDED METAL B.I") ?? find("inner_core");
    if (innerMat) out.push({ line: { materialId: innerMat.id, partCategory: "inner_core", qtyConsumed: inner }, note: `${(1 / inner).toFixed(1)} filters per plate/roll` });

    /* Outer core (plates/filter) */
    const outer = sz === "Large" ? 0.5 : sz === "Small" ? 0.111 : 0.167;
    const outerMat = find("outer_core", "PERFORATED G.I 1mm") ?? find("outer_core");
    if (outerMat) out.push({ line: { materialId: outerMat.id, partCategory: "outer_core", qtyConsumed: outer }, note: `${(1 / outer).toFixed(1)} filters per plate` });

    /* End cap (plates/filter) */
    const endcap = sz === "Large" ? 0.125 : sz === "Small" ? 0.020 : 0.031;
    const capMat = find("endcap", "PLATE G.I 0.6") ?? find("endcap");
    if (capMat) out.push({ line: { materialId: capMat.id, partCategory: "endcap", qtyConsumed: endcap }, note: `${(1 / endcap).toFixed(0)} caps per plate` });
  }

  return out;
}

/* ─────────── Seed data ─────────── */

const MAT = (
  id: string,
  name: string,
  category: PartCategory,
  unit: Unit,
  unitPrice: number,
  qtyInStock: number,
  threshold: number,
  supplier?: string
): RawMaterial => ({ id, name, category, unit, unitPrice, qtyInStock, threshold, supplier, history: [] });

/**
 * Real raw materials list from "RAW MATERIALS COMPUTATION & LIST" (Section B).
 * Item codes from the source document are used as IDs so they remain stable across reorders.
 * Filter media is uniformly tracked in kg (Section B — Filter media unit change), except for
 * spring plates and a few legacy roll-only stocks.
 */
const seedMaterials: RawMaterial[] = [
  /* ───── Filter Media (kg unit per Section B) ───── */
  MAT("F-FMI.FM-043",  "FILTER120 1/4\"T × 82\"W × 20m L",                      "filter_media", "kg", 1600,  35, 10),
  MAT("F-FMI.FM-044",  "FILTER200 1/2\" T × 82\" W × 20m L",                    "filter_media", "kg", 2640,  30, 10),
  MAT("F-FMI.FM-045",  "FILTER250 3/4\" T × 82\" W × 20m L",                    "filter_media", "kg", 3000,  20,  8),
  MAT("F-FMI.FM-047",  "FILTER290 W/ ONE RESIN 1\" T × 96\"W × 30m L",          "filter_media", "kg", 5940,  15,  5),
  MAT("F-FMI.FM-048",  "FILTER350 1\"T × 82\"W × 20m L",                         "filter_media", "kg", 3800,  18,  6),
  MAT("F-NNWOV.FM-058","NONWOVEN FR-1 3120 M.GREEN 80\" × 50m L",                "filter_media", "kg", 4657,  12,  4),
  MAT("F-NNWOV.FM-059","NONWOVEN FR-1 3320 80\" × 20m L",                        "filter_media", "kg", 4726,   8,  3),
  MAT("F-SNNX.FM-057", "SUNNEX PBM240-15mm 1/2\"T × 2m W × 20m L",               "filter_media", "kg", 1960,  10,  4),
  MAT("RM-FM-095",     "FILTER MEDIA PP5MICRON",                                  "filter_media", "kg", 17907,  6,  3),
  MAT("RM-FM-096-1",   "FILTER MEDIA C-F8, 860mm HT, 38kgs/roll",                 "filter_media", "kg", 25286,  5,  3),
  MAT("RM-FM-098-1",   "FILTER MEDIA ZS20, 610mm HT, 35kgs/roll",                 "filter_media", "kg", 17952,  8,  3),
  MAT("RM-FM-098-2",   "FILTER MEDIA ZS20, 1000mm HT, 50kgs/roll",                "filter_media", "kg", 17952,  6,  3),
  MAT("RM-FM-099-1",   "FILTER MEDIA ZSUI, 610mm HT, 35kgs/roll",                 "filter_media", "kg", 15147,  5,  3),
  MAT("RM-FM-100-1",   "FILTER MEDIA ZSH3, 610mm HT, 35kgs/roll",                 "filter_media", "kg", 15708,  5,  3),
  MAT("RM-FM-101-1",   "FILTER MEDIA ZSH5, 610mm HT, 35kgs/roll",                 "filter_media", "kg", 20196,  4,  3),
  MAT("RM-FM-102-1",   "FILTER MEDIA ZS10, 610mm HT, 35kgs/roll",                 "filter_media", "kg", 17952,  5,  3),
  MAT("RM-FM-103",     "FILTER MEDIA JZCY-H13, 28kgs/roll",                       "filter_media", "kg", 15147,  4,  3),
  MAT("RM-PFM-110",    "POCKET FILTER MEDIA F6 GREEN",                            "filter_media", "kg",  4998, 12,  4),
  MAT("RM-PFM-111",    "POCKET FILTER MEDIA F8 YELLOW 720mm W",                   "filter_media", "kg",  6426, 10,  4),
  MAT("RM-PFM-112",    "POCKET FILTER MEDIA F7 PINK",                             "filter_media", "kg",  5712,  9,  4),
  MAT("F-ACWF-037",    "ACTIVATED CARBON AMETEK C1-20, 20\" L",                  "filter_media", "pcs",  855, 24, 10),
  MAT("F-ACWF-038",    "ACTIVATED CARBON WATER CHECK WCB-05, 20\"L",             "filter_media", "pcs",  855, 18, 10),
  MAT("F-ACG-039",     "ACTIVATED CARBON GRANULE 4×8, 25kg/sack",                "filter_media", "kg", 2200,  4,  3),
  MAT("F-LNCON.FG-042","FIBERGLASS 50mmT × 2mW × 20m L",                          "filter_media", "kg", 10500,  3,  3),
  MAT("RM-FC-080",     "FILTERCLOTH NEEDLEFELT FSQHAF550G",                       "filter_media", "kg", 13977,  2,  2),
  MAT("RM-FC-083",     "FILTERCLOTH NEEDLEFELT PP100MICRON",                      "filter_media", "kg", 15989,  3,  2),
  MAT("RM-FC-084",     "FILTERCLOTH NEEDLEFELT PP50MICRON",                       "filter_media", "kg", 15989,  3,  2),
  MAT("RM-FC-090",     "FILTERCLOTH NEEDLEFELT FS NOMEX 550G",                    "filter_media", "kg", 82620,  1,  1),
  MAT("RM-FP-104",     "FILTER PAPER PK-135250",                                  "filter_media", "kg",  6336,  6,  3),
  MAT("RM-FP-108-1",   "FILTER PAPER PK-120300HX, 610mm HT, 42kgs/roll",          "filter_media", "kg", 10819,  5,  3),

  /* ───── End Cap / Frame (plates and sheets) ───── */
  MAT("RM-PERPO.GI-116","PERFORATED G.I 0.8mm × 4×8 × 3mm HOLES",                 "endcap", "sheet", 2375, 22, 5),
  MAT("RM-PLATE.GI-126","PLATE G.I 0.6 × 4×8",                                    "endcap", "sheet",  700, 30, 5),
  MAT("RM-PLATE.GI-127","PLATE G.I 1mm × 4×8",                                    "endcap", "sheet", 1120, 18, 5),
  MAT("RM-PLATE.EG-128","PLATE E.G 0.5 × 4×8",                                    "endcap", "sheet",  630, 25, 5),
  MAT("RM-PLATE.EG-129","PLATE E.G 1mm × 4×8",                                    "endcap", "sheet",  810, 20, 5),
  MAT("RM-PLATE.EG-130","PLATE E.G 1.5 × 4×4",                                    "endcap", "sheet",  798, 14, 5),
  MAT("RM-PLATE.ALUM-131","PLATE ALUMINUM 0.6 × 4×8",                             "endcap", "sheet",  860, 12, 4),
  MAT("RM-PLATE.ALUM-132","PLATE ALUMINUM 0.8 × 4×8",                             "endcap", "sheet", 1150, 10, 4),
  MAT("RM-PLATE.SS304-124","PLATE S/S304 0.8mm × 4×8",                            "endcap", "sheet", 2540,  6, 3),
  MAT("RM-PLATE.SS304-125","PLATE S/S304 1mm × 4×8",                              "endcap", "sheet", 4900,  4, 3),

  /* ───── Inner Core / Outer Core (perforated/expanded) ───── */
  MAT("RM-PERPO.EG-120","PERFORATED E.G 2mm × 4×8 × 3mm Ø HOLES",                 "inner_core", "sheet", 2761, 18, 5),
  MAT("RM-PERPO.BI-121","PERFORATED B.I 2mm × 4×8 × 7.9mm HOLES",                 "inner_core", "sheet", 2660, 14, 5),
  MAT("RM-PERPO.SS304-123","PERFORATED S/S304 1mm × 4×8 × 4mm HOLES",             "inner_core", "sheet", 6400,  6, 3),
  MAT("RM-EXPNDEDMTL.BI-133","EXPANDED METAL B.I #2413 4×8",                      "inner_core", "roll",  500, 22, 5),
  MAT("RM-EXPNDEDMTL.BI-134","EXPANDED METAL B.I #1819 4×8",                      "inner_core", "roll",  900, 14, 5),
  MAT("RM-PERPO.GI-117","PERFORATED G.I 1mm × 4×8 × 5mm HOLES",                   "outer_core", "sheet", 2620, 16, 5),
  MAT("RM-PERPO.BI-122","PERFORATED B.I 3mm × 4×8 × 7.9mm HOLES",                 "outer_core", "sheet", 4100, 10, 4),
  MAT("RM-EXPNDED.ALUM-135","EXPANDED WIRE ALUMINUM (4ftW)",                      "outer_core", "roll", 2400,  8, 3),
  MAT("RM-CHCKENWIRE-136","CHICKENWIRE G.I (4ftW)",                                "outer_core", "roll", 1200, 12, 4),

  /* ───── Bonding / Adhesive ───── */
  MAT("RM-EMJ.EPOX-062","EPOXY HARDENER/RESIN",                                    "bonding_adhesive", "set", 2143, 12, 3),
  MAT("RM-EMJ.EPOX-063","EPOXY PUTTY & FILLER HARDENER/RESIN",                     "bonding_adhesive", "set", 2143,  8, 3),
  MAT("RM-PSBSI-144",   "1CML2009 PIONEER EPOXY LV",                               "bonding_adhesive", "gal", 3050,  6, 3),
  MAT("RM-PSBSI-146",   "STRUCTURAL EPOXY",                                        "bonding_adhesive", "gal", 2367,  6, 3),
  MAT("RM-NNPAO.ADHSV-064-1","HOTMELT ADHESIVE HM-595T, 25kg/sack",                "bonding_adhesive", "kg",  278, 75, 25),
  MAT("RM-HNKL.ADHSV-064-2","HOTMELT ADHESIVE SUPRA, 25kgs/bag",                   "bonding_adhesive", "kg", 5125, 50, 25),

  /* ───── O-Ring (Section B5 — split) ───── */
  MAT("OR-NBR-STD",     "Nitrile Rubber O-Ring (NBR, standard)",                   "oring", "pcs", 35, 145, 50),
  MAT("OR-VITON",       "Viton O-Ring (heat-resistant)",                           "oring", "pcs", 65,  60, 30),

  /* ───── Gasket (Section B5 — split) ───── */
  MAT("GS-GREEN",       "Gasket — Green (TOP, standard)",                          "gasket", "pcs",  42,  80, 30),
  MAT("GS-FELT",        "Mechanical Felt Gasket",                                  "gasket", "pcs",  28,  60, 30),
  MAT("RM-SPRNGPLTESS-113","SPRING PLATE STAINLESS 25mmW",                         "gasket", "roll", 19125, 4, 2),

  /* ───── Packaging (cardboard, foam, boxes) ───── */
  MAT("RM-NAPPCO.DCCB-065","NAPPCO DIECUT CARDBOARD 1\" × 23\" × 23\"",            "packaging", "pcs", 41.66, 240, 50),
  MAT("RM-NAPPCO.DCCB-066-1","NAPPCO DIECUT CARDBOARD 2\" × 23\" × 23\"",          "packaging", "pcs", 41.66, 200, 50),
  MAT("RM-NAPPCO.DCCB-070","NAPPCO DIECUT CARDBOARD 2\" × 24 1/2\" × 24 1/2\"",   "packaging", "pcs", 41.66, 180, 50),
  MAT("RM-NAPPCO.CB-140","NAPPCO CARDBOARD 23 35\" × 30\"",                        "packaging", "pcs", 14.80, 320, 80),
  MAT("RM-GSPACK.CBP-143","CORRUGATED BOX PLAIN 4ft × 8ft",                        "packaging", "pcs", 84.80,  60, 20),
  MAT("RM-GSPACK.CBP-148","CORRUGATED BOX PLAIN 14 3/4W × 14 3/4L × 14\" H SMALL", "packaging", "pcs", 38.00, 110, 30),
  MAT("RM-GSPACK.CBP-149","CORRUGATED BOX PLAIN 14 3/4W × 14 3/4L × 20\" H BIG",   "packaging", "pcs", 35.00,  80, 30),
  MAT("RM-MLTIFLX.FB-077-1","FOAM BLUE 3mm × 110cm × 7ft",                          "packaging", "sheet", 60.60, 50, 20),

  /* ───── Office docs (kept here for inventory completeness) ───── */
  MAT("OFF-SI-137",    "SALES INVOICE",       "packaging", "pcs", 260, 24, 8),
  MAT("OFF-DR-138",    "DELIVERY RECEIPT",    "packaging", "pcs", 190, 30, 8),
  MAT("OFF-CR-139",    "COLLECTION RECEIPT",  "packaging", "pcs", 190, 28, 8),
];
export const materialCatalog: ReadonlyArray<RawMaterial> = seedMaterials;

const RAW_MATERIALS_STORAGE_KEY = "enterflow.raw-materials.v1";
const rawMaterialUnits: readonly string[] = ["roll", "plate", "sheet", "kg", "gal", "pcs", "set", "m"];

function isRawMaterial(value: unknown): value is RawMaterial {
  if (!value || typeof value !== "object") return false;
  const material = value as Record<string, unknown>;
  return typeof material.id === "string"
    && typeof material.name === "string"
    && (material.category === null || (typeof material.category === "string" && Object.prototype.hasOwnProperty.call(partCategoryMeta, material.category)))
    && typeof material.unit === "string"
    && material.unit.trim().length > 0
    && material.unit.length <= 32
    && typeof material.unitPrice === "number"
    && Number.isFinite(material.unitPrice)
    && typeof material.qtyInStock === "number"
    && Number.isFinite(material.qtyInStock)
    && typeof material.threshold === "number"
    && Number.isFinite(material.threshold)
    && (material.supplier === undefined || typeof material.supplier === "string")
    && Array.isArray(material.history);
}

export function loadPersistedRawMaterials(storage: Storage | undefined = typeof window === "undefined" ? undefined : window.localStorage): RawMaterial[] {
  if (!import.meta.env.DEV || !storage) return seedMaterials;
  try {
    const stored = storage.getItem(RAW_MATERIALS_STORAGE_KEY);
    if (!stored) return seedMaterials;
    const parsed: unknown = JSON.parse(stored);
    if (!Array.isArray(parsed) || !parsed.every(isRawMaterial)) {
      console.error("[EnterFlow] Persisted raw material inventory is invalid; using the default inventory.");
      return seedMaterials;
    }
    return parsed;
  } catch (error) {
    console.error("[EnterFlow] Could not load raw material inventory from localStorage.");
    return seedMaterials;
  }
}

export function persistRawMaterials(mode: "demo" | "real", rawMaterials: RawMaterial[], storage: Storage | undefined = typeof window === "undefined" ? undefined : window.localStorage): void {
  if (mode !== "demo" || !import.meta.env.DEV || !storage) return;
  try {
    storage.setItem(RAW_MATERIALS_STORAGE_KEY, JSON.stringify(rawMaterials));
  } catch (error) {
    console.error("[EnterFlow] Could not persist raw material inventory to localStorage.");
  }
}

/* Pre-saved BOM templates — material IDs match the new seedMaterials list. */
const seedTemplates: BOMTemplate[] = import.meta.env.DEV ? [
  {
    id: "tpl-pocket-610",
    name: "Pocket Bag — 610×610×560mm, 8 pockets",
    filterType: "Pocket Bag",
    bom: [
      { materialId: "RM-PFM-111",     partCategory: "filter_media", qtyConsumed: 4.48, wastePct: 1.44 },
      { materialId: "RM-PERPO.GI-116", partCategory: "endcap",      qtyConsumed: 0.05, wastePct: 1.64 },
    ],
    costConfig: { laborCost: 450, markupPct: 30, vatType: "Inclusive", vatRate: 12, includeLabor: true, applyMarkup: true, applyVAT: true },
    notes: "Allied Pharma standard recipe",
  },
  {
    id: "tpl-air-large",
    name: "Air Filter — Large (488×328×490mm)",
    filterType: "Air Filter",
    size: "Large",
    bom: [
      { materialId: "RM-FP-108-1",         partCategory: "filter_media",     qtyConsumed: 3.3 },
      { materialId: "RM-EXPNDEDMTL.BI-133", partCategory: "inner_core",       qtyConsumed: 0.5 },
      { materialId: "RM-PERPO.GI-117",      partCategory: "outer_core",       qtyConsumed: 0.5 },
      { materialId: "RM-PLATE.GI-126",      partCategory: "endcap",           qtyConsumed: 0.125 },
      { materialId: "RM-PSBSI-144",         partCategory: "bonding_adhesive", qtyConsumed: 0.17 },
    ],
    costConfig: { laborCost: 380, markupPct: 25, vatType: "Exclusive", vatRate: 12, includeLabor: true, applyMarkup: true, applyVAT: true },
    notes: "B.E. Aerospace standard recipe",
  },
  {
    id: "tpl-air-small",
    name: "Air Filter — Small (203×76×292mm)",
    filterType: "Air Filter",
    size: "Small",
    bom: [
      { materialId: "RM-FP-108-1",         partCategory: "filter_media",     qtyConsumed: 0.5 },
      { materialId: "RM-EXPNDEDMTL.BI-133", partCategory: "inner_core",       qtyConsumed: 0.083 },
      { materialId: "RM-PERPO.GI-117",      partCategory: "outer_core",       qtyConsumed: 0.111 },
      { materialId: "RM-PLATE.GI-126",      partCategory: "endcap",           qtyConsumed: 0.020 },
      { materialId: "RM-PSBSI-144",         partCategory: "bonding_adhesive", qtyConsumed: 0.04 },
    ],
    costConfig: { laborCost: 150, markupPct: 20, vatType: "Exclusive", vatRate: 12, includeLabor: true, applyMarkup: true, applyVAT: true },
    notes: "ASL Printing standard recipe",
  },
] : [];

/* ─────────── Backward-compat: legacy MaterialKey for old code paths ─────────── */

export type MaterialKey = "mediaLocal" | "mediaImported" | "adhesive" | "box";
export interface Material {
  key: MaterialKey;
  label: string;
  unit: string;
  available: number;
  threshold: number;
  leadTime: string;
}

/** Legacy-shape view derived from the new raw-material list — kept for any
 *  remaining code paths that still consume the old 4-card grid. */
function deriveLegacy(rm: RawMaterial[]): Material[] {
  /* Pick representative items from the new catalogue to back the legacy 4-card view. */
  const byId: Record<MaterialKey, string> = {
    mediaLocal:    "RM-PFM-111",  // Pocket F8 yellow (locally stocked roll converted to kg)
    mediaImported: "F-LNCON.FG-042", // Fiberglass (imported)
    adhesive:      "RM-PSBSI-144", // Pioneer Epoxy LV
    box:           "RM-GSPACK.CBP-148", // small corrugated box
  };
  const meta: Record<MaterialKey, { label: string; leadTime: string }> = {
    mediaLocal:    { label: "Filter Media (Local)",    leadTime: "Next day" },
    mediaImported: { label: "Filter Media (Imported)", leadTime: "Months (customs)" },
    adhesive:      { label: "Adhesive",                leadTime: "Next day" },
    box:           { label: "Corrugated Box",          leadTime: "~2 weeks" },
  };
  return (Object.keys(byId) as MaterialKey[]).map((k) => {
    const m = rm.find((x) => x.id === byId[k]);
    /* A missing representative must remain unknown rather than becoming verified zero stock. */
    if (!m) return { key: k, label: meta[k].label, unit: "pcs", available: Number.NaN, threshold: Number.NaN, leadTime: meta[k].leadTime };
    const persisted = m.source === "database" || m.source === "catalog_reference";
    return { key: k, label: meta[k].label, unit: m.unit,
      available: Math.floor(persisted ? operationalInventoryNumber(m.qtyInStock, m.quantityStatus) : m.qtyInStock),
      threshold: persisted ? operationalInventoryNumber(m.threshold, m.thresholdStatus) : m.threshold, leadTime: meta[k].leadTime };
  });
}

/* ─────────── Context ─────────── */

interface Ctx {
  inventoryLoading: boolean;
  inventoryError: string;
  refreshInventory: () => void;
  synchronizeInventory: () => Promise<void>;
  rawMaterials: RawMaterial[];
  finishedGoods: FinishedGood[];
  templates: BOMTemplate[];
  /* Legacy compat */
  materials: Material[];
  get: (k: MaterialKey) => Material;
  /* Actions */
  updateStock: (id: string, newQty: number, reason: string, reference?: string, by?: string) => void;
  updateMaterial: (
    id: string,
    updates: Partial<Pick<RawMaterial, "name" | "category" | "unit" | "unitPrice" | "qtyInStock" | "threshold" | "supplier">>,
    stockReason: string,
    reference?: string
  ) => void;
  updateFinishedGood: (id: string, newQty: number, reason: string, by?: string) => void;
  addMaterial: (m: Omit<RawMaterial, "id" | "history">) => void;
  saveBOMTemplate: (t: Omit<BOMTemplate, "id">) => string;
  findBOMTemplate: (filterType: string, size?: string) => BOMTemplate | undefined;
  /* JO lifecycle */
  validateGeneratedJOs: (requirements: GeneratedJOMaterialRequirements[]) => GeneratedJODeductionResult[];
  deductForGeneratedJOs: (requirements: GeneratedJOMaterialRequirements[], by?: string) => GeneratedJODeductionResult[];
  restoreFromJO: (joNumber: string, bom: BOMLine[], by?: string) => void;
}

const MaterialsContext = createContext<Ctx | null>(null);

export function MaterialsProvider({ children, mode = "demo", loadInventory = true }: { children: ReactNode; mode?: "demo" | "real"; loadInventory?: boolean }) {
  const session = useSession();
  const scope = `${mode}:${session.role}:${session.userId ?? "unavailable"}`;
  return <ScopedMaterialsProvider key={scope} mode={mode} loadInventory={loadInventory}>{children}</ScopedMaterialsProvider>;
}

function ScopedMaterialsProvider({ children, mode, loadInventory }: { children: ReactNode; mode: "demo" | "real"; loadInventory: boolean }) {
  const realMode = mode === "real";
  const shouldLoadInventory = realMode && loadInventory;
  const [rawMaterials, setRawMaterials] = useState<RawMaterial[]>(() => realMode ? [] : loadPersistedRawMaterials());
  const [inventoryLoading, setInventoryLoading] = useState(shouldLoadInventory);
  const [inventoryError, setInventoryError] = useState("");
  const inventoryReader = useRef<ReturnType<typeof createInventoryReadCoordinator> | null>(null);
  // These entry points are also used after writes. Require a read that starts
  // after the call; a pre-mutation request cannot reconcile a successful write.
  const synchronizeInventory = (): Promise<void> => {
    if (!shouldLoadInventory || !inventoryReader.current) {
      return Promise.reject(new Error("Live inventory loading is unavailable."));
    }
    return inventoryReader.current.request({ fresh: true });
  };
  const refreshInventory = () => { void synchronizeInventory().catch(() => {}); };
  const [finishedGoods, setFinishedGoods] = useState<FinishedGood[]>(() => realMode ? [] : seedFinishedGoods);
  const rawMaterialsRef = useRef(rawMaterials);
  const generatedJOsDeducted = useRef(new Set<string>());
  const [templates, setTemplates] = useState<BOMTemplate[]>(() => realMode ? [] : seedTemplates);

  useEffect(() => {
    persistRawMaterials(mode, rawMaterials);
  }, [rawMaterials, mode]);
  useEffect(() => {
    if (!shouldLoadInventory) {
      setInventoryLoading(false);
      setInventoryError("");
      rawMaterialsRef.current = [];
      setRawMaterials([]);
      setFinishedGoods([]);
      return undefined;
    }

    const reader = createInventoryReadCoordinator({
      load: async (signal: AbortSignal) => {
        setInventoryLoading(true);
        try {
          const result = await getInventory(signal);
          if (signal.aborted) return;
          const normalized = mergeInventoryCatalog([], result, materialIdentities.ids);
          rawMaterialsRef.current = normalized.materials as RawMaterial[];
          setRawMaterials(normalized.materials as RawMaterial[]);
          setFinishedGoods(normalized.finishedGoods as FinishedGood[]);
          setInventoryError("");
        } catch (cause) {
          const error = cause instanceof Error ? cause : new Error("Inventory is unavailable.");
          if (!signal.aborted) setInventoryError(error.message);
          throw error;
        } finally {
          if (!signal.aborted) setInventoryLoading(false);
        }
      }
    });
    inventoryReader.current = reader;
    void reader.request().catch(() => {});
    return () => {
      reader.dispose();
      if (inventoryReader.current === reader) inventoryReader.current = null;
    };
  }, [shouldLoadInventory]);

  const commitRawMaterials = (update: (current: RawMaterial[]) => RawMaterial[]) => {
    const next = update(rawMaterialsRef.current);
    rawMaterialsRef.current = next;
    setRawMaterials(next);
  };

  const stamp = (by: string) => ({
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    date: new Date().toISOString(),
    user: by,
  });

  const updateStock: Ctx["updateStock"] = (id, newQty, reason, reference, by = "F. Santos · Warehouse") => {
    commitRawMaterials((current) =>
      current.map((m) => {
        if (m.id !== id) return m;
        const entry: AuditEntry = { ...stamp(by), oldQty: m.qtyInStock, newQty, reason, reference };
        return { ...m, qtyInStock: newQty, history: [entry, ...m.history] };
      })
    );
  };

  const updateMaterial: Ctx["updateMaterial"] = (id, updates, stockReason, reference) => {
    commitRawMaterials((current) =>
      current.map((m) => {
        if (m.id !== id) return m;

        const changes = (Object.keys(updates) as (keyof typeof updates)[])
          .filter((field) => field !== "qtyInStock" && updates[field] !== m[field])
          .map((field) => ({
            field,
            oldValue: String(m[field] ?? ""),
            newValue: String(updates[field] ?? ""),
          }));
        const newQty = updates.qtyInStock ?? m.qtyInStock;
        const stockChanged = newQty !== m.qtyInStock;
        if (changes.length === 0 && !stockChanged) return m;

        const entry: AuditEntry = {
          ...stamp("F. Santos · Warehouse"),
          oldQty: m.qtyInStock,
          newQty,
          reason: stockChanged ? stockReason : "Material details updated",
          reference: stockChanged ? reference : undefined,
          changes,
        };

        return { ...m, ...updates, history: [entry, ...m.history] };
      })
    );
  };

  const updateFinishedGood: Ctx["updateFinishedGood"] = (id, newQty, reason, by = "F. Santos") => {
    setFinishedGoods((current) =>
      current.map((item) => {
        if (item.id !== id) return item;
        const date = new Date().toISOString();
        return {
          ...item,
          qtyInStock: newQty,
          lastUpdated: new Date(date).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
          updatedBy: by,
          history: [{
            id: `fg-audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            date,
            user: by,
            oldQty: item.qtyInStock,
            newQty,
            reason,
          }, ...item.history],
        };
      })
    );
  };

  const addMaterial: Ctx["addMaterial"] = (m) => {
    const id = `mat-${Date.now()}`;
    commitRawMaterials((current) => [...current, { ...m, id, history: [{ ...stamp("System"), oldQty: 0, newQty: m.qtyInStock, reason: "Initial stock added" }] }]);
  };

  const saveBOMTemplate: Ctx["saveBOMTemplate"] = (t) => {
    const id = `tpl-${Date.now()}`;
    setTemplates((prev) => [...prev, { ...t, id }]);
    return id;
  };

  const findBOMTemplate: Ctx["findBOMTemplate"] = (filterType, size) => {
    return templates.find(
      (t) =>
        t.filterType.toLowerCase() === filterType.toLowerCase() &&
        (size ? t.size === size : true)
    );
  };

  const processGeneratedJOs: (requirements: GeneratedJOMaterialRequirements[], commit: boolean, by?: string) => GeneratedJODeductionResult[] = (requirements, commit, by = "System (auto-deduct)") => {
    const availableMaterials = new Map(rawMaterialsRef.current.map((material) => [material.id, material]));
    const plannedUsage = new Map<string, number>();
    const plannedDeductions: { joNumber: string; requirements: Map<string, number>; resultIndex: number }[] = [];
    const results: GeneratedJODeductionResult[] = [];
    const seenJOs = new Set<string>();
    let hasFailure = false;

    for (const requirement of requirements) {
      if (requirement.alreadyDeducted || generatedJOsDeducted.current.has(requirement.joNumber) || seenJOs.has(requirement.joNumber)) {
        results.push({ joNumber: requirement.joNumber, status: "already-deducted" });
        continue;
      }
      seenJOs.add(requirement.joNumber);
      if (!Number.isFinite(requirement.quantity) || requirement.quantity <= 0) {
        results.push({ joNumber: requirement.joNumber, status: "invalid-quantity", details: [`Invalid JO product quantity: ${requirement.quantity}`] });
        hasFailure = true;
        continue;
      }
      if (!requirement.bom?.length) {
        results.push({ joNumber: requirement.joNumber, status: "no-bom" });
        hasFailure = true;
        continue;
      }

      const requiredByMaterial = new Map<string, number>();
      const invalidLines: string[] = [];
      const missingMaterials: string[] = [];
      for (const line of requirement.bom) {
        if (!line.materialId || !Number.isFinite(line.qtyConsumed) || line.qtyConsumed <= 0) {
          invalidLines.push(`Invalid BOM quantity or material ID: ${line.materialId || "(missing ID)"}`);
          continue;
        }
        const needed = line.qtyConsumed * requirement.quantity;
        if (!Number.isFinite(needed)) {
          invalidLines.push(`Invalid required quantity for material ${line.materialId}`);
          continue;
        }
        if (!availableMaterials.has(line.materialId)) {
          missingMaterials.push(`Material ID ${line.materialId} (${line.partCategory}) was not found in Inventory`);
          continue;
        }
        const totalNeeded = (requiredByMaterial.get(line.materialId) ?? 0) + needed;
        if (!Number.isFinite(totalNeeded)) {
          invalidLines.push(`Invalid total required quantity for material ${line.materialId}`);
          continue;
        }
        requiredByMaterial.set(line.materialId, totalNeeded);
      }
      if (invalidLines.length > 0) {
        results.push({ joNumber: requirement.joNumber, status: "invalid-bom", details: invalidLines });
        hasFailure = true;
        continue;
      }
      if (missingMaterials.length > 0) {
        results.push({ joNumber: requirement.joNumber, status: "missing-material", details: missingMaterials });
        hasFailure = true;
        continue;
      }

      const shortages: string[] = [];
      for (const [materialId, needed] of requiredByMaterial) {
        const material = availableMaterials.get(materialId)!;
        const available = material.qtyInStock - (plannedUsage.get(materialId) ?? 0);
        if (needed > available) {
          shortages.push(`${material.name}: need ${needed.toFixed(2)} ${material.unit}, have ${available.toFixed(2)} ${material.unit} available for this JO`);
        }
      }
      if (shortages.length > 0) {
        results.push({ joNumber: requirement.joNumber, status: "insufficient", details: shortages });
        hasFailure = true;
        continue;
      }

      requiredByMaterial.forEach((needed, materialId) => {
        plannedUsage.set(materialId, (plannedUsage.get(materialId) ?? 0) + needed);
      });
      const resultIndex = results.push({ joNumber: requirement.joNumber, status: "deducted" }) - 1;
      plannedDeductions.push({ joNumber: requirement.joNumber, requirements: requiredByMaterial, resultIndex });
    }

    if (hasFailure) {
      plannedDeductions.forEach(({ resultIndex }) => {
        results[resultIndex] = {
          ...results[resultIndex],
          status: "batch-aborted",
          details: ["No inventory was deducted because another JO in this Generate JO confirmation could not be validated."],
        };
      });
      return results;
    }

    if (plannedDeductions.length === 0) return results;
    if (!commit) {
      plannedDeductions.forEach(({ resultIndex }) => {
        results[resultIndex] = { ...results[resultIndex], status: "ready" };
      });
      return results;
    }

    const workingMaterials = new Map(availableMaterials);
    for (const { joNumber, requirements: requiredByMaterial } of plannedDeductions) {
      for (const [materialId, needed] of requiredByMaterial) {
        const material = workingMaterials.get(materialId)!;
        const newQty = material.qtyInStock - needed;
        const entry: AuditEntry = {
          ...stamp(by),
          oldQty: material.qtyInStock,
          newQty,
          reason: `Production used: ${joNumber} · ${needed.toFixed(3)} ${material.unit}`,
          reference: joNumber,
        };
        workingMaterials.set(materialId, { ...material, qtyInStock: newQty, history: [entry, ...material.history] });
      }
      generatedJOsDeducted.current.add(joNumber);
    }

    const updatedMaterials = rawMaterialsRef.current.map((material) => workingMaterials.get(material.id) ?? material);
    rawMaterialsRef.current = updatedMaterials;
    setRawMaterials(updatedMaterials);

    return results;
  };

  const validateGeneratedJOs: Ctx["validateGeneratedJOs"] = (requirements) =>
    processGeneratedJOs(requirements, false);

  const deductForGeneratedJOs: Ctx["deductForGeneratedJOs"] = (requirements, by) =>
    processGeneratedJOs(requirements, true, by);

  const restoreFromJO: Ctx["restoreFromJO"] = (joNumber, bom, by = "System") => {
    commitRawMaterials((current) =>
      current.map((m) => {
        const line = bom.find((b) => b.materialId === m.id);
        if (!line) return m;
        const newQty = m.qtyInStock + line.qtyConsumed;
        const entry: AuditEntry = {
          ...stamp(by),
          oldQty: m.qtyInStock,
          newQty,
          reason: `Returned to stock — JO cancelled (${joNumber})`,
          reference: joNumber,
        };
        return { ...m, qtyInStock: newQty, history: [entry, ...m.history] };
      })
    );
  };

  const materials = deriveLegacy(rawMaterials);
  const get: Ctx["get"] = (k) => materials.find((m) => m.key === k)!;

  const contextValue: Ctx = { inventoryLoading, inventoryError, refreshInventory, synchronizeInventory, rawMaterials, finishedGoods, templates, materials, get, updateStock, updateMaterial, updateFinishedGood, addMaterial, saveBOMTemplate, findBOMTemplate, validateGeneratedJOs, deductForGeneratedJOs, restoreFromJO };
  const providerValue = realMode
    ? createRealReadOnlyProvider(contextValue, ["get", "findBOMTemplate", "validateGeneratedJOs", "refreshInventory", "synchronizeInventory"], "materials")
    : contextValue;

  return (
    <MaterialsContext.Provider value={providerValue}>
      {children}
    </MaterialsContext.Provider>
  );
}

export function useMaterials() {
  const c = useContext(MaterialsContext);
  if (!c) throw new Error("useMaterials must be used inside MaterialsProvider");
  return c;
}
