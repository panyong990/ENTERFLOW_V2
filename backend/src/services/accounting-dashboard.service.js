import { decimal, format, id, ok, failure, rows } from '../phase2/core.js';
import { invoiceFrom } from '../phase2/reads.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';
import { readOwnerFinancialSource } from '../phase2/financial-report-source.js';
import { buildOwnerPaymentReport } from '../phase2/owner-payments-calculation.js';
import { ledgerInvoiceStatuses, ledgerInvoiceStatusSql } from '../phase2/accounting-ledger-policy.js';

const issuedStatuses = new Set(['issued', 'partially_paid']);
function aggregateCents(value) {
  // MySQL SUM(DECIMAL) can exceed a single DECIMAL(19,2) column's range.
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) throw Error('Invalid verified aggregate');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

const dayMs = 86400000;
const previewLimit = 200;
const datedTerms = new Set(['NET15', 'NET30']);

function requireValid(condition, message) {
  if (!condition) throw new Error(message);
}

function cents(value) {
  requireValid(
    typeof value === 'string' && /^[0-9]+[.][0-9]{2}$/.test(value),
    'Invalid verified monetary value'
  );
  return BigInt(value.replace('.', ''));
}

function calendarDate(value) {
  requireValid(
    typeof value === 'string' &&
    /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) &&
    Number.isFinite(Date.parse(value + 'T00:00:00Z')) &&
    new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value,
    'Invalid recorded date'
  );
  return value;
}

export function accountingPeriod(now = new Date()) {
  const today = new Date(new Date(now).getTime() + 8 * 3600000)
    .toISOString().slice(0, 10);

  const [year, month] = today.split('-').map(Number);

  return {
    today,
    monthStart: today.slice(0, 7) + '-01',
    monthEndExclusive: new Date(Date.UTC(year, month, 1))
      .toISOString().slice(0, 10),
    timeZone: 'Asia/Manila'
  };
}

export function buildAccountingDashboard(source, termRecords, now = new Date(), fulfillmentCompletedCount) {
  now = new Date(now);
  const period = accountingPeriod(now);

  const report = buildOwnerPaymentReport({
    ...source,
    month: period.today.slice(0, 7),
    now
  });

  const originalInvoices = new Map(source.invoices.map(row => [row.id, row]));
  const terms = new Map();

  requireValid(Array.isArray(termRecords), 'Missing payment terms');

  for (const row of termRecords) {
    requireValid(
      id(row.id) && originalInvoices.has(row.id) && !terms.has(row.id),
      'Invalid or duplicate payment term identity'
    );
    requireValid(
      row.hasPendingProof === '0' || row.hasPendingProof === '1',
      'Invalid pending proof metadata'
    );
    terms.set(row.id, row);
  }

  requireValid(
    terms.size === originalInvoices.size,
    'Incomplete invoice payment terms'
  );

  const upcomingDueDates = [];
  const partialPayments = [];

  for (const record of report.invoiceRecords) {
    const outstanding = cents(record.remaining);
    if (outstanding === 0n) continue;

    const original = originalInvoices.get(record.invoiceId);
    const paymentTermCode = terms.get(record.invoiceId)?.paymentTermCode;

    requireValid(
      original && typeof paymentTermCode === 'string' &&
      paymentTermCode.trim().length > 0,
      'Missing invoice payment term'
    );

    const amount = cents(record.billed);
    const verified = cents(record.paid);

    const dueOn = original.dueOn == null
      ? null : calendarDate(original.dueOn);

    const paymentCycleStartedAt = original.cycleStartedOn == null
      ? null : calendarDate(original.cycleStartedOn);

    const dated = ['overdue', 'not_yet_due']
      .includes(record.receivableStatus);

    // Use shared signed-receipt evidence and preserve the existing
    // Accounting restriction to supported NET payment terms.
    requireValid(
      !dated || (
        datedTerms.has(paymentTermCode) &&
        dueOn &&
        paymentCycleStartedAt &&
        record.dueOn === dueOn
      ),
      'Inconsistent verified payment term or due date'
    );

    const daysUntilDue = dated
      ? Math.round(
          (Date.parse(dueOn + 'T00:00:00Z') -
           Date.parse(period.today + 'T00:00:00Z')) / dayMs
        )
      : null;

    const isOverdue = record.receivableStatus === 'overdue';

    requireValid(
      isOverdue === (daysUntilDue !== null && daysUntilDue < 0),
      'Receivable date classification mismatch'
    );

    const row = {
      id: record.invoiceId,
      reference: 'INV-' + record.invoiceId.padStart(3, '0'),
      client: record.clientName,
      amount: record.billed,
      verifiedAmount: record.paid,
      outstandingAmount: record.remaining,
      dueOn,
      paymentTermCode,
      paymentCycleStartedAt,
      daysUntilDue,
      isOverdue,
      progressPercent: Number(verified * 10000n / amount) / 100
    };

    if (daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= 7) {
      upcomingDueDates.push(row);
    }

    if (record.paymentStatus === 'partially_paid') {
      partialPayments.push(row);
    }
  }

  requireValid(
    partialPayments.length === report.invoiceStatus.partiallyPaid,
    'Partial payment reconciliation failed'
  );

  const compareIds = (a, b) =>
    BigInt(a.id) < BigInt(b.id) ? -1 :
    BigInt(a.id) > BigInt(b.id) ? 1 : 0;

  upcomingDueDates.sort((a, b) =>
    a.dueOn.localeCompare(b.dueOn) || compareIds(a, b)
  );

  partialPayments.sort((a, b) =>
    Number(b.isOverdue) - Number(a.isOverdue) ||
    (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31') ||
    compareIds(a, b)
  );

  requireValid(
    Number.isSafeInteger(fulfillmentCompletedCount) &&
    fulfillmentCompletedCount >= 0,
    'Invalid fulfillment count'
  );

  const pendingInvoiceCount =
    report.invoiceStatus.partiallyPaid + report.invoiceStatus.unpaid;

  const recentOpenIds = new Set(
    report.invoiceRecords
      .filter(r => cents(r.remaining) > 0n)
      .sort((a, b) => BigInt(a.invoiceId) > BigInt(b.invoiceId) ? -1 :
        BigInt(a.invoiceId) < BigInt(b.invoiceId) ? 1 : 0)
      .slice(0, previewLimit)
      .map(r => r.invoiceId)
  );

  const closedCents = report.invoiceRecords
    .filter(r => r.paymentStatus === 'fully_paid' &&
      terms.get(r.invoiceId)?.hasPendingProof === '0')
    .reduce((sum, r) => sum + cents(r.billed), 0n);

  const paidAndClosed = String(closedCents / 100n) + '.' +
    String(closedCents % 100n).padStart(2, '0');

  return {
    period,
    totalInvoices: report.overallPosition.invoiceCount,
    totalBilled: report.overallPosition.totalBilled,
    pendingCollection: report.overallPosition.remainingBalance,
    paidAndClosed,
    pendingInvoiceCount,
    fulfillmentCompletedCount,
    totalReceivables: report.overallPosition.remainingBalance,
    collectedThisMonth: report.monthlySummary.paymentsApplied,
    overdueAmount: report.receivables.overdue,
    partialPaymentsCount: partialPayments.length,
    overdueCount: report.receivables.overdueCount,
    collectedPaymentCount: report.monthlySummary.paymentCount,
    upcomingDueDates: upcomingDueDates.filter(r => recentOpenIds.has(r.id)),
    partialPayments: partialPayments.filter(r => recentOpenIds.has(r.id))
  };
}

export function buildLedgerSummary(invoices) {
  let totalBilled = 0n;
  let pendingCollection = 0n;
  let paidAndClosed = 0n;
  let totalInvoices = 0;
  let pendingInvoices = 0;
  const seen = new Set();

  for (const invoice of invoices) {
    if (!ledgerInvoiceStatuses.includes(invoice.status)) continue;

    if (!id(invoice.id) || seen.has(invoice.id)) {
      throw Error('Invalid or duplicate invoice identity');
    }

    seen.add(invoice.id);

    const amount = decimal(invoice.amount, 2);
    const verified = aggregateCents(invoice.verifiedAmount);
    const outstanding = amount - verified;

    if (![0, 1, false, true, '0', '1'].includes(invoice.hasPendingProof)) {
      throw Error('Invalid payment proof state');
    }

    const hasPendingProof =
      invoice.hasPendingProof === true ||
      invoice.hasPendingProof === 1 ||
      invoice.hasPendingProof === '1';

    totalInvoices++;
    totalBilled += amount;

    if (issuedStatuses.has(invoice.status) && outstanding > 0n) {
      pendingCollection += outstanding;
    }

    if (
      invoice.status === 'paid' &&
      outstanding === 0n &&
      !hasPendingProof
    ) {
      paidAndClosed += amount;
    } else {
      pendingInvoices++;
    }
  }

  return {
    totalInvoices,
    totalBilled: format(totalBilled, 2),
    pendingCollection: format(pendingCollection, 2),
    paidAndClosed: format(paidAndClosed, 2),
    pendingInvoices
  };
}

export function createAccountingDashboardService({ db, now = () => new Date() }) {
  return {
    async ledgerSummary(actor, query = {}) {
      if (
        actor?.accountType !== 'employee' ||
        actor.roleCode !== 'accounting' ||
        !id(actor.userId)
      ) {
        return { success: false, code: 'FORBIDDEN' };
      }

      if (
        !query ||
        typeof query !== 'object' ||
        Array.isArray(query) ||
        Object.keys(query).length
      ) {
        return { success: false, code: 'VALIDATION_ERROR' };
      }

      try {
        return await readWarehouseSnapshot(db, async connection => {
          const invoices = await rows(connection, `
            SELECT
              CAST(v.invoice_id AS CHAR) id,
              v.total_amount amount,
              v.status,
              COALESCE(approved.verifiedAmount, 0.00) verifiedAmount,
              EXISTS(
                SELECT 1
                FROM proof_of_payment rp
                WHERE rp.invoice_id = v.invoice_id
                  AND rp.review_status = 'pending'
              ) hasPendingProof
            FROM ${invoiceFrom}
            JOIN client c ON c.client_id = i.client_id
            LEFT JOIN (
              SELECT invoice_id, SUM(amount) verifiedAmount
              FROM payment_transaction
              WHERE approval_status = 'approved'
              GROUP BY invoice_id
            ) approved ON approved.invoice_id = v.invoice_id
            WHERE v.status IN (${ledgerInvoiceStatusSql})
            ORDER BY v.invoice_id
          `);

          return ok(buildLedgerSummary(invoices));
        });
      } catch (error) {
        return failure(error);
      }
    },

    async dashboard(actor, query = {}) {
      if (actor?.accountType !== 'employee' ||
          actor.roleCode !== 'accounting' || !id(actor.userId)) {
        return { success: false, code: 'FORBIDDEN' };
      }

      if (!query || typeof query !== 'object' ||
          Array.isArray(query) || Object.keys(query).length) {
        return { success: false, code: 'VALIDATION_ERROR' };
      }

      try {
        return await readWarehouseSnapshot(db, async connection => {
          const cutoff = now();
          const source = await readOwnerFinancialSource(connection);

          const terms = await rows(connection,
            "SELECT CAST(v.invoice_id AS CHAR) id, v.payment_terms paymentTermCode " +
            " ,CAST(EXISTS(SELECT 1 FROM proof_of_payment pending " +
            "WHERE pending.invoice_id=v.invoice_id AND pending.review_status='pending') AS CHAR) hasPendingProof " +
            "FROM sales_invoice v ORDER BY v.invoice_id"
          );

          const [[fulfillment]] = await connection.execute(`SELECT CAST(COUNT(*) AS CHAR) fulfillmentCompletedCount
          FROM job_order j
          WHERE EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=j.jo_id)
            AND NOT EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=j.jo_id AND oi.quantity>COALESCE((
              SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id
              WHERE di.jo_item_id=oi.jo_item_id AND d.jo_id=j.jo_id AND d.status IN ('delivered','picked_up')
                AND EXISTS(SELECT 1 FROM delivery_receipt dr JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
                  JOIN document doc ON doc.document_id=sr.document_id AND doc.storage_status='available' WHERE dr.delivery_id=d.delivery_id)
            ),0))`);

          requireValid(
            typeof fulfillment?.fulfillmentCompletedCount === 'string' &&
            /^[0-9]+$/.test(fulfillment.fulfillmentCompletedCount),
            'Invalid fulfillment count'
          );

          return ok(buildAccountingDashboard(
            source, terms, cutoff,
            Number(fulfillment.fulfillmentCompletedCount)
          ));
        });
      } catch (error) {
        return failure(error);
      }
    }
  };
}
