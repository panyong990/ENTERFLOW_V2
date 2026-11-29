const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
const zonedTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
const businessDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric',
});
const manilaTimestamp = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric',
  hour: 'numeric', minute: '2-digit', hour12: true,
});

export function formatWorkflowDate(value, unavailable = 'Date unavailable') {
  // mysql2 can serialize SQL DATE fields as UTC-midnight ISO strings.
  const day = typeof value === 'string' && (dateOnly.test(value) || zonedTimestamp.test(value))
    ? value.slice(0, 10) : null;
  if (!day) return unavailable;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day ? businessDate.format(date) : unavailable;
}

export function formatWorkflowTimestamp(value, unavailable = 'Date unavailable') {
  if (typeof value !== 'string') return unavailable;
  if (dateOnly.test(value)) return formatWorkflowDate(value, unavailable);
  if (!zonedTimestamp.test(value) || !formatWorkflowDate(value, '')) return unavailable;
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? manilaTimestamp.format(instant).replace(' at ', ', ') : unavailable;
}

export function purchaseOrderFileUploadedAt(purchaseOrder, file) {
  if (!file || !file.id || !purchaseOrder?.id || file.purchaseOrderId !== purchaseOrder.id) return null;
  // Before submittedAt was added, the PO-level uploadedAt could be the PO creation time.
  return file.uploadedAt ?? (purchaseOrder.submittedAt !== undefined &&
    purchaseOrder.fileId != null && file.id === String(purchaseOrder.fileId) ? purchaseOrder.uploadedAt ?? null : null);
}
