// Prices use ten-thousandths of a peso until each line is extended.
/** @param {bigint} value @param {bigint} divisor */
export const rounded = (value, divisor) => (value + divisor / 2n) / divisor;

/** @param {bigint} material @param {bigint} labor @param {bigint} markup @param {bigint} discount @param {bigint} vat */
export function quotationUnitCosts(material, labor, markup, discount, vat) {
  const base = material + labor;
  const withMarkup = base + rounded(base * markup, 1_000_000n);
  const discounted = rounded(withMarkup * (1_000_000n - discount), 1_000_000n);
  const final = rounded(discounted * (1_000_000n + vat), 1_000_000n);
  return { base, withMarkup, discounted, final };
}

/** @param {bigint} includedCents @param {bigint} quantity */
export function quotationAddonPerUnit(includedCents, quantity) {
  return quantity > 0n ? rounded(includedCents * 100n, quantity) : 0n;
}

/** @param {bigint} unitPrice @param {bigint} quantity */
export const quotationLineCents = (unitPrice, quantity) => rounded(unitPrice * quantity, 100n);
/** @param {bigint} total @param {bigint} percent */
export const quotationDownpaymentCents = (total, percent) => rounded(total * percent, 100n);

export function quotationDecimal(value, scale = 4) {
  if (value == null || !/^\d+(?:\.\d+)?$/.test(String(value))) return undefined;
  const [whole, fraction = ''] = String(value).split('.');
  if (fraction.length > scale) return undefined;
  return BigInt(whole + fraction.padEnd(scale, '0'));
}

export function quotationMoney(value, fractionDigits = 2) {
  const text = String(value);
  if (!/^\d+(?:\.\d+)?$/.test(text)) return 'Unavailable';
  const [, fraction = ''] = text.split('.');
  const scale = Math.max(fraction.length, fractionDigits);
  const scaled = rounded(quotationDecimal(text, scale), 10n ** BigInt(scale - fractionDigits))
    .toString().padStart(fractionDigits + 1, '0');
  const whole = fractionDigits ? scaled.slice(0, -fractionDigits) : scaled;
  return `₱${BigInt(whole).toLocaleString('en-PH')}${fractionDigits ? `.${scaled.slice(-fractionDigits)}` : ''}`;
}

export function quotationVatLabel({ vatType, applyVat } = {}) {
  if (applyVat === false) return 'VAT not applied';
  if (applyVat !== true) return 'VAT treatment unavailable';
  if (vatType === 'Zero-Rated') return 'Zero-rated';
  if (vatType === 'Exclusive') return 'VAT added to product prices';
  if (vatType === 'Inclusive') return 'VAT included in product prices';
  return 'VAT treatment unavailable';
}
