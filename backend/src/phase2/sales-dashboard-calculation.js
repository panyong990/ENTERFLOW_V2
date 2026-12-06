import { buildOwnerPaymentReport } from './owner-payments-calculation.js';

const localDate = now => new Date(now.getTime() + 8 * 3600000).toISOString().slice(0,10);

export function buildSalesCollections(source, now) {
  const month = localDate(now).slice(0,7);
  // Reuse the exact-decimal eligibility and cutoff contract used by CEO.
  const current = buildOwnerPaymentReport({ ...source, now, month });
  const monthlyVerifiedRevenue = Array.from({ length: 6 }, (_, index) => {
    const date = new Date(month + '-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth() - 5 + index);
    const key = date.toISOString().slice(0,7);
    const report = key === month ? current : buildOwnerPaymentReport({ ...source, now, month: key });
    return { month: key, amount: report.monthlySummary.paymentsApplied };
  });
  return {
    reportingMonth: month,
    currentMonthVerifiedRevenue: current.monthlySummary.paymentsApplied,
    verifiedRevenue: current.overallPosition.totalPaid,
    monthlyVerifiedRevenue
  };
}

export function verifiedReceiptRows(records, now) {
  const ids = new Set(), verified = [];
  for (const row of records) {
    const validId = value => typeof value === 'string' && /^[1-9]\d*$/.test(value);
    if (!validId(row.id) || ids.has(row.id) || String(row.eventCount) !== '1' ||
        !validId(row.quotationId) || !validId(row.inquiryId) ||
        row.eventQuotationId !== row.quotationId || row.eventInquiryId !== row.inquiryId) {
      throw new Error('Unverified PO receipt evidence');
    }
    ids.add(row.id);
    const stamp = row.receivedAt?.replace(/\.(\d{3})\d{3}Z$/, '.$1Z');
    const time = typeof stamp === 'string' ? Date.parse(stamp) : NaN;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(stamp) ||
        !Number.isFinite(time) || new Date(time).toISOString() !== stamp) {
      throw new Error('Invalid PO receipt timestamp');
    }
    if (time > now.getTime()) continue;
    verified.push({ ...row, date: localDate(new Date(time)) });
  }
  return verified;
}

export function buildWeeklySubmissions(records, now) {
  const today = localDate(now);
  const monday = new Date(today + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const weekStart = monday.toISOString().slice(0,10);
  const counts = new Map();
  for (const {date: day} of verifiedReceiptRows(records, now)) {
    if (day >= weekStart && day <= today) counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  return {
    weekStart, asOfDate: today,
    weeklyOrders: [...counts].sort(([a],[b]) => a.localeCompare(b)).map(([date,orders]) => ({date,orders}))
  };
}
