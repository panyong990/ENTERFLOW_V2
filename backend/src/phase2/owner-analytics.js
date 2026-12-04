import { ok, read, one } from './core.js';

// Philippines reporting calendar.
// Stored SQL DATE fields retain their existing business-date meaning.
function philippinesDate(now) {
  return new Date(now.getTime() + 8 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
}

function nextDate(value) {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

export function resolveAnalyticsPeriod(query = {}, now = new Date()) {
  if (
    !query ||
    typeof query !== 'object' ||
    Array.isArray(query) ||
    Object.keys(query).some(key => key !== 'month')
  ) return null;

  const today = philippinesDate(now);
  const month = query.month ?? today.slice(0, 7);

  if (
    typeof month !== 'string' ||
    !/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(month) ||
    month > today.slice(0, 7)
  ) return null;

  const start = `${month}-01`;
  const nextMonth = new Date(`${start}T00:00:00Z`);
  nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);

  const endExclusive = month === today.slice(0, 7)
    ? nextDate(today)
    : nextMonth.toISOString().slice(0, 10);

  return { month, start, endExclusive, today };
}

const OVERVIEW_SQL = `
WITH bounds AS (
  SELECT CAST(? AS DATE) periodStart,
         CAST(? AS DATE) periodEnd,
         CAST(? AS DATE) today
),
approved_payments AS (
  SELECT invoice_id, SUM(amount) paid
  FROM payment_transaction
  WHERE approval_status='approved'
  GROUP BY invoice_id
),
invoice_balances AS (
  SELECT v.invoice_id,
         v.invoice_date,
         v.due_date,
         v.total_amount,
         GREATEST(
           v.total_amount - COALESCE(p.paid,0),0
         ) balance
  FROM sales_invoice v
  LEFT JOIN approved_payments p ON p.invoice_id=v.invoice_id
  WHERE v.status IN ('issued','partially_paid','paid')
),
active_jobs AS (
  SELECT jo_id,due_date
  FROM job_order
  WHERE archived_at IS NULL
    AND completed_at IS NULL
    AND status IN ('prepared','in_production')
)
SELECT
  CAST(COALESCE((
    SELECT SUM(total_amount)
    FROM invoice_balances
    WHERE invoice_date >= b.periodStart
      AND invoice_date < b.periodEnd
  ),0) AS CHAR) invoicedSales,

  CAST(COALESCE((
    SELECT SUM(amount)
    FROM payment_transaction
    WHERE approval_status='approved'
      AND date_paid >= b.periodStart
      AND date_paid < b.periodEnd
  ),0) AS CHAR) verifiedCollections,

  CAST(COALESCE((
    SELECT SUM(balance)
    FROM invoice_balances
  ),0) AS CHAR) outstandingReceivables,

  CAST(COALESCE((
    SELECT SUM(balance)
    FROM invoice_balances
    WHERE due_date IS NOT NULL
      AND due_date < b.today
  ),0) AS CHAR) overdueReceivables,

  (SELECT COUNT(*) FROM active_jobs) activeJobs,

  (SELECT COUNT(*) FROM active_jobs
    WHERE due_date IS NOT NULL
      AND due_date < b.today
  ) overdueJobs,

  (SELECT COUNT(*)
    FROM job_order j
    WHERE j.archived_at IS NULL
      AND j.status <> 'cancelled'
      AND j.completed_at >= b.periodStart - INTERVAL 8 HOUR
      AND j.completed_at < b.periodEnd - INTERVAL 8 HOUR
      AND j.completed_at <= UTC_TIMESTAMP(3)
  ) completedJobs,

  (SELECT COUNT(*)
    FROM material_shortage_report m
    JOIN active_jobs j ON j.jo_id=m.jo_id
    WHERE NOT (
      m.status='resolved' AND m.resolved_at IS NOT NULL
    )
  ) unresolvedShortages,

  (SELECT COUNT(*)
    FROM job_order j
    WHERE j.archived_at IS NULL
      AND j.status='ready_for_dispatch'
      AND j.completed_at IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM delivery d
        WHERE d.jo_id=j.jo_id
          AND d.status='pending'
      )
  ) readyForDispatchJobs,

  (SELECT COUNT(*)
    FROM delivery
    WHERE status='in_transit'
  ) inTransitShipments,

  (SELECT COUNT(*)
    FROM delivery
    WHERE status IN ('delivered','picked_up')
      AND delivered_date >= b.periodStart
      AND delivered_date < b.periodEnd
  ) deliveredShipments

FROM bounds b
`;

const moneyFields = [
  'invoicedSales',
  'verifiedCollections',
  'outstandingReceivables',
  'overdueReceivables'
];

const countFields = [
  'activeJobs',
  'overdueJobs',
  'completedJobs',
  'unresolvedShortages',
  'readyForDispatchJobs',
  'inTransitShipments',
  'deliveredShipments'
];

export function createOwnerAnalyticsService({
  db,
  clock = () => new Date()
}) {
  return {
    overview(query = {}) {
      const now = clock();
      const period = resolveAnalyticsPeriod(query, now);

      if (!period) {
        return Promise.resolve({
          success: false,
          code: 'VALIDATION_ERROR'
        });
      }

      return read(db, async c => {
        const row = await one(c, OVERVIEW_SQL, [
          period.start,
          period.endExclusive,
          period.today
        ]);

        if (!row) throw new Error('Missing analytics aggregate');

        const metrics = {};

        for (const field of moneyFields) {
          if (
            typeof row[field] !== 'string' ||
            !/^[0-9]+(?:\.[0-9]+)?$/.test(row[field])
          ) throw new Error('Invalid analytics monetary aggregate');

          metrics[field] = row[field];
        }

        for (const field of countFields) {
          const value = Number(row[field]);

          if (
            row[field] == null ||
            !Number.isSafeInteger(value) ||
            value < 0
          ) throw new Error('Invalid analytics count');

          metrics[field] = value;
        }

        return ok({
          period,
          generatedAt: now.toISOString(),
          periodMetrics: {
            invoicedSales: metrics.invoicedSales,
            verifiedCollections: metrics.verifiedCollections,
            completedJobs: metrics.completedJobs,
            deliveredShipments: metrics.deliveredShipments
          },
          liveSnapshot: {
            outstandingReceivables: metrics.outstandingReceivables,
            overdueReceivables: metrics.overdueReceivables,
            activeJobs: metrics.activeJobs,
            overdueJobs: metrics.overdueJobs,
            unresolvedShortages: metrics.unresolvedShortages,
            readyForDispatchJobs: metrics.readyForDispatchJobs,
            inTransitShipments: metrics.inTransitShipments
          }
        });
      });
    }
  };
}
