// Only wizard measurements use these rules; values remain exact decimal strings.
export const MEASUREMENT_FIELDS = ['od1', 'od2', 'id1', 'id2', 'height', 'overallHeight',
  'length', 'width', 'thickness', 'depth', 'pocketCount', 'diameter',
  'clothCuttingWidth', 'clothCuttingLength', 'springPlateCenterToCenter',
  'springPlateWidth', 'springPlateLength', 'padOd', 'padId'];

export const isMeasurementEditingValue = value => typeof value === 'string' && !/[^0-9.]/.test(value) && value.split('.').length <= 2;
export function normalizeMeasurement(value) {
  if (!isMeasurementEditingValue(value) || value === '' || value === '.') return value;
  return value.replace(/^\./, '0.').replace(/\.$/, '');
}
export function isCompleteMeasurement(value) {
  const normalized = normalizeMeasurement(value);
  return isMeasurementEditingValue(normalized) && normalized !== '' && normalized !== '.' && Number.isFinite(Number(normalized));
}
export function normalizeProductMeasurements(product) {
  const result = { ...product };
  for (const field of MEASUREMENT_FIELDS) {
    if (typeof result[field] === 'string') result[field] = normalizeMeasurement(result[field]);
  }
  return result;
}
export function invalidMeasurementField(specifications, maxLength = Infinity) {
  return MEASUREMENT_FIELDS.find(field => {
    const value = specifications[field];
    return value != null && value !== '' && (!isCompleteMeasurement(value) || value.length > maxLength);
  });
}
