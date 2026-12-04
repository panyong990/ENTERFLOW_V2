import { ok, read, rows } from './core.js';
import { resolveAnalyticsPeriod } from './owner-analytics.js';

function shiftMonth(month, offset) {
  const date = new Date(`${month}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0,7);
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0,10);
}

function fullMonth(month) {
  return {
    month,
    start:`${month}-01`,
    endExclusive:`${shiftMonth(month,1)}-01`
  };
}

export function resolveTrendPeriods(query = {}, now = new Date()) {
  if (
    !query ||
    typeof query !== 'object' ||
    Array.isArray(query) ||
    Object.keys(query).some(
      key => !['month','months'].includes(key)
    )
  ) return null;

  const count = query.months ?? '6';

  if (!['3','6','12'].includes(count)) return null;

  const period = resolveAnalyticsPeriod(
    {month:query.month},now
  );

  if (!period) return null;

  const series = Array.from(
    {length:Number(count)},
    (_,index) => {
      const month = shiftMonth(
        period.month,
        index - Number(count) + 1
      );

      const bounds = fullMonth(month);

      return {
        ...bounds,
        endExclusive:month === period.month
          ? period.endExclusive
          : bounds.endExclusive,
        partial:month === period.month &&
          period.endExclusive < bounds.endExclusive
      };
    }
  );

  const previous = fullMonth(
    shiftMonth(period.month,-1)
  );

  const currentFull = fullMonth(period.month);

  const partial =
    period.endExclusive < currentFull.endExclusive;

  if (partial) {
    const elapsedDays = Math.round(
      (
        Date.parse(period.endExclusive+'T00:00:00Z') -
        Date.parse(period.start+'T00:00:00Z')
      ) / 86400000
    );

    const comparableEnd = addDays(
      previous.start,elapsedDays
    );

    previous.endExclusive =
      comparableEnd < previous.endExclusive
        ? comparableEnd
        : previous.endExclusive;
  }

  return {
    period,
    months:Number(count),
    series,
    comparison:{
      ...previous,
      basis:partial
        ? 'elapsed_days'
        : 'full_month'
    }
  };
}

export function createOwnerAnalyticsTrendsService({
  db,
  clock = () => new Date()
}) {
  return {
    trends(query = {}) {
      const now = clock();
      const resolved = resolveTrendPeriods(query,now);

      if (!resolved) {
        return Promise.resolve({
          success:false,
          code:'VALIDATION_ERROR'
        });
      }

      const buckets = [
        ...resolved.series.map((period,index)=>({
          ...period,
          bucket:index
        })),
        {
          ...resolved.comparison,
          bucket:resolved.series.length
        }
      ];

      return read(db,async c => {
        // All monthly totals use one SQL statement.
        // Financial sums remain exact decimal values.

        const boundsSql = buckets.map(() => `
          SELECT CAST(? AS UNSIGNED) bucket,
                 CAST(? AS DATE) startDate,
                 CAST(? AS DATE) endDate
        `).join(' UNION ALL ');

        const sql = `
          WITH bounds AS (
            ${boundsSql}
          )
          SELECT b.bucket,

            CAST(COALESCE((
              SELECT SUM(v.total_amount)
              FROM sales_invoice v
              WHERE v.status IN (
                'issued','partially_paid','paid'
              )
                AND v.invoice_date >= b.startDate
                AND v.invoice_date < b.endDate
            ),0) AS CHAR) invoicedSales,

            CAST(COALESCE((
              SELECT SUM(t.amount)
              FROM payment_transaction t
              WHERE t.approval_status='approved'
                AND t.date_paid >= b.startDate
                AND t.date_paid < b.endDate
            ),0) AS CHAR) verifiedCollections

          FROM bounds b
          ORDER BY b.bucket
        `;

        const result = await rows(
          c,sql,
          buckets.flatMap(bucket=>[
            bucket.bucket,
            bucket.start,
            bucket.endExclusive
          ])
        );

        if (result.length !== buckets.length) {
          throw new Error('Missing trend aggregates');
        }

        function amounts(index) {
          const row = result[index];

          if (Number(row.bucket) !== index) {
            throw new Error('Unexpected trend bucket');
          }

          for (const key of [
            'invoicedSales','verifiedCollections'
          ]) {
            if (
              typeof row[key] !== 'string' ||
              !/^\d+(?:\.\d{1,2})?$/.test(row[key])
            ) {
              throw new Error('Invalid financial total');
            }
          }

          return {
            invoicedSales:row.invoicedSales,
            verifiedCollections:row.verifiedCollections
          };
        }

        return ok({
          period:resolved.period,
          months:resolved.months,
          generatedAt:now.toISOString(),

          series:resolved.series.map(
            (period,index)=>({
              ...period,
              ...amounts(index)
            })
          ),

          comparison:{
            current:{
              ...resolved.series.at(-1),
              ...amounts(resolved.series.length-1)
            },
            previous:{
              ...resolved.comparison,
              ...amounts(resolved.series.length)
            },
            basis:resolved.comparison.basis
          }
        });
      });
    }
  };
}
