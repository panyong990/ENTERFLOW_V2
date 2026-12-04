import { ok, failure, rows } from '../phase2/core.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';

// Approved Sales definition: PO volume and approved cash receipts are independent
// aggregates. Never join payment rows to PO items, JOs or deliveries.
export async function loadSalesTopClients(connection) {
  const [period] = await rows(connection, `SELECT
    DATE_FORMAT(DATE_SUB(DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR) + INTERVAL 1 DAY, INTERVAL 12 MONTH), '%Y-%m-%d') startDate,
    DATE_FORMAT(DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR) + INTERVAL 1 DAY, '%Y-%m-%d') endExclusive`);
  const bounds = [period.startDate, period.endExclusive];
  const items = await rows(connection, `
    SELECT CAST(c.client_id AS CHAR) clientId, c.company_name client,
      o.totalOrders, CAST(COALESCE(r.revenue, 0.00) AS CHAR) revenue,
      DATE_FORMAT(o.lastOrder, '%Y-%m-%d') lastOrder, c.status
    FROM client c
    JOIN (
      SELECT i.client_id, COUNT(*) totalOrders, MAX(p.received_date) lastOrder
      FROM purchase_order p
      JOIN quotation q ON q.quotation_id=p.quotation_id
      JOIN inquiry i ON i.inquiry_id=q.inquiry_id
      WHERE p.received_date >= ? AND p.received_date < ?
      GROUP BY i.client_id
    ) o ON o.client_id=c.client_id
    LEFT JOIN (
      SELECT i.client_id, SUM(t.amount) revenue
      FROM payment_transaction t
      JOIN sales_invoice v ON v.invoice_id=t.invoice_id
      JOIN purchase_order p ON p.po_id=v.po_id
      JOIN quotation q ON q.quotation_id=p.quotation_id
      JOIN inquiry i ON i.inquiry_id=q.inquiry_id
      WHERE t.approval_status='approved' AND t.date_paid >= ? AND t.date_paid < ?
      GROUP BY i.client_id
    ) r ON r.client_id=c.client_id
    ORDER BY o.totalOrders DESC, c.company_name, c.client_id
  `, [...bounds, ...bounds]);
  return {
    period: { ...period, timeZone: 'Asia/Manila' },
    items: items.map((row, index) => ({ ...row, totalOrders: Number(row.totalOrders), rank: index + 1 })),
    total: items.length
  };
}

export function createSalesTopClientsService({ db }) {
  return {
    async list(actor, query = {}) {
      if (actor?.accountType !== 'employee' || actor.roleCode !== 'sales') return { success: false, code: 'FORBIDDEN' };
      if (Object.keys(query).length) return { success: false, code: 'VALIDATION_ERROR' };
      try { return await readWarehouseSnapshot(db, async connection => ok(await loadSalesTopClients(connection))); }
      catch (error) { return failure(error); }
    }
  };
}
