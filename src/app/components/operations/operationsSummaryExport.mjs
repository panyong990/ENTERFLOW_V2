const count = value =>
  Number.isSafeInteger(value) && value >= 0
    ? String(value)
    : "Unavailable";

const coverage = value =>
  value === true ? "Complete"
    : value === false ? "Partial"
    : "Unavailable";

const cell = value => `"${String(value).replaceAll('"', '""')}"`;

export function buildOperationsSummaryCsv(data, exportedAt = new Date()) {
  if (!data || !data.metrics) {
    throw new Error("Operational data is unavailable.");
  }

  const metrics = data.metrics;

  const rows = [
    ["Operations Operational Summary", ""],
    ["Export generated at (UTC)", exportedAt.toISOString()],
    ["Scope", "Current displayed operational snapshot"],
    ["Metric", "Value"],
    ["Active orders", count(metrics.activeOrders)],
    ["Production job orders", count(metrics.productionJobs)],
    ["Inventory alerts", count(metrics.inventoryAlerts)],
    ["Active deliveries", count(metrics.activeDeliveries)],
    ["Inventory coverage", coverage(data.inventory?.complete)],
    ["Unverified inventory items", count(data.inventory?.unverifiedItems)],
    ["Open issue coverage", coverage(data.issues?.openComplete)],
    ["Recently resolved issue coverage", coverage(data.issues?.resolvedComplete)]
  ];

  return rows.map(row => row.map(cell).join(",")).join("\r\n") + "\r\n";
}