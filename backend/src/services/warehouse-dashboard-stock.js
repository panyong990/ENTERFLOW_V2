import { rows } from '../phase2/core.js';
import {
  activeGoodsInquiryEligibility, activeGoodsProductKey, completedGoodsEligibility,
  completedGoodsFrom, goodsShipmentJoin
} from './completed-finished-goods.sql.js';

const previewLimit = 5;

export async function loadWarehouseStock(connection, queryRows = rows) {
  const records = await queryRows(connection, `
    WITH assessed AS (
      SELECT m.material_id, m.material_name, m.qty_in_stock, u.abbreviation,
        CASE WHEN m.threshold_status = 'verified' AND m.reorder_threshold >= 0
          THEN m.reorder_threshold END AS minimum,
        CASE
          WHEN NOT (m.quantity_status <=> 'verified') OR m.qty_in_stock IS NULL
            OR m.qty_in_stock < 0 THEN 'unverified'
          WHEN m.qty_in_stock = 0 THEN 'out-of-stock'
          WHEN NOT (m.threshold_status <=> 'verified') OR m.reorder_threshold IS NULL
            OR m.reorder_threshold < 0 THEN 'unverified'
          WHEN m.qty_in_stock <= m.reorder_threshold THEN 'low-stock'
          ELSE 'in-stock'
        END AS status
      FROM raw_material m
      JOIN unit_of_measure u ON u.uom_id = m.uom_id
      WHERE m.is_active = 1
    ),
    stats AS (
      SELECT COUNT(*) AS tracked, COUNT(CASE WHEN status = 'unverified' THEN 1 END) AS unassessed,
        COUNT(CASE WHEN status IN ('out-of-stock', 'low-stock') THEN 1 END) AS confirmed
      FROM assessed
    ),
    alerts AS (
      SELECT assessed.*, ROW_NUMBER() OVER (
        ORDER BY (status = 'out-of-stock') DESC,
          CAST(qty_in_stock AS DECIMAL(40,16)) / NULLIF(minimum, 0),
          material_name, material_id
      ) AS urgency
      FROM assessed
      WHERE status IN ('out-of-stock', 'low-stock')
      ORDER BY urgency LIMIT ?
    )
    SELECT stats.*, CAST(alerts.material_id AS CHAR) AS id, alerts.material_name AS name,
      CAST(alerts.qty_in_stock AS CHAR) AS quantity,
      CAST(alerts.minimum AS CHAR) AS minimum, alerts.abbreviation AS unit, alerts.status
    FROM stats LEFT JOIN alerts ON TRUE
    ORDER BY alerts.urgency
  `, [previewLimit]);

  const [summary] = records;
  const unverifiedItems = Number(summary.unassessed);
  const lowStockAlerts = records.flatMap(({ id, name, quantity, minimum, unit, status }) =>
    id === null ? [] : [{ id, name, current: quantity, minimum, unit, status }]
  );
  return {
    trackedRawMaterialItems: Number(summary.tracked),
    lowStock: {
      confirmedItems: Number(summary.confirmed),
      unverifiedItems,
      complete: unverifiedItems === 0
    },
    lowStockAlerts
  };
}

export async function loadOutstandingFinishedGoods(connection, queryRows = rows) {
  const [result] = await queryRows(connection, `
    WITH products AS (
      SELECT i.client_id, ${activeGoodsProductKey} AS productKey,
        SUM(CAST(ji.quantity AS DECIMAL(30,4)) - COALESCE(shipment.delivered, 0)) AS outstanding,
        COUNT(CASE WHEN ji.quantity IS NULL OR ji.quantity < 0
          OR COALESCE(shipment.handedOffPending, 0) + COALESCE(shipment.inTransit, 0)
            + COALESCE(shipment.delivered, 0) > ji.quantity THEN 1 END) AS invalidLines
      ${completedGoodsFrom}
      ${goodsShipmentJoin}
      WHERE ${completedGoodsEligibility} AND ${activeGoodsInquiryEligibility}
      GROUP BY i.client_id, productKey
    )
    SELECT COUNT(CASE WHEN outstanding > 0 THEN 1 END) AS recordedItems,
      CAST(COALESCE(SUM(outstanding), 0) AS CHAR) AS totalQuantity,
      COALESCE(SUM(invalidLines), 0) AS invalidLines
    FROM products
  `);
  if (Number(result.invalidLines) !== 0) throw new Error('Invalid finished goods fulfillment');
  return { recordedItems: Number(result.recordedItems), totalQuantity: result.totalQuantity };
}

export async function loadTopClientsByOrders(connection, queryRows = rows) {
  const records = await queryRows(connection, `
    WITH clients AS (
      SELECT i.client_id, c.company_name, COUNT(DISTINCT i.inquiry_id) AS totalOrders
      ${completedGoodsFrom}
      WHERE ${completedGoodsEligibility} AND ${activeGoodsInquiryEligibility}
      GROUP BY i.client_id, c.company_name
    )
    SELECT CAST(client_id AS CHAR) AS clientId, company_name AS client,
      totalOrders, COUNT(*) OVER() AS totalClients
    FROM clients
    ORDER BY totalOrders DESC, company_name, client_id
    LIMIT ?
  `, [previewLimit]);
  return {
    total: records.length ? Number(records[0].totalClients) : 0,
    items: records.map(({ clientId, client, totalOrders }) => ({ clientId, client, totalOrders: Number(totalOrders) }))
  };
}

// Preserve the stock classification contract used by Owner and Operations.
function decimal(value) {
  if (value == null) return null;

  const match = /^(\d+)(?:\.(\d{1,4}))?$/.exec(
    String(value)
  );

  if (!match) return null;

  return BigInt(match[1]) * 10000n +
    BigInt((match[2] ?? '').padEnd(4, '0'));
}

export function classifyStock(
  quantity,
  quantityStatus,
  threshold,
  thresholdStatus
) {
  if (quantityStatus !== 'verified') {
    return 'unverified';
  }

  const qty = decimal(quantity);

  if (qty === null) return 'unverified';

  if (qty === 0n) return 'out-of-stock';

  if (thresholdStatus !== 'verified') {
    return 'unverified';
  }

  const minimum = decimal(threshold);

  if (minimum === null) return 'unverified';

  return qty <= minimum
    ? 'low-stock'
    : 'in-stock';
}

// Preserve the existing Operations stock summary contract.
export function summarizeWarehouseStock(
  rawMaterials,
  finishedGoods
) {
  const lowStockAlerts = [];
  let unverifiedRawMaterialItems = 0;

  for (const item of rawMaterials) {
    const status = classifyStock(
      item.qtyInStock,
      item.quantityStatus,
      item.threshold,
      item.thresholdStatus
    );

    if (status === 'unverified') {
      unverifiedRawMaterialItems++;
      continue;
    }

    if (status === 'in-stock') continue;

    lowStockAlerts.push({
      id: String(item.id),
      name: item.name,
      current: String(item.qtyInStock),
      minimum: item.thresholdStatus === 'verified'
        && decimal(item.threshold) !== null
        ? String(item.threshold)
        : null,
      unit: item.unit,
      status
    });
  }

  let verifiedFinishedGoodsQuantity = 0n;
  let unverifiedFinishedGoodsItems = 0;

  for (const item of finishedGoods) {
    const qty = decimal(item.qtyInStock);

    if (
      item.quantityStatus !== 'verified' ||
      qty === null ||
      qty % 10000n !== 0n
    ) {
      unverifiedFinishedGoodsItems++;
      continue;
    }

    verifiedFinishedGoodsQuantity += qty / 10000n;
  }

  return {
    trackedRawMaterialItems: rawMaterials.length,

    finishedGoods: {
      recordedItems: finishedGoods.length,
      totalQuantity: unverifiedFinishedGoodsItems === 0
        ? verifiedFinishedGoodsQuantity.toString()
        : null,
      verifiedQuantity:
        verifiedFinishedGoodsQuantity.toString(),
      unverifiedItems: unverifiedFinishedGoodsItems,
      complete: unverifiedFinishedGoodsItems === 0
    },

    lowStock: {
      confirmedItems: lowStockAlerts.length,
      unverifiedItems: unverifiedRawMaterialItems,
      complete: unverifiedRawMaterialItems === 0
    },

    lowStockAlerts
  };
}
