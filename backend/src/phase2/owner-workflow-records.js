import { inquiryReference } from './inquiry-reference.js';
import { readOwnerInquirySummary } from './owner-inquiry-summary.js';

export const workflowStatusIds = Object.freeze([
  'awaitingQuotation',
  'quotationSent',
  'quotationAccepted',
  'quotationRejected',
  'quotationExpired',
  'revisionRequested',
  'revisionPreparing',
  'awaitingPOVerification',
  'poReceived',
  'poRejected',
  'invoiceSent',
  'awaitingPaymentVerification',
  'downpaymentVerified',
  'fullPaymentVerified',
  'jobOrder',
  'inProduction',
  'readyForDispatch',
  'outForDelivery',
  'delivered',
  'balanceDue',
  'cancellationRequested',
  'cancelled',
  'unavailable'
]);

const unavailable = () => ({
  id: 'unavailable',
  label: 'STATUS UNAVAILABLE'
});

export async function readWorkflowInquiryRecords({
  connection,
  report,
  source,
  filters,
  loadSummary = readOwnerInquirySummary
}) {
  const collections = report.recordCollections;

  // Preserve inquiries with activity during the selected
  // reporting period, even if created in an earlier month.
  const inquiryIds = new Set([
    ...collections.inquiries.map(row => row.id),
    ...collections.quotations.map(row => row.inquiryId),
    ...collections.purchaseOrders.map(row => row.inquiryId)
  ]);

  const inquiries = new Map(
    source.inquiries.map(row => [row.id, row])
  );

  let records = [...inquiryIds].map(id => {
    const row = inquiries.get(id);

    if (!row)
      throw new Error('Missing linked inquiry');

    return {
      id,
      clientId: row.clientId,
      clientName: row.clientName,
      inquiryReference: inquiryReference(id),
      currentStatus: row.status ?? null,
      submittedAt: row.createdAt
    };
  });

  const unfilteredTotal = records.length;

  if (filters.search) {
    const term = filters.search.toLowerCase();

    records = records.filter(row =>
      [row.inquiryReference, row.clientName]
        .some(value =>
          String(value ?? '').toLowerCase().includes(term)
        )
    );
  }

  records.sort((a,b) =>
    b.submittedAt.localeCompare(a.submittedAt) ||
    (BigInt(a.id) > BigInt(b.id) ? -1 :
      BigInt(a.id) < BigInt(b.id) ? 1 : 0)
  );

  async function enrich(row) {
    const result = await loadSummary(connection, row.id);

    const status = result.success
      ? result.data?.status
      : null;

    return {
      ...row,
      workflowStatus:
        status && workflowStatusIds.includes(status.id) &&
        typeof status.label === 'string'
          ? status
          : unavailable()
    };
  }

  const offset = (filters.page - 1) * filters.pageSize;
  let items;
  let total;

  if (filters.status) {
    // Filter before pagination, never only on the visible page.
    // Fail explicitly rather than silently truncate a large scan.
    if (records.length > 250)
      throw new Error('Workflow filter scan exceeds safe limit');

    const matching = [];

    for (const row of records) {
      const enriched = await enrich(row);

      if (enriched.workflowStatus.id === filters.status)
        matching.push(enriched);
    }

    total = matching.length;
    items = matching.slice(offset, offset + filters.pageSize);

  } else {
    total = records.length;
    items = [];

    for (const row of records.slice(
      offset, offset + filters.pageSize
    )) {
      items.push(await enrich(row));
    }
  }

  const { recordCollections, ...summary } = report;

  return {
    ...summary,
    records: {
      section: 'inquiries',
      statusBasis: 'workflow_status',
      ...(filters.search ? {search: filters.search} : {}),
      ...(filters.status ? {status: filters.status} : {}),
      total,
      unfilteredTotal,
      page: filters.page,
      pageSize: filters.pageSize,
      items
    }
  };
}
