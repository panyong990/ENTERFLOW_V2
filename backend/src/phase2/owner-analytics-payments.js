import { ok, read } from './core.js';

import {
  buildOwnerPaymentReport,
  resolvePaymentPeriod
} from './owner-payments-calculation.js';

import { readOwnerFinancialSource } from './financial-report-source.js';
export { readOwnerFinancialSource, decodeOwnerPaymentRows } from './financial-report-source.js';

function positiveInteger(value, fallback, max) {
  if (value === undefined) return fallback;

  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value)
  ) return null;

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) &&
    parsed <= max
      ? parsed
      : null;
}

export function validateOwnerPaymentsQuery(
  query = {},
  now = new Date()
) {
  if (
    !query ||
    typeof query !== 'object' ||
    Array.isArray(query) ||
    Object.keys(query).some(key =>
      ![
        'month',
        'section',
        'page',
        'pageSize',
        'clientId',
        'receivableStatus',
        'search'
      ].includes(key)
    )
  ) return null;

  const month = query.month ??
    new Date(now.getTime() + 8 * 3600000)
      .toISOString().slice(0,7);

  try {
    resolvePaymentPeriod(month, now);
  } catch {
    return null;
  }

  const section = query.section ?? 'clients';

  if (
    !['clients','invoices','payments']
      .includes(section)
  ) return null;

  const page = positiveInteger(
    query.page,1,1000000
  );

  const pageSize = positiveInteger(
    query.pageSize,15,100
  );

  if (page === null || pageSize === null) {
    return null;
  }

  const clientId = query.clientId ?? null;

  if (
    clientId !== null &&
    (
      section === 'clients' ||
      typeof clientId !== 'string' ||
      !/^[1-9]\d{0,19}$/.test(clientId)
    )
  ) return null;

  const receivableStatus = query.receivableStatus;

  if (
    receivableStatus !== undefined &&
    (
      section !== 'invoices' ||
      ![
        'overdue',
        'not_yet_due',
        'awaiting_due_date',
        'unverified'
      ].includes(receivableStatus)
    )
  ) return null;

  if (
    query.search !== undefined &&
    (
      typeof query.search !== 'string' ||
      query.search.length > 100 ||
      !query.search.trim()
    )
  ) return null;

  const search = query.search?.trim();

  return {
    month,
    section,
    page,
    pageSize,
    clientId,
    ...(search !== undefined ? { search } : {}),
    ...(receivableStatus !== undefined
      ? { receivableStatus }
      : {})
  };
}

export function presentOwnerPaymentReport(
  report,
  query
) {
  const {
    clientAccounts,
    invoiceRecords,
    paymentTransactions,
    ...summary
  } = report;

  let records = {
    clients:clientAccounts,
    invoices:invoiceRecords,
    payments:paymentTransactions
  }[query.section];

  if (query.clientId !== null) {
    records = records.filter(
      r => r.clientId === query.clientId
    );
  }

  if (query.receivableStatus !== undefined) {
    records = records.filter(
      r => r.receivableStatus === query.receivableStatus
    );
  }

  if (query.search !== undefined) {
    const term = query.search.toLowerCase();

    records = records.filter(record => {
      const values = [record.clientName];

      if (record.invoiceId) {
        values.push(
          'INV-' + String(record.invoiceId).padStart(3,'0')
        );
      }

      return values.some(value =>
        String(value ?? '').toLowerCase().includes(term)
      );
    });
  }

  const offset =
    (query.page - 1) * query.pageSize;

  return {
    ...summary,

    records: {
      section:query.section,
      clientId:query.clientId,
      ...(query.search !== undefined
        ? { search:query.search }
        : {}),
      ...(query.receivableStatus !== undefined
        ? { receivableStatus:query.receivableStatus }
        : {}),
      total:records.length,
      page:query.page,
      pageSize:query.pageSize,

      items:records.slice(
        offset,
        offset + query.pageSize
      )
    }
  };
}

export function createOwnerPaymentsService({
  db,
  clock = () => new Date()
}) {
  return {
    report(query = {}) {
      const valid = validateOwnerPaymentsQuery(
        query,
        clock()
      );

      if (!valid) {
        return Promise.resolve({
          success:false,
          code:'VALIDATION_ERROR'
        });
      }

      return read(db,async connection => {
        // One SELECT statement provides a coherent
        // financial record set without mutations.

        const source =
          await readOwnerFinancialSource(connection);

        const result = buildOwnerPaymentReport({
          month:valid.month,
          now:clock(),
          ...source
        });

        return ok(
          presentOwnerPaymentReport(
            result,
            valid
          )
        );
      });
    }
  };
}
