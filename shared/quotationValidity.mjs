export const QUOTATION_VALIDITY_DAYS = 3;
export const QUOTATION_EXPIRY_WARNING_DAYS = 3;

const manila = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit'
});
const dayMs = 86_400_000;

export function manilaDate(now = new Date()) {
  const parts = manila.formatToParts(now);
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-');
}

export function quotationCivilDate(value) {
  const day = value instanceof Date && Number.isFinite(value.getTime())
    ? value.toISOString().slice(0, 10)
    : typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*Z)?$/.test(value)
      ? value.slice(0, 10) : '';
  const epoch = Date.parse(day + 'T00:00:00Z');
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 10) === day ? day : undefined;
}

export function quotationDaysBetween(start, end) {
  const first = quotationCivilDate(start), last = quotationCivilDate(end);
  if (!first || !last) return undefined;
  return (Date.parse(last) - Date.parse(first)) / dayMs;
}

export function quotationValidityDate(issuedOn, days = QUOTATION_VALIDITY_DAYS) {
  const day = quotationCivilDate(issuedOn);
  if (!day || !Number.isSafeInteger(days) || days <= 0) return undefined;
  const end = new Date(Date.parse(day) + days * dayMs);
  return Number.isFinite(end.getTime()) && end.getUTCFullYear() <= 9999
    ? end.toISOString().slice(0, 10) : undefined;
}

export function quotationExpiry(validUntil, today = manilaDate()) {
  const remaining = quotationDaysBetween(today, validUntil);
  if (remaining === undefined) return 'Unavailable';
  if (remaining < 0) return 'Expired';
  if (remaining === 0) return 'Expires Today';
  return remaining <= QUOTATION_EXPIRY_WARNING_DAYS ? 'Expiring Soon' : 'Valid';
}

export function quotationRevisionState(requests, quotationId) {
  if (!quotationId) return undefined;
  const match = requests?.filter(request => String(request.quotationId) === String(quotationId));
  if (match?.some(request => request.status === 'pending')) return 'requested';
  if (match?.some(request => request.status === 'approved' && !Number(request.fulfilled ?? 0))) return 'preparing';
}
