import { object, id, requireThat, text, date, paymentTerm, decimal } from '../phase2/core.js';
import { quotationValidityDate } from '../../../shared/quotationValidity.mjs';
export function validatePhase2Quotation(input) {
  // Static field paths/messages only. Never return rejected values or errors.
  let failedField = 'body';
  let fieldMessage = 'Use only the supported quotation fields.';
  const check = (field, message, work) => {
    failedField = field;
    fieldMessage = message;
    return work();
  };
  try {
    object(input, ['status', 'intent', 'reference', 'baseQuotationId', 'issuedOn', 'validUntil', 'validityDays', 'paymentTermCode', 'timeOfDelivery', 'placeOfDelivery', 'note', 'noteHighlighted', 'downpaymentPercent', 'vatType', 'vatRate', 'includeLabor', 'applyMarkup', 'applyVat', 'discountPercent', 'packaging', 'shipping', 'deliveryMethodId', 'costing']);
    check('deliveryMethodId', 'Select a configured delivery method before sending.', () => requireThat(input.status === 'draft' && input.deliveryMethodId == null || id(input.deliveryMethodId)));
    check('status', 'Choose draft or sent.', () => { requireThat(['draft', 'sent'].includes(input.status)); });
    check('intent', 'Save Draft must use draft; Send to Client must use sent.', () => requireThat(input.intent === undefined ||
      input.intent === 'save_draft' && input.status === 'draft' ||
      input.intent === 'send_to_client' && input.status === 'sent'));
    check('baseQuotationId', 'Use the saved quotation ID as a positive decimal string, or null for a new quotation.', () => { requireThat(input.baseQuotationId == null || id(input.baseQuotationId)); });
    check('reference', 'Quotation reference must contain at most 45 characters.', () => { if (input.reference != null) text(input.reference, 45); });
    check('issuedOn', 'Use a valid calendar date in YYYY-MM-DD format.', () => { date(input.issuedOn); });
    check('validUntil', 'Use a valid calendar date in YYYY-MM-DD format.', () => { date(input.validUntil); });
    check('validUntil', 'Validity must not end before the issue date.', () => { requireThat(input.validUntil >= input.issuedOn); });
    check('validityDays', 'Use a supported positive whole number of calendar days and a matching valid-until date.', () =>
      requireThat(input.validityDays === undefined ||
        (Number.isSafeInteger(input.validityDays) && input.validityDays > 0 && quotationValidityDate(input.issuedOn, input.validityDays) === input.validUntil)));
    check('paymentTermCode', 'Use NET15 or NET30.', () => { paymentTerm(input.paymentTermCode); });
    check('timeOfDelivery', 'Delivery time is required and must contain at most 255 characters.', () => { text(input.timeOfDelivery, 255); });
    // Older callers may still send the display value. The write service takes
    // the destination from the saved quotation or the linked client record.
    check('placeOfDelivery', 'If supplied, the delivery place must contain 1 to 2000 characters.', () => {
      if (input.placeOfDelivery !== undefined) text(input.placeOfDelivery, 2000);
    });
    check('note', 'Note must contain at most 4000 valid Unicode characters.', () => { if (input.note != null) text(input.note, 4000, false); });
    check('noteHighlighted', 'Use a boolean highlight flag.', () => { requireThat(input.noteHighlighted === undefined || typeof input.noteHighlighted === 'boolean'); });
    check('downpaymentPercent', 'Select exactly 20% or 50%.', () => { requireThat([20, 50].includes(Number(input.downpaymentPercent))); });
    check('vatType', 'Choose Exclusive, Inclusive, or Zero-Rated.', () => { requireThat(['Exclusive', 'Inclusive', 'Zero-Rated'].includes(input.vatType)); });
    for (const key of ['includeLabor', 'applyMarkup', 'applyVat']) check(key, 'Use a boolean costing switch.', () => requireThat(typeof input[key] === 'boolean'));
    check('vatRate', 'Use a non-negative percentage up to 100 with at most four decimal places.', () => requireThat(decimal(input.vatRate) <= 1000000n));
    check('discountPercent', 'Use a non-negative percentage up to 100 with at most four decimal places.', () => requireThat(decimal(input.discountPercent ?? 0) <= 1000000n));
    if (input.packaging != null) {
      check('packaging', 'Use only materialId, quantity and includeInUnitPrice.', () => object(input.packaging, ['materialId', 'quantity', 'includeInUnitPrice']));
      check('packaging.materialId', 'Use the configured packaging material ID as a positive decimal string.', () => requireThat(id(input.packaging.materialId)));
      check('packaging.quantity', 'Provide an explicit positive quantity within range and at most four decimal places.', () => requireThat(decimal(input.packaging.quantity) > 0n && decimal(input.packaging.quantity) <= 999999999999999n));
      check('packaging.includeInUnitPrice', 'Use a boolean inclusion flag.', () => requireThat(typeof input.packaging.includeInUnitPrice === 'boolean'));
    }
    if (input.shipping != null) {
      check('shipping', 'Use only label, amount and includeInUnitPrice.', () => object(input.shipping, ['label', 'amount', 'includeInUnitPrice']));
      check('shipping.label', 'Choose a configured shipping method.', () => requireThat(['Company Vehicle', 'Lalamove', 'AP Cargo', 'Fast Cargo', 'Client Pick-up'].includes(input.shipping.label)));
      check('shipping.amount', 'Use a non-negative shipping amount within range and at most two decimal places.', () => requireThat(decimal(input.shipping.amount, 2) <= 9999999999999n));
      check('shipping.includeInUnitPrice', 'Use a boolean inclusion flag.', () => requireThat(typeof input.shipping.includeInUnitPrice === 'boolean'));
    }
    check('costing', 'Provide costing for between 1 and 50 inquiry items.', () => { requireThat(Array.isArray(input.costing) && input.costing.length > 0 && input.costing.length <= 50); });
    const seen = new Set();
    for (const [index, row] of input.costing.entries()) {
      const path = `costing[${index}]`;
      check(path, 'Use only supported line costing fields.', () => object(row, ['orderItemId', 'uomId', 'description', 'laborCost', 'markupPercent', 'materials']));
      check(`${path}.orderItemId`, 'Use a unique inquiry item ID as a positive decimal string.', () => requireThat(id(row.orderItemId) && !seen.has(row.orderItemId)));
      check(`${path}.uomId`, 'Use a configured line unit ID as a positive decimal string.', () => requireThat(id(row.uomId)));
      seen.add(row.orderItemId);
      check(`${path}.description`, 'Use a product description of up to 255 characters.', () => {
        if (row.description !== undefined) text(row.description, 255);
      });
      check(`${path}.laborCost`, 'Use a non-negative labor cost within range and at most four decimal places.', () => requireThat(decimal(row.laborCost) <= 999999999999999n));
      check(`${path}.markupPercent`, 'Use markup between 0 and 1000 with at most four decimal places.', () => requireThat(decimal(row.markupPercent) <= 10000000n));
      check(`${path}.materials`, 'Provide between 1 and 100 explicit material requirements.', () => requireThat(Array.isArray(row.materials) && row.materials.length > 0 && row.materials.length <= 100));
      const materials = new Set();
      for (const [materialIndex, m] of row.materials.entries()) {
        const materialPath = `${path}.materials[${materialIndex}]`;
        check(materialPath, 'Use only rawMaterialId, qtyPerFilter and uomId.', () => object(m, ['rawMaterialId', 'qtyPerFilter', 'uomId']));
        check(`${materialPath}.rawMaterialId`, 'Use a unique material ID as a positive decimal string.', () => requireThat(id(m.rawMaterialId) && !materials.has(m.rawMaterialId)));
        check(`${materialPath}.uomId`, 'Use a configured material unit ID as a positive decimal string when supplied.', () => requireThat(!m.uomId || id(m.uomId)));
        materials.add(m.rawMaterialId);
        check(`${materialPath}.qtyPerFilter`, 'Provide an explicit positive quantity within range and at most four decimal places.', () => {
          const qty = decimal(m.qtyPerFilter);
          requireThat(qty > 0n && qty <= 999999999999999n);
        });
      }
    }
    return {
      success: true,
      data: {
        ...Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'intent')),
        baseQuotationId: input.baseQuotationId ?? null,
        downpaymentPercent: Number(input.downpaymentPercent)
      }
    };
  } catch {
    return {
      success: false,
      code: 'VALIDATION_ERROR',
      errors: {
        body: 'Valid quotation fields, configured units and explicit material quantities are required.',
        ...(failedField === 'body' ? {} : { [failedField]: fieldMessage })
      }
    };
  }
}
