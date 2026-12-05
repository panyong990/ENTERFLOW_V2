import { ok, failure, rows } from '../phase2/core.js';
import { readWarehouseSnapshot } from './warehouse-read-snapshot.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import {
  loadJOHandoverActivity, loadReadyForDispatch, loadWaybillActivity, mergeRecentActivity
} from './warehouse-dashboard-dispatch.js';
import {
  loadWarehouseStock as loadWarehouseStockV2, loadOutstandingFinishedGoods, loadTopClientsByOrders, summarizeWarehouseStock
} from './warehouse-dashboard-stock.js';

export { readWarehouseSnapshot };

function movementKind(record) {
  if (record.itemType !== 'raw_material') return 'adjustment';
  switch (record.reason?.trim().toLowerCase()) {
    case 'restocked from supplier':
    case 'returned to stock':
      return 'restock';
    case 'job order material consumption':
    case 'used in production':
      return 'consumption';
    default:
      return 'adjustment';
  }
}

const movementTitles = {
  restock: 'Material restocked',
  consumption: 'Material consumed',
  adjustment: 'Stock adjustment'
};

export async function loadInventoryActivity(
  connection,
  queryRows = rows
) {
  const records = await queryRows(connection, `
    SELECT
      CAST(s.movement_id AS CHAR) AS id,
      s.item_type AS itemType,
      CASE
        WHEN s.item_type = 'raw_material'
          THEN m.material_name
        ELSE f.item_name
      END AS subject,
      CAST(s.qty_before AS CHAR) AS oldQty,
      CAST(s.qty_after AS CHAR) AS newQty,
      CAST(s.qty_after - s.qty_before AS CHAR) AS quantityChange,
      s.movement_reason AS reason,
      COALESCE(${jobOrderReferenceSql()}, s.reference_no) AS reference,
      CASE WHEN s.item_type = 'raw_material' THEN m.item_code ELSE f.item_code END AS itemCode,
      CASE
        WHEN s.item_type = 'finished_good'
          THEN 'pcs'
        ELSE u.abbreviation
      END AS unit,
      CAST(s.performed_by_user_id AS CHAR) AS actorId,
      employee.full_name AS actorName,
      s.created_at AS date
    FROM stock_movement s
    LEFT JOIN raw_material m
      ON m.material_id = s.raw_material_id
    LEFT JOIN finished_good f
      ON f.finished_good_id = s.finished_good_id
    LEFT JOIN unit_of_measure u
      ON u.uom_id = s.uom_id
    LEFT JOIN job_order j ON j.jo_id = s.jo_id
    LEFT JOIN user_account employee
      ON employee.user_id = s.performed_by_user_id AND s.item_type = 'raw_material'
    WHERE
      (s.item_type = 'raw_material' AND m.is_active = 1)
      OR
      (s.item_type = 'finished_good' AND f.is_active = 1)
    ORDER BY s.created_at DESC, s.movement_id DESC
    LIMIT ?
  `, [6]);

  return records.map(record => {
    const kind = movementKind(record);
    return {
      id: `movement-${record.id}`,
      date: record.date,
      kind,
      title: movementTitles[kind],
      subject: record.subject,
      reference: record.reference || record.itemCode || null,
      oldQty: record.oldQty,
      newQty: record.newQty,
      quantityChange: record.quantityChange,
      reason: record.reason,
      unit: record.unit,
      actorId: record.actorId,
      actorName: record.actorName || null
    };
  });
}

export function createWarehouseDashboardReadService({
  db,
  queryRows = rows
}) {
  return {
    async getDashboard(actor) {
      if (
        actor?.accountType !== 'employee' ||
        actor.roleCode !== 'warehouse'
      ) {
        return {
          success: false,
          code: 'FORBIDDEN'
        };
      }

      try {
        return await readWarehouseSnapshot(
          db,
          async connection => {
            const stock = await loadWarehouseStockV2(connection, queryRows);
            const finishedGoods = await loadOutstandingFinishedGoods(connection, queryRows);
            const readyForDispatch = await loadReadyForDispatch(connection, queryRows);
            const topClientsByOrders = await loadTopClientsByOrders(connection, queryRows);
            const inventoryActivity = await loadInventoryActivity(connection, queryRows);
            const waybillActivity = await loadWaybillActivity(connection, queryRows);
            const handoverActivity = await loadJOHandoverActivity(connection, queryRows);
            return ok({
              ...stock,
              finishedGoods,
              readyForDispatch,
              topClientsByOrders,
              recentActivity: mergeRecentActivity(
                inventoryActivity,
                waybillActivity,
                handoverActivity
              ),
              recentActivityComplete: false
            });
          }
        );
      } catch (error) {
        return failure(error);
      }
    }
  };
}

// Preserve the original Operations Dashboard loader contract.
export async function loadWarehouseStock(
  connection,
  queryRows = rows
) {
  const rawMaterials = await queryRows(connection, `
    SELECT
      CAST(m.material_id AS CHAR) AS id,
      m.material_name AS name,
      m.qty_in_stock AS qtyInStock,
      m.quantity_status AS quantityStatus,
      m.reorder_threshold AS threshold,
      m.threshold_status AS thresholdStatus,
      u.abbreviation AS unit
    FROM raw_material m
    JOIN unit_of_measure u
      ON u.uom_id = m.uom_id
    WHERE m.is_active = 1
    ORDER BY m.material_name, m.material_id
  `);

  const finishedGoods = await queryRows(connection, `
    SELECT
      CAST(finished_good_id AS CHAR) AS id,
      qty_in_stock AS qtyInStock,
      quantity_status AS quantityStatus
    FROM finished_good
    WHERE is_active = 1
    ORDER BY finished_good_id
  `);

  return summarizeWarehouseStock(
    rawMaterials,
    finishedGoods
  );
}
