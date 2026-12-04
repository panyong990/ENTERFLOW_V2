import { ok, failure, rows } from '../phase2/core.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { logisticsHandoffPredicate } from '../phase2/logistics.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';
import { loadWarehouseStock } from './warehouse-dashboard-read.service.js';

import { classifyStock } from './warehouse-dashboard-stock.js';

const ACTIVE_PRODUCTION = `
  j.archived_at IS NULL
  AND j.status IN ('prepared','in_production')
`;

export function createOperationsDashboardService({
  db,
  queryRows = rows
}) {
  return {
    async getDashboard(actor) {
      if (
        actor?.accountType !== 'employee' ||
        actor.roleCode !== 'operations'
      ) {
        return {
          success: false,
          code: 'FORBIDDEN'
        };
      }

      try {
        return await readWarehouseSnapshot(db, async c => {
          const [metrics] = await queryRows(c, `
            SELECT
              (
                SELECT COUNT(DISTINCT i.inquiry_id)
                FROM inquiry i
                WHERE i.status IN (
                  'inquiry','quotation','po','jo',
                  'in_production','quality_inspection',
                  'ready_for_dispatch','dispatched'
                )
              ) activeOrders,
              (
                SELECT COUNT(DISTINCT j.jo_id)
                FROM job_order j
                WHERE ${ACTIVE_PRODUCTION}
              ) productionJobs,
              (
                SELECT COUNT(DISTINCT d.delivery_id)
                FROM delivery d
                WHERE d.status IN ('pending','in_transit')
                  AND ${logisticsHandoffPredicate}
              ) activeDeliveries
          `);

          if (!metrics) {
            throw new Error('Missing Operations aggregate');
          }

          const stock = await loadWarehouseStock(c, queryRows);

          const production = await queryRows(c, `
            SELECT
              CAST(j.jo_id AS CHAR) id,
              ${jobOrderReferenceSql()} reference,
              cl.company_name client,
              j.due_date < DATE(
                UTC_TIMESTAMP() + INTERVAL 8 HOUR
              ) overdue,
              EXISTS (
                SELECT 1
                FROM material_shortage_report r
                WHERE r.jo_id = j.jo_id
                  AND NOT (
                    r.status = 'resolved'
                    AND r.resolved_at IS NOT NULL
                  )
              ) paused
            FROM job_order j
            JOIN purchase_order p ON p.po_id = j.po_id
            JOIN quotation q ON q.quotation_id = p.quotation_id
            JOIN inquiry i ON i.inquiry_id = q.inquiry_id
            JOIN client cl ON cl.client_id = i.client_id
            WHERE ${ACTIVE_PRODUCTION}
            ORDER BY j.due_date,j.jo_id
          `);

          const waybills = await queryRows(c, `
            SELECT
              CAST(j.jo_id AS CHAR) id,
              ${jobOrderReferenceSql()} reference,
              cl.company_name client
            FROM job_order j
            JOIN purchase_order p ON p.po_id = j.po_id
            JOIN quotation q ON q.quotation_id = p.quotation_id
            JOIN inquiry i ON i.inquiry_id = q.inquiry_id
            JOIN client cl ON cl.client_id = i.client_id
            WHERE j.archived_at IS NULL
              AND j.status = 'ready_for_dispatch'
              AND NOT EXISTS (
                SELECT 1
                FROM delivery d
                JOIN waybill w ON w.delivery_id = d.delivery_id
                WHERE d.jo_id = j.jo_id
                  AND d.status <> 'cancelled'
                  AND w.printed_at IS NOT NULL
              )
            ORDER BY j.jo_id
          `);

          const finishedGoods = await queryRows(c, `
            SELECT
              CAST(finished_good_id AS CHAR) id,
              item_name name,
              qty_in_stock quantity,
              quantity_status quantityStatus,
              buffer_min threshold,
              threshold_status thresholdStatus
            FROM finished_good
            WHERE is_active = 1
            ORDER BY item_name, finished_good_id
          `);

          const finishedClassified = finishedGoods.map(item => ({
            ...item,
            stockStatus: classifyStock(
              item.quantity,
              item.quantityStatus,
              item.threshold,
              item.thresholdStatus
            )
          }));

          const finishedAlerts = finishedClassified.filter(item =>
            ['low-stock','out-of-stock'].includes(item.stockStatus)
          );

          const finishedUnverified = finishedClassified.filter(item =>
            item.stockStatus === 'unverified'
          ).length;

          const inventoryAlertCount =
            stock.lowStock.confirmedItems + finishedAlerts.length;

          const inventoryUnverified =
            stock.lowStock.unverifiedItems + finishedUnverified;

          const cancellations = await queryRows(c, `
            SELECT
              CAST(r.request_id AS CHAR) id,
              CAST(r.inquiry_id AS CHAR) inquiryId,
              cl.company_name client,
              r.status,
              r.submitted_at submittedAt,
              r.reviewed_at reviewedAt
            FROM cancellation_request r
            JOIN inquiry i ON i.inquiry_id = r.inquiry_id
            JOIN client cl ON cl.client_id = i.client_id
            WHERE r.status = 'pending'
               OR (
                 r.status <> 'pending'
                 AND r.reviewed_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY
                 AND r.reviewed_at <= UTC_TIMESTAMP()
               )
            ORDER BY r.submitted_at DESC, r.request_id DESC
          `);

          const completedOverdueJobs = await queryRows(c, `
            SELECT
              CAST(j.jo_id AS CHAR) id,
              ${jobOrderReferenceSql()} reference,
              j.completed_at occurredAt
            FROM job_order j
            WHERE j.archived_at IS NULL
              AND j.status <> 'cancelled'
              AND j.completed_at IS NOT NULL
              AND j.due_date IS NOT NULL
              AND DATE(j.completed_at + INTERVAL 8 HOUR) > j.due_date
              AND j.completed_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY
              AND j.completed_at <= UTC_TIMESTAMP()
          `);

          const resolvedShortages = await queryRows(c, `
            SELECT
              CAST(r.jo_id AS CHAR) id,
              ${jobOrderReferenceSql()} reference,
              MAX(r.resolved_at) occurredAt
            FROM material_shortage_report r
            JOIN job_order j ON j.jo_id = r.jo_id
            WHERE j.archived_at IS NULL
              AND j.status <> 'cancelled'
              AND r.status = 'resolved'
              AND r.resolved_at >= UTC_TIMESTAMP() - INTERVAL 7 DAY
              AND r.resolved_at <= UTC_TIMESTAMP()
              AND NOT EXISTS (
                SELECT 1
                FROM material_shortage_report pending
                WHERE pending.jo_id = j.jo_id
                  AND NOT (
                    pending.status = 'resolved'
                    AND pending.resolved_at IS NOT NULL
                  )
              )
            GROUP BY r.jo_id, j.jo_id
          `);

          const printedWaybills = await queryRows(c, `
            SELECT
              CAST(j.jo_id AS CHAR) id,
              ${jobOrderReferenceSql()} reference,
              MIN(w.printed_at) occurredAt
            FROM job_order j
            JOIN delivery d ON d.jo_id = j.jo_id
            JOIN waybill w ON w.delivery_id = d.delivery_id
            WHERE j.archived_at IS NULL
              AND j.status <> 'cancelled'
              AND d.status <> 'cancelled'
              AND w.printed_at IS NOT NULL
            GROUP BY j.jo_id
            HAVING MIN(w.printed_at) >= UTC_TIMESTAMP() - INTERVAL 7 DAY
               AND MIN(w.printed_at) <= UTC_TIMESTAMP()
          `);

          const resolved = [
            ...cancellations
              .filter(r => r.status !== 'pending' && r.reviewedAt)
              .map(r => ({
                id: `cancellation-${r.id}`,
                description: 'Cancellation request reviewed.',
                record: `Inquiry ${r.inquiryId} - ${r.client}`,
                department: 'Sales',
                status: 'Reviewed',
                route: 'sales',
                occurredAt: r.reviewedAt
              })),
            ...completedOverdueJobs.map(j => ({
              id: `overdue-resolved-${j.id}`,
              description: 'Previously overdue production job completed.',
              record: j.reference,
              department: 'Production',
              status: 'Completed',
              route: 'production',
              occurredAt: j.occurredAt
            })),
            ...resolvedShortages.map(j => ({
              id: `shortage-resolved-${j.id}`,
              description: 'Recorded material shortages resolved.',
              record: j.reference,
              department: 'Production',
              status: 'Resolved',
              route: 'production',
              occurredAt: j.occurredAt
            })),
            ...printedWaybills.map(j => ({
              id: `waybill-resolved-${j.id}`,
              description: 'First eligible waybill printing recorded.',
              record: j.reference,
              department: 'Waybill',
              status: 'Printed',
              route: 'waybill',
              occurredAt: j.occurredAt
            }))
          ].sort((a,b) =>
            new Date(b.occurredAt) - new Date(a.occurredAt)
          );

          const open = [
            ...cancellations
              .filter(r => r.status === 'pending')
              .map(r => ({
                id: `cancellation-${r.id}`,
                description: 'Client cancellation request awaiting review.',
                record: `Inquiry ${r.inquiryId} - ${r.client}`,
                department: 'Sales',
                status: 'Pending Review',
                route: 'sales',
                occurredAt: r.submittedAt
              })),
            ...finishedAlerts.map(item => ({
              id: `finished-${item.id}`,
              description: `${item.name}: ${item.quantity} pcs in stock.`,
              record: item.name,
              department: 'Inventory',
              status: item.stockStatus === 'out-of-stock'
                ? 'Out of Stock'
                : 'Low Stock',
              route: 'inventory-finished'
            })),
            ...stock.lowStockAlerts.map(item => ({
              id: `raw-${item.id}`,
              description:
                `${item.name}: ${item.current} ${item.unit} in stock` +
                (item.minimum == null
                  ? '.'
                  : ` (threshold ${item.minimum} ${item.unit}).`),
              record: item.id,
              department: 'Inventory',
              status: item.status === 'out-of-stock'
                ? 'Out of Stock'
                : 'Low Stock',
              route: 'inventory'
            })),
            ...production
              .filter(j => Number(j.overdue) || Number(j.paused))
              .map(j => ({
                id: `production-${j.id}`,
                description: [
                  Number(j.overdue)
                    ? 'Production job is past its required-by date.'
                    : '',
                  Number(j.paused)
                    ? 'Unresolved material shortage.'
                    : ''
                ].filter(Boolean).join(' '),
                record: `${j.reference} - ${j.client}`,
                department: 'Production',
                status: Number(j.paused)
                  ? 'On Hold'
                  : 'Overdue',
                route: 'production'
              })),
            ...waybills.map(j => ({
              id: `waybill-${j.id}`,
              description:
                'Job is ready for dispatch but has no recorded printed waybill.',
              record: `${j.reference} - ${j.client}`,
              department: 'Waybill',
              status: 'Awaiting Waybill',
              route: 'waybill'
            }))
          ];

          return ok({
            metrics: {
              activeOrders: Number(metrics.activeOrders),
              productionJobs: Number(metrics.productionJobs),
              inventoryAlerts: inventoryAlertCount,
              activeDeliveries: Number(metrics.activeDeliveries)
            },
            inventory: {
              confirmedItems: inventoryAlertCount,
              unverifiedItems: inventoryUnverified,
              rawMaterialAlerts: stock.lowStock.confirmedItems,
              finishedGoodsAlerts: finishedAlerts.length,
              finishedGoodsThresholdsIncluded: true,
              complete: inventoryUnverified === 0
            },
            issues: {
              open,
              resolved,
              openComplete: inventoryUnverified === 0,
              resolvedComplete: false
            }
          });
        });
      } catch (error) {
        return failure(error);
      }
    }
  };
}