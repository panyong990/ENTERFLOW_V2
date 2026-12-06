import { useEffect, useMemo, useRef, useState } from "react";
import { ItemCard } from './SalesDocumentSections';
import { manilaDate, quotationValidityDate, quotationDaysBetween } from '../../../../shared/quotationValidity.mjs';
import { stockAvailabilityQuantityLabel } from "../../store/inventoryModel.js";

import { getSalesOrder, mapSalesOrder, saveSalesQuotationDraft, sendSalesQuotation } from "../../api/salesOrders.js";
import { ApiError } from "../../api/client";
import { useSalesStockAvailability, type SalesOrderDetail, type SalesStockAssessment } from "../useSalesOrders";
import { CostEstimationPanel } from "../CostEstimationPanel";
import { QuotationBuilder } from "../QuotationBuilder";
import { useMaterials, type BOMLine, type CostConfig } from "../../store/materials";
import type { QuotationDoc } from "../../store/orders";
import { ModalShell } from "./QuotationModalShell";
import { InquiryDetailsTab } from "./OriginalSalesForms";
import { inquiryDraft } from "./drafts";
import { listSalesQuotations } from "../../api/salesOrderDocuments.js";
import type { SalesQuotation } from "../useSalesOrderDocuments";
import { restoreQuotationInputs } from "./quotationDraft.js";
import { uncertainWrite } from './cancellationModel.mjs';
import { quotationWriteBlocked, quarantineQuotationWrite } from './quotationWriteSafety.mjs';
import { getReferenceData } from "../../api/referenceData";

type QuotationResult = { totalAmount: string; rawMaterialCost: string; laborCost: string; markupAmount: string; downpaymentPercent: number; downpaymentAmount: string; status: "draft" | "sent"; reference: string; revisionNumber: number };
type Props = { orderId: string; detail: SalesOrderDetail; onClose: () => void; onSaved: (status: "draft" | "sent", result: QuotationResult) => void };
function availabilityTone(status: SalesStockAssessment["status"]) { return status === "available" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : status === "insufficient" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-slate-200 bg-slate-50 text-slate-700"; }
function availabilityLabel(status: SalesStockAssessment["status"]) { return status === "available" ? "Available" : status === "insufficient" ? "Insufficient stock" : "Unavailable"; }
function SectionTitle({ title, detail }: { title: string; detail?: string }) { return <div className="flex items-baseline justify-between gap-3"><h3 className="font-dm text-xs font-bold uppercase tracking-wide text-[#1A2B4A]">{title}</h3><span className="font-dm text-xs text-slate-400">{detail}</span></div>; }
function quotationFailureMessage(cause: unknown, detail: SalesOrderDetail): string {
  if (cause instanceof ApiError && cause.code === "MATERIAL_COSTING_INCOMPLETE") {
    const products = detail.items
      .filter(item => cause.errors?.[item.id])
      .map(item => item.filterName || "an inquiry product");
    const affected = products.length ? ` for ${Array.from(new Set(products)).join(", ")}` : "";
    return `Approved BOM/material data are incomplete${affected}. Verify approved material requirements, quantities, waste, and active prices before saving.`;
  }
  const message = cause instanceof Error ? cause.message : "Quotation could not be saved.";
  return cause instanceof ApiError && cause.requestId ? `${message} Request ID: ${cause.requestId}` : message;
}

export function RealQuotationPreparation({ orderId, detail, onClose, onSaved }: Props) {
  const [history, setHistory] = useState<SalesQuotation[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoadError("");
    listSalesQuotations(orderId, controller.signal).then(rows => {
      if (!controller.signal.aborted) setHistory(rows as SalesQuotation[]);
    }).catch(cause => {
      if (!controller.signal.aborted) setLoadError(cause instanceof Error ? cause.message : "Unable to load saved quotations.");
    });
    return () => controller.abort();
  }, [orderId, attempt]);
  if (!history) return <ModalShell title={`Review & Send Quotation · ${detail.reference}`} onClose={onClose} size="lg">
    {loadError ? <><p role="alert">{loadError}</p><button type="button" onClick={() => setAttempt(value => value + 1)}>Retry quotation history</button></> : <p role="status">Loading saved quotation inputs…</p>}
  </ModalShell>;
  return <QuotationPreparationForm key={orderId} orderId={orderId} detail={detail} onClose={onClose} onSaved={onSaved} history={history} />;
}

function QuotationPreparationForm({ orderId, detail: incomingDetail, onClose, onSaved, history }: Props & { history: SalesQuotation[] }) {
  const [detail] = useState(() => incomingDetail);
  const [freshnessConflict, setFreshnessConflict] = useState(false);

  const differsFromOriginal = (current: SalesOrderDetail) =>
    current.revision !== detail.revision ||
    current.stageCode !== detail.stageCode ||
    current.archivedAt !== detail.archivedAt ||
    current.archived !== detail.archived ||
    current.status !== detail.status ||
    current.latestQuotationReference !== detail.latestQuotationReference ||
    current.latestQuotationRevision !== detail.latestQuotationRevision ||
    current.latestQuotationStatus !== detail.latestQuotationStatus ||
    JSON.stringify(current.items) !== JSON.stringify(detail.items);

  const orderChanged =
    freshnessConflict || differsFromOriginal(incomingDetail);
  const restored = useMemo(() => restoreQuotationInputs(history, detail.items), [history, detail.items]);
  const { rawMaterials } = useMaterials();
    const restoredBoms = useMemo<Record<number, BOMLine[]>>(() => {
    const result: Record<number, BOMLine[]> = {};

    detail.items.forEach((item, index) => {
      const estimate = restored.latest?.costing?.find(
        row => String(row.orderItemId) === String(item.id)
      );

      const saved = (estimate as typeof estimate & {
        materials?: Array<{
          rawMaterialId: string;
          qtyPerFilter: string | number;
          uomId?: string;
        }>;
      })?.materials;

      if (!saved?.length) return;

      const lines: BOMLine[] = [];
      let valid = true;
      const seen = new Set<string>();

      for (const entry of saved) {
        const material = rawMaterials.find(
          candidate =>
            candidate.source === "database" &&
            String(candidate.databaseId) === String(entry.rawMaterialId)
        );

        const qty = Number(entry.qtyPerFilter);

        if (
          !material ||
          !material.category ||
          !Number.isFinite(qty) ||
          qty <= 0 ||
          seen.has(String(entry.rawMaterialId)) ||
          (entry.uomId && String(material.uomId) !== String(entry.uomId))
        ) {
          valid = false;
          break;
        }

        seen.add(String(entry.rawMaterialId));

        lines.push({
          materialId: material.id,
          partCategory: material.category,
          qtyConsumed: qty
        });
      }

      // Never silently restore a partial BOM.
      if (valid && lines.length === saved.length) {
        result[index] = lines;
      }
    });

    return result;
  }, [restored.latest, detail.items, rawMaterials]);

  const [appliedBoms, setAppliedBoms] =
    useState<Record<number, BOMLine[]>>(() => restoredBoms);
  const explicitlyAppliedProducts = useRef<Set<number>>(new Set());

  useEffect(() => {
    setAppliedBoms(current => {
      let changed = false;
      const next = { ...current };

      for (const [key, bom] of Object.entries(restoredBoms)) {
        const index = Number(key);

        if (
          !explicitlyAppliedProducts.current.has(index) &&
          !next[index]?.length
        ) {
          next[index] = bom.map(line => ({ ...line }));
          changed = true;
        }
      }

      return changed ? next : current;
    });
  }, [restoredBoms]);
  const [deliveryMethods, setDeliveryMethods] = useState<{ id: string; name: string }[]>([]);
  const [pcsUomId, setPcsUomId] = useState<string | null>(null);
const [uomLoading, setUomLoading] = useState(true);

useEffect(() => {
  const controller = new AbortController();

  getReferenceData(controller.signal)
    .then(data => {
      setDeliveryMethods(data.deliveryMethods);
const pcs = data.units.find(
  unit =>
    unit.abbreviation?.trim().toLowerCase() === "pc" ||
    unit.name.trim().toLowerCase() === "pc"
);

      setPcsUomId(pcs?.id ?? null);
      if (!pcs) {
  setError("The required 'pcs' unit was not found in reference data.");
}
    })
    .catch(() => {
      if (!controller.signal.aborted) {
        setError("Unable to load unit-of-measure reference data.");
      }
    })
    .finally(() => {
      if (!controller.signal.aborted) setUomLoading(false);
    });

  return () => controller.abort();
}, []);
  const [activeTab, setActiveTab] = useState<"inquiry" | "cost" | "quote">(() => restored.latest?.status === "draft" ? "quote" : "inquiry");

  const [costs, setCosts] = useState<Record<number, CostConfig>>(restored.costs);
  const [estimatedUnitPrices, setEstimatedUnitPrices] = useState<Record<number, number>>({});
  const previewUnitPrices = useMemo(
    () => detail.items.map((_, index) => estimatedUnitPrices[index] ?? null),
    [detail.items, estimatedUnitPrices]
  );
  const [dirtyProducts, setDirtyProducts] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(() => quotationWriteBlocked(orderId));
  const [checkingOutcome, setCheckingOutcome] = useState(false);
  const lock = useRef(false);
  const stock = useSalesStockAvailability(true, orderId);
  const inquiry = useMemo(() => ({ ...inquiryDraft(detail), quotationDoc: restored.document as QuotationDoc | undefined, productsCostConfig: detail.items.map((_, index) => costs[index] ?? null) }), [detail, costs, restored]);
  const prepare = async (status: "draft" | "sent", doc: QuotationDoc) => {
    if (lock.current || uncertain || quotationWriteBlocked(orderId)) return;
    if (orderChanged) {
      setError("The order changed while this quotation was open. Your edits are retained. Review the latest order before saving or sending.");
      return;
    }
    if (uomLoading) {
  setError("Unit-of-measure data is still loading. Please try again.");
  return;
}

if (!pcsUomId) {
  setError("The required 'pcs' unit is unavailable. Please refresh and try again.");
  return;
}
    setError("");
    if (dirtyProducts.size) { setError("Apply your changed cost inputs for every edited product before saving or sending."); return; }
    if (detail.items.some((_, index) => !costs[index])) { setError("Apply cost inputs for every product in Cost & Material Estimation."); return; }
    if (detail.items.some((_, index) => !appliedBoms[index]?.length)) {
      setError("Apply a BOM for every product in Cost & Material Estimation before saving or sending.");
      return;
    }
    const deliveryMethod = deliveryMethods.find(method => method.name === doc.deliveryMethod);
    if (doc.deliveryMethod && !deliveryMethod) { setError("Selected delivery method is unavailable in database reference data. Refresh and try again."); return; }
    if (status === "sent" && !deliveryMethod) { setError("Select a valid delivery method before sending the quotation."); return; }
    if (!doc.placeOfDelivery.trim()) { setError("Place of delivery is required."); return; }
    if (!doc.timeOfDelivery.trim()) { setError("Time of delivery is required."); return; }
    if (![20, 50].includes(doc.downpaymentPercent ?? 0)) { setError("Select the required 20% or 50% downpayment."); return; }
    const issuedOn = manilaDate();
    const validityDays = doc.validityDays;
    const validUntil = quotationValidityDate(issuedOn, validityDays);
    if (!validUntil) { setError("Could not calculate the quotation validity date."); return; }
    const configs = detail.items.map((_, index) => costs[index]);
    if (configs.some(config => !Number.isFinite(config.laborCost) || config.laborCost < 0 || !Number.isFinite(config.markupPct) || config.markupPct < 0)) { setError("Enter non-negative labor cost and markup."); return; }
    const config = configs[0];
    if (configs.some(row => row.vatType !== config.vatType || row.vatRate !== config.vatRate || row.includeLabor !== config.includeLabor || row.applyMarkup !== config.applyMarkup || row.applyVAT !== config.applyVAT || (row.discountPct ?? 0) !== (config.discountPct ?? 0))) { setError("Use the same VAT, discount and costing switches for every product. Labor and markup may differ per product."); return; }
    
    const costingMaterials: Array<
  Array<{
    rawMaterialId: string;
    qtyPerFilter: number;
    uomId: string;
  }>
> = [];

for (let index = 0; index < detail.items.length; index++) {
  const seen = new Set<string>();
  const materials: typeof costingMaterials[number] = [];

  for (const line of appliedBoms[index] ?? []) {
    const qty = Number(line.qtyConsumed);

    if (!Number.isFinite(qty) || qty < 0) {
      setError(`Product ${index + 1}: Invalid material quantity.`);
      return;
    }

    // Ignore zero-quantity placeholder lines.
    if (qty === 0) continue;

    const material = rawMaterials.find(
      item => item.id === line.materialId
    );

    if (
      !material ||
      material.source !== "database" ||
      !material.databaseId ||
      !material.uomId
    ) {
      setError(
        `Product ${index + 1}: A selected material is missing its database ID or unit of measure.`
      );
      return;
    }

    if (!/^\d+$/.test(material.databaseId) ||
        !/^\d+$/.test(material.uomId)) {
      setError(
        `Product ${index + 1}: A selected material has an invalid database reference.`
      );
      return;
    }

    if (seen.has(material.databaseId)) {
      setError(
        `Product ${index + 1}: Duplicate materials were found in the BOM.`
      );
      return;
    }

    seen.add(material.databaseId);

    materials.push({
      rawMaterialId: material.databaseId,
      qtyPerFilter: qty,
      uomId: material.uomId
    });
  }

  if (materials.length === 0) {
    setError(`Product ${index + 1}: Add at least one valid material to the BOM.`);
    return;
  }

  if (materials.length > 100) {
    setError(`Product ${index + 1}: Maximum of 100 materials per product.`);
    return;
  }

  costingMaterials.push(materials);
}

    lock.current = true; setSaving(true);

    // A failed read must never be treated as an uncertain write.
    try {
      const current = mapSalesOrder(
        await getSalesOrder(orderId) as SalesOrderDetail
      ) as SalesOrderDetail;

      if (differsFromOriginal(current)) {
        setFreshnessConflict(true);
        setError("The order or quotation changed. Your edits are retained. Review the latest order before saving or sending.");
        lock.current = false;
        setSaving(false);
        return;
      }
    } catch {
      setError("Current order details could not be verified. Your edits are retained. Try saving or sending again when the connection is available.");
      lock.current = false;
      setSaving(false);
      return;
    }

    try {
      const persist = status === "draft" ? saveSalesQuotationDraft : sendSalesQuotation;
      const result = await persist(orderId, {
        baseQuotationId: restored.latest?.id ?? null, issuedOn, validUntil, validityDays,
        paymentTermCode: doc.termsOfPayment === "15-Day Terms" ? "NET15" : "NET30", timeOfDelivery: doc.timeOfDelivery, placeOfDelivery: doc.placeOfDelivery,
        deliveryMethodId: deliveryMethod?.id,
        note: doc.note || undefined, noteHighlighted: doc.noteHighlighted, downpaymentPercent: doc.downpaymentPercent,
        vatType: config.vatType,
vatRate: config.vatRate,
includeLabor: Boolean(config.includeLabor),
applyMarkup: Boolean(config.applyMarkup),
applyVat: Boolean(config.applyVAT),
discountPercent: config.discountPct ?? 0,
        packaging: doc.packaging ? {
          materialId: doc.packaging.materialId,
          quantity: doc.packaging.qty,
          includeInUnitPrice: doc.packaging.includeInUnit,
        } : undefined,
        shipping: doc.shipping ? {
          label: doc.shipping.label,
          amount: doc.shipping.amount,
          includeInUnitPrice: doc.shipping.includeInUnit,
        } : undefined,
         costing: detail.items.map((item, index) => ({
          orderItemId: item.id,
          description: doc.lineItems[index]?.description,
          uomId: pcsUomId!,
          laborCost: costs[index].laborCost,
          markupPercent: costs[index].markupPct,
          materials: costingMaterials[index]
        }))
      });
      if (!result || Array.isArray(result) || result.status !== status || !result.id) {
        quarantineQuotationWrite(orderId);
        setUncertain(true);
        setError('The server returned an unexpected quotation result. Check saved quotation history before submitting again.');
        return;
      }
      onSaved(result.status, result as QuotationResult);
    } catch (cause) {
      if (uncertainWrite(cause)) { quarantineQuotationWrite(orderId); setUncertain(true); }
      setError(quotationFailureMessage(cause, detail));
    }
    finally { lock.current = false; setSaving(false); }
  };
  const checkOutcome = async () => {
    if (lock.current) return;
    lock.current = true; setCheckingOutcome(true);
    try {
      const latest = await listSalesQuotations(orderId) as SalesQuotation[];
      const current = restoreQuotationInputs(latest, detail.items).latest;
      setError(current?.id !== restored.latest?.id
        ? 'A different quotation revision is recorded. Review its saved status and request/audit evidence before making changes. This uncertain submission remains locked; no retry has been made.'
        : 'No newer quotation revision is confirmed yet. Your edits are retained. Check again before retrying; the original request may still be completing.');
    } catch { setError('Quotation history could not be checked. Your edits are retained; do not resubmit until the outcome is confirmed.'); }
    finally { lock.current = false; setCheckingOutcome(false); }
  };
  return <ModalShell title={`Review & Send Quotation · ${detail.reference}`} subtitle={`${detail.companyName} · ${detail.contactPerson || "Contact unavailable"} · ${detail.paymentTermLabel || detail.paymentTermCode}`} onClose={() => { if (!saving && !checkingOutcome) onClose(); }} size="lg">
    {uncertain && <section role="alert" className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
      <p>The save/send outcome is uncertain. Your edits are retained. Check saved quotation history before starting another submission.</p>
      <button type="button" disabled={checkingOutcome} onClick={() => void checkOutcome()}>{checkingOutcome ? 'Checking…' : 'Check saved quotation state'}</button>
      {error && <p>{error}</p>}
    </section>}
    {orderChanged && <p role="alert" className="mb-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">The order has changed since this quotation was opened. Your edits are retained, but saving and sending are blocked until the latest order is reviewed.</p>}
    <fieldset disabled={saving || uncertain} className="min-w-0">
    {restored.latest && <p className="mb-3 text-xs text-slate-600">Starting from {restored.latest.revisionDisplayReference || restored.latest.reference}, revision {restored.latest.revisionNumber}. Saving creates a new revision; prices are recalculated from current records.</p>}
    <div className="flex gap-1 border-b border-slate-200 mb-5 -mt-2" role="tablist" aria-label="Quotation preparation">
      {([{id:"inquiry",label:"1 · Inquiry Details"},{id:"cost",label:"2 · Cost & Material Estimation"},{id:"quote",label:"3 · Quotation"}] as const).map(tab => <button type="button" key={tab.id} role="tab" aria-selected={activeTab===tab.id} onClick={() => setActiveTab(tab.id)} className="px-4 py-2.5 font-dm transition-colors" style={{fontSize:13,fontWeight:600,color:activeTab===tab.id?"#C8102E":"#64748B",borderBottom:activeTab===tab.id?"3px solid #C8102E":"3px solid transparent",marginBottom:-1}}>{tab.label}</button>)}
    </div>
    {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
    <div hidden={activeTab!=="inquiry"}><InquiryDetailsTab inquiry={inquiry} isNew={false} productDetails={<div className="grid min-w-0 gap-3">{detail.items.map(item => <ItemCard key={item.id} item={item} orderId={orderId} />)}</div>} />
        <section className="rounded-lg border border-slate-200 bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-3"><SectionTitle title="Stock availability" detail="Read-only check" /></div>{stock.loading && <p role="status" className="mt-4 rounded-md bg-slate-50 p-3 font-dm text-xs text-slate-500">Checking recorded inventory…</p>}{stock.error && <p role="alert" className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 font-dm text-xs text-red-800">{stock.error} <button type="button" onClick={stock.refresh} disabled={stock.loading} className="ml-2 font-bold underline">Retry</button></p>}{stock.data && <div className="mt-4">{stock.error && <p role="status" className="mb-3 text-xs font-medium text-amber-800">Showing the last successful stock check. Current availability could not be confirmed.</p>}<div className={`rounded-md border p-3 ${stock.data.overallStatus === "available" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : stock.data.overallStatus === "insufficient" || stock.data.overallStatus === "partially_available" ? "border-amber-200 bg-amber-50 text-amber-950" : "border-slate-200 bg-slate-50 text-slate-700"}`}><p className="font-dm text-sm font-bold">{stock.data.overallStatus === "available" ? "Available for the requested products" : stock.data.overallStatus === "insufficient" || stock.data.overallStatus === "partially_available" ? "Some required stock is insufficient" : "Availability cannot be fully confirmed"}</p><p className="mt-1 font-dm text-[11px] opacity-80">Informational only · no stock is reserved or deducted.</p></div><div className="mt-3 space-y-2">{stock.data.assessments.map(assessment => <div key={`${assessment.itemId}-${assessment.specificationId}`} className={`flex flex-wrap items-center justify-between gap-3 rounded-md border p-3 ${availabilityTone(assessment.status)}`}><div><p className="font-dm text-xs font-bold">{assessment.description}</p><p className="mt-1 font-dm text-[11px] opacity-80">Required {assessment.requiredQuantity} {assessment.unit || "units"} · {stockAvailabilityQuantityLabel(assessment)}</p></div><span className="font-dm text-[11px] font-bold">{availabilityLabel(assessment.status)}</span></div>)}</div>{stock.data.unmappedItems.length > 0 && <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 font-dm text-xs text-amber-950"><p className="font-bold">Unmapped requirements</p><p className="mt-1">{stock.data.unmappedItems.length} product requirement{stock.data.unmappedItems.length === 1 ? "" : "s"} could not be matched to inventory. This does not mean stock is available.</p></div>}<p className="mt-3 font-dm text-[10px] text-slate-400">Checked {new Date(stock.data.checkedAt).toLocaleString()}</p></div>}</section>
    <div className="mt-4 flex justify-end border-t border-slate-200 pt-4"><button type="button" onClick={() => setActiveTab("cost")} className="rounded-md bg-[#C8102E] px-4 py-2.5 text-sm font-bold text-white">Start Quotation</button></div>
    </div>
    <div hidden={activeTab!=="cost"}>
      {restored.latest?.costing?.some((row: any) => row.bomLines?.length) && <section aria-label="Saved material breakdown" className="mb-4 rounded-lg border border-slate-200 p-4"><h3 className="text-sm font-bold">Saved material breakdown · Revision {restored.latest.revisionNumber}</h3><p className="mt-1 text-xs text-slate-500">Historical prices and quantities. A new save recalculates from the current approved BOM and inventory prices.</p>{restored.latest.costing.map((row: any) => <div key={row.id ?? row.orderItemId} className="mt-3 text-xs"><b>{detail.items.find(item=>item.id===row.orderItemId)?.filterName || "Product"}</b>{row.bomLines?.map((line: any)=><p key={line.lineNumber}>{line.materialName} · {line.quantityPerFilter} {line.unit} per product · Unit price ₱{line.unitPrice} · Waste {line.wastePercent}%</p>)}</div>)}</section>}
      <CostEstimationPanel initialBoms={restoredBoms} inquiry={inquiry} qty={detail.items.reduce((sum,item)=>sum+item.quantity,0)} serverCosting onDraftChange={index => {
    setDirtyProducts(current => new Set(current).add(index));
    setEstimatedUnitPrices(current => ({ ...current, [index]: Number.NaN }));
  }} onApply={data => {
  explicitlyAppliedProducts.current.add(data.productIndex);
  setCosts(current => ({
    ...current,
    [data.productIndex]: data.costConfig
  }));

  setAppliedBoms(current => ({
    ...current,
    [data.productIndex]: data.bom.map(line => ({ ...line }))
  }));

  setEstimatedUnitPrices(current => ({
    ...current,
    [data.productIndex]: data.unitPrice
  }));

  setDirtyProducts(current => {
    const next = new Set(current);
    next.delete(data.productIndex);
    return next;
  });

  setActiveTab("quote");
}} /></div>
    <div hidden={activeTab!=="quote"}><QuotationBuilder inquiry={inquiry} manufacturingUnitCost={Number.NaN} productsManufacturingUnitCosts={previewUnitPrices} vatType={costs[0]?.vatType ?? "Exclusive"} onSendToClient={() => {}} serverPreparation={{busy:saving || orderChanged,initialValidityDays:restored.latest && ["draft","approved"].includes(restored.latest.status) ? quotationDaysBetween(restored.latest.issuedOn, restored.latest.validUntil) : undefined,onSaveDraft:doc => void prepare("draft",doc),onSendToClient:doc => void prepare("sent",doc)}} /></div>
    </fieldset>
  </ModalShell>;
}
