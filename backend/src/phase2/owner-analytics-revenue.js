import { ok, read } from './core.js';

import {
  readOwnerFinancialSource,
  validateOwnerPaymentsQuery,
  presentOwnerPaymentReport
} from './owner-analytics-payments.js';

import {
  buildOwnerPaymentReport,
  resolvePaymentPeriod
} from './owner-payments-calculation.js';

function requireValid(condition,message) {
  if (!condition) throw new Error(message);
}

function cents(value) {
  requireValid(
    typeof value === 'string' &&
    /^[0-9]+(?:\.[0-9]{1,2})?$/.test(value),
    'Invalid revenue amount'
  );

  const [whole,fraction=''] = value.split('.');

  return BigInt(whole)*100n +
    BigInt(fraction.padEnd(2,'0'));
}

function money(value) {
  requireValid(value >= 0n,'Negative revenue amount');

  return String(value/100n)+'.'+
    String(value%100n).padStart(2,'0');
}

function signedMoney(value) {
  return value < 0n
    ? '-' + money(-value)
    : money(value);
}

function sum(records,key) {
  return records.reduce(
    (total,row)=>total+cents(row[key]),0n
  );
}

function shiftMonth(month,offset) {
  const date = new Date(month+'-01T00:00:00Z');

  date.setUTCMonth(date.getUTCMonth()+offset);

  return date.toISOString().slice(0,7);
}

function inBounds(timestamp,start,end) {
  const time = Date.parse(timestamp);

  return time >= start && time < end;
}

function percentage(part,total) {
  if (total === 0n) return null;

  return Number(
    (part*1000n+total/2n)/total
  )/10;
}

function growth(current,previous) {
  if (previous === 0n) return null;

  const difference = current-previous;

  const magnitude =
    difference < 0n ? -difference : difference;

  const rounded =
    (magnitude*1000n+previous/2n)/previous;

  return Number(
    difference < 0n ? -rounded : rounded
  )/10;
}

export function validateOwnerRevenueQuery(
  query={},now=new Date()
) {
  if (
    !query ||
    typeof query !== 'object' ||
    Array.isArray(query) ||
    Object.keys(query).some(key=>
      ![
        'month',
        'months',
        'page',
        'pageSize',
        'clientId',
        'search',
        'compareBase',
        'compareTarget',
        'comparisonMode',
        'cutoffDay'
      ].includes(key)
    )
  ) return null;

  const months = query.months ?? '6';

  if (!['3','6','12'].includes(months)) {
    return null;
  }

  const {
    months:ignored,
    compareBase,
    compareTarget,
    comparisonMode,
    cutoffDay,
    ...filters
  }=query;

  const hasComparison =
    compareBase !== undefined ||
    compareTarget !== undefined ||
    comparisonMode !== undefined ||
    cutoffDay !== undefined;

  if (hasComparison) {
    if (
      typeof compareBase !== 'string' ||
      typeof compareTarget !== 'string' ||
      ![
        'recorded_totals',
        'same_elapsed_period'
      ].includes(comparisonMode)
    ) return null;

    try {
      const base=resolvePaymentPeriod(
        compareBase,now
      );

      const target=resolvePaymentPeriod(
        compareTarget,now
      );

      if (cutoffDay !== undefined) {
        if (
          comparisonMode !== 'same_elapsed_period' ||
          typeof cutoffDay !== 'string' ||
          !/^(?:[1-9]|[12][0-9]|3[01])$/.test(cutoffDay)
        ) return null;

        const maxDay=Math.ceil(
          Math.min(
            base.end-base.start,
            target.end-target.start
          )/86400000
        );

        if (Number(cutoffDay)>maxDay) {
          return null;
        }
      }
    } catch {
      return null;
    }
  }

  const valid = validateOwnerPaymentsQuery({
    ...filters,
    section:'invoices'
  },now);

  if (!valid) return null;

  return {
    ...valid,
    months:Number(months),
    ...(hasComparison ? {
      compareBase,
      compareTarget,
      comparisonMode,
      ...(cutoffDay !== undefined
        ? {cutoffDay:Number(cutoffDay)}
        : {})
    } : {})
  };
}

export function buildOwnerRevenueReport({
  query,
  now=new Date(),
  invoices,
  payments
}) {
  // Validate the complete financial history using
  // the same engine as Payments & Receivables.

  const paymentReport = buildOwnerPaymentReport({
    month:query.month,
    now,
    invoices,
    payments
  });

  const period = resolvePaymentPeriod(
    query.month,now
  );

  const verifiedInvoices =
    paymentReport.invoiceRecords;

  function metrics(start,end) {
    const issued = verifiedInvoices.filter(row=>
      inBounds(row.issuedAt,start,end)
    );

    // Payment records have already been validated
    // by the shared Payments calculation engine.

    const approved = payments.filter(row=>
      inBounds(row.approvedAt,start,end)
    );

    return {
      invoicedSales:money(sum(issued,'billed')),
      approvedCollections:money(sum(approved,'amount')),
      invoiceCount:issued.length,
      paymentCount:approved.length
    };
  }

  // Monthly activity excludes invoices from
  // previous months.

  const monthlyInvoices =
    verifiedInvoices.filter(row=>
      inBounds(row.issuedAt,period.start,period.end)
    );

  const monthlyTotal =
    sum(monthlyInvoices,'billed');

  const monthlyCount = monthlyInvoices.length;

  // Daily invoiced sales within the selected reporting month.
  // Use the same verified invoices as the monthly KPI.

  const dayMs = 86400000;
  const phtOffset = 8 * 60 * 60 * 1000;

  const phtDate = timestamp =>
    new Date(timestamp + phtOffset)
      .toISOString().slice(0, 10);

  const dailyBuckets = new Map();

  for (
    let start = period.start;
    start < period.end;
    start += dayMs
  ) {
    const end = Math.min(start + dayMs, period.end);
    const date = phtDate(start);

    dailyBuckets.set(date, {
      date,
      invoicedSales: 0n,
      invoiceCount: 0,
      partial: end < start + dayMs
    });
  }

  for (const invoice of monthlyInvoices) {
    const date = phtDate(Date.parse(invoice.issuedAt));
    const bucket = dailyBuckets.get(date);

    requireValid(bucket, 'Invoice outside daily reporting scope');

    bucket.invoicedSales += cents(invoice.billed);
    bucket.invoiceCount++;
  }

  const dailySeries = [...dailyBuckets.values()].map(row => ({
    ...row,
    invoicedSales: money(row.invoicedSales)
  }));

  requireValid(
    sum(dailySeries, 'invoicedSales') === monthlyTotal &&
    dailySeries.reduce(
      (total, row) => total + row.invoiceCount, 0
    ) === monthlyCount,
    'Daily Revenue reconciliation failed'
  );


  const currentMetrics = metrics(
    period.start,period.end
  );

  // Enforce cross-dashboard reconciliation.

  requireValid(
    currentMetrics.invoicedSales ===
      paymentReport.monthlySummary.newInvoices &&
    currentMetrics.approvedCollections ===
      paymentReport.monthlySummary.paymentsApplied &&
    currentMetrics.invoiceCount ===
      paymentReport.monthlySummary.newInvoiceCount &&
    currentMetrics.paymentCount ===
      paymentReport.monthlySummary.paymentCount,
    'Revenue and Payments totals disagree'
  );

  const yearStart = Date.parse(
    query.month.slice(0,4)+'-01-01T00:00:00+08:00'
  );

  const ytdInvoices = verifiedInvoices.filter(row=>
    inBounds(row.issuedAt,yearStart,period.end)
  );

  const ytdTotal = sum(ytdInvoices,'billed');

  const average = monthlyCount
    ? money(
        (monthlyTotal+BigInt(monthlyCount)/2n) /
        BigInt(monthlyCount)
      )
    : null;

  // Historical series ends at the selected month.
  // Earlier months are complete calendar months.

  const series = [];

  for (
    let offset=1-query.months;
    offset<=0;
    offset++
  ) {
    const month=shiftMonth(query.month,offset);

    if (month < '2000-01') continue;

    const bounds=resolvePaymentPeriod(month,now);

    series.push({
      month,
      asOfDate:bounds.asOfDate,
      monthToDate:bounds.monthToDate,
      startAt:new Date(bounds.start).toISOString(),
      endExclusiveAt:new Date(bounds.end).toISOString(),
      ...metrics(bounds.start,bounds.end)
    });
  }

  // Compare a partial current month with the
  // equivalent elapsed time in the previous month.
  // Historical months compare complete months.

  const previousMonth=shiftMonth(query.month,-1);

  let comparison=null;

  if (previousMonth >= '2000-01') {
    const previous=resolvePaymentPeriod(
      previousMonth,now
    );

    const previousEnd=period.monthToDate
      ? Math.min(
          previous.end,
          previous.start+(period.end-period.start)
        )
      : previous.end;

    const previousMetrics=metrics(
      previous.start,previousEnd
    );

    comparison={
      basis:period.monthToDate
        ? 'equivalent_elapsed_period'
        : 'full_calendar_month',

      current:{
        month:query.month,
        startAt:new Date(period.start).toISOString(),
        endExclusiveAt:new Date(period.end).toISOString(),
        ...currentMetrics
      },

      previous:{
        month:previousMonth,
        startAt:new Date(previous.start).toISOString(),
        endExclusiveAt:new Date(previousEnd).toISOString(),
        ...previousMetrics
      },

      invoicedSalesGrowth:growth(
        monthlyTotal,
        cents(previousMetrics.invoicedSales)
      ),

      collectionsGrowth:growth(
        cents(currentMetrics.approvedCollections),
        cents(previousMetrics.approvedCollections)
      )
    };
  }

  let customComparison=null;

  if (
    query.compareBase &&
    query.compareTarget &&
    query.comparisonMode
  ) {
    const baseBounds=resolvePaymentPeriod(
      query.compareBase,now
    );

    const targetBounds=resolvePaymentPeriod(
      query.compareTarget,now
    );

    let baseEnd=baseBounds.end;
    let targetEnd=targetBounds.end;

    if (
      query.comparisonMode ===
      'same_elapsed_period'
    ) {
      const duration=Math.min(
        baseBounds.end-baseBounds.start,
        targetBounds.end-targetBounds.start,
        query.cutoffDay !== undefined
          ? query.cutoffDay*86400000
          : Infinity
      );

      baseEnd=baseBounds.start+duration;
      targetEnd=targetBounds.start+duration;
    }

    function comparisonBucket(bounds,end) {
      const issued=invoices.filter(row=>
        inBounds(
          row.issuedAt,bounds.start,end
        )
      );

      return {
        month:bounds.month,
        startAt:new Date(bounds.start).toISOString(),
        endExclusiveAt:new Date(end).toISOString(),
        monthToDate:bounds.monthToDate,
        partial:
          bounds.monthToDate || end<bounds.end,
        invoicedSales:money(sum(issued,'amount')),
        invoiceCount:issued.length
      };
    }

    const base=comparisonBucket(
      baseBounds,baseEnd
    );

    const target=comparisonBucket(
      targetBounds,targetEnd
    );

    const baseTotal=cents(base.invoicedSales);
    const targetTotal=cents(target.invoicedSales);

    const equalDuration=
      baseEnd-baseBounds.start ===
      targetEnd-targetBounds.start;

    customComparison={
      mode:query.comparisonMode,
      cutoffType:query.cutoffDay !== undefined
        ? 'custom'
        : 'automatic',
      cutoffDay:query.cutoffDay ?? null,
      maxCutoffDay:Math.ceil(
        Math.min(
          baseBounds.end-baseBounds.start,
          targetBounds.end-targetBounds.start
        )/86400000
      ),
      base,
      target,
      equalDuration,
      salesDifference:signedMoney(
        targetTotal-baseTotal
      ),
      percentageChange:growth(
        targetTotal,baseTotal
      )
    };
  }

  // Group contribution by stable client ID,
  // not display name.

  const clients=new Map();

  for (const invoice of monthlyInvoices) {
    const client=clients.get(invoice.clientId) ?? {
      clientId:invoice.clientId,
      clientName:invoice.clientName,
      billed:0n,
      invoiceCount:0
    };

    client.billed+=cents(invoice.billed);
    client.invoiceCount++;

    clients.set(invoice.clientId,client);
  }

  const contributions=[...clients.values()];

  requireValid(
    contributions.reduce(
      (total,row)=>total+row.billed,0n
    )===monthlyTotal,
    'Client contribution reconciliation failed'
  );

  contributions.sort((a,b)=>
    a.billed>b.billed ? -1 :
    a.billed<b.billed ? 1 :
    a.clientId.localeCompare(b.clientId)
  );

  const clientContribution=contributions.map(row=>({
    clientId:row.clientId,
    clientName:row.clientName,
    invoicedSales:money(row.billed),
    invoiceCount:row.invoiceCount,
    contributionPercentage:percentage(
      row.billed,monthlyTotal
    )
  }));

  // Reuse the existing search and pagination
  // logic, limited to invoices issued this month.

  const {records}=presentOwnerPaymentReport({
    ...paymentReport,
    invoiceRecords:monthlyInvoices
  },query);

  return {
    period:paymentReport.period,
    generatedAt:paymentReport.generatedAt,
    calculationBasis:paymentReport.calculationBasis,

    summary:{
      invoicedSales:money(monthlyTotal),
      yearToDateInvoicedSales:money(ytdTotal),
      invoiceCount:monthlyCount,
      averageInvoiceValue:average,
      approvedCollections:
        currentMetrics.approvedCollections,
      clientCount:clientContribution.length
    },

    months:query.months,
    series,
    dailySeries,
    comparison,
    customComparison,
    clientContribution,
    records
  };
}

export function createOwnerRevenueService({
  db,
  clock=()=>new Date()
}) {
  return {
    report(query={}) {
      const valid=validateOwnerRevenueQuery(
        query,clock()
      );

      if (!valid) {
        return Promise.resolve({
          success:false,
          code:'VALIDATION_ERROR'
        });
      }

      return read(db,async connection=>{
        const source=
          await readOwnerFinancialSource(connection);

        return ok(buildOwnerRevenueReport({
          query:valid,
          now:clock(),
          ...source
        }));
      });
    }
  };
}
