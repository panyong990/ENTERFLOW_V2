import { ok, read, rows } from './core.js';
import { resolveAnalyticsPeriod } from './owner-analytics.js';
import { jobOrderReferenceSql } from './job-order-reference.js';

const invoiceRef = `
  CONCAT(
    'INV-',
    LPAD(
      CAST(v.invoice_id AS CHAR),
      GREATEST(3,CHAR_LENGTH(CAST(v.invoice_id AS CHAR))),
      '0'
    )
  )
`;

const clientJoins = `
  LEFT JOIN quotation q ON q.quotation_id=p.quotation_id
  LEFT JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  LEFT JOIN client c ON c.client_id=i.client_id
`;

const invoiceFrom = `
  FROM sales_invoice v
  LEFT JOIN purchase_order p ON p.po_id=v.po_id
  ${clientJoins}
`;

const jobFrom = `
  FROM job_order j
  LEFT JOIN purchase_order p ON p.po_id=j.po_id
  ${clientJoins}
`;

const paymentBalance = `
  GREATEST(
    v.total_amount - COALESCE((
      SELECT SUM(t.amount)
      FROM payment_transaction t
      WHERE t.invoice_id=v.invoice_id
        AND t.approval_status='approved'
    ),0),0
  )
`;

const invoiceStatus =
  "v.status IN ('issued','partially_paid','paid')";

const activeJob = `
  j.archived_at IS NULL
  AND j.completed_at IS NULL
  AND j.status IN ('prepared','in_production')
`;

const invoices = `
  SELECT CAST(v.invoice_id AS CHAR) id,
         ${invoiceRef} reference,
         c.company_name clientName,
         v.status,
         DATE_FORMAT(v.invoice_date,'%Y-%m-%d') recordDate,
         DATE_FORMAT(v.due_date,'%Y-%m-%d') dueDate,
         CAST(v.total_amount AS CHAR) amount,
         CAST(${paymentBalance} AS CHAR) balance
  ${invoiceFrom}
`;

const jobs = `
  SELECT CAST(j.jo_id AS CHAR) id,
         ${jobOrderReferenceSql()} reference,
         c.company_name clientName,
         j.status,
         DATE_FORMAT(j.jo_date,'%Y-%m-%d') recordDate,
         DATE_FORMAT(j.due_date,'%Y-%m-%d') dueDate,
         DATE_FORMAT(
           j.completed_at + INTERVAL 8 HOUR,
           '%Y-%m-%d %H:%i:%s'
         ) completedAt
  ${jobFrom}
`;

const shipments = `
  SELECT CAST(d.delivery_id AS CHAR) id,
         ${jobOrderReferenceSql()} reference,
         c.company_name clientName,
         dm.method_name deliveryMethod,
         d.status,
         DATE_FORMAT(d.dispatch_date,'%Y-%m-%d') dispatchedOn,
         DATE_FORMAT(d.delivered_date,'%Y-%m-%d') deliveredOn,
         DATE_FORMAT(d.estimated_delivery_date,'%Y-%m-%d') estimatedOn
  FROM delivery d
  LEFT JOIN job_order j ON j.jo_id=d.jo_id
  LEFT JOIN purchase_order p ON p.po_id=j.po_id
  ${clientJoins}
  LEFT JOIN delivery_method dm
    ON dm.delivery_method_id=d.delivery_method_id
`;

function queries(period) {
  const dates = [period.start,period.endExclusive];

  return {
    invoicedSales: {
      sql: `${invoices}
        WHERE ${invoiceStatus}
          AND v.invoice_date >= ?
          AND v.invoice_date < ?`,
      params: dates,
      scope: 'period',
      sumField: 'amount'
    },

    verifiedCollections: {
      sql: `
        SELECT CAST(t.payment_id AS CHAR) id,
               ${invoiceRef} reference,
               c.company_name clientName,
               t.transaction_type paymentType,
               t.approval_status status,
               DATE_FORMAT(t.date_paid,'%Y-%m-%d') recordDate,
               CAST(t.amount AS CHAR) amount
        FROM payment_transaction t
        LEFT JOIN sales_invoice v ON v.invoice_id=t.invoice_id
        LEFT JOIN purchase_order p ON p.po_id=v.po_id
        ${clientJoins}
        WHERE t.approval_status='approved'
          AND t.date_paid >= ?
          AND t.date_paid < ?`,
      params: dates,
      scope: 'period',
      sumField: 'amount'
    },

    outstandingReceivables: {
      sql: `${invoices}
        WHERE ${invoiceStatus}
          AND ${paymentBalance} > 0`,
      params: [],
      scope: 'live',
      sumField: 'balance'
    },

    overdueReceivables: {
      sql: `${invoices}
        WHERE ${invoiceStatus}
          AND ${paymentBalance} > 0
          AND v.due_date IS NOT NULL
          AND v.due_date < ?`,
      params: [period.today],
      scope: 'live',
      sumField: 'balance'
    },

    activeJobs: {
      sql: `${jobs} WHERE ${activeJob}`,
      params: [],
      scope: 'live'
    },

    overdueJobs: {
      sql: `${jobs}
        WHERE ${activeJob}
          AND j.due_date IS NOT NULL
          AND j.due_date < ?`,
      params: [period.today],
      scope: 'live'
    },

    completedJobs: {
      sql: `${jobs}
        WHERE j.archived_at IS NULL
          AND j.status <> 'cancelled'
          AND j.completed_at >= CAST(? AS DATE) - INTERVAL 8 HOUR
          AND j.completed_at < CAST(? AS DATE) - INTERVAL 8 HOUR
          AND j.completed_at <= UTC_TIMESTAMP(3)`,
      params: dates,
      scope: 'period'
    },

    readyForDispatchJobs: {
      sql: `${jobs}
        WHERE j.archived_at IS NULL
          AND j.status='ready_for_dispatch'
          AND j.completed_at IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM delivery d
            WHERE d.jo_id=j.jo_id
              AND d.status='pending'
          )`,
      params: [],
      scope: 'live'
    },

    inTransitShipments: {
      sql: `${shipments} WHERE d.status='in_transit'`,
      params: [],
      scope: 'live'
    },

    deliveredShipments: {
      sql: `${shipments}
        WHERE d.status IN ('delivered','picked_up')
          AND d.delivered_date >= ?
          AND d.delivered_date < ?`,
      params: dates,
      scope: 'period'
    },

    unresolvedShortages: {
      sql: `
        SELECT CAST(m.report_id AS CHAR) id,
               ${jobOrderReferenceSql()} reference,
               c.company_name clientName,
               rm.material_name materialName,
               CAST(m.qty_needed AS CHAR) quantityNeeded,
               m.status,
               DATE_FORMAT(
                 m.reported_at + INTERVAL 8 HOUR,
                 '%Y-%m-%d %H:%i:%s'
               ) reportedAt
        FROM material_shortage_report m
        JOIN job_order j ON j.jo_id=m.jo_id
        LEFT JOIN purchase_order p ON p.po_id=j.po_id
        ${clientJoins}
        LEFT JOIN raw_material rm
          ON rm.material_id=m.raw_material_id
        WHERE ${activeJob}
          AND NOT (
            m.status='resolved'
            AND m.resolved_at IS NOT NULL
          )`,
      params: [],
      scope: 'live'
    }
  };
}

function positiveInteger(value,defaultValue,max) {
  if (value === undefined) return defaultValue;

  if (
    typeof value !== 'string' ||
    !/^[1-9]\d*$/.test(value)
  ) return null;

  const parsed = Number(value);

  return Number.isSafeInteger(parsed) && parsed <= max
    ? parsed
    : null;
}

export function createOwnerAnalyticsDetailsService({
  db,
  clock = () => new Date()
}) {
  return {
    details(query = {}) {
      const invalid = () => Promise.resolve({
        success:false,
        code:'VALIDATION_ERROR'
      });

      if (
        !query ||
        typeof query !== 'object' ||
        Array.isArray(query) ||
        Object.keys(query).some(key =>
          !['metric','month','page','pageSize'].includes(key)
        )
      ) return invalid();

      const now = clock();

      const period = resolveAnalyticsPeriod(
        {month:query.month},now
      );

      const page = positiveInteger(query.page,1,1000000);
      const pageSize = positiveInteger(query.pageSize,15,100);

      if (!period || page === null || pageSize === null) {
        return invalid();
      }

      const definitions = queries(period);

      if (
        typeof query.metric !== 'string' ||
        !Object.hasOwn(definitions,query.metric)
      ) return invalid();

      const definition = definitions[query.metric];

      return read(db,async c => {
        const sum = definition.sumField
          ? `CAST(COALESCE(SUM(CAST(${definition.sumField} AS DECIMAL(30,2))),0) AS CHAR)`
          : 'NULL';

        const sql = `
          WITH matched AS (
            ${definition.sql}
          ),
          totals AS (
            SELECT COUNT(*) total,
                   ${sum} metricTotal
            FROM matched
          ),
          page_rows AS (
            SELECT *
            FROM matched
            ORDER BY CAST(id AS UNSIGNED) DESC
            LIMIT ? OFFSET ?
          )
          SELECT totals.total,
                 totals.metricTotal,
                 page_rows.*
          FROM totals
          LEFT JOIN page_rows ON 1=1
          ORDER BY CAST(page_rows.id AS UNSIGNED) DESC
        `;

        const records = await rows(c,sql,[
          ...definition.params,
          String(pageSize),
          String((page-1)*pageSize)
        ]);

        if (!records.length) {
          throw new Error('Missing details aggregate');
        }

        const total = Number(records[0].total);

        if (!Number.isSafeInteger(total) || total < 0) {
          throw new Error('Invalid details count');
        }

        const items = records
          .filter(row => row.id != null)
          .map(({total,metricTotal,...record}) => record);

        return ok({
          metric:query.metric,
          period,
          scope:definition.scope,
          generatedAt:now.toISOString(),
          total,
          metricTotal:records[0].metricTotal ?? total,
          page,
          pageSize,
          items
        });
      });
    }
  };
}
