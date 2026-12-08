import { toast } from "sonner";
import type { Inquiry } from "../../store/orders";
import type { SalesOrderDetail } from "../useSalesOrders";

export function pendingIntegration(operation: string) {
  const message = `${operation}: backend integration pending. No record was saved or sent.`;
  toast.info(message);
  window.dispatchEvent(new CustomEvent("enterflow:sales-pending", { detail: message }));
}

export function templateFields(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

// A one-way presentation adapter for the original forms. Returned business
// documents remain separate, with their original decimal strings and IDs.
export function inquiryDraft(order: SalesOrderDetail): Inquiry {
  const po = order.purchaseOrders?.at(-1) as { reference?: string; businessReference?: string; legacyReference?: string } | undefined;
  return {
    id: order.id, code: order.reference, legacyReference: order.legacyReference, clientName: order.companyName,
    contactPerson: order.contactPerson || "Unavailable", generalNotes: order.generalNotes || undefined,
    paymentTerms: order.paymentTermCode === 'NET30' || order.paymentTermCode !== 'NET15' && order.paymentTermLabel === '30-Day Terms' ? '30-Day Terms' : '15-Day Terms',
    stage: order.stageCode as Inquiry["stage"], submittedDate: order.submittedAt,
    poNumber: po?.businessReference ?? po?.reference ?? order.businessPurchaseOrderReference ?? order.purchaseOrderReference ?? undefined,
    poSubmissionReference: po?.reference,
    poLegacyReference: po?.legacyReference ?? order.legacyPurchaseOrderReference ?? undefined,
    urgent: order.urgent, dueDate: order.requestedDeliveryDate || undefined,
    deliveryMethod: order.deliveryMethodLabel as Inquiry["deliveryMethod"] || undefined,
    products: order.items.map(item => {
      const template = templateFields(item.templateSpecifications);
      const primary: Record<string, unknown> = { ...item };

      const readSpec = (value: unknown): string | undefined => {
        if (typeof value === "string" && value.trim()) return value;
        if (typeof value === "number" && Number.isFinite(value)) return String(value);
        return undefined;
      };

      const specificationKeys = [
        "od1", "od2", "id1", "id2", "height", "overallHeight",
        "length", "width", "thickness", "depth", "pocketCount",
        "diameter", "clothCuttingWidth", "clothCuttingLength",
        "springPlateCenterToCenter", "springPlateWidth", "springPlateLength",
        "padOd", "padId", "endCap", "media", "innerCore", "outerCore",
        "oring", "gasket", "brand", "others", "filtrationRating"
      ];

      const specifications = Object.fromEntries(
        specificationKeys.map(key => [
          key, readSpec(primary[key]) ?? readSpec(template[key])
        ])
      );

      return {
        ...item, ...specifications,
        id: String(item.id), type: item.filterTypeCode || "Unspecified filter type",
        filterName: item.filterName || undefined, qty: Number(item.quantity),
        oem: readSpec(item.oemPartNumber) ?? readSpec(primary.oem) ?? readSpec(template.oem),
        notes: readSpec(item.notes) ?? readSpec(template.notes)
      };
    }) as Inquiry["products"],
  };
}
