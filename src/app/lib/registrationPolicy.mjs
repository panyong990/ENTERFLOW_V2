export const registrationUsernameMinimum = 3;
export const registrationUsernameMaximum = 30;

export function registrationUsernameError(value, partial = false) {
  if (typeof value !== 'string' || !value.isWellFormed()) {
    return 'Enter a valid username.';
  }

  if (value.length > registrationUsernameMaximum) {
    return 'Username must contain 30 characters or fewer.';
  }

  if (!/^[A-Za-z0-9._-]*$/.test(value)) {
    return 'Use letters, numbers, periods, underscores, or hyphens.';
  }

  if (!partial && value.length < registrationUsernameMinimum) {
    return 'Username must contain at least 3 characters.';
  }
}

export const passwordMinimum = 15;
export const passwordMaximum = 1024;

const commonPasswords = new Set([
  'passwordpassword', 'passwordpassword1', 'password123456789', 'password123456',
  'password12345678', '123456789012345', '1234567890123456', '123456789123456789',
  'qwertyuiopasdfgh', 'qwertyuiopasdfghjkl', 'qwerty123456789', 'iloveyouiloveyou',
  'letmeinletmeinletmein', 'adminadminadmin', 'correcthorsebatterystaple',
  'changemechangeme', '1234567890abcdef', 'abcdefghijklmnop',
]);

export function newPasswordError(password) {
  if (typeof password !== 'string' || password.length > passwordMaximum * 2 || !password.isWellFormed()) {
    return 'Enter a valid password.';
  }
  const count = [...password].length;
  if (count < passwordMinimum || count > passwordMaximum) {
    return 'Password must contain 15 to 1024 characters.';
  }
  if (commonPasswords.has(password.trim().toLowerCase()) || /^(.{1,5})\1{2,}$/su.test(password.toLowerCase())) {
    return 'Choose a less common password.';
  }
}

export function isSingleLine(value) {
  return !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
}

const representativeNameLabels = {
  representativeFirstName: 'First name',
  representativeMiddleName: 'Middle name',
  representativeLastName: 'Last name',
};
const representativeNameLimit = 35;
export const completeRepresentativeNameLimit = 160;
const nameCharacters = /^(?:\p{L}\p{M}*|[\p{Zs}'.,\u002D\u058A\u05BE\u2010\u2011\u2018\u2019\u00B7\u30FB\uFF0D\uFF0E\uFF07]|(?<=[\p{L}\p{M}])[\u200C\u200D](?=\p{L}))*$/u;

export function composeRepresentativeName({ representativeFirstName, representativeMiddleName, representativeLastName }) {
  return [representativeFirstName, representativeMiddleName, representativeLastName]
    .map(value => typeof value === 'string' ? value.trim() : '')
    .filter(Boolean)
    .join(' ');
}

export const registeredRepresentativeError = 'Ask your administrator to update the registered Contact Person for your company before submitting an inquiry.';

export function registeredRepresentativeName(profile) {
  if (!profile) return '';
  if (profile.representativeFirstName?.trim() && profile.representativeLastName?.trim()) {
    return composeRepresentativeName(profile);
  }
  return profile.contactPerson?.trim() ?? '';
}

export function representativeNameEntryError(value) {
  if (typeof value !== 'string' || !value.isWellFormed()) return 'Enter valid name text.';
  if ([...value].length > representativeNameLimit) return `Use ${representativeNameLimit} characters or fewer.`;
  if (!isSingleLine(value) || !nameCharacters.test(value)) return 'Use letters, spaces, and name punctuation such as hyphens and apostrophes.';
}

export function representativeNameErrors(names, previous = /** @type {{representativeFirstName?: string|null, representativeMiddleName?: string|null, representativeLastName?: string|null}|null} */ (null)) {
  /** @type {Record<string, string>} */
  const errors = {};
  for (const [field, label] of Object.entries(representativeNameLabels)) {
    const value = names[field];
    if (previous && (value ?? '') === (previous[field] ?? '')) continue;
    const optional = field === 'representativeMiddleName';
    const text = optional && value == null ? '' : value;
    const entryError = representativeNameEntryError(text);
    if (entryError) errors[field] = entryError;
    else if (!optional && !text.trim()) errors[field] = `${label} is required.`;
    else if (text.trim() && !/\p{L}/u.test(text)) errors[field] = `${label} must contain a letter.`;
  }
  if (!Object.keys(errors).length && [...composeRepresentativeName(names)].length > completeRepresentativeNameLimit) {
    errors.representativeLastName = `The complete representative name must contain ${completeRepresentativeNameLimit} characters or fewer.`;
  }
  return errors;
}

// Philippine fixed-line and mobile national number patterns, from
// github.com/google/libphonenumber (PhoneNumberMetadata.xml, PH).
const fixedLine = /^(?:(?:(?:2[3-8]|3[2-68]|4[2-9]|5[2-6]|6[2-58]|7[24578])[0-9]{3}|88(?:22[0-9]{2}|42))[0-9]{4}|(?:2|8[2-8][0-9]{2})[0-9]{5})$/;
const mobile = /^(?:8(?:1[37]|9[5-8])|9(?:0[5-9]|1[0-24-9]|[235-7][0-9]|4[2-9]|8[135-9]|9[1-9]))[0-9]{7}$/;
export const phoneError = 'Enter a valid Philippine mobile or landline number, including the area code for a landline.';
export const phoneRequiredError = 'Contact number is required.';

// undefined means invalid, null means intentionally absent.
export function normalizePhilippinePhone(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || !isSingleLine(value)) return;
  const phone = value.trim();
  if (!phone) return null;
  if (phone.length > 40) return;
  const match = /^(\+?[0-9(][0-9 ().-]*?)(?: *(?:ext\.?|x|#) *([0-9]{1,8}))?$/i.exec(phone);
  if (!match) return;
  const digits = match[1].replace(/[ ().-]/g, '');
  const national = digits.startsWith('+63') ? digits.slice(3)
    : digits.startsWith('0063') ? digits.slice(4)
    : digits.startsWith('0') ? digits.slice(1) : digits;
  if (fixedLine.test(national) || (!match[2] && mobile.test(national))) {
    return '+63' + national + (match[2] ? ' ext. ' + match[2] : '');
  }
}

// Entry-time checks. Submission validation is still authoritative.
export function registrationEntryError(field, value) {
  if (Object.hasOwn(representativeNameLabels, field)) return representativeNameEntryError(value);
  if (typeof value !== 'string' || !value.isWellFormed()) return 'Enter valid text.';
  const limits = {companyName:200, industry:120, addressProvince:255, addressCity:255, addressBarangay:255, addressStreet:255, addressLine1:255, province:255, cityMunicipality:255, barangay:255, username:100, email:254, phone:40, password:1024, confirmPassword:1024};
  if (field !== 'password' && field !== 'confirmPassword' && !isSingleLine(value)) return 'Enter text on a single line.';
  if (limits[field] && [...value].length > limits[field]) return `Use ${limits[field]} characters or fewer.`;
  if ((field === 'addressZip' || field === 'postalCode') && !/^[0-9]{0,4}$/.test(value)) return 'Enter up to four ASCII digits.';
  if ((field === 'username' || field === 'email') && /\s/u.test(value)) return 'Spaces are not allowed.';
  // The 40-character storage limit includes formatting and optional landline extensions.
  // Restrict the actual national number separately, including pasted values.
  if (field === 'phone') {
    const base = value.split(/[ex#]/i)[0].replace(/[ ().-]/g, '');
    const digits = base.replace(/^\+/, '');
    if (base.startsWith('+') && !('+63'.startsWith(base) || base.startsWith('+63'))) return 'Use the Philippine +63 country code.';
    const maximum = base.startsWith('+') ? 12 : base.startsWith('0063') || '0063'.startsWith(base) && base.startsWith('00') ? 14 : base.startsWith('0') ? 11 : 10;
    if (digits.length > maximum) return 'The phone number has too many digits.';
  }
  if (field === 'phone' && (!/^\+?[0-9 ().-]*(?:(?:e(?:x(?:t\.?)?)?|x|#) *[0-9]{0,8})?$/i.test(value) || (/[ex#]/i.test(value) && !/[0-9]/.test(value.split(/[ex#]/i)[0])))) return 'Use a Philippine phone number; extensions are allowed for landlines.';
}
