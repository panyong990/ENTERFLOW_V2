import { registrationUsernameError } from '../../../src/app/lib/registrationPolicy.mjs';
import { normalizeEmail, normalizeUsername } from './login-identity.js';
import { validateCompanyAddress } from './company-address.validation.js';
import { validEmail } from './mailbox.js';
import { composeRepresentativeName, isSingleLine, newPasswordError, normalizePhilippinePhone, phoneError, phoneRequiredError, registrationEntryError, representativeNameErrors } from '../../../src/app/lib/registrationPolicy.mjs';
export { composeRepresentativeName };

const FIELDS = new Set([
  'companyName', 'companyAddress', 'representativeFirstName',
  'representativeMiddleName', 'representativeLastName', 'email',
  'username', 'password', 'phone', 'addressComponents', 'industry'
]);

function withinCharacterLimit(value, limit) {
  let count = 0;
  for (const character of value) if (++count > limit) return false;
  return true;
}

export function validateRegistration(input, { requireStructured = false } = {}) {
  try {
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
      return { success: false, errors: { body: 'Registration must be a JSON object.' } };
    }

    const descriptors = Object.getOwnPropertyDescriptors(input);
    if (Reflect.ownKeys(descriptors).some(key => !FIELDS.has(key) ||
      !Object.hasOwn(descriptors[key], 'value'))) {
      return { success: false, errors: { body: 'Only supported registration fields are allowed.' } };
    }

    const errors = {};
    const data = {};
    const requiredText = [
      ['companyName', 200], ['companyAddress', 255],
      ['email', 254]
    ];
    for (const [field, limit] of requiredText) {
      const value = descriptors[field]?.value;
      if (typeof value !== 'string' || !value.isWellFormed() || !isSingleLine(value)) {
        errors[field] = `A valid ${field} string is required.`;
        continue;
      }
      const normalized = field === 'email' ? normalizeEmail(value) : normalizeUsername(value);
      if (!normalized || !withinCharacterLimit(normalized, limit)) {
        errors[field] = `${field} must contain 1 to ${limit} characters.`;
      } else if (field === 'email' && !validEmail(normalized)) {
        errors.email = 'A valid email address is required.';
      } else {
        data[field] = normalized;
      }
    }

    const names = {
      representativeFirstName: descriptors.representativeFirstName?.value,
      representativeMiddleName: descriptors.representativeMiddleName?.value,
      representativeLastName: descriptors.representativeLastName?.value,
    };
    const nameErrors = representativeNameErrors(names);
    Object.assign(errors, nameErrors);
    if (!Object.keys(nameErrors).length) {
      data.representativeFirstName = names.representativeFirstName.trim();
      data.representativeMiddleName = names.representativeMiddleName?.trim() || null;
      data.representativeLastName = names.representativeLastName.trim();
      data.contactPerson = composeRepresentativeName(data);
    }

    const password = descriptors.password?.value;
    const passwordError = newPasswordError(password);
    if (passwordError) errors.password = passwordError;
    else data.password = password;

    const phone = descriptors.phone?.value;
    const normalizedPhone = normalizePhilippinePhone(descriptors.phone ? phone : null);
    if (requireStructured && normalizedPhone === null) errors.phone = phoneRequiredError;
    else if (normalizedPhone === undefined) errors.phone = phoneError;
    else data.phone = normalizedPhone;

    if (descriptors.addressComponents || requireStructured) {
      const address = validateCompanyAddress(descriptors.addressComponents?.value);
      if (address.errors) Object.assign(errors, address.errors);
      else if (address.formatted !== data.companyAddress) errors.companyAddress = 'The company address does not match the submitted components.';
      else data.addressComponents = address.data;
    }
    if (descriptors.addressComponents || descriptors.industry || requireStructured) {
      const industry = descriptors.industry?.value;
      if (typeof industry !== 'string' || !industry.isWellFormed() || !isSingleLine(industry) || !industry.trim()) {
        errors.industry = 'Industry is required.';
      } else if (!withinCharacterLimit(industry.trim(), 120)) {
        errors.industry = 'Industry must contain 120 characters or fewer.';
      } else {
        data.industry = industry.trim();
      }
    }
    const username = descriptors.username?.value;
    const usernameError = registrationUsernameError(username);
    if (usernameError) errors.username = usernameError;
    else data.username = username;

    return Object.keys(errors).length
      ? { success: false, errors }
      : { success: true, data };
  } catch {
    return { success: false, errors: { body: 'Registration must be a JSON object.' } };
  }
}
