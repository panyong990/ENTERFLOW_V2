import { ok, read, one, rows } from './core.js';
import { classifyStock } from '../services/warehouse-dashboard-stock.js';

export function createOwnerAnalyticsDepartmentsService({
  db,
  clock = () => new Date()
}) {
  return {
    summary(query = {}) {
      if (
        !query ||
        typeof query !== 'object' ||
        Array.isArray(query) ||
        Object.keys(query).length !== 0
      ) {
        return Promise.resolve({
          success: false,
          code: 'VALIDATION_ERROR'
        });
      }

      return read(db, async c => {
        const sales = await one(c, `
          SELECT
            (SELECT COUNT(*)
             FROM inquiry
             WHERE status = 'inquiry') pendingInquiries,

            (SELECT COUNT(*)
             FROM quotation
             WHERE is_current = 1
               AND status = 'sent') sentQuotations
        `);

        const materials = await rows(c, `
          SELECT
            CAST(qty_in_stock AS CHAR) quantity,
            quantity_status quantityStatus,
            CAST(reorder_threshold AS CHAR) threshold,
            threshold_status thresholdStatus
          FROM raw_material
          WHERE is_active = 1
        `);

        let confirmedStockAlerts = 0;
        let unverifiedMaterials = 0;

        for (const material of materials) {
          const status = classifyStock(
            material.quantity,
            material.quantityStatus,
            material.threshold,
            material.thresholdStatus
          );

          if (status === 'unverified') {
            unverifiedMaterials++;
          } else if (
            status === 'low-stock' ||
            status === 'out-of-stock'
          ) {
            confirmedStockAlerts++;
          } else if (status !== 'in-stock') {
            throw new Error('Unknown stock classification');
          }
        }

        const pendingInquiries =
          Number(sales.pendingInquiries);

        const sentQuotations =
          Number(sales.sentQuotations);

        for (const value of [
          pendingInquiries,
          sentQuotations
        ]) {
          if (!Number.isSafeInteger(value) || value < 0) {
            throw new Error('Invalid sales count');
          }
        }

        return ok({
          generatedAt: clock().toISOString(),
          sales: {
            pendingInquiries,
            sentQuotations
          },
          inventory: {
            trackedMaterials: materials.length,
            confirmedStockAlerts,
            unverifiedMaterials
          }
        });
      });
    }
  };
}
