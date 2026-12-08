export const addressFieldLabels = Object.freeze({
  province: 'Province', cityMunicipality: 'City / Municipality', barangay: 'Barangay',
  postalCode: 'ZIP / Postal code', addressLine1: 'Building / Unit / Lot / Block / Street',
});

export function formatCompanyAddress({ addressLine1, barangay, cityMunicipality, province, postalCode }) {
  return `${addressLine1}, ${barangay}, ${cityMunicipality}, ${province} ${postalCode}`;
}

export function validateCompanyAddress(input) {
  const invalid = { errors: { companyAddress: 'Provide all five company address fields.' } };
  if (!input || Array.isArray(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) return invalid;
  const descriptors = Object.getOwnPropertyDescriptors(input);
  if (Reflect.ownKeys(descriptors).some(key => !Object.hasOwn(addressFieldLabels, key) || !Object.hasOwn(descriptors[key], 'value'))) return invalid;
  const data = {}, errors = {};
  for (const [field, label] of Object.entries(addressFieldLabels)) {
    const value = descriptors[field]?.value;
    if (typeof value !== 'string' || !value.isWellFormed() || !isSingleLine(value) || !value.trim()) errors[field] = `${label} is required as a single line.`;
    else if (field === 'postalCode' && !/^[0-9]{4}$/.test(value.trim())) errors[field] = `${label} must be four digits.`;
    else data[field] = value.trim();
  }
  if (Object.keys(errors).length) return { errors };
  const formatted = formatCompanyAddress(data);
  if ([...formatted].length > 255) return { errors: { companyAddress: 'The complete company address must contain 255 characters or fewer.' } };
  return { data, formatted };
}

export function validateCurrentAddressUpdate(current, changes) {
  const fields = Object.keys(addressFieldLabels);
  if (!current.province || !current.cityMunicipality || !current.barangay ||
      !fields.some(field => Object.hasOwn(changes, field))) return;
  // Older profile callers can still patch shared fields, subject to the full
  // address invariants on records that already have structured components.
  const address = Object.fromEntries(fields.map(field => [field,
    Object.hasOwn(changes, field) ? changes[field] : current[field]]));
  const { errors } = validateCompanyAddress(address);
  if (errors) return { success: false, code: 'VALIDATION_ERROR', errors };
}
import { isSingleLine } from '../../../src/app/lib/registrationPolicy.mjs';
