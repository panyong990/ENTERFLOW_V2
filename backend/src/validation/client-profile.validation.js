import { validateCompanyAddress } from './company-address.validation.js';

const legacyAddressFields = ['addressLine1', 'addressLine2', 'cityProvince', 'postalCode'];

const PROFILE_FIELDS = Object.freeze({
  industry: 120,
  addressLine1: 255,
  addressLine2: 255,
  cityProvince: 160,
  postalCode: 20,
  phone: 40,
  preferredDeliveryMethodId: 20,
});

export function validateClientProfileUpdate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    return { success: false, code: 'VALIDATION_ERROR', errors: { profile: 'A profile update object is required.' } };
  }

  const keys = Reflect.ownKeys(Object.getOwnPropertyDescriptors(input));
  if (!keys.length) return { success: false, code: 'VALIDATION_ERROR', errors: { profile: 'Provide at least one editable profile field.' } };

  const values = {};
  const errors = {};
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (key === 'addressComponents' && Object.hasOwn(descriptor, 'value')) {
      const address = validateCompanyAddress(descriptor.value);
      if (legacyAddressFields.some(field => keys.includes(field))) errors.companyAddress = 'Submit only one company address format.';
      else if (address.data) Object.assign(values, address.data);
      else Object.assign(errors, address.errors);
      continue;
    }
    if (typeof key !== 'string' || !descriptor || !Object.hasOwn(descriptor, 'value') || !Object.hasOwn(PROFILE_FIELDS, key)) {
      const name = typeof key === 'string' ? key : 'profile';
      errors[name] = name === 'contactPerson'
        ? 'Contact Person is read-only while registered representative names remain authoritative.'
        : 'This field cannot be changed.';
      continue;
    }

    const value = descriptor.value;
    if(key==='preferredDeliveryMethodId'){
      if(value===null||typeof value==='string'&&/^[1-9]\d{0,19}$/.test(value)&&BigInt(value)<=18446744073709551615n)values[key]=value;
      else errors[key]='Choose a valid delivery method or clear the preference.';
      continue;
    }
    if (value === null) {
      values[key] = null;
      continue;
    }
    if (typeof value !== 'string' || !value.isWellFormed()) {
      errors[key] = 'Enter valid text or clear this field.';
      continue;
    }
    const normalized = value.trim();
    if (Array.from(normalized).length > PROFILE_FIELDS[key]) {
      errors[key] = `Use no more than ${PROFILE_FIELDS[key]} characters.`;
      continue;
    }
    values[key] = normalized || null;
  }

  return Object.keys(errors).length
    ? { success: false, code: 'VALIDATION_ERROR', errors }
    : { success: true, data: values };
}

export const clientProfileFieldLimits = PROFILE_FIELDS;
