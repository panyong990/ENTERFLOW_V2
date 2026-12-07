
import {
  resolveOrderWorkflow,
  normalizeClientStage
} from '../../../shared/orderWorkflowStatus.mjs';

import {
  quotationRevisionState
} from '../../../shared/quotationValidity.mjs';

import { ok, fail, rows } from './core.js';
import { createPhase2Reads } from './reads.js';

function amount(value) {
  if (value == null) return null;
  const text = String(value);
  return /^-?[0-9]+(?:[.][0-9]{1,2})?$/.test(text)
    ? text : null;
}

function group(label, records, project, unavailable=false) {
  if (unavailable || !Array.isArray(records)) {
    return {
      label, items: [], total: 0, unavailable: true
    };
  }

  return {
    label,
    items: records.slice(0,10).map(project),
    total: records.length,
    unavailable: false
  };
}

function workflowStatus(d) {
  const requiredSections = [
    'quotations',
    'purchaseOrder',
    'jobOrders',
    'deliveries',
    'invoices',
    'payments'
  ];

  const unavailable = new Set(
    d.unavailableSections ?? []
  );

  if (
    requiredSections.some(key =>
      unavailable.has(key) ||
      !Object.hasOwn(d, key)
    ) ||
    ['quotations','jobOrders','deliveries','invoices','payments']
      .some(key => !Array.isArray(d[key]))
  ) {
    return {
      id: 'unavailable',
      label: 'STATUS UNAVAILABLE'
    };
  }

  const latest = d.quotations.at(-1);
  const po = d.purchaseOrder;

  const inquiry = {
    archived: Boolean(d.archivedAt),
    archiveReason: d.archiveReason,
    pendingCancellation: d.pendingCancellation,
    stage: normalizeClientStage(d.stageLabel),
    publicStage: d.stageLabel ?? 'Stage unavailable',
    quotationStatus: latest?.isLatestRevision === false
      ? 'superseded'
      : d.latestQuotationStatus ?? latest?.status,
    quotationIsLatestRevision: latest?.isLatestRevision,
    quotationDecision: latest?.decision ??
      (['accepted','rejected'].includes(latest?.status)
        ? latest.status : null),
    quotationRevisionState:
      quotationRevisionState(d.revisionRequests, latest?.id),
    quotationDoc: latest
      ? { validUntil: latest.validUntil }
      : undefined,
    revisionRequests: d.revisionRequests,
    poFileName: po?.files?.[0]?.originalFilename,
    poStatus:
      po?.status === 'validated' ? 'Approved' :
      po?.status === 'rejected' ? 'Rejected' :
      ['received','pending'].includes(po?.status)
        ? 'Pending Sales Review' : undefined,
    source: {
      quotations: d.quotations,
      purchaseOrder: po,
      jobOrders: d.jobOrders,
      shipments: d.deliveries,
      invoices: d.invoices,
      payments: d.payments
    }
  };

  const status = resolveOrderWorkflow(inquiry, {
    poReviewStatus: value => value.poStatus
  });

  return {
    id: status.id,
    label: status.label
  };
}

export async function readOwnerInquirySummary(
  connection, inquiryId
) {
  if (
    typeof inquiryId !== 'string' ||
    !/^[1-9][0-9]{0,19}$/.test(inquiryId) ||
    BigInt(inquiryId) > 18446744073709551615n
  ) return fail('VALIDATION_ERROR');

  const matches = await rows(connection,
    'SELECT CAST(client_id AS CHAR) clientId FROM inquiry WHERE inquiry_id=?',
    [inquiryId]
  );

  if (matches.length !== 1)
    return fail('NOT_FOUND');

  const clientId = matches[0].clientId;

  if (!clientId) return fail('SERVICE_UNAVAILABLE');

  // Internal scoped read only. No client authentication
  // impersonation, and no client route permission changes.
  const reader = createPhase2Reads({
    db: {
      getConnection: async () => ({
        execute: connection.execute.bind(connection),
        release() {}
      })
    },
    clientId
  });

  const result = await reader.detail(inquiryId);

  if (!result.success) return result;

  const d = result.data;

  const unavailable = new Set(d.unavailableSections ?? []);

  const quotations = Array.isArray(d.quotations)
    ? d.quotations : [];

  const po = d.purchaseOrder ?? null;

  const submissions = po
    ? Array.isArray(po.submissions)
      ? po.submissions : [po]
    : [];

  const invoiceUnavailable =
    unavailable.has('invoices') ||
    !Array.isArray(d.invoices);

  const invoices = invoiceUnavailable
    ? []
    : d.invoices.filter(i =>
        ['issued','partially_paid','paid'].includes(i.status)
      );

  const invoiceSummaries = invoices.map(i => ({
    id: String(i.id),
    reference: i.reference ?? null,
    amount: amount(i.amount),
    verifiedAmount: amount(i.verifiedAmount),
    outstandingAmount: amount(i.outstandingAmount)
  }));

  const linkedInvoices = po
    ? invoices.filter(i => i.purchaseOrderId === po.id)
    : [];

  let value = null;

  if (linkedInvoices.length === 1) {
    value = {
      label: 'Invoice Value',
      amount: amount(linkedInvoices[0].amount)
    };
  } else if (
    linkedInvoices.length === 0 &&
    !invoiceUnavailable &&
    !unavailable.has('quotations') &&
    !unavailable.has('purchaseOrder')
  ) {
    const selectedQuotes = po
      ? quotations.filter(q => q.id === po.acceptedQuotationId)
      : quotations.filter(q => q.isLatestRevision === true);

    if (selectedQuotes.length === 1) {
      value = {
        label: 'Quotation Value',
        amount: amount(selectedQuotes[0].totalAmount)
      };
    }
  }

  return ok({
    inquiryId,
    status: workflowStatus(d),
    value,
    invoiceUnavailable,
    invoices: invoiceSummaries,
    groups: [
      group('Product Summary', d.items, item => ({
        id: String(item.id),
        name: item.filterName ?? null,
        quantity: item.quantity == null
          ? null : String(item.quantity)
      })),
      group('Quotations', d.quotations, q => ({
        id: String(q.id),
        reference: q.revisionDisplayReference ??
          q.displayReference ?? q.reference
      }), unavailable.has('quotations')),
      group('Purchase Orders', submissions, p => ({
        id: String(p.id),
        reference: (p.businessReference ?? p.reference) +
          (submissions.length > 1
            ? ' - Submission ' + p.submissionNumber : '')
      }), unavailable.has('purchaseOrder') ||
          !Object.hasOwn(d,'purchaseOrder')),
      group('Invoices', invoiceSummaries, i => ({
        id: i.id,
        reference: i.reference
      }), invoiceUnavailable),
      group('Job Orders', d.jobOrders, j => ({
        id: String(j.id),
        reference: j.reference
      }), unavailable.has('jobOrders'))
    ]
  });
}
