import { QUOTATION_VALIDITY_DAYS, manilaDate, quotationDaysBetween, quotationValidityDate } from "../../../shared/quotationValidity.mjs";
import { quotationAddonPerUnit, quotationDecimal, quotationDownpaymentCents, quotationLineCents, quotationVatLabel, rounded } from '../../../shared/quotationPricing.mjs';
import { WAREHOUSE_PICKUP_DESTINATION } from "../../../shared/productionDeadline.js";
import { formatWorkflowDate } from "../workflowTimestamps.mjs";
import { useState, useEffect } from "react";
import { Eye, Send, ChevronDown, ChevronUp } from "lucide-react";
import { toast } from "sonner";
import { useMaterials, type BOMLine, type RawMaterial } from "../store/materials";
import { useOrders, type Inquiry, type QuotationDoc, type QuotationLineItem } from "../store/orders";
import { useStockRequests } from "../store/stockRequests";
import { QuotationPreviewModal } from "./QuotationPreviewModal";
import { useSession } from "../store/session";
import { DELIVERY_TRANSIT_ESTIMATE_NOTICE, formatDeliveryTransitEstimate, getDeliveryTransitEstimate } from "../store/productionDeadline";

const quotationFieldValueStyle = { fontFamily: 'Inter, "Segoe UI", sans-serif', fontSize: 12, fontWeight: 400, lineHeight: "18px" };

export type ServerQuotationPreparation = { busy: boolean; registeredCompanyAddress?: string | null; initialValidityDays?: number; onSaveDraft: (doc: QuotationDoc) => void; onSendToClient: (doc: QuotationDoc) => void };

interface Props {
  serverPreparation?: ServerQuotationPreparation;
  inquiry: Inquiry;
  productBoms?: (BOMLine[] | null)[];
  /* Manufacturing unit cost (locked from Tab 2) — used as fallback for single-product */
  manufacturingUnitCost: number;
  /* Per-product unit costs from Tab 2 — overrides manufacturingUnitCost per index */
  productsManufacturingUnitCosts?: (number | null)[];
  discounts?: { label: string; percent: number }[];
  vatType: "Exclusive" | "Inclusive" | "Zero-Rated";
  /* Sends the quotation: persists doc + advances stage + notifies client */
  onSendToClient: (doc: QuotationDoc, total: number, leadTimeDays: number) => void;
}

const DELIVERY_TIMEFRAMES = ["1 week", "1–2 weeks", "2–3 weeks", "3–4 weeks", "4–6 weeks", "6+ weeks"] as const;
type ShippingMethod = NonNullable<Inquiry["deliveryMethod"]>;
const SHIPPING_METHODS: { id: ShippingMethod; description: string }[] = [
  { id: "Company Vehicle", description: "Batangas / Laguna / nearby provinces" },
  { id: "Lalamove", description: "Local · urgent same-day" },
  { id: "AP Cargo", description: "Cagayan / Isabela / northern provinces" },
  { id: "Fast Cargo", description: "Davao / Mindanao / southern provinces" },
  { id: "Client Pick-up", description: WAREHOUSE_PICKUP_DESTINATION },
];

export function QuotationBuilder({ inquiry, productBoms, manufacturingUnitCost, productsManufacturingUnitCosts, discounts = [], vatType, onSendToClient, serverPreparation }: Props) {
  const { rawMaterials } = useMaterials();
  const { requests: stockRequests } = useStockRequests();
  const { generateQuotationNumber } = useOrders();
  const session = useSession();
  const product = inquiry.products[0];
  const defaultLeadDays = inquiry.quotation?.leadTimeDays ?? 14;

  /* Initial line items: from saved doc, else build from inquiry + per-product unit cost from Tab 2 */
  const initialLineItems: QuotationLineItem[] = inquiry.quotationDoc?.lineItems ?? inquiry.products.map((p, i) => ({
    no: i + 1,
    qty: p.qty,
    unit: "pcs",
    description: serverPreparation ? (p.filterName || p.type) : p.type.toUpperCase(),
    subDescription: [p.od1 && `OD ${p.od1}mm`, p.id1 && `ID ${p.id1}mm`, p.height && `H ${p.height}mm`].filter(Boolean).join(" × "),
    unitPrice: productsManufacturingUnitCosts?.[i] ?? inquiry.productsUnitPrice?.[i] ?? manufacturingUnitCost,
  }));

  const [lineItems, setLineItems] = useState<QuotationLineItem[]>(initialLineItems);

  useEffect(() => {
    if (!serverPreparation || !productsManufacturingUnitCosts) return;

    setLineItems(current => {
      let changed = false;

      const next = current.map((line, index) => {
        const price = productsManufacturingUnitCosts[index];

        if (price == null || Object.is(line.unitPrice, price)) {
          return line;
        }

        changed = true;
        return { ...line, unitPrice: price };
      });

      return changed ? next : current;
    });
  }, [serverPreparation, productsManufacturingUnitCosts]);
  const [note, setNote] = useState(inquiry.quotationDoc?.note ?? "");
  const [noteHighlighted, setNoteHighlighted] = useState(inquiry.quotationDoc?.noteHighlighted ?? false);

  /* Packaging */
  const packagingOptions = rawMaterials.filter((m) =>
    m.category === "packaging" &&
    (!serverPreparation || (m.source === "database" && !!m.databaseId && Number.isFinite(m.referenceUnitPrice)))
  );
  const [packagingOpen, setPackagingOpen] = useState(!!inquiry.quotationDoc?.packaging);
  const [packagingId, setPackagingId] = useState<string>(inquiry.quotationDoc?.packaging?.materialId ?? packagingOptions[0]?.databaseId ?? packagingOptions[0]?.id ?? "");
  const [packagingQtyInput, setPackagingQtyInput] = useState(() => {
    const value = inquiry.quotationDoc?.packaging?.qty ?? 1;
    return value === 0 ? "" : String(value);
  });
  const packagingQty = Number(packagingQtyInput);
  const [packagingInUnit, setPackagingInUnit] = useState(inquiry.quotationDoc?.packaging?.includeInUnit ?? true);

  /* Shipping */
  const savedShippingLabel = inquiry.quotationDoc?.deliveryMethod ?? inquiry.quotationDoc?.shipping?.label ?? "";
  const savedShippingMethod = SHIPPING_METHODS.find((method) => method.id === savedShippingLabel)?.id ?? "";
  const [shippingOpen, setShippingOpen] = useState(!!inquiry.quotationDoc?.shipping);
  const [shippingMethod, setShippingMethod] = useState<ShippingMethod | "">(savedShippingMethod);
  const [shippingAmountInput, setShippingAmountInput] = useState(() => {
    const value = inquiry.quotationDoc?.shipping?.amount ?? 0;
    return value === 0 ? "" : String(value);
  });
  const shippingAmount = Number(shippingAmountInput);
  const [shippingInUnit, setShippingInUnit] = useState(inquiry.quotationDoc?.shipping?.includeInUnit ?? false);

  /* Terms */
  const [termsOfPayment, setTermsOfPayment] = useState<"15-Day Terms" | "30-Day Terms">(
    (inquiry.quotationDoc?.termsOfPayment as any) ?? inquiry.paymentTerms
  );
  const [timeOfDelivery, setTimeOfDelivery] = useState(() =>
    inquiry.quotationDoc?.timeOfDelivery ?? ""
  );
  const savedDocument = inquiry.quotationDoc;
  const savedDestination = savedDocument?.placeOfDelivery;
  const placeOfDelivery = savedDestination?.trim() ? savedDestination
    : shippingMethod === "Client Pick-up" ? WAREHOUSE_PICKUP_DESTINATION
    : serverPreparation?.registeredCompanyAddress?.trim() ?? "";
  const destinationHelp = savedDestination?.trim() ? "Uses the destination saved with this quotation."
    : shippingMethod === "Client Pick-up" ? "Uses the Enter-Fil warehouse pickup location."
    : placeOfDelivery ? "Automatically populated from the registered company address."
    : serverPreparation ? "Update the registered company address in the client profile, then reopen the inquiry."
    : "This demo inquiry has no saved delivery destination.";
  const changedFulfillment = savedDestination?.trim() && savedShippingMethod && shippingMethod &&
    (savedShippingMethod === "Client Pick-up") !== (shippingMethod === "Client Pick-up");
  const issuedOn = manilaDate();
  const [validityDaysInput, setValidityDaysInput] = useState(() => String(savedDocument?.validityDays ?? serverPreparation?.initialValidityDays ?? (savedDocument?.date ? quotationDaysBetween(savedDocument.date, savedDocument.validUntil) : undefined) ?? QUOTATION_VALIDITY_DAYS));
  const validityDays = /^\d+$/.test(validityDaysInput) ? Number(validityDaysInput) : NaN;
  const validUntil = quotationValidityDate(issuedOn, validityDays) ?? "";
  const [downpaymentPercent, setDownpaymentPercent] = useState(() => {
    const existing = inquiry.quotationDoc?.downpaymentPercent ?? inquiry.downpaymentPercent;
    return serverPreparation ? existing ?? 20 : existing ?? 30;
  });

  const [showPreview, setShowPreview] = useState(false);

  /* Selected packaging material */
  const selectedPackaging: RawMaterial | undefined = packagingOptions.find((m) => (m.databaseId ?? m.id) === packagingId);
  const packagingUnitPrice = serverPreparation
    ? (selectedPackaging?.referenceUnitPrice ?? Number.NaN)
    : (selectedPackaging?.unitPrice ?? Number.NaN);
  const selectedShippingMethod = shippingMethod || savedShippingLabel;
  const selectedShippingTransitEstimate = getDeliveryTransitEstimate(selectedShippingMethod);

  /* ─── Computed values ─── */

  const packagingCostPerOrder = packagingOpen && selectedPackaging && Number.isFinite(packagingUnitPrice) ? packagingUnitPrice * packagingQty : 0;
  const shippingCost = shippingOpen ? shippingAmount : 0;
  const totalQty = lineItems.reduce((s, li) => s + li.qty, 0);
  const materialAvailability = lineItems.map((lineItem, productIndex) => {
    const requirements = new Map<string, { material?: RawMaterial; quantity: number }>();
    for (const bomLine of productBoms?.[productIndex] ?? []) {
      const required = bomLine.qtyConsumed * lineItem.qty;
      const existing = requirements.get(bomLine.materialId);
      if (existing) {
        existing.quantity += required;
      } else {
        requirements.set(bomLine.materialId, {
          material: rawMaterials.find((material) => material.id === bomLine.materialId),
          quantity: required,
        });
      }
    }
    return {
      productName: lineItem.description || `Product ${productIndex + 1}`,
      productQty: lineItem.qty,
      requirements: [...requirements.entries()].map(([materialId, requirement]) => ({
        materialId,
        ...requirement,
      })),
    };
  });
  const availabilityRequirements = materialAvailability.flatMap((productAvailability) => productAvailability.requirements);
  const warehouseStockRequest = stockRequests.find((request) => request.inquiryId === inquiry.id);
  const latestWarehouseResponse = warehouseStockRequest?.latestResponse;
  const hasShortage = availabilityRequirements.some(
    ({ material, quantity }) => !!material && material.qtyInStock < quantity
  );

  /* When add-ons are flagged "include in unit price", spread their cost across all units in the quotation. */
  const demoInclusivePerUnit =
    (packagingOpen && packagingInUnit && totalQty > 0 ? packagingCostPerOrder / totalQty : 0) +
    (shippingOpen && shippingInUnit && totalQty > 0 ? shippingCost / totalQty : 0);

  const packPrice = quotationDecimal(packagingUnitPrice);
  const packQuantity = quotationDecimal(packagingQty);
  const packagingCents = packagingOpen && packPrice !== undefined && packQuantity !== undefined
    ? rounded(rounded(packPrice * packQuantity, 10_000n), 100n) : 0n;
  const freightCents = quotationDecimal(shippingCost, 2) ?? 0n;
  const includedCents = (packagingInUnit ? packagingCents : 0n) + (shippingInUnit ? freightCents : 0n);
  const scaledAddon = quotationAddonPerUnit(includedCents, BigInt(Number.isSafeInteger(totalQty) ? totalQty : 0));
  const inclusivePerUnit = serverPreparation ? Number(scaledAddon) / 10_000 : demoInclusivePerUnit;

  /* Final unit price the client sees = base unit price + inclusive add-ons */
  const adjustedItems = lineItems.map(li => {
    if (!serverPreparation) return { ...li, unitPrice: Number((li.unitPrice + inclusivePerUnit).toFixed(2)) };
    const base = quotationDecimal(li.unitPrice);
    if (base === undefined || !Number.isSafeInteger(li.qty)) return { ...li, lineTotal: Number.NaN };
    const price = base + scaledAddon;
    return { ...li, unitPrice: Number(price) / 10_000, lineTotal: Number(quotationLineCents(price, BigInt(li.qty))) / 100 };
  });

  const lineSubtotal = adjustedItems.reduce((s, li) => s + (li.lineTotal ?? li.unitPrice * li.qty), 0);
  const separateAddons = serverPreparation
    ? Number((packagingInUnit ? 0n : packagingCents) + (shippingInUnit ? 0n : freightCents)) / 100
    : (packagingOpen && !packagingInUnit ? packagingCostPerOrder : 0) +
    (shippingOpen && !shippingInUnit ? shippingCost : 0);
  const totalCents = quotationDecimal(Number((lineSubtotal + separateAddons).toFixed(2)), 2);
  const grandTotal = serverPreparation && totalCents !== undefined ? Number(totalCents) / 100 : lineSubtotal + separateAddons;
  const downpaymentAmount = serverPreparation && totalCents !== undefined && Number.isInteger(downpaymentPercent)
    ? Number(quotationDownpaymentCents(totalCents, BigInt(downpaymentPercent))) / 100 : grandTotal * downpaymentPercent / 100;
  const discountRates = [...new Set(discounts.filter((discount) => discount.percent > 0).map((discount) => discount.percent))];
  const quotationDiscounts = discountRates.length === 1
    ? [{ label: "Discount", percent: discountRates[0] }]
    : discounts.filter((discount) => discount.percent > 0);

  const vatLabel = serverPreparation ? quotationVatLabel({ vatType, applyVat: inquiry.productsCostConfig?.[0]?.applyVAT }) :
    vatType === "Exclusive" ? "VAT EXCLUSIVE" :
    vatType === "Inclusive" ? "VAT INCLUSIVE" :
    "ZERO-RATED";

  /* ─── Handlers ─── */

  const updateLineItem = (idx: number, patch: Partial<QuotationLineItem>) => {
    setLineItems((prev) => prev.map((li, i) => (i === idx ? { ...li, ...patch } : li)));
  };

  const buildDoc = (): QuotationDoc => ({
    quotationNo: serverPreparation ? savedDocument?.displayReference || "Quotation preview" : inquiry.quotationDoc?.quotationNo ?? generateQuotationNumber(),
    date: issuedOn,
    validityDays,
    validUntil,
    lineItems: adjustedItems.map((lineItem, productIndex) => ({
      ...lineItem,
      materialAvailability: materialAvailability[productIndex]?.requirements.filter(({ material }) => !!material).map(({ materialId, material, quantity }) => {
        const stockQuantity = material!.qtyInStock;
        const inStock = stockQuantity >= quantity;
        return {
          materialId,
          materialName: material!.name,
          unit: material!.unit,
          requiredQuantity: quantity,
          stockQuantity,
          status: inStock ? "on_stock" : "not_on_stock",
          shortageQuantity: inStock ? undefined : Math.max(0, quantity - stockQuantity),
        };
      }),
    })),
    stockCheckedAt: new Date().toISOString(),
    warehouseStockResponse: latestWarehouseResponse ? {
      requestId: warehouseStockRequest.requestId,
      responseAt: latestWarehouseResponse.responseAt,
      respondedBy: latestWarehouseResponse.respondedBy,
      type: latestWarehouseResponse.type,
      materials: latestWarehouseResponse.materials.map((material) => ({ ...material })),
    } : undefined,
    discounts: quotationDiscounts,
    total: grandTotal,
    note,
    noteHighlighted,
    packaging: packagingOpen && selectedPackaging
      ? { materialId: selectedPackaging.databaseId ?? selectedPackaging.id, materialName: selectedPackaging.name, qty: packagingQty, unitPrice: packagingUnitPrice, includeInUnit: packagingInUnit }
      : undefined,
    deliveryMethod: shippingMethod || undefined,
    shipping: shippingOpen && shippingAmount > 0
      ? {
        label: selectedShippingMethod || "Shipping",
        amount: shippingAmount,
        includeInUnit: shippingInUnit,
        transitEstimate: selectedShippingTransitEstimate ? { ...selectedShippingTransitEstimate } : undefined,
      }
      : undefined,
    termsOfPayment,
    timeOfDelivery,
    placeOfDelivery,
    preparedBy: session.name,
    sentAt: inquiry.quotationDoc?.sentAt,
    sentBy: inquiry.quotationDoc?.sentBy,
    downpaymentPercent,
    downpaymentAmount,
  });

const handlePreview = () => {
  if (serverPreparation?.busy) return;

  if (!Number.isSafeInteger(validityDays) || !validUntil) { toast.error("Enter a supported positive whole number of calendar days."); return; }

  if (!validateBeforeSend()) return;
  if (changedFulfillment && !validateDestination()) return;

  setShowPreview(true);
};

  const handleSend = () => {
    if (!Number.isSafeInteger(validityDays) || !validUntil) { toast.error("Enter a supported positive whole number of calendar days."); return; }
    if (!validateBeforeSend()) return;
    if (!validateDestination()) return;
    if (serverPreparation) { serverPreparation.onSendToClient(buildDoc()); return; }
    const doc = { ...buildDoc(), sentAt: new Date().toISOString(), sentBy: session.name };
    onSendToClient(doc, grandTotal, defaultLeadDays);
  };

  const handleSaveDraft = () => {
    if (!Number.isSafeInteger(validityDays) || !validUntil) { toast.error("Enter a supported positive whole number of calendar days."); return; }
    if (!validateDestination()) return;
    serverPreparation?.onSaveDraft(buildDoc());
  };

  const validateDestination = () => {
    if (changedFulfillment) {
      toast.error("Restore the saved delivery method. Changing between pickup and shipment requires a newly confirmed destination.");
      return false;
    }
    if (!placeOfDelivery) {
      toast.error(serverPreparation
        ? "Update the registered company address in the client profile, then reopen the inquiry before saving or sending the quotation."
        : "This demo inquiry has no saved delivery destination. Select Client Pick-up if the client will collect the order.");
      return false;
    }
    return true;
  };

  const validateBeforeSend = () => {
    if (lineItems.length === 0) { toast.error("At least one line item is required"); return false; }
    if (lineItems.some((li) => !li.description.trim() || li.qty <= 0 || li.unitPrice < 0)) {
      toast.error("Each line item needs a description, qty > 0, and a non-negative unit price");
      return false;
    }
    if (packagingOpen && (!selectedPackaging || !Number.isFinite(packagingQty) || packagingQty <= 0 || !Number.isFinite(packagingUnitPrice) || packagingUnitPrice < 0)) {
      toast.error("Select a packaging material with a valid price and quantity");
      return false;
    }
    if (shippingOpen && (!Number.isFinite(shippingAmount) || shippingAmount < 0)) {
      toast.error("Enter a valid non-negative shipping amount");
      return false;
    }
    if (!shippingOpen || !Number.isFinite(shippingAmount) || shippingAmount <= 0) {
      toast.error("Enter the required shipping amount greater than zero");
      return false;
    }
    if (!shippingMethod) {
      toast.error("Select a delivery method");
      return false;
    }
    if (hasShortage && !timeOfDelivery) { toast.error("Select a Time of Delivery for the current material shortage"); return false; }
    return true;
  };

  return (
    <div className="flex flex-col gap-4">
      {/* ── Quotation builder ── */}
      <div className="rounded-xl border border-slate-200 overflow-hidden" style={{ backgroundColor: "white" }}>
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between" style={{ backgroundColor: "#F8FAFC" }}>
          <h4 className="font-syne" style={{ fontSize: 14, fontWeight: 700, color: "#0F172A" }}>Client-Facing Quotation</h4>
          <span className="font-dm" style={{ fontSize: 11, color: "#64748B" }}>This is what the client will see in the formal quotation document.</span>
        </div>

        {/* Line items table */}
        <div className="px-5 py-4">
          <table className="w-full">
            <thead>
              <tr style={{ backgroundColor: "#1A2B4A" }}>
                {[
                  { l: "NO.",         w: 50,   align: "center" },
                  { l: "QTY",         w: 70,   align: "center" },
                  { l: "UNIT",        w: 70,   align: "center" },
                  { l: "DESCRIPTION", w: "auto", align: "left"   },
                  { l: "UNIT PRICE",  w: 120,  align: "right"  },
                  { l: "TOTAL",       w: 130,  align: "right"  },
                ].map((c) => (
                  <th key={c.l} className="font-dm py-2 px-2 text-white" style={{ fontSize: 10, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", textAlign: c.align as any, width: c.w }}>{c.l}</th>
                ))}
              </tr>
            </thead>
            <tbody>
{adjustedItems.map((li, idx) => {
  const finalUnit = li.unitPrice;
  const finalTotal = li.lineTotal ?? finalUnit * li.qty;
                return (
                  <tr key={idx} style={{ borderBottom: "1px solid #E2E8F0" }}>
                    <td className="px-2 py-2 font-mono-jb" style={{ fontSize: 12, fontWeight: 700, color: "#1A2B4A", textAlign: "center" }}>{li.no}</td>
                    <td className="px-2 py-2"><input type="number" min={1} readOnly={!!serverPreparation} value={li.qty} onChange={(e) => updateLineItem(idx, { qty: Number(e.target.value) })} className="font-mono-jb w-full px-2 py-1 rounded border border-slate-200 bg-white outline-none focus:border-slate-400 text-center" style={{ fontSize: 12 }} /></td>
                    <td className="px-2 py-2"><input readOnly={!!serverPreparation} value={li.unit} onChange={(e) => updateLineItem(idx, { unit: e.target.value })} className="font-dm w-full px-2 py-1 rounded border border-slate-200 bg-white outline-none focus:border-slate-400 text-center" style={{ fontSize: 12 }} /></td>
                    <td className="px-2 py-2">
                      <input value={li.description} readOnly aria-label="Product description from order" title="Product description is taken from the order" className="font-dm w-full px-2 py-1 rounded border border-slate-200 bg-slate-50 text-slate-700 cursor-not-allowed" style={{ fontSize: 13, fontWeight: 700, textTransform: "uppercase" }} />
                      <input readOnly={!!serverPreparation} value={li.subDescription ?? ""} onChange={(e) => updateLineItem(idx, { subDescription: e.target.value })} placeholder="Sub-line · e.g. SIZE : 135mm × 99 INCHES" className="font-dm w-full px-2 py-1 mt-1 rounded border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 11, color: "#475569", marginLeft: 8, width: "calc(100% - 8px)" }} />
                    </td>
                    <td className="px-2 py-2">
                      <div className="flex flex-col items-end">
                        <input type="number" step="0.01" value={Number.isFinite(li.unitPrice) ? li.unitPrice : ""} readOnly aria-label="Unit price from Cost & Material Estimation" title="Unit price is taken from Cost & Material Estimation" className="font-mono-jb w-full px-2 py-1 rounded border border-slate-200 bg-slate-50 text-slate-500 text-right cursor-not-allowed" style={{ fontSize: 12 }} />
                        {inclusivePerUnit > 0 && (
                          <span className="font-mono-jb mt-0.5" style={{ fontSize: 10, color: "#16A34A" }}>+ ₱{inclusivePerUnit.toFixed(2)} add-ons</span>
                        )}
                        <span className="font-mono-jb mt-0.5" style={{ fontSize: 11, color: "#475569" }}>= ₱{(Number.isFinite(finalUnit) ? finalUnit.toFixed(serverPreparation ? 4 : 2) : "—")}</span>
                      </div>
                    </td>
                    <td className="px-2 py-2 font-mono-jb" style={{ fontSize: 13, fontWeight: 700, color: "#0F172A", textAlign: "right" }}>
                      ₱{(Number.isFinite(finalTotal) ? finalTotal.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—")}
                      {inclusivePerUnit > 0 && (
                        <div className="font-mono-jb" style={{ fontSize: 10, color: "#94A3B8" }}>(base ₱{((finalUnit - inclusivePerUnit) * li.qty).toFixed(2)})</div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* NOTE field */}
        <div className="px-5 pb-4">
          <div className="flex items-center justify-between mb-1.5">
            <label className="font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#475569", letterSpacing: 0.4, textTransform: "uppercase" }}>Note <span style={{ color: "#94A3B8", fontWeight: 600 }}>(optional)</span></label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={noteHighlighted} onChange={(e) => setNoteHighlighted(e.target.checked)} style={{ accentColor: "#FACC15" }} />
              <span className="font-dm" style={{ fontSize: 11, color: "#92400E", fontWeight: 600 }}>Highlight (yellow)</span>
            </label>
          </div>
          <input
            aria-label="Quotation note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. REPEAT ORDER · NEW ORDER · RUSH ORDER · PARTIAL DELIVERY"
            className="font-dm w-full px-3 py-2 rounded-md outline-none focus:border-slate-400"
            style={{
              fontSize: 13,
              fontWeight: noteHighlighted ? 700 : 500,
              color: "#0F172A",
              backgroundColor: noteHighlighted ? "#FEF08A" : "white",
              border: noteHighlighted ? "1px solid #FACC15" : "1px solid #E2E8F0",
            }}
          />
        </div>

        {/* Add-ons (Packaging + Shipping) */}
        <div className="px-5 pb-4 flex flex-col gap-3">
          {/* Packaging */}
          <AddonRow
            open={packagingOpen}
            onToggle={() => setPackagingOpen(v => !v)}
            label="📦 Add packaging cost"
            color="#1A2B4A"
          >
            <div className="grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_110px_auto] gap-3 items-end">
              <Field label="Box Type">
                <select value={packagingId} onChange={(e) => setPackagingId(e.target.value)} title={selectedPackaging?.name} className="font-dm block w-full min-w-0 max-w-full pl-3 pr-10 py-1.5 rounded border border-slate-200 bg-white outline-none focus:border-slate-400 truncate" style={{ fontSize: 12 }}>
                  {packagingOptions.map((m) => <option key={m.databaseId ?? m.id} value={m.databaseId ?? m.id}>{m.name} (₱{serverPreparation ? m.referenceUnitPrice : m.unitPrice}/{m.unit})</option>)}
                </select>
              </Field>
              <Field label="Qty (boxes)">
                <input type="number" min={1} placeholder="0" value={packagingQtyInput} onChange={(e) => setPackagingQtyInput(e.target.value.replace(/^0+(?=\d)/, ""))} className="font-mono-jb w-full px-2 py-1.5 rounded border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 12 }} />
              </Field>
              <div className="flex flex-col items-end">
                <span className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>Cost</span>
                <span className="font-syne" style={{ fontSize: 16, fontWeight: 800, color: "#1A2B4A" }}>₱{packagingCostPerOrder.toLocaleString("en-PH")}</span>
              </div>
            </div>
            <IncludeToggle on={packagingInUnit} onChange={setPackagingInUnit} />
          </AddonRow>

          {/* Shipping */}
          <AddonRow
            open={shippingOpen}
            onToggle={() => setShippingOpen((v) => !v)}
            label="🚚 Add shipping / freight cost"
            color="#7C3AED"
          >
            <div className="grid grid-cols-[minmax(0,1fr)_110px] gap-3 items-end">
              <Field label="Delivery Method (required)">
                <select
                  value={shippingMethod}
                  onChange={(e) => setShippingMethod(e.target.value as ShippingMethod)}
                  className="font-dm block w-full min-w-0 max-w-full pl-3 pr-10 py-1.5 truncate rounded border border-slate-200 bg-white outline-none focus:border-slate-400"
                  style={{ fontSize: 12 }}
                >
                  <option value="" disabled>
                    {savedShippingLabel && !savedShippingMethod
                      ? `Previously saved: ${savedShippingLabel}`
                      : "Select a delivery method"}
                  </option>
                  {SHIPPING_METHODS.map((method) => (
                    <option key={method.id} value={method.id}>{method.id} — {method.description}</option>
                  ))}
                </select>
                </Field>
              <Field label="Amount (₱) (required)">
                <input type="number" min="0" step="0.01" placeholder="0" value={shippingAmountInput} onChange={(e) => setShippingAmountInput(e.target.value.replace(/^0+(?=\d)/, ""))} className="font-mono-jb w-full px-2 py-1.5 rounded border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 12 }} />
              </Field>
            </div>
            <IncludeToggle on={shippingInUnit} onChange={setShippingInUnit} />
          </AddonRow>
        </div>

        {/* Totals + Terms */}
        <div className="grid grid-cols-2 gap-6 px-5 pb-5">
          {/* Terms */}
          <div className="rounded-lg p-4" style={{ backgroundColor: "#F8FAFC", border: "1px solid #E2E8F0" }}>
            <div className="font-dm mb-3" style={{ fontSize: 11, fontWeight: 800, color: "#0F172A", letterSpacing: 0.5, textTransform: "uppercase", borderBottom: "1.5px solid #0F172A", paddingBottom: 4 }}>Terms and Conditions</div>
            <div className="flex flex-col gap-2.5">
              <Field label="Terms of Payment">
                <select aria-label="Terms of Payment" value={termsOfPayment} onChange={(e) => setTermsOfPayment(e.target.value as any)} className="font-dm w-full px-2 py-1.5 rounded border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                  <option value="15-Day Terms">15 Days</option>
                  <option value="30-Day Terms">30 Days</option>
                </select>
              </Field>
              <Field label="Time of Delivery">
                <select aria-label="Time of Delivery" value={timeOfDelivery} onChange={(e) => setTimeOfDelivery(e.target.value)} className="font-dm w-full px-2 py-1.5 rounded border border-slate-200 bg-white outline-none focus:border-slate-400" style={{ fontSize: 12 }}>
                  <option value="">Select a delivery timeframe</option>
                  {timeOfDelivery && !DELIVERY_TIMEFRAMES.includes(timeOfDelivery as any) && <option value={timeOfDelivery}>{timeOfDelivery}</option>}
                  {DELIVERY_TIMEFRAMES.map((timeframe) => <option key={timeframe} value={timeframe}>{timeframe}</option>)}
                </select>
              </Field>
              <Field label="Place of Delivery">
                <output style={quotationFieldValueStyle} aria-label="Place of Delivery" aria-description={destinationHelp} className="block w-full whitespace-pre-wrap [overflow-wrap:anywhere] rounded border border-slate-200 bg-slate-50 px-2 py-1.5">{placeOfDelivery || "Unavailable"}</output>
                <span className="font-dm text-[11px] text-slate-500">{destinationHelp}</span>
              </Field>
              <Field label="Validity Duration">
                <div className="flex items-center gap-2"><input style={quotationFieldValueStyle} aria-label="Validity duration" type="number" min="1" step="1" inputMode="numeric" value={validityDaysInput} onChange={(event) => setValidityDaysInput(event.target.value)} className="font-dm w-14 rounded border border-slate-200 bg-white px-2 py-1.5 outline-none focus:border-slate-400" /><span className="font-dm text-xs text-slate-600">calendar days</span></div>
                {validUntil === "" && <span role="alert" className="font-dm text-[11px] text-red-700">Enter a supported positive whole number of days.</span>}
              </Field>
              <Field label="Estimated Valid Until">
                <output style={quotationFieldValueStyle} aria-label="Valid Until" className="block w-full rounded border border-slate-200 bg-slate-50 px-2 py-1.5">{formatWorkflowDate(validUntil)}</output>
              </Field>

            </div>
          </div>
          {/* Totals */}
          <div className="rounded-lg overflow-hidden" style={{ border: "1.5px solid #1A2B4A" }}>
            <div className="px-5 py-4 flex flex-col items-end gap-1.5" style={{ backgroundColor: "#1A2B4A", color: "white" }}>
              <span className="font-dm" style={{ fontSize: 11, fontWeight: 800, letterSpacing: 0.5, textTransform: "uppercase", opacity: 0.7 }}>{serverPreparation ? 'Estimated total' : 'Total'}</span>
              <span className="font-syne" style={{ fontSize: 26, lineHeight: 1.15, fontWeight: 800 }}>₱ {(Number.isFinite(grandTotal) ? grandTotal.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—")}</span>
              {quotationDiscounts.map((discount) => (
                <span key={`${discount.label}-${discount.percent}`} className="font-dm mt-1 pt-2" style={{ fontSize: 11, fontWeight: 600, color: "#BBF7D0", borderTop: "1px solid rgba(187,247,208,0.25)" }}>
                  {discount.label === "Discount" ? "Discount applied" : `${discount.label} discount`}: {discount.percent}%
                </span>
              ))}
            </div>
            <div className="px-4 py-2 flex items-center justify-end" style={{ backgroundColor: "#FEF2F2" }}>
              <span className="font-syne" style={{ fontSize: 12, fontWeight: 800, color: "#C8102E", letterSpacing: 0.6 }}>{vatLabel}</span>
            </div>
            <div className="px-4 py-3 flex flex-col gap-1 text-right" style={{ backgroundColor: "white", borderTop: "1px solid #E2E8F0" }}>
              <div className="font-dm flex items-center justify-between" style={{ fontSize: 11, color: "#64748B" }}>
                <span>Line items subtotal</span>
                <span className="font-mono-jb">₱{Number.isFinite(lineSubtotal) ? lineSubtotal.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—"}</span>
              </div>
              {separateAddons > 0 && (
                <div className="font-dm flex items-center justify-between" style={{ fontSize: 11, color: "#64748B" }}>
                  <span>Add-ons (separate)</span>
                  <span className="font-mono-jb">₱{separateAddons.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-5 rounded-lg p-3 flex flex-col gap-2" style={{ backgroundColor: "#EFF6FF", border: "1.5px solid #BFDBFE" }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="font-dm" style={{ fontSize: 11, fontWeight: 800, color: "#1E40AF", letterSpacing: 0.5, textTransform: "uppercase" }}>Downpayment Required</div>
            <div className="font-dm mt-0.5" style={{ fontSize: 11, color: "#3B82F6" }}>Choose the required percentage before production.</div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={() => setDownpaymentPercent(20)}
              className="font-dm px-2.5 py-1 rounded-md"
              style={{ fontSize: 12, fontWeight: 700, backgroundColor: downpaymentPercent === 20 ? "#1D4ED8" : "white", color: downpaymentPercent === 20 ? "white" : "#1D4ED8", border: "1.5px solid #93C5FD" }}
            >
              20%
            </button>
            <button
              onClick={() => setDownpaymentPercent(50)}
              className="font-dm px-2.5 py-1 rounded-md"
              style={{ fontSize: 12, fontWeight: 700, backgroundColor: downpaymentPercent === 50 ? "#1D4ED8" : "white", color: downpaymentPercent === 50 ? "white" : "#1D4ED8", border: "1.5px solid #93C5FD" }}
            >
              50%
            </button>
          </div>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-blue-200 pt-2">
          <span className="font-dm" style={{ fontSize: 12, color: "#1E3A8A", fontWeight: 600 }}>Amount due before production ({downpaymentPercent}%)</span>
          <span className="font-mono-jb" style={{ fontSize: 16, color: "#1D4ED8", fontWeight: 800 }}>
            ₱{(Number.isFinite((grandTotal * (downpaymentPercent / 100))) ? (grandTotal * (downpaymentPercent / 100)).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—")}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <span className="font-dm" style={{ fontSize: 11, color: "#3B82F6" }}>Balance upon delivery</span>
          <span className="font-mono-jb" style={{ fontSize: 12, color: "#1E3A8A", fontWeight: 700 }}>
            ₱{(Number.isFinite((grandTotal * (1 - downpaymentPercent / 100))) ? (grandTotal * (1 - downpaymentPercent / 100)).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : "—")}
          </span>
        </div>
        <div className="font-dm" style={{ fontSize: 10, color: "#3B82F6", lineHeight: 1.4 }}>
          This downpayment requirement will be visible to the client on their quotation document and in the Client Portal.
        </div>
      </div>

      {/* ── SECTION C — Terms & Conditions Notice ── */}
      <div className="mx-5 rounded-xl p-3" style={{ backgroundColor: "#FFFBEB", border: "1.5px solid #FDE68A" }}>
        <div className="font-dm mb-1.5 flex items-center gap-2" style={{ fontSize: 11, fontWeight: 800, color: "#92400E", letterSpacing: 0.5, textTransform: "uppercase" }}>
          📋 Terms &amp; Conditions — Included with Quotation
        </div>
        <div className="flex flex-col gap-1 font-dm" style={{ fontSize: 12, color: "#78350F", lineHeight: 1.5 }}>
          <div>
            <span style={{ fontWeight: 700 }}>Payment:</span>{" "}Payment terms are indicated in the quotation. Required downpayments must be verified before the order proceeds.
          </div>
          <div>
            <span style={{ fontWeight: 700 }}>No Refunds:</span>{" "}All sales are final. No refunds will be issued once the order has been confirmed and processed.
          </div>
          <div>
            <span style={{ fontWeight: 700 }}>No Replacements:</span>{" "}Products are not eligible for replacement after delivery.
          </div>
          <div>
            <span style={{ fontWeight: 700 }}>Delivery:</span>{" "}Delivery arrangements and schedules are based on the confirmed order. Actual delivery may vary depending on production completion and logistics.
          </div>
          <div style={{ color: "#92400E", fontSize: 11, lineHeight: 1.7 }}>
            <div>Tel: +63 (2) 8861-5737 / +63 (2) 8653-3750 · Mobile: +63 (956) 657-3837 · Email: enterfil.filtration@yahoo.com / zuluetaellen@gmail.com</div>
            <div>Office Hours: Monday – Friday, 8:00 AM – 6:00 PM · Sitio Hulo, Brgy. Balasing – San Jose Rd, Santa Maria, 3022 Bulacan</div>
          </div>
        </div>
      </div>

      {/* ── SECTION D — Actions ── */}
      <div className="mx-5 flex items-center justify-end gap-3">
        <button type="button" onClick={handlePreview} className="flex items-center gap-2 px-5 py-2.5 rounded-md font-dm hover:bg-slate-50" style={{ fontSize: 13, fontWeight: 700, color: "#1A2B4A", border: "2px solid #1A2B4A", letterSpacing: 0.4 }}>
          <Eye size={14} /> Preview Quotation
        </button>
        {serverPreparation && <button type="button" disabled={serverPreparation.busy} onClick={handleSaveDraft} className="font-dm rounded-md border-2 border-[#1A2B4A] px-5 py-2.5 text-sm font-bold text-[#1A2B4A]">Save draft</button>}
        <button type="button" disabled={serverPreparation?.busy} onClick={handleSend} className="flex items-center gap-2 px-5 py-2.5 rounded-md text-white font-dm hover:opacity-90" style={{ backgroundColor: "#C8102E", fontSize: 13, fontWeight: 700, letterSpacing: 0.4 }}>
          <Send size={14} /> Send to Client →
        </button>
      </div>

      {/* Preview modal */}
      {showPreview && (
        <QuotationPreviewModal
          inquiry={inquiry}
          estimated={!!serverPreparation}
          doc={buildDoc()}
          vatLabel={vatLabel}
          total={grandTotal}
          preparedBy={session.name}
          onClose={() => setShowPreview(false)}
        />
      )}
    </div>
  );
}

/* ─────────── helpers ─────────── */

function Field({ label, full, children }: { label: string; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={`flex flex-col gap-1 ${full ? "col-span-2" : ""}`}>
      <label className="font-dm" style={{ fontSize: 10, fontWeight: 700, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>{label}</label>
      {children}
    </div>
  );
}

function AddonRow({ open, onToggle, label, color, children }: { open: boolean; onToggle: () => void; label: string; color: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg overflow-hidden" style={{ border: open ? `1.5px solid ${color}` : "1px solid #E2E8F0" }}>
      <button onClick={onToggle} className="w-full px-4 py-2 flex items-center justify-between hover:bg-slate-50" style={{ backgroundColor: open ? `${color}10` : "white" }}>
        <span className="font-dm" style={{ fontSize: 12, fontWeight: 700, color: open ? color : "#475569" }}>{label}</span>
        {open ? <ChevronUp size={14} style={{ color }} /> : <ChevronDown size={14} style={{ color: "#94A3B8" }} />}
      </button>
      {open && <div className="p-4 flex flex-col gap-2">{children}</div>}
    </div>
  );
}

function IncludeToggle({ on, onChange }: { on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => onChange(true)}
        className="font-dm px-2.5 py-1 rounded-md"
        style={{ fontSize: 11, fontWeight: 700, backgroundColor: on ? "#DCFCE7" : "white", color: on ? "#15803D" : "#475569", border: on ? "1.5px solid #86EFAC" : "1px solid #E2E8F0" }}
      >
        Include in unit price
      </button>
      <button
        onClick={() => onChange(false)}
        className="font-dm px-2.5 py-1 rounded-md"
        style={{ fontSize: 11, fontWeight: 700, backgroundColor: !on ? "#FEF3C7" : "white", color: !on ? "#92400E" : "#475569", border: !on ? "1.5px solid #FDE68A" : "1px solid #E2E8F0" }}
      >
        Show as separate line
      </button>
    </div>
  );
}
