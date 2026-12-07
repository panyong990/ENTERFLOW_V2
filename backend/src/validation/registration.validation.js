import { normalizeEmail, normalizeUsername } from './login-identity.js';

const FIELDS = new Set([
  'companyName', 'companyAddress', 'representativeFirstName',
  'representativeMiddleName', 'representativeLastName', 'email',
  'username', 'password', 'phone'
]);

function withinCharacterLimit(value, limit) {
  let count = 0;
  for (const character of value) if (++count > limit) return false;
  return true;
}

function validEmail(value) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(value)) return false;
  if (/[<>()[\],;:"\\\u0000-\u001f\u007f]/u.test(value)) return false;
  const [local, domain] = value.split('@');
  return !local.startsWith('.') && !local.endsWith('.') && !local.includes('..') &&
    domain.split('.').every(label => /^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?$/u.test(label));
}

export function composeRepresentativeName({ representativeFirstName, representativeMiddleName, representativeLastName }) {
  return [representativeFirstName, representativeMiddleName, representativeLastName]
    .map(value => typeof value === 'string' ? value.trim() : '')
    .filter(Boolean)
    .join(' ');
}

export function validateRegistration(input) {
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
      ['representativeFirstName', 160], ['representativeLastName', 160],
      ['email', 254], ['username', 100]
    ];
    for (const [field, limit] of requiredText) {
      const value = descriptors[field]?.value;
      if (typeof value !== 'string' || !value.isWellFormed()) {
        errors[field] = `A valid ${field} string is required.`;
        continue;
      }
      const normalized = field === 'email' ? normalizeEmail(value) : normalizeUsername(value);
      if (!normalized || !withinCharacterLimit(normalized, limit) || (field === 'email' && normalized.length > 254)) {
        errors[field] = `${field} must contain 1 to ${limit} characters.`;
      } else if (field === 'email' && !validEmail(normalized)) {
        errors.email = 'A valid email address is required.';
      } else if (field === 'username' && /[\u0000-\u001f\u007f]/u.test(normalized)) {
        errors.username = 'Username must not contain control characters.';
      } else {
        data[field] = normalized;
      }
    }

    const middleName = descriptors.representativeMiddleName?.value;
    if (middleName === undefined || middleName === null || middleName === '') {
      data.representativeMiddleName = null;
    } else if (typeof middleName !== 'string' || !middleName.isWellFormed() ||
      !withinCharacterLimit(middleName.trim(), 160)) {
      errors.representativeMiddleName = 'Middle name must be a string of at most 160 characters.';
    } else {
      data.representativeMiddleName = middleName.trim() || null;
    }

    const password = descriptors.password?.value;
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024) {
      errors.password = 'Password must contain 8 to 1024 JavaScript string code units.';
    } else data.password = password;

    const phone = descriptors.phone?.value;
    if (!descriptors.phone || phone === null) data.phone = null;
    else if (typeof phone !== 'string' || !phone.isWellFormed() || !withinCharacterLimit(phone.trim(), 40)) {
      errors.phone = 'Phone must be a string of at most 40 characters or null.';
    } else data.phone = phone.trim() || null;

    const composed = composeRepresentativeName(data);
    if (data.representativeFirstName && data.representativeLastName && [...composed].length > 160) {
      errors.representativeLastName = 'The complete representative name must contain 160 characters or fewer.';
    }
    if (!Object.keys(errors).length) data.contactPerson = composed;

    return Object.keys(errors).length
      ? { success: false, errors }
      : { success: true, data };
  } catch {
    return { success: false, errors: { body: 'Registration must be a JSON object.' } };
  }
}
