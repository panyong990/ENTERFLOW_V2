import { ok, read, rows, one } from './core.js';
export function createSalesDashboardService({
  db
}) {
  return {
    dashboard: () => read(db, async c => {
      const metrics = await one(c, `SELECT (SELECT COUNT(*) FROM inquiry WHERE status='inquiry') pendingInquiries,(SELECT COUNT(*) FROM quotation WHERE status='sent' AND is_current=1) quotationsSent,(SELECT COUNT(*) FROM purchase_order) purchaseOrdersReceived,(SELECT COALESCE(SUM(amount),0) FROM payment_transaction WHERE approval_status='approved') verifiedRevenue`);
      const monthly = await rows(c, "SELECT DATE_FORMAT(date_paid,'%Y-%m') month,SUM(amount) amount FROM payment_transaction WHERE approval_status='approved' GROUP BY DATE_FORMAT(date_paid,'%Y-%m') ORDER BY month");
      const salesMetrics = await one(c, `
        SELECT
          (SELECT COUNT(*) FROM inquiry
            WHERE status='po') activePurchaseOrders,
          (SELECT COALESCE(SUM(amount),0)
            FROM payment_transaction
            WHERE approval_status='approved'
              AND DATE_FORMAT(date_paid,'%Y-%m') =
                DATE_FORMAT(UTC_TIMESTAMP() + INTERVAL 8 HOUR,'%Y-%m')
          ) currentMonthVerifiedRevenue
      `);

      const weeklyOrders = await rows(c, `
        SELECT DATE_FORMAT(received_date,'%Y-%m-%d') date,
          COUNT(*) orders
        FROM purchase_order
        WHERE received_date >= DATE_SUB(
          DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR),
          INTERVAL WEEKDAY(UTC_TIMESTAMP() + INTERVAL 8 HOUR) DAY
        )
        AND received_date < DATE_ADD(
          DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR), INTERVAL 1 DAY
        )
        GROUP BY DATE_FORMAT(received_date,'%Y-%m-%d')
        ORDER BY date
      `);

      const productionStages = await rows(c, `
        SELECT status, COUNT(*) total
        FROM job_order
        WHERE archived_at IS NULL
          AND status IN ('prepared','in_production','ready_for_dispatch')
        GROUP BY status
      `);

      return ok({
        ...metrics,
        pendingInquiries: Number(metrics.pendingInquiries),
        quotationsSent: Number(metrics.quotationsSent),
        purchaseOrdersReceived: Number(metrics.purchaseOrdersReceived),
        monthlyVerifiedRevenue: monthly,
        activePurchaseOrders: Number(salesMetrics.activePurchaseOrders),
        currentMonthVerifiedRevenue: String(salesMetrics.currentMonthVerifiedRevenue),
        weeklyOrders: weeklyOrders.map(row => ({
          date: row.date, orders: Number(row.orders)
        })),
        productionStages: productionStages.map(row => ({
          status: row.status, total: Number(row.total)
        }))
      });
    })
  };
}
