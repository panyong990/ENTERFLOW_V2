import { rows } from '../phase2/core.js';
import { summarizeFinishedGoods } from './operations-finished-goods-detail.service.js';
import { inquiryReference } from '../phase2/inquiry-reference.js';
import {
  activeGoodsInquiryEligibility, activeGoodsProductKey, completedGoodsEligibility,
  completedGoodsFrom, goodsShipmentJoin
} from './completed-finished-goods.sql.js';

const normalize = value => String(value ?? '').trim().toLocaleLowerCase();
const productKey = item => item.productKey !== undefined
  ? JSON.stringify([String(item.clientId), item.productKey])
  : JSON.stringify([String(item.clientId),
  normalize(item.enterFilPN) ? 'pn' : 'name', normalize(item.enterFilPN) || normalize(item.itemName)]);

// Production handover persists JO items and deliveries, not finished_good rows.
// Include those recorded manufactured products for Sales without registering
// stock or inventing an item code. Warehouse continues to use its own catalog.
export async function includeCompletedSalesGoods(connection, data, { operationsScope = false, activeInventory = false } = {}) {
  const completed = await rows(connection, `SELECT
    CAST(ji.jo_item_id AS CHAR) id, ji.item_code itemCode,
    ji.enterfil_pn enterFilPN, ji.item_name itemName,
    CAST(i.client_id AS CHAR) clientId, c.company_name client,
    CAST(ii.filter_type_id AS CHAR) filterTypeId, ft.filter_type_name filterTypeLabel,
    CAST(i.inquiry_id AS CHAR) orderId, CAST(ii.inquiry_item_id AS CHAR) lineId,
    j.jo_no jobReference, p.po_no purchaseOrderReference
    ${activeInventory ? `,
      ${activeGoodsProductKey} productKey,
      CAST(j.jo_id AS CHAR) jobId,
      DATE_FORMAT(j.completed_at + INTERVAL 8 HOUR, '%Y-%m-%d') completedOn,
      CAST(ji.quantity AS CHAR) manufactured,
      CAST(COALESCE(shipment.handedOffPending,0) AS CHAR) handedOffPending,
      CAST(COALESCE(shipment.inTransit,0) AS CHAR) inTransit,
      CAST(COALESCE(shipment.delivered,0) AS CHAR) delivered
    ` : ''}
    ${completedGoodsFrom}
    ${activeInventory ? goodsShipmentJoin : ''}
    WHERE ${completedGoodsEligibility}
      ${operationsScope ? `AND ${activeGoodsInquiryEligibility}` : ''}
    ORDER BY j.completed_at, j.jo_id, ji.jo_item_id`);

  return activeInventory
    ? mergeActiveFinishedGoods(data, completed)
    : mergeCompletedSalesGoods(data, completed);
}

export function mergeCompletedSalesGoods(data, completed) {
  const items = data.items.map(item => ({ ...item, originalId: item.id, source: 'catalog', id: `catalog:${item.id}` }));
  const byProduct = new Map(items.map(item => [productKey(item), item]));
  const orders = data.orders.map(order => ({ ...order,
    code: `${order.code ?? ''} ${inquiryReference(String(order.id))}`,
    products: [...order.products] }));
  const byOrder = new Map(orders.map(order => [String(order.id), order]));
  for (const record of completed) {
    const key = productKey(record);
    if (!byProduct.has(key)) {
      const item = { ...record, itemCode: record.itemCode ?? '', originalId: record.id,
        source: 'completed-job', id: `completed-job:${record.id}` };
      items.push(item);
      byProduct.set(key, item);
    }
    const order = byOrder.get(String(record.orderId));
    if (!order || String(order.clientId) !== String(record.clientId)) continue;
    order.code += ` ${record.jobReference ?? ''} ${record.purchaseOrderReference ?? ''}`;
    const product = order.products.find(product => String(product.id) === String(record.lineId));
    // The explicit JO -> quotation line -> inquiry line relationship establishes
    // the internal PN even when it differs from the customer's OEM reference.
    if (product && (!normalize(record.enterFilPN) || normalize(product.oem) !== normalize(record.enterFilPN))) {
      order.products.push({ ...product, oem: record.enterFilPN || null, filterName: record.itemName });
    }
  }
  return { ...data, items, orders };
}


// Active inventory represents completed production that remains
// outstanding for delivery. It is not a separate stock balance.
export function mergeActiveFinishedGoods(data, completed) {
  const groups = new Map();

  for (const record of completed) {
    const key = productKey(record);
    const group = groups.get(key) ?? [];
    group.push(record);
    groups.set(key, group);
  }

  const historical = mergeCompletedSalesGoods(
    { ...data, items: [] },
    completed
  );

  const items = [];

  for (const item of historical.items) {
    const lines = groups.get(productKey(item)) ?? [];
    const fulfillment = summarizeFinishedGoods(lines);
    const totals = fulfillment.totals;

    const outstanding =
      Number(totals.manufactured) - Number(totals.delivered);

    if (!Number.isSafeInteger(outstanding) || outstanding < 0) {
      throw new Error('Invalid outstanding finished goods quantity');
    }

    if (outstanding === 0) continue;

    const status = Number(totals.inTransit) > 0
      ? 'In Transit'
      : Number(totals.handedOffPending) > 0
        ? 'Handed Off'
        : 'Awaiting Dispatch';

    items.push({
      ...item,
      fulfillment: totals,
      outstandingQuantity: outstanding,
      fulfillmentStatus: status
    });
  }

  return { ...historical, items };
}
