import { logisticsHandoffPredicate } from '../phase2/logistics.js';

export const completedGoodsFrom = `
  FROM job_order j
  JOIN job_order_item ji ON ji.jo_id=j.jo_id
  JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id
  JOIN quotation_item qi
    ON qi.quotation_item_id=ji.quotation_item_id AND qi.quotation_id=q.quotation_id
  JOIN inquiry i ON i.inquiry_id=q.inquiry_id
  JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id AND ii.inquiry_id=i.inquiry_id
  JOIN client c ON c.client_id=i.client_id
  JOIN filter_type ft ON ft.filter_type_id=ii.filter_type_id
`;

export const completedGoodsEligibility = `
  j.completed_at IS NOT NULL AND j.archived_at IS NULL
  AND j.status IN ('ready_for_dispatch','delivered') AND i.status <> 'archived'
`;

export const activeGoodsInquiryEligibility = "i.status NOT IN ('rejected','cancelled')";

export const goodsShipmentTotals = `
  SELECT di.jo_item_id, d.jo_id,
    SUM(CASE WHEN d.status='pending' THEN di.quantity ELSE 0 END) handedOffPending,
    SUM(CASE WHEN d.status='in_transit' THEN di.quantity ELSE 0 END) inTransit,
    SUM(CASE WHEN d.status IN ('delivered','picked_up') THEN di.quantity ELSE 0 END) delivered
  FROM delivery_item di
  JOIN delivery d ON d.delivery_id=di.delivery_id
  WHERE d.status IN ('pending','in_transit','delivered','picked_up')
    AND ${logisticsHandoffPredicate}
  GROUP BY di.jo_item_id,d.jo_id
`;

export const goodsShipmentJoin = `
  LEFT JOIN (${goodsShipmentTotals}) shipment
    ON shipment.jo_item_id=ji.jo_item_id AND shipment.jo_id=j.jo_id
`;

// Active Inventory and the Dashboard group linked production by client and
// internal part number, falling back to the recorded name when the PN is blank.
const normalized = column =>
  `LOWER(REGEXP_REPLACE(CONVERT(${column} USING utf8mb4), '^[[:space:]\u00A0\uFEFF]+|[[:space:]\u00A0\uFEFF]+$', ''))`;
const partNumber = normalized('ji.enterfil_pn');
export const activeGoodsProductKey = `
  CONVERT(CASE WHEN NULLIF(${partNumber}, '') IS NULL
    THEN CONCAT('name:', COALESCE(${normalized('ji.item_name')}, ''))
    ELSE CONCAT('pn:', ${partNumber}) END USING utf8mb4) COLLATE utf8mb4_0900_bin
`;
