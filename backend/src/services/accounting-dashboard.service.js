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

export function buildAccountingDashboard(invoices, payments, period, global = null) {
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
  const financials = global ? {
    totalInvoices: Number(global.totalInvoices),
    totalBilled: format(aggregateCents(global.totalBilled), 2),
    pendingCollection: format(aggregateCents(global.pendingCollection), 2),
    paidAndClosed: format(aggregateCents(global.paidAndClosed), 2),
    pendingInvoiceCount: Number(global.pendingInvoiceCount),
    fulfillmentCompletedCount: Number(global.fulfillmentCompletedCount),
    overdueAmount: format(aggregateCents(global.overdueAmount), 2),
    overdueCount: Number(global.overdueCount),
    partialPaymentsCount: Number(global.partialPaymentsCount),
    collectedThisMonth: format(aggregateCents(global.collectedThisMonth), 2),
    collectedPaymentCount: Number(global.collectedPaymentCount)
  } : {
    totalInvoices: null,
    totalBilled: null,
    pendingCollection: format(receivables, 2),
    paidAndClosed: null,
    pendingInvoiceCount: null,
    fulfillmentCompletedCount: null,
    collectedThisMonth: format(collected, 2),
    collectedPaymentCount
  };
  return { period, ...financials, totalReceivables: global ? financials.pendingCollection : format(receivables, 2),
    overdueAmount: global ? financials.overdueAmount : format(overdue, 2), partialPaymentsCount: global ? financials.partialPaymentsCount : partialPayments.length, overdueCount: global ? financials.overdueCount : overdueCount,
    upcomingDueDates, partialPayments };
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
        const [[global]] = await connection.execute(`SELECT
          COUNT(*) totalInvoices,
          CAST(COALESCE(SUM(v.total_amount),0) AS CHAR) totalBilled,
          CAST(COALESCE(SUM(CASE WHEN v.status IN ('issued','partially_paid')
            THEN GREATEST(v.total_amount-COALESCE(paid.verifiedAmount,0),0) ELSE 0 END),0) AS CHAR) pendingCollection,
          CAST(COALESCE(SUM(CASE WHEN v.status='paid' AND COALESCE(paid.verifiedAmount,0)>=v.total_amount
            AND NOT EXISTS(SELECT 1 FROM proof_of_payment pending WHERE pending.invoice_id=v.invoice_id AND pending.review_status='pending')
            THEN v.total_amount ELSE 0 END),0) AS CHAR) paidAndClosed,
          COALESCE(SUM(v.status IN ('issued','partially_paid')),0) pendingInvoiceCount,
          CAST(COALESCE(SUM(CASE WHEN v.status IN ('issued','partially_paid') AND COALESCE(paid.verifiedAmount,0)<v.total_amount
            AND v.delivered_date IS NOT NULL AND v.payment_terms IN ('NET15','NET30') AND v.due_date < ?
            THEN v.total_amount-COALESCE(paid.verifiedAmount,0) ELSE 0 END),0) AS CHAR) overdueAmount,
          COALESCE(SUM(v.status IN ('issued','partially_paid') AND COALESCE(paid.verifiedAmount,0)<v.total_amount
            AND v.delivered_date IS NOT NULL AND v.payment_terms IN ('NET15','NET30') AND v.due_date < ?),0) overdueCount,
          COALESCE(SUM(v.status IN ('issued','partially_paid') AND COALESCE(paid.verifiedAmount,0)>0
            AND COALESCE(paid.verifiedAmount,0)<v.total_amount),0) partialPaymentsCount
          FROM sales_invoice v
          LEFT JOIN (SELECT invoice_id,SUM(amount) verifiedAmount FROM payment_transaction
            WHERE approval_status='approved' GROUP BY invoice_id) paid ON paid.invoice_id=v.invoice_id
          WHERE v.status IN ('issued','partially_paid','paid')`, [period.today, period.today]);
        const [[fulfillment]] = await connection.execute(`SELECT COUNT(*) fulfillmentCompletedCount
          FROM job_order j
          WHERE EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=j.jo_id)
            AND NOT EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=j.jo_id AND oi.quantity>COALESCE((
              SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id
              WHERE di.jo_item_id=oi.jo_item_id AND d.jo_id=j.jo_id AND d.status IN ('delivered','picked_up')
                AND EXISTS(SELECT 1 FROM delivery_receipt dr JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
                  JOIN document doc ON doc.document_id=sr.document_id AND doc.storage_status='available' WHERE dr.delivery_id=d.delivery_id)
            ),0))`);
        const invoices = await rows(connection, `SELECT CAST(v.invoice_id AS CHAR) id,
          CONCAT('INV-',LPAD(CAST(v.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(v.invoice_id AS CHAR))),'0')) reference,
          c.company_name client, v.total_amount amount, v.status, v.payment_terms paymentTermCode,
          DATE_FORMAT(v.due_date,'%Y-%m-%d') dueOn,
          DATE_FORMAT(v.delivered_date,'%Y-%m-%d') paymentCycleStartedAt,
          CAST(COALESCE(approved.verifiedAmount,0.00) AS CHAR) verifiedAmount
          FROM ${invoiceFrom} JOIN client c ON c.client_id=i.client_id
          LEFT JOIN (SELECT invoice_id,SUM(amount) verifiedAmount FROM payment_transaction
            WHERE approval_status='approved' GROUP BY invoice_id) approved ON approved.invoice_id=v.invoice_id
          JOIN (SELECT invoice_id FROM sales_invoice WHERE status IN ('issued','partially_paid') ORDER BY invoice_id DESC LIMIT 200) recent
            ON recent.invoice_id=v.invoice_id
          WHERE v.status IN ('issued','partially_paid')
          ORDER BY v.invoice_id DESC`);
        const [[payments]] = await connection.execute(`SELECT CAST(COALESCE(SUM(amount),0) AS CHAR) collectedThisMonth,
          COUNT(*) collectedPaymentCount FROM payment_transaction
          WHERE approval_status='approved' AND date_paid >= ? AND date_paid < ?`,
          [period.monthStart, period.monthEndExclusive]);
        return ok(buildAccountingDashboard(invoices, [], period, {
          ...global,
          fulfillmentCompletedCount: fulfillment.fulfillmentCompletedCount,
          collectedThisMonth: payments.collectedThisMonth,
          collectedPaymentCount: payments.collectedPaymentCount
        }));
      });
    } catch (error) { return failure(error); }
  } };
}
