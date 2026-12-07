// Restore editable inputs only. Saved monetary strings stay in document history;
// the server recalculates prices for every newly saved revision.
/** @param {import('../useSalesOrderDocuments').SalesQuotation[]} quotations @param {import('../useSalesOrders').SalesOrderItem[]} items */
export function restoreQuotationInputs(quotations, items) {
  const latest = [...quotations].filter(q => ['draft', 'approved', 'sent', 'accepted', 'superseded', 'rejected', 'expired'].includes(q.status))
    .sort((a, b) => b.revisionNumber - a.revisionNumber)[0];
  if (!latest) return { costs: {}, document: undefined, latest: undefined };
  /** @type {Record<number, import('../../store/materials').CostConfig>} */
  const costs = {};
  items.forEach((item, index) => {
    const row = latest.costing?.find(cost => String(cost.orderItemId) === String(item.id));
    if (row) costs[index] = {
      laborCost: Number(row.laborCost), markupPct: Number(row.markupPercent),
      discountPct: (() => {
        const value = latest.discountPercent ?? row.discountPercent;
        const parsed = Number(value);
        return value == null || value === '' || !Number.isFinite(parsed) ? 0 : parsed;
      })(), vatType: row.vatType,
      vatRate: Number(row.vatRate), includeLabor: row.includeLabor,
      applyMarkup: row.applyMarkup, applyVAT: row.applyVat,
    };
  });
  const packagingAddon = latest.addons?.find(addon => addon.kind === "packaging");
  const shippingAddon = latest.addons?.find(addon => addon.kind === "shipping");
  return { costs, latest, document: {
    deliveryMethod: latest.deliveryMethodLabel ?? shippingAddon?.label,
    deliveryMethodId: latest.deliveryMethodId ?? undefined,
    packaging: packagingAddon ? {
      materialId: String(packagingAddon.materialId ?? ""),
      materialName: packagingAddon.label,
      qty: Number(packagingAddon.quantity),
      unitPrice: Number(packagingAddon.unitPrice),
      includeInUnit: Boolean(Number(packagingAddon.includeInUnitPrice)),
    } : undefined,
    shipping: shippingAddon && Number(shippingAddon.quantity) * Number(shippingAddon.unitPrice) > 0 ? {
      label: shippingAddon.label,
      amount: Number(shippingAddon.quantity) * Number(shippingAddon.unitPrice),
      includeInUnit: Boolean(Number(shippingAddon.includeInUnitPrice)),
    } : undefined,
    quotationNo: latest.displayReference || latest.reference, displayReference: latest.displayReference, revisionDisplayReference: latest.revisionDisplayReference, date: latest.issuedOn ?? '', validUntil: latest.validUntil ?? '',
    lineItems: items.map((item, index) => {
      const savedLine = latest.lines?.find(line => String(line.orderItemId) === String(item.id));
      const savedCost = latest.costing?.find(cost => String(cost.orderItemId) === String(item.id));
      const includesAddons = Number(packagingAddon?.includeInUnitPrice) || Number(shippingAddon?.includeInUnitPrice);
      const raw = savedCost?.unitPrice ?? savedCost?.calculatedUnitPrice ?? (includesAddons ? undefined : savedLine?.unitPrice);
      const price = raw == null || raw === '' ? Number.NaN : Number(raw);
      const dimensions = [item.od1 && `OD ${item.od1} mm`, item.id1 && `ID ${item.id1} mm`, item.height && `H ${item.height} mm`];
      return {
        no: index + 1, qty: item.quantity, unit: savedLine?.unitLabel || 'pcs',
        description: savedLine?.description || item.filterName || item.filterTypeCode || 'Unspecified filter type',
        subDescription: savedLine?.subDescription ?? dimensions.filter(Boolean).join(' × '),
        unitPrice: Number.isFinite(price) && price >= 0 ? price : Number.NaN,
      };
    }),
    note: latest.note ?? '', noteHighlighted: latest.noteHighlighted,
    termsOfPayment: latest.paymentTermCode === 'NET15' ? '15-Day Terms' : '30-Day Terms',
    timeOfDelivery: latest.timeOfDelivery ?? '', placeOfDelivery: latest.placeOfDelivery ?? '',
    preparedBy: '', downpaymentPercent: Number(latest.downpaymentPercent),
  } };
}
