const fail = () => { throw new Error('Sales dashboard data is unavailable. Retry to load a verified response.'); };
const count = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const money = value => typeof value === 'string' && /^\d+\.\d{2}$/.test(value) && Number.isFinite(Number(value));
const cents = value => BigInt(value.replace('.', ''));
const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10) === value;

export function validateSalesDashboard(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail();
  for (const key of ['pendingInquiries','quotationsSent','purchaseOrdersReceived','activePurchaseOrders']) {
    if (!count(value[key])) fail();
  }
  if (!money(value.verifiedRevenue) || !money(value.currentMonthVerifiedRevenue) ||
      value.timezone !== 'Asia/Manila' || typeof value.generatedAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.generatedAt) ||
      !Number.isFinite(Date.parse(value.generatedAt))) fail();
  if (new Date(value.generatedAt).toISOString() !== value.generatedAt) fail();
  const today = new Date(Date.parse(value.generatedAt) + 8 * 3600000).toISOString().slice(0,10);
  const monday = new Date(today + 'T00:00:00Z');
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  if (value.reportingMonth !== today.slice(0,7) || value.asOfDate !== today ||
      value.weekStart !== monday.toISOString().slice(0,10)) fail();
  if (!Array.isArray(value.monthlyVerifiedRevenue) || value.monthlyVerifiedRevenue.length !== 6) fail();
  let sum = 0n;
  value.monthlyVerifiedRevenue.forEach((row,index) => {
    const expected = new Date(value.reportingMonth + '-01T00:00:00Z');
    expected.setUTCMonth(expected.getUTCMonth() - 5 + index);
    if (!row || row.month !== expected.toISOString().slice(0,7) || !money(row.amount)) fail();
    sum += cents(row.amount);
  });
  if (value.monthlyVerifiedRevenue[5].amount !== value.currentMonthVerifiedRevenue ||
      sum > cents(value.verifiedRevenue)) fail();
  if (!Array.isArray(value.weeklyOrders) || !Array.isArray(value.productionStages)) fail();
  const dates = new Set(), stages = new Set();
  let orders = 0;
  for (const row of value.weeklyOrders) {
    if (!row || !date(row.date) || row.date < value.weekStart || row.date > today ||
        dates.has(row.date) || !count(row.orders)) fail();
    dates.add(row.date); orders += row.orders;
  }
  if (!count(orders) || orders > value.purchaseOrdersReceived) fail();
  for (const row of value.productionStages) {
    if (!row || !['prepared','in_production','ready_for_dispatch'].includes(row.status) ||
        stages.has(row.status) || !count(row.total)) fail();
    stages.add(row.status);
  }
  return value;
}
