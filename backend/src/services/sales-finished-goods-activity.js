import { rows } from '../phase2/core.js';
import { inquiryReference } from '../phase2/inquiry-reference.js';

const normalize = value => String(value ?? '').trim().toLocaleLowerCase();
const productKey = item => JSON.stringify([String(item.clientId),
  normalize(item.enterFilPN) ? 'pn' : 'name', normalize(item.enterFilPN) || normalize(item.itemName)]);

// Production handover persists JO items and deliveries, not finished_good rows.
// Include those recorded manufactured products for Sales without registering
// stock or inventing an item code. Warehouse continues to use its own catalog.
export async function includeCompletedSalesGoods(connection, data) {
  const completed = await rows(connection, `SELECT
    CAST(ji.jo_item_id AS CHAR) id, ji.item_code itemCode,
    ji.enterfil_pn enterFilPN, ji.item_name itemName,
    CAST(i.client_id AS CHAR) clientId, c.company_name client,
    CAST(ii.filter_type_id AS CHAR) filterTypeId, ft.filter_type_name filterTypeLabel,
    CAST(i.inquiry_id AS CHAR) orderId, CAST(ii.inquiry_item_id AS CHAR) lineId,
    j.jo_no jobReference, p.po_no purchaseOrderReference
    FROM job_order j
    JOIN job_order_item ji ON ji.jo_id=j.jo_id
    JOIN purchase_order p ON p.po_id=j.po_id
    JOIN quotation q ON q.quotation_id=p.quotation_id
    JOIN quotation_item qi ON qi.quotation_item_id=ji.quotation_item_id AND qi.quotation_id=q.quotation_id
    JOIN inquiry i ON i.inquiry_id=q.inquiry_id
    JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id AND ii.inquiry_id=i.inquiry_id
    JOIN client c ON c.client_id=i.client_id
    JOIN filter_type ft ON ft.filter_type_id=ii.filter_type_id
    WHERE j.completed_at IS NOT NULL AND j.archived_at IS NULL
      AND j.status IN ('ready_for_dispatch','delivered') AND i.status <> 'archived'
    ORDER BY j.completed_at, j.jo_id, ji.jo_item_id`);

  return mergeCompletedSalesGoods(data, completed);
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
