import { isCompleteMeasurement, isMeasurementEditingValue, normalizeMeasurement } from '../client/measurementValidation.mjs';

export { isMeasurementEditingValue as isMaterialQuantityEditingValue, normalizeMeasurement as normalizeMaterialQuantity };
export const isCompleteMaterialQuantity = isCompleteMeasurement;
export const validMaterialConsumption = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
// Keep existing small/large numeric drafts editable without exponent notation.
export const materialQuantityText = value => typeof value === 'number' && Number.isFinite(value)
  ? value.toLocaleString('en-US', { useGrouping: false, maximumSignificantDigits: 21 }) : String(value);
