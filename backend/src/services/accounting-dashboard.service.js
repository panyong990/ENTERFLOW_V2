import { decimal, format, id, ok, failure, rows } from '../phase2/core.js';
import { invoiceFrom } from '../phase2/reads.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';

const issuedStatuses = new Set(['issued', 'partially_paid']);
const dayMs = 86400000;
function aggregateCents(value) {
  // MySQL SUM(DECIMAL) can exceed a single DECIMAL(19,2) column's range.
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) throw Error('Invalid verified aggregate');
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}
function calendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw Error('Invalid recorded date');
  return value;
}
export function accountingPeriod(now = new Date()) {
  const today = new Date(new Date(now).getTime() + 8 * 3600000).toISOString().slice(0, 10);
  const [year, month] = today.split('-').map(Number);
  return { today, monthStart: `${today.slice(0, 7)}-01`,
    monthEndExclusive: new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10), timeZone: 'Asia/Manila' };
}

export function buildAccountingDashboard(invoices, payments, period) {
  let receivables = 0n, overdue = 0n, collected = 0n;
  let overdueCount = 0, collectedPaymentCount = 0;
  const upcomingDueDates = [], partialPayments = [], invoiceIds = new Set(), paymentIds = new Set();
  for (const payment of payments) {
    if (payment.approvalStatus !== 'approved') continue;
    const paidOn = calendarDate(payment.paidOn);
    if (paidOn < period.monthStart || paidOn >= period.monthEndExclusive) continue;
    if (!id(payment.id) || paymentIds.has(payment.id)) throw Error('Duplicate or invalid payment identity');
    paymentIds.add(payment.id);
    collected += decimal(payment.amount, 2);
    collectedPaymentCount++;
  }
  for (const invoice of invoices) {
    if (!issuedStatuses.has(invoice.status)) continue;
    if (!id(invoice.id) || invoiceIds.has(invoice.id)) throw Error('Duplicate or invalid invoice identity');
    invoiceIds.add(invoice.id);
    const total = decimal(invoice.amount, 2), verified = aggregateCents(invoice.verifiedAmount);
    const outstanding = total > verified ? total - verified : 0n;
    if (outstanding === 0n) continue;
    receivables += outstanding;
    // delivered_date is set by the existing signed-DR transition. Do not start
    // a term from invoice creation, delivery dispatch or the current date.
    const activeCycle = Boolean(invoice.paymentCycleStartedAt) && ['NET15','NET30'].includes(invoice.paymentTermCode);
    const dueOn = invoice.dueOn == null ? null : calendarDate(invoice.dueOn);
    const daysUntilDue = activeCycle && dueOn
      ? Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${period.today}T00:00:00Z`)) / dayMs) : null;
    const isOverdue = daysUntilDue !== null && daysUntilDue < 0;
    if (isOverdue) { overdue += outstanding; overdueCount++; }
    const row = { id: invoice.id, reference: invoice.reference, client: invoice.client,
      amount: format(total, 2), verifiedAmount: format(verified, 2), outstandingAmount: format(outstanding, 2),
      dueOn, paymentTermCode: invoice.paymentTermCode, paymentCycleStartedAt: invoice.paymentCycleStartedAt,
      daysUntilDue, isOverdue, progressPercent: total ? Number(verified * 10000n / total) / 100 : 0 };
    if (daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= 7) upcomingDueDates.push(row);
    if (verified > 0n) partialPayments.push(row);
  }
  const compareIds = (a, b) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0;
  upcomingDueDates.sort((a, b) => a.dueOn.localeCompare(b.dueOn) || compareIds(a, b));
  partialPayments.sort((a, b) => Number(b.isOverdue) - Number(a.isOverdue) ||
    (a.dueOn ?? '9999-12-31').localeCompare(b.dueOn ?? '9999-12-31') || compareIds(a, b));
  return { period, totalReceivables: format(receivables, 2), collectedThisMonth: format(collected, 2),
    overdueAmount: format(overdue, 2), partialPaymentsCount: partialPayments.length, overdueCount,
    collectedPaymentCount, upcomingDueDates, partialPayments };
}


export function buildLedgerSummary(invoices) {
  let totalBilled = 0n;
  let pendingCollection = 0n;
  let paidAndClosed = 0n;
  let totalInvoices = 0;
  let pendingInvoices = 0;
  const seen = new Set();

  for (const invoice of invoices) {
    if (!['issued', 'partially_paid', 'paid'].includes(invoice.status)) continue;

    if (!id(invoice.id) || seen.has(invoice.id)) {
      throw Error('Invalid or duplicate invoice identity');
    }

    seen.add(invoice.id);

    const amount = decimal(invoice.amount, 2);
    const verified = aggregateCents(invoice.verifiedAmount);
    const outstanding = amount > verified ? amount - verified : 0n;

    if (![0, 1, false, true, '0', '1'].includes(invoice.hasPendingProof)) {
      throw Error('Invalid payment proof state');
    }

    const hasPendingProof =
      invoice.hasPendingProof === true ||
      invoice.hasPendingProof === 1 ||
      invoice.hasPendingProof === '1';

    totalInvoices++;
    totalBilled += amount;

    if (issuedStatuses.has(invoice.status)) {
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
            WHERE v.status IN ('issued', 'partially_paid', 'paid')
            ORDER BY v.invoice_id
          `);

          return ok(buildLedgerSummary(invoices));
        });
      } catch (error) {
        return failure(error);
      }
    },

    async dashboard(actor, query = {}) {
    if (actor?.accountType !== 'employee' || actor.roleCode !== 'accounting' || !id(actor.userId)) return { success: false, code: 'FORBIDDEN' };
    if (!query || typeof query !== 'object' || Array.isArray(query) || Object.keys(query).length) return { success: false, code: 'VALIDATION_ERROR' };
    try {
      return await readWarehouseSnapshot(db, async connection => {
        const period = accountingPeriod(now());
        const invoices = await rows(connection, `SELECT CAST(v.invoice_id AS CHAR) id,
          CONCAT('INV-',LPAD(CAST(v.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(v.invoice_id AS CHAR))),'0')) reference,
          c.company_name client, v.total_amount amount, v.status, v.payment_terms paymentTermCode,
          DATE_FORMAT(v.due_date,'%Y-%m-%d') dueOn,
          DATE_FORMAT(v.delivered_date,'%Y-%m-%d') paymentCycleStartedAt,
          COALESCE(approved.verifiedAmount,0.00) verifiedAmount
          FROM ${invoiceFrom} JOIN client c ON c.client_id=i.client_id
          LEFT JOIN (SELECT invoice_id,SUM(amount) verifiedAmount FROM payment_transaction
            WHERE approval_status='approved' GROUP BY invoice_id) approved ON approved.invoice_id=v.invoice_id
          WHERE v.status IN ('issued','partially_paid') ORDER BY v.invoice_id`);
        const payments = await rows(connection, `SELECT CAST(payment_id AS CHAR) id, amount,
          approval_status approvalStatus, DATE_FORMAT(date_paid,'%Y-%m-%d') paidOn
          FROM payment_transaction WHERE approval_status='approved' AND date_paid >= ? AND date_paid < ?`,
          [period.monthStart, period.monthEndExclusive]);
        return ok(buildAccountingDashboard(invoices, payments, period));
      });
    } catch (error) { return failure(error); }
  } };
}
