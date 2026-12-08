const encoder = new TextEncoder();

export function emailDomainASCII(value) {
  if (typeof value !== 'string' ||
      !value.isWellFormed()) return null;

  const parts = value.split('@');

  if (parts.length !== 2) return null;

  const domain = parts[1];

  if (!domain.includes('.') ||
      domain.split('.').some(label =>
        !/^[\p{L}\p{N}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?$/u.test(label)
      )) return null;

  try {
    const ascii = new URL('http://' + domain)
      .hostname.toLowerCase();

    if (ascii.length > 253 ||
        !ascii.includes('.') ||
        !ascii.split('.').every(label =>
          /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)
        ) ||
        !/[a-z]/i.test(ascii.split('.').at(-1))) return null;

    return ascii;
  } catch {
    return null;
  }
}

export function validEmail(value) {
  if (typeof value !== 'string' ||
      value.length > 254 ||
      !value.isWellFormed() ||
      /[\s\p{Cc}\p{Cf}]/u.test(value)) return false;

  const parts = value.split('@');

  if (parts.length !== 2) return false;

  const local = parts[0];

  if (!local ||
      local.startsWith('.') ||
      local.endsWith('.') ||
      local.includes('..') ||
      !/^[\p{L}\p{N}\p{M}!#$%&'*+/=?^_\x60{|}~.-]+$/u.test(local)) {
    return false;
  }

  const domain = emailDomainASCII(value);
  const localBytes = encoder.encode(local).length;

  return domain !== null &&
    localBytes <= 64 &&
    localBytes + 1 + domain.length <= 254;
}
