import {object, requireThat, paging, text, rows, ok} from './core.js';
import {inquiryReferenceSql} from './inquiry-reference.js';
import {jobOrderReferenceSql} from './job-order-reference.js';
import {purchaseOrderReferenceSql} from './purchase-order-reference.js';

// Completion comes from the committed completion transition, with the recorded
// delivery date retained for older records that have no transition audit.
export const shipmentCompletionSql = `COALESCE((SELECT MAX(done.occurred_at) FROM audit_event done
  WHERE done.subject_type='delivery' AND done.subject_id=d.delivery_id
  AND done.action='delivery.status_changed'
  AND JSON_UNQUOTE(JSON_EXTRACT(done.after_value,'$.status')) IN ('delivered','picked_up')),d.delivered_date)`;
const handoffDate = `(SELECT MIN(sent.occurred_at) FROM audit_event sent WHERE sent.subject_type='delivery' AND sent.subject_id=d.delivery_id AND sent.action='delivery.handed_off')`;

// Read projection of the existing signedReceipt quantity rule, for the selected
// delivery only. Its timestamp is the last actual accepted signed receipt.
export const fulfillmentCompletionSql = `CASE WHEN EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=d.jo_id)
  AND NOT EXISTS(SELECT 1 FROM job_order_item oi WHERE oi.jo_id=d.jo_id AND oi.quantity>COALESCE((
    SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery dx ON dx.delivery_id=di.delivery_id
    WHERE di.jo_item_id=oi.jo_item_id AND dx.jo_id=oi.jo_id AND dx.status IN ('delivered','picked_up')
    AND EXISTS(SELECT 1 FROM delivery_receipt dr JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
      JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available' WHERE dr.delivery_id=dx.delivery_id)),0))
  THEN (SELECT MAX(sr.received_at) FROM delivery dx JOIN delivery_receipt dr ON dr.delivery_id=dx.delivery_id
    JOIN signed_delivery_receipt sr ON sr.delivery_receipt_id=dr.delivery_receipt_id
    JOIN document sd ON sd.document_id=sr.document_id AND sd.storage_status='available'
    WHERE dx.jo_id=d.jo_id AND dx.status IN ('delivered','picked_up')) ELSE NULL END`;

export async function pagedLogisticsShipments(c, query, {from, columns, handoff}) {
  object(query, ['view','page','pageSize','q','status','dateFilter']);
  requireThat(['active','history'].includes(query.view));
  for (const key of ['page','pageSize']) requireThat(query[key] === undefined || /^(?:[1-9]\d*)$/.test(String(query[key])) && ['string','number'].includes(typeof query[key]));
  const {page: requestedPage, pageSize} = paging({...query,pageSize:query.pageSize ?? 10});
  const status = query.status ?? '';
  requireThat(['','pending','in_transit','delivered','picked_up'].includes(status));
  const period = query.dateFilter ?? 'all';
  requireThat(['all','today','7days','30days'].includes(period));
  const q = query.q === undefined ? '' : text(query.q, 254, false);
  const where = [handoff, query.view === 'active' ? "d.status IN ('pending','in_transit')" : "d.status IN ('delivered','picked_up')"];
  const params = [];
  if (status) { where.push('d.status=?'); params.push(status); }
  if (q) {
    // LOCATE treats user input literally, including percent/underscore characters.
    where.push(`(LOCATE(?,CONCAT_WS(' ',${inquiryReferenceSql()},i.inquiry_no,${jobOrderReferenceSql()},j.jo_no,${purchaseOrderReferenceSql()},p.po_no,c.company_name,dm.method_name,d.tracking_link))>0
      OR EXISTS(SELECT 1 FROM waybill sw WHERE sw.delivery_id=d.delivery_id AND LOCATE(?,sw.waybill_no)>0)
      OR EXISTS(SELECT 1 FROM delivery_receipt sr WHERE sr.delivery_id=d.delivery_id AND LOCATE(?,sr.dr_no)>0)
      OR EXISTS(SELECT 1 FROM sales_invoice si WHERE si.po_id=p.po_id AND LOCATE(?,CONCAT_WS(' ',si.invoice_no,CONCAT('INV-',LPAD(CAST(si.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(si.invoice_id AS CHAR))),'0'))))>0)
      OR EXISTS(SELECT 1 FROM delivery_item di JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id WHERE di.delivery_id=d.delivery_id AND LOCATE(?,ji.item_name)>0))`);
    params.push(q,q,q,q,q);
  }
  const dateColumn = query.view === 'history' ? shipmentCompletionSql : handoffDate;
  if (period !== 'all') {
    // Asia/Manila calendar boundaries; database sessions remain UTC.
    const today = 'DATE(UTC_TIMESTAMP() + INTERVAL 8 HOUR)';
    const days = {today:0,'7days':6,'30days':29}[period];
    where.push(`${dateColumn} >= DATE_SUB(DATE_SUB(${today},INTERVAL ? DAY),INTERVAL 8 HOUR) AND ${dateColumn} < DATE_SUB(DATE_ADD(${today},INTERVAL 1 DAY),INTERVAL 8 HOUR)`);
    params.push(days);
  }
  const filter = where.join(' AND ');
  const [[count]] = await c.execute(`SELECT COUNT(DISTINCT d.delivery_id) total FROM ${from} WHERE ${filter}`,params);
  const total = Number(count.total);
  requireThat(Number.isSafeInteger(total) && total >= 0, 'SERVICE_UNAVAILABLE');
  const page = Math.min(requestedPage, Math.max(1,Math.ceil(total/pageSize)));
  const items = total ? await rows(c,`SELECT ${columns},${shipmentCompletionSql} completedAt FROM ${from} WHERE ${filter} ORDER BY ${dateColumn} DESC,d.delivery_id DESC LIMIT ? OFFSET ?`,[...params,String(pageSize),String((page-1)*pageSize)]) : [];
  return ok({items,total,page,pageSize});
}
