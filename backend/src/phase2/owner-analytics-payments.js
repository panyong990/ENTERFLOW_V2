import { ok, read, rows } from './core.js';

import {
  buildOwnerPaymentReport,
  resolvePaymentPeriod
} from './owner-payments-calculation.js';

const MAX_RECORDS = 10000;

const FINANCIAL_RECORDS_SQL = `
WITH invoice_events AS (
  SELECT
    subject_id,
    COUNT(*) eventCount,
    MIN(occurred_at) issuedAt,
    MIN(JSON_UNQUOTE(
      JSON_EXTRACT(after_value,'$.totalAmount')
    )) auditAmount
  FROM audit_event
  WHERE subject_type='sales_invoice'
    AND action='invoice.issued'
  GROUP BY subject_id
),
receipt_candidates AS (
  SELECT
    v.invoice_id,
    CASE
      WHEN COUNT(*)=1 AND SUM(
        CASE
          WHEN doc.storage_status='available'
            AND (
              SELECT COUNT(*)
              FROM audit_event e
              WHERE e.subject_type='signed_delivery_receipt'
                AND e.subject_id=sr.signed_dr_id
                AND e.action='delivery_receipt.signed'
            )=1
          THEN 1 ELSE 0
        END
      )=1
      THEN MIN(sr.received_at)
      ELSE NULL
    END cycleStartedAt
  FROM sales_invoice v
  JOIN job_order j ON j.po_id=v.po_id
  JOIN delivery d ON d.jo_id=j.jo_id
  JOIN delivery_receipt dr ON dr.delivery_id=d.delivery_id
  JOIN signed_delivery_receipt sr
    ON sr.delivery_receipt_id=dr.delivery_receipt_id
  LEFT JOIN document doc ON doc.document_id=sr.document_id
  WHERE v.delivered_date IS NOT NULL
    AND DATE(sr.received_at)=v.delivered_date
  GROUP BY v.invoice_id
),
payment_events AS (
  SELECT
    subject_id,
    COUNT(*) eventCount,
    MIN(JSON_UNQUOTE(
      JSON_EXTRACT(after_value,'$.amount')
    )) auditAmount
  FROM audit_event
  WHERE subject_type='payment_transaction'
    AND action='payment.confirmed'
  GROUP BY subject_id
)

SELECT
  'invoice' kind,
  JSON_OBJECT(
    'id',CAST(v.invoice_id AS CHAR),
    'poId',CAST(v.po_id AS CHAR),
    'clientId',CAST(i.client_id AS CHAR),
    'clientName',c.company_name,
    'amount',CAST(v.total_amount AS CHAR),
    'status',v.status,
    'dueOn',DATE_FORMAT(v.due_date,'%Y-%m-%d'),
    'cycleStartedOn',
      DATE_FORMAT(v.delivered_date,'%Y-%m-%d'),
    'cycleStartedAt',CONCAT(
      LEFT(DATE_FORMAT(
        rc.cycleStartedAt,'%Y-%m-%dT%H:%i:%s.%f'
      ),23),'Z'
    ),
    'issuedAt',CONCAT(
      LEFT(DATE_FORMAT(
        ie.issuedAt,'%Y-%m-%dT%H:%i:%s.%f'
      ),23),'Z'
    ),
    'eventCount',CAST(
      COALESCE(ie.eventCount,0) AS CHAR
    ),
    'auditAmount',ie.auditAmount
  ) payload
FROM sales_invoice v
LEFT JOIN purchase_order po
  ON po.po_id=v.po_id
LEFT JOIN quotation q
  ON q.quotation_id=po.quotation_id
LEFT JOIN inquiry i
  ON i.inquiry_id=q.inquiry_id
LEFT JOIN client c
  ON c.client_id=i.client_id
LEFT JOIN invoice_events ie
  ON ie.subject_id=v.invoice_id
LEFT JOIN receipt_candidates rc
  ON rc.invoice_id=v.invoice_id

UNION ALL

SELECT
  'payment' kind,
  JSON_OBJECT(
    'id',CAST(p.payment_id AS CHAR),
    'invoiceId',CAST(p.invoice_id AS CHAR),
    'amount',CAST(p.amount AS CHAR),
    'status',p.approval_status,
    'paymentType',p.transaction_type,
    'approvedAt',CONCAT(
      LEFT(DATE_FORMAT(
        p.approved_at,'%Y-%m-%dT%H:%i:%s.%f'
      ),23),'Z'
    ),
    'eventCount',CAST(
      COALESCE(pe.eventCount,0) AS CHAR
    ),
    'auditAmount',pe.auditAmount
  ) payload
FROM payment_transaction p
LEFT JOIN payment_events pe
  ON pe.subject_id=p.payment_id

UNION ALL

SELECT
  'guard' kind,
  JSON_OBJECT(
    'invalidEvents',CAST(COUNT(*) AS CHAR)
  ) payload
FROM audit_event e
WHERE (
  e.subject_type='sales_invoice'
  AND (
    e.action NOT IN (
      'invoice.issued',
      'payment.official_receipt_issued'
    )
    OR NOT EXISTS (
      SELECT 1 FROM sales_invoice v
      WHERE v.invoice_id=e.subject_id
    )
  )
)
OR (
  e.subject_type='payment_transaction'
  AND (
    e.action<>'payment.confirmed'
    OR NOT EXISTS (
      SELECT 1 FROM payment_transaction p
      WHERE p.payment_id=e.subject_id
    )
  )
)
LIMIT 20002
`;

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function normalizeMoney(value) {
  requireValid(
    typeof value === 'string' &&
    /^\d+(\.\d{1,2})?$/.test(value),
    'Invalid audit monetary value'
  );

  const [whole, fraction = ''] = value.split('.');

  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2,'0'));
}

function parsePayload(payload) {
  if (Buffer.isBuffer(payload)) {
    payload = payload.toString('utf8');
  }

  if (typeof payload === 'string') {
    payload = JSON.parse(payload);
  }

  requireValid(
    payload &&
    typeof payload === 'object' &&
    !Array.isArray(payload),
    'Invalid financial record payload'
  );

  return payload;
}

export function decodeOwnerPaymentRows(records) {
  requireValid(
    Array.isArray(records) &&
    records.length <= MAX_RECORDS * 2 + 1,
    'Financial record limit exceeded'
  );

  const invoices = [];
  const payments = [];

  let guards = 0;

  for (const record of records) {
    const payload = parsePayload(record.payload);

    if (record.kind === 'guard') {
      guards++;

      requireValid(
        String(payload.invalidEvents) === '0',
        'Unsupported historical financial events'
      );

      continue;
    }

    requireValid(
      record.kind === 'invoice' ||
      record.kind === 'payment',
      'Unknown financial record kind'
    );

    requireValid(
      String(payload.eventCount) === '1',
      'Missing or duplicate financial audit event'
    );

    requireValid(
      normalizeMoney(payload.amount) ===
      normalizeMoney(payload.auditAmount),
      'Financial amount differs from audit history'
    );

    const {
      eventCount,
      auditAmount,
      ...data
    } = payload;

    if (record.kind === 'invoice') {
      invoices.push(data);
    } else {
      payments.push(data);
    }
  }

  requireValid(
    guards === 1,
    'Missing or duplicate financial history guard'
  );

  requireValid(
    invoices.length <= MAX_RECORDS &&
    payments.length <= MAX_RECORDS,
    'Financial record limit exceeded'
  );

  return { invoices, payments };
}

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

export async function readOwnerFinancialSource(connection) {
  const records = await rows(
    connection,
    FINANCIAL_RECORDS_SQL,
    []
  );

  return decodeOwnerPaymentRows(records);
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