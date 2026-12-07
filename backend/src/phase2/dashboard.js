import { ok, failure, rows, one } from './core.js';
import { readWarehouseSnapshot } from '../services/warehouse-read-snapshot.js';
import { readOwnerFinancialSource } from './financial-report-source.js';
import { buildSalesCollections, buildWeeklySubmissions } from './sales-dashboard-calculation.js';

import { PO_RECEIPTS_SQL } from './po-receipts.js';

export function createSalesDashboardService({ db, clock = () => new Date() }) {
  return {
    dashboard: async () => {
      try {
        return await readWarehouseSnapshot(db, async c => {
          const now = clock();
          const metrics = await one(c, `SELECT
            (SELECT COUNT(*) FROM inquiry WHERE status='inquiry') pendingInquiries,
            (SELECT COUNT(*) FROM quotation WHERE status='sent' AND is_current=1) quotationsSent,
            (SELECT COUNT(*) FROM purchase_order) purchaseOrdersReceived,
            (SELECT COUNT(*) FROM inquiry WHERE status='po') activePurchaseOrders`);
          const source = await readOwnerFinancialSource(c);
          const financial = buildSalesCollections(source, now);
          const weekly = buildWeeklySubmissions(await rows(c, PO_RECEIPTS_SQL), now);
          const productionStages = await rows(c, `SELECT status, COUNT(*) total
            FROM job_order WHERE archived_at IS NULL
            AND status IN ('prepared','in_production','ready_for_dispatch') GROUP BY status`);
          return ok({
            ...Object.fromEntries(Object.entries(metrics).map(([k,v]) => [k, Number(v)])),
            ...financial, ...weekly,
            productionStages: productionStages.map(row => ({ status: row.status, total: Number(row.total) })),
            generatedAt: now.toISOString(), timezone: 'Asia/Manila'
          });
        });
      } catch (error) { return failure(error); }
    }
  };
}
