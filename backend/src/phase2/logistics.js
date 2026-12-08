import { currentCompanyAddressSql, readWithCompanyAddress } from '../services/company-address-projection.js';
import { purchaseOrderReferenceSql as drPurchaseOrderReferenceSql } from './purchase-order-reference.js';
import { ok, read, rows, one, id, text, object, requireThat, paging, transaction, lockInquiry, inquiryFor, insert, changed, audit, notifyClient, notifyRole, reference, date, failure } from './core.js';
import { deliveryFrom, deliveryColumns } from './reads.js';
import {resolveDispatchEstimate} from "./delivery-estimate.js";
import {pagedLogisticsShipments,shipmentCompletionSql,fulfillmentCompletionSql} from './logistics-pagination.js';
import {readWarehouseSnapshot} from '../services/warehouse-read-snapshot.js';
import {pagedAccountingDeliveries} from './accounting-delivery-pagination.js';
import {pagedPendingWaybills} from './warehouse-pending-pagination.js';
import { ensureWaybill, recordWaybillPrint, makeShortWaybillReference } from './waybillGeneration.js';
const handoff = "EXISTS(SELECT 1 FROM audit_event ae WHERE ae.subject_type='delivery' AND ae.subject_id=d.delivery_id AND ae.action='delivery.handed_off') AND EXISTS(SELECT 1 FROM waybill hw WHERE hw.delivery_id=d.delivery_id AND hw.printed_at IS NOT NULL) AND EXISTS(SELECT 1 FROM delivery_receipt hdr JOIN document hd ON hd.document_id=hdr.document_id AND hd.storage_status='available' WHERE hdr.delivery_id=d.delivery_id)";
export { handoff as logisticsHandoffPredicate };
export function createShipmentReadService({
  db,
  roleCode,
  handoffOnly = false,
  printedWaybillOnly = false
}) {


  const logisticsColumns = roleCode === 'logistics' ? `,
    ${drPurchaseOrderReferenceSql()} purchaseOrderReference,
    NULLIF(TRIM(q.place_of_delivery),'') deliveryAddress,
    (SELECT CASE WHEN COUNT(*)=1 THEN
      MAX(CONCAT('INV-',LPAD(CAST(si.invoice_id AS CHAR),
      GREATEST(3,CHAR_LENGTH(CAST(si.invoice_id AS CHAR))),'0')))
      ELSE NULL END
      FROM sales_invoice si WHERE si.po_id=p.po_id) salesInvoiceReference,
    (SELECT CASE WHEN COUNT(*)=1 THEN MAX(si.total_amount)
      ELSE NULL END FROM sales_invoice si
      WHERE si.po_id=p.po_id) invoiceAmount,
    (SELECT GROUP_CONCAT(ji.item_name ORDER BY ji.line_no
      SEPARATOR ', ')
      FROM delivery_item di
      JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id
      AND ji.jo_id=d.jo_id
      WHERE di.delivery_id=d.delivery_id) itemNames,
    (SELECT CAST(SUM(di.quantity) AS CHAR)
      FROM delivery_item di
      WHERE di.delivery_id=d.delivery_id) totalQuantity,
    (SELECT w.waybill_no FROM waybill w
      WHERE w.delivery_id=d.delivery_id
      AND w.printed_at IS NOT NULL
      ORDER BY w.printed_at DESC,w.waybill_id DESC
      LIMIT 1) waybillReference,
    (SELECT MAX(w.printed_at) FROM waybill w
      WHERE w.delivery_id=d.delivery_id) waybillPrintedAt,
    (SELECT r.dr_no FROM delivery_receipt r
      WHERE r.delivery_id=d.delivery_id LIMIT 1)
      deliveryReceiptReference,
    (SELECT r.generated_at FROM delivery_receipt r
      WHERE r.delivery_id=d.delivery_id LIMIT 1)
      deliveryReceiptGeneratedAt
  ` : '';

  const accountingColumns = ['accounting','logistics'].includes(roleCode) ? `,
    (SELECT MIN(ae.occurred_at) FROM audit_event ae
      WHERE ae.subject_type='delivery'
      AND ae.subject_id=d.delivery_id
      AND ae.action='delivery.handed_off') deliveryReceiptSentToLogisticsAt,
    (SELECT MIN(sent.occurred_at)
      FROM audit_event sent
      WHERE sent.subject_type='delivery'
      AND sent.subject_id=d.delivery_id
      AND sent.action='delivery.sent_to_client')
      deliveryReceiptSentToClientAt,
    (SELECT CAST(r.document_id AS CHAR)
      FROM delivery_receipt r
      WHERE r.delivery_id=d.delivery_id
      LIMIT 1) receiptDocumentId,
    (SELECT CAST(sr.document_id AS CHAR)
      FROM signed_delivery_receipt sr
      JOIN delivery_receipt r
        ON r.delivery_receipt_id=sr.delivery_receipt_id
      JOIN document sd
        ON sd.document_id=sr.document_id
        AND sd.storage_status='available'
      WHERE r.delivery_id=d.delivery_id
      ORDER BY sr.received_at DESC,sr.document_id DESC
      LIMIT 1) signedReceiptDocumentId,
    (SELECT MAX(sr.received_at)
      FROM signed_delivery_receipt sr
      JOIN delivery_receipt r
        ON r.delivery_receipt_id=sr.delivery_receipt_id
      JOIN document sd
        ON sd.document_id=sr.document_id
        AND sd.storage_status='available'
      WHERE r.delivery_id=d.delivery_id) signedReceiptReceivedAt,
    (SELECT CASE
      WHEN COUNT(*)=1 THEN MAX(v.delivered_date)
      ELSE NULL END
      FROM sales_invoice v
      WHERE v.po_id=j.po_id
        AND v.payment_terms IN ('NET15','NET30')
        AND v.delivered_date IS NOT NULL
        AND v.due_date IS NOT NULL
    ) paymentCycleStartedAt,
    (SELECT CASE
      WHEN COUNT(*)=1 THEN MAX(v.due_date)
      ELSE NULL END
      FROM sales_invoice v
      WHERE v.po_id=j.po_id
        AND v.payment_terms IN ('NET15','NET30')
        AND v.delivered_date IS NOT NULL
        AND v.due_date IS NOT NULL
    ) invoiceDueDate
  ` : '';

  const authorized = actor => requireThat(actor?.accountType === 'employee' && actor.roleCode === roleCode && id(actor.userId), 'FORBIDDEN');
  return {
    listShipments: async (actor, query = {}) => {
      if(roleCode==='warehouse'&&query.pendingWaybillsOnly===true&&query.page!==undefined){
        try {authorized(actor);return await readWarehouseSnapshot(db,c=>pagedPendingWaybills(c,query,{from:deliveryFrom,columns:deliveryColumns}));}
        catch(error){return failure(error);}
      }
      if (roleCode === 'accounting' && printedWaybillOnly && query.view !== undefined) {
        try {
          authorized(actor);
          return await readWarehouseSnapshot(db,c=>pagedAccountingDeliveries(c,query,{from:deliveryFrom,columns:deliveryColumns+accountingColumns}));
        } catch(error) { return failure(error); }
      }
      if (roleCode === 'logistics' && query.view !== undefined) {
        try {
          authorized(actor);
          return await readWarehouseSnapshot(db,c=>pagedLogisticsShipments(c,query,{from:deliveryFrom,columns:deliveryColumns+accountingColumns+logisticsColumns,handoff}));
        } catch(error) { return failure(error); }
      }
      return read(db, async c => {
      authorized(actor);
      const {
          pageSize
        } = paging(query),
        params = [],
        where = ['1=1'];
      if (handoffOnly) where.push(handoff);
      if (printedWaybillOnly) where.push("d.status<>'cancelled'");
      if (printedWaybillOnly) where.push("EXISTS(SELECT 1 FROM waybill aw WHERE aw.delivery_id=d.delivery_id AND aw.printed_at IS NOT NULL)");
      if (query.pendingWaybillsOnly === true) {
        requireThat(roleCode === 'warehouse', 'FORBIDDEN');
        where.push(`NOT EXISTS (
          SELECT 1
          FROM waybill pending_wb
          JOIN audit_event verified
            ON verified.subject_type='waybill'
            AND verified.subject_id=pending_wb.waybill_id
            AND verified.action='waybill.scan_verified'
          WHERE pending_wb.delivery_id=d.delivery_id
        )`);
      }
      if (query.orderId) {
        requireThat(id(query.orderId));
        where.push('i.inquiry_id=?');
        params.push(query.orderId);
      }
      if (query.status) {
        requireThat(['pending', 'in_transit', 'delivered', 'picked_up', 'cancelled'].includes(query.status));
        where.push('d.status=?');
        params.push(query.status);
      }
      return ok(await rows(c, `SELECT ${deliveryColumns}${accountingColumns}${logisticsColumns} FROM ${deliveryFrom} WHERE ${where.join(' AND ')} ORDER BY d.created_at DESC,d.delivery_id DESC LIMIT ?`, [...params, String(pageSize)]));
    });
    },
    getShipment: (actor, target) => read(db, async c => {
      authorized(actor);
      requireThat(id(target));
      const printColumns = structured => ['warehouse', 'accounting'].includes(roleCode) ? `,${roleCode === 'accounting' ? drPurchaseOrderReferenceSql() : 'p.po_no'} purchaseOrderReference,
    ${roleCode === 'accounting' ? "NULLIF(TRIM(q.place_of_delivery),'') placeOfDelivery,j.payment_terms paymentTermCode," : "NULLIF(TRIM(q.place_of_delivery),'') deliveryAddress,"}i.contact_person contactPerson,
        (SELECT CASE WHEN COUNT(*)=1 THEN MAX(si.invoice_no) ELSE NULL END FROM sales_invoice si WHERE si.po_id=p.po_id) salesInvoiceReference,
        (SELECT CAST(COUNT(*) AS CHAR) FROM sales_invoice si WHERE si.po_id=p.po_id) salesInvoiceCount,
        ${currentCompanyAddressSql('c.', structured)} clientAddress` : '';
      const completionColumns=roleCode==='logistics'?`,${shipmentCompletionSql} completedAt,${fulfillmentCompletionSql} fulfillmentCompletedAt`:'';
      const d = await readWithCompanyAddress(structured => one(c, `SELECT ${deliveryColumns}${printColumns(structured)}${accountingColumns}${logisticsColumns}${completionColumns} FROM ${deliveryFrom} WHERE d.delivery_id=?${handoffOnly ? ' AND ' + handoff : ''}${printedWaybillOnly ? ' AND EXISTS(SELECT 1 FROM waybill aw WHERE aw.delivery_id=d.delivery_id AND aw.printed_at IS NOT NULL)' : ''}`, [target]));
      requireThat(d, 'NOT_FOUND');
      const waybills = await rows(c, `SELECT CAST(waybill_id AS CHAR) id,CAST(delivery_id AS CHAR) shipmentId,waybill_no reference,${roleCode === 'warehouse' ? 'qr_identifier qrIdentifier,' : ''}printed_at printedAt FROM waybill WHERE delivery_id=?`, [target]);
      const deliveryReceipts = await rows(c, 'SELECT CAST(delivery_receipt_id AS CHAR) id,dr_no reference,CAST(document_id AS CHAR) documentId,generated_at generatedAt FROM delivery_receipt WHERE delivery_id=?', [target]);
      return ok({
        ...d,
        waybills,
        ...(['warehouse','accounting','logistics'].includes(roleCode) ? { waybillItems: await rows(c, `SELECT ji.item_name name,CAST(di.quantity AS CHAR) quantity
          ${roleCode === 'accounting' ? ',CAST(qi.unit_price AS CHAR) unitPrice,CAST(CASE WHEN di.quantity=qi.quantity THEN qi.line_total ELSE ROUND(di.quantity*qi.unit_price,2) END AS CHAR) lineAmount' : ''}
          FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id
          JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id
          ${roleCode === 'accounting' ? 'LEFT JOIN quotation_item qi ON qi.quotation_item_id=ji.quotation_item_id' : ''}
          WHERE di.delivery_id=? ORDER BY ji.line_no,di.delivery_item_id`, [target]) } : {}),
        deliveryReceipts
      });
    })
  };
}
export function createDeliveryOperations({
  db, makeWaybillReference = makeShortWaybillReference
}) {
  return {
    create: (actor, body) => transaction(db, actor, ['warehouse', 'admin'], async (c, a) => {
      object(body, ['jobOrderId', 'deliveryMethodId', 'items', 'estimatedDeliveryDate', 'driverName', 'driverContact', 'vehiclePlate', 'trackingLink']);
      requireThat(id(body.jobOrderId) && id(body.deliveryMethodId));
      requireThat(Array.isArray(body.items) && body.items.length && body.items.length <= 100 && new Set(body.items.map(x => x.jobOrderItemId)).size === body.items.length);
      const inquiryId = await inquiryFor(c, 'job_order', 'jo_id', body.jobOrderId),
        i = await lockInquiry(c, inquiryId);
      const job = await one(c, 'SELECT * FROM job_order WHERE jo_id=? FOR UPDATE', [body.jobOrderId]);
      requireThat(job.status === 'ready_for_dispatch', 'INVALID_STATE');
      requireThat(await one(c, 'SELECT delivery_method_id FROM delivery_method WHERE delivery_method_id=? AND is_active=1', [body.deliveryMethodId]), 'REFERENCE_DATA_MISSING');
      if (body.estimatedDeliveryDate) date(body.estimatedDeliveryDate);
      if (body.trackingLink) {
        const u = new URL(body.trackingLink);
        requireThat(['https:', 'http:'].includes(u.protocol) && !u.username && !u.password);
      }
      const delivery = await insert(c, "INSERT INTO delivery(jo_id,delivery_method_id,status,estimated_delivery_date,driver_name,driver_contact,vehicle_plate,tracking_link) VALUES (?,?,'pending',?,?,?,?,?)", [body.jobOrderId, body.deliveryMethodId, body.estimatedDeliveryDate ?? null, body.driverName ?? null, body.driverContact ?? null, body.vehiclePlate ?? null, body.trackingLink ?? null]);
      for (const line of body.items) {
        requireThat(id(line.jobOrderItemId) && Number.isInteger(line.quantity) && line.quantity > 0);
        const item = await one(c, 'SELECT quantity FROM job_order_item WHERE jo_item_id=? AND jo_id=? FOR UPDATE', [line.jobOrderItemId, body.jobOrderId]);
        requireThat(item, 'NOT_FOUND');
        const allocated = await one(c, "SELECT COALESCE(SUM(di.quantity),0) quantity FROM delivery_item di JOIN delivery d ON d.delivery_id=di.delivery_id WHERE di.jo_item_id=? AND d.status<>'cancelled'", [line.jobOrderItemId]);
        requireThat(BigInt(allocated.quantity) + BigInt(line.quantity) <= BigInt(item.quantity), 'INVALID_STATE');
        await insert(c, 'INSERT INTO delivery_item(delivery_id,jo_item_id,quantity) VALUES (?,?,?)', [delivery, line.jobOrderItemId, line.quantity]);
      }
      await audit(c, a, 'delivery.created', 'delivery', delivery, null, {
        jobOrderId: body.jobOrderId,
        inquiryId: i.id
      });
      return ok({
        id: delivery,
        status: 'pending'
      });
    }),
    sendToClient: (actor, target, body) =>
      transaction(db, actor, ['logistics'], async (c, a) => {
        requireThat(id(target));
        object(body, ['confirmed']);
        requireThat(body.confirmed === true);

        const inquiryId = await inquiryFor(
          c, 'delivery', 'delivery_id', target
        );

        const i = await lockInquiry(c, inquiryId);

        const d = await one(c,
          `SELECT d.* FROM delivery d
            WHERE d.delivery_id=?
            AND ${handoff} FOR UPDATE`,
          [target]
        );

        requireThat(d, 'NOT_FOUND');
        requireThat(d.status !== 'cancelled', 'INVALID_STATE');

        const receipt = await one(c,
          `SELECT CAST(r.delivery_receipt_id AS CHAR) id,
            r.dr_no reference,
            CAST(r.document_id AS CHAR) documentId
            FROM delivery_receipt r
            JOIN document doc
              ON doc.document_id=r.document_id
              AND doc.storage_status='available'
            WHERE r.delivery_id=? FOR UPDATE`,
          [target]
        );

        requireThat(receipt, 'INVALID_STATE');

        const previous = await one(c,
          `SELECT occurred_at sentAt
            FROM audit_event
            WHERE subject_type='delivery'
            AND subject_id=?
            AND action='delivery.sent_to_client'
            ORDER BY occurred_at LIMIT 1`,
          [target]
        );

        if (previous) {
          return ok({
            id: target,
            reference: receipt.reference,
            sent: true,
            alreadySent: true,
            sentAt: previous.sentAt
          });
        }

        await audit(
          c, a,
          'delivery.sent_to_client',
          'delivery',
          target,
          null,
          {
            receiptId: receipt.id,
            documentId: receipt.documentId,
            clientId: i.clientId,
            trackingLink: d.tracking_link ?? null
          }
        );

        await notifyClient(
          c,
          i.clientId,
          'Delivery receipt available',
          receipt.reference,
          'delivery'
        );

        const sent = await one(c,
          `SELECT occurred_at sentAt
            FROM audit_event
            WHERE subject_type='delivery'
            AND subject_id=?
            AND action='delivery.sent_to_client'
            ORDER BY occurred_at LIMIT 1`,
          [target]
        );

        requireThat(sent, 'INVALID_STATE');

        return ok({
          id: target,
          reference: receipt.reference,
          sent: true,
          alreadySent: false,
          sentAt: sent.sentAt
        });
      }),

    update: (actor, target, body) => transaction(db, actor, ['logistics'], async (c, a) => {
      requireThat(id(target));
      object(body, ['status', 'receivedBy', 'trackingLink', 'estimatedDeliveryDate']);
      requireThat(body.estimatedDeliveryDate===undefined || body.status==="in_transit");
      const inquiryId = await inquiryFor(c, 'delivery', 'delivery_id', target),
        i = await lockInquiry(c, inquiryId);
      const d = await one(c, `SELECT d.* FROM delivery d WHERE d.delivery_id=? AND ${handoff} FOR UPDATE`, [target]);
      requireThat(d, 'NOT_FOUND');
      if (body.status === undefined) {
        requireThat(
          Object.keys(body).length === 1 &&
          typeof body.trackingLink === 'string'
        );

        requireThat(
          ['pending', 'in_transit'].includes(d.status),
          'INVALID_STATE'
        );

        const trackingLink = body.trackingLink.trim();

        requireThat(trackingLink.length <= 500);

        if (trackingLink) {
          let url;

          try {
            url = new URL(trackingLink);
          } catch {
            requireThat(false);
          }

          requireThat(
            ['https:', 'http:'].includes(url.protocol) &&
            !url.username &&
            !url.password
          );
        }

        const next = trackingLink || null;

        if ((d.tracking_link ?? null) === next) {
          return ok({
            id: target,
            status: d.status,
            trackingLink: next
          });
        }

        await changed(
          c,
          'UPDATE delivery SET tracking_link=? WHERE delivery_id=?',
          [next, target]
        );

        await audit(
          c, a,
          'delivery.tracking_updated',
          'delivery',
          target,
          { trackingLink: d.tracking_link ?? null },
          { trackingLink: next }
        );

        return ok({
          id: target,
          status: d.status,
          trackingLink: next
        });
      }

      const transitions = {
        pending: ['in_transit', 'cancelled'],
        in_transit: ['delivered', 'picked_up']
      };
      requireThat(transitions[d.status]?.includes(body.status), 'INVALID_STATE');

      let dispatchEstimate=null;
      let previousEstimate=null;

      if(body.status==="in_transit"){
        const details=await one(c,
          "SELECT dm.method_name method, DATE_FORMAT(d.estimated_delivery_date,'%Y-%m-%d') estimatedDate FROM delivery d JOIN delivery_method dm ON dm.delivery_method_id=d.delivery_method_id WHERE d.delivery_id=?",
          [target]
        );

        requireThat(details,'NOT_FOUND');

        previousEstimate=details.estimatedDate??null;

        dispatchEstimate=resolveDispatchEstimate(
          details.method,
          previousEstimate,
          body.estimatedDeliveryDate,
          new Date(Date.now()+28800000).toISOString().slice(0,10)
        );
      }
      if (['delivered', 'picked_up'].includes(body.status)) text(body.receivedBy, 160);
      if (body.trackingLink) {
        const u = new URL(body.trackingLink);
        requireThat(['https:', 'http:'].includes(u.protocol) && !u.username && !u.password);
      }
      await changed(c, "UPDATE delivery SET status=?,estimated_delivery_date=COALESCE(?,estimated_delivery_date),dispatch_date=IF(?='in_transit',UTC_DATE(),dispatch_date),delivered_date=IF(? IN ('delivered','picked_up'),UTC_DATE(),delivered_date),dispatched_by_user_id=IF(?='in_transit',?,dispatched_by_user_id),received_by=COALESCE(?,received_by),tracking_link=COALESCE(?,tracking_link) WHERE delivery_id=?", [body.status, dispatchEstimate, body.status, body.status, body.status, a.userId, body.receivedBy ?? null, body.trackingLink ?? null, target]);
      if (['delivered', 'picked_up'].includes(body.status)) {
        // Record physical delivery completion independently.
        // Invoice payment terms begin only after signed receipt submission.
        const remaining = await one(c, `SELECT COUNT(*) n FROM job_order_item ji WHERE ji.jo_id=? AND ji.quantity>COALESCE((SELECT SUM(di.quantity) FROM delivery_item di JOIN delivery dx ON dx.delivery_id=di.delivery_id WHERE di.jo_item_id=ji.jo_item_id AND dx.status IN ('delivered','picked_up')),0)`, [String(d.jo_id)]);
        if (!Number(remaining.n)) {
          await changed(c, "UPDATE job_order SET status='delivered' WHERE jo_id=?", [String(d.jo_id)]);
          await changed(c, "UPDATE inquiry SET status='delivered' WHERE inquiry_id=?", [inquiryId]);

        }
      }
      await audit(c, a, 'delivery.status_changed', 'delivery', target, {
        status: d.status
      }, {
        status: body.status,
        receivedBy: body.receivedBy ?? null,
        ...(body.status==="in_transit"?{previousEstimatedDeliveryDate:previousEstimate,estimatedDeliveryDate:dispatchEstimate}:{})
      });
      await notifyClient(c, i.clientId, 'Delivery update', body.status, 'delivery');
      return ok({
        id: target,
        status: body.status,
        ...(body.status==="in_transit"?{estimatedDeliveryDate:dispatchEstimate}:{})
      });
    }),
    waybill: (actor, target, body = {}) => transaction(db, actor, ['warehouse'], async (c, a) => {
      requireThat(id(target));
      object(body, ['printed']);
      requireThat(body.printed === undefined || typeof body.printed === 'boolean');
      const inquiryId = await inquiryFor(c, 'delivery', 'delivery_id', target);
      await lockInquiry(c, inquiryId);
      let row = await ensureWaybill(c, target, a.userId, { makeReference: makeWaybillReference });
      if (body.printed === true) row = await recordWaybillPrint(c, row);
      await audit(c, a, body.printed === true ? 'waybill.printed' : 'waybill.generated', 'waybill', row.id, null, {
        deliveryId: target
      });
      return ok({
        ...row
      });
    }),
    receipt: (actor, target, body) => transaction(db, actor, ['accounting'], async (c, a) => {
      requireThat(id(target));
      object(body, ['documentId', 'handoff']);
      requireThat(body.handoff === undefined || typeof body.handoff === 'boolean');
      requireThat(id(body.documentId));
      const inquiryId = await inquiryFor(c, 'delivery', 'delivery_id', target);
      await lockInquiry(c, inquiryId);
      requireThat(await one(c, "SELECT document_id FROM document WHERE document_id=? AND uploaded_by_user_id=? AND storage_status='available' AND EXISTS(SELECT 1 FROM audit_event e WHERE e.subject_type='document' AND e.subject_id=document.document_id AND e.action='delivery.document_uploaded' AND JSON_UNQUOTE(JSON_EXTRACT(e.after_value,'$.deliveryId'))=?)", [body.documentId, a.userId, target]), 'NOT_FOUND');
      const existing = await one(c, 'SELECT CAST(delivery_receipt_id AS CHAR) id,CAST(document_id AS CHAR) documentId FROM delivery_receipt WHERE delivery_id=? FOR UPDATE', [target]);
      requireThat(!existing || existing.documentId === body.documentId, 'CONFLICT');
      const receipt = existing?.id ?? (await insert(c, 'INSERT INTO delivery_receipt(delivery_id,dr_no,generated_by_user_id,document_id) VALUES (?,?,?,?)', [target, reference('DR'), a.userId, body.documentId]));
      if (!existing) await audit(c, a, 'delivery_receipt.created', 'delivery_receipt', receipt, null, {
        deliveryId: target,
        documentId: body.documentId
      });
      if (body.handoff === true) {
        requireThat(await one(c, 'SELECT waybill_id FROM waybill WHERE delivery_id=? AND printed_at IS NOT NULL', [target]), 'INVALID_STATE');
        const priorHandoff = await one(c, "SELECT audit_event_id FROM audit_event WHERE subject_type='delivery' AND subject_id=? AND action='delivery.handed_off' LIMIT 1", [target]);
        if (!priorHandoff) {
          await audit(c, a, 'delivery.handed_off', 'delivery', target, null, {
            receiptId: receipt
          });
          await notifyRole(c, 'logistics', 'Delivery handed off', `Delivery #${target}: Ready for Logistics dispatch.`, 'delivery');
        }
      }
      return ok({
        id: receipt
      });
    }),

    handoffReceipt: (actor, target, body) =>
      transaction(db, actor, ['accounting'], async (c, a) => {
        requireThat(id(target));
        object(body, ['confirmed']);
        requireThat(body.confirmed === true);

        const inquiryId = await inquiryFor(
          c, 'delivery', 'delivery_id', target
        );

        await lockInquiry(c, inquiryId);

        const delivery = await one(c,
          'SELECT status FROM delivery WHERE delivery_id=? FOR UPDATE',
          [target]
        );

        requireThat(delivery, 'NOT_FOUND');

        const receipt = await one(c,
          `SELECT CAST(r.delivery_receipt_id AS CHAR) id,
                  r.dr_no reference,
                  CAST(r.document_id AS CHAR) documentId
           FROM delivery_receipt r
           JOIN document doc ON doc.document_id=r.document_id
           WHERE r.delivery_id=?
             AND doc.storage_status='available'
           FOR UPDATE`,
          [target]
        );

        requireThat(receipt, 'INVALID_STATE');

        const printed = await one(c,
          'SELECT waybill_id FROM waybill WHERE delivery_id=? AND printed_at IS NOT NULL LIMIT 1 FOR UPDATE',
          [target]
        );

        requireThat(printed, 'INVALID_STATE');

        const priorHandoff = await one(c,
          "SELECT audit_event_id FROM audit_event WHERE subject_type='delivery' AND subject_id=? AND action='delivery.handed_off' LIMIT 1",
          [target]
        );

        if (priorHandoff) {
          return ok({
            ...receipt,
            handedOff:true,
            alreadyHandedOff:true
          });
        }

        requireThat(
          delivery.status === 'pending',
          'INVALID_STATE'
        );

        await audit(
          c,a,'delivery.handed_off','delivery',target,null,
          {receiptId:receipt.id}
        );

        await notifyRole(
          c,'logistics','Delivery handed off',`Delivery #${target}: Ready for Logistics dispatch.`,'delivery'
        );

        return ok({
          ...receipt,
          handedOff:true,
          alreadyHandedOff:false
        });
      }),

    signedReceipt: (actor, target, body) => transaction(db, actor, ['logistics', 'client'], async (c, a) => {
      requireThat(id(target));
      object(body, ['documentId']);
      requireThat(id(body.documentId));
      const inquiryId = await inquiryFor(c, 'delivery', 'delivery_id', target);
      await lockInquiry(c, inquiryId, a.roleCode === 'client' ? a.clientId : undefined);
      const receipt = await one(c, "SELECT r.delivery_receipt_id,CAST(r.document_id AS CHAR) officialDocumentId,CAST(d.jo_id AS CHAR) jobOrderId,d.status deliveryStatus FROM delivery_receipt r JOIN delivery d ON d.delivery_id=r.delivery_id WHERE r.delivery_id=? AND d.status IN ('in_transit','delivered','picked_up') AND " + handoff + " FOR UPDATE", [target]);
      requireThat(receipt, 'INVALID_STATE');

      {
        requireThat(
          await one(c,
            "SELECT audit_event_id FROM audit_event WHERE subject_type='delivery' AND subject_id=? AND action='delivery.sent_to_client' LIMIT 1",
            [target]
          ),
          'NOT_FOUND'
        );
      }
      requireThat(await one(c, "SELECT document_id FROM document WHERE document_id=? AND uploaded_by_user_id=? AND storage_status='available' AND EXISTS(SELECT 1 FROM audit_event e WHERE e.subject_type='document' AND e.subject_id=document.document_id AND e.action='delivery.document_uploaded' AND JSON_UNQUOTE(JSON_EXTRACT(e.after_value,'$.deliveryId'))=?)", [body.documentId, a.userId, target]), 'NOT_FOUND');
      requireThat(
        String(receipt.officialDocumentId) !== String(body.documentId),
        'INVALID_STATE'
      );

      const existing = await one(c,
        `SELECT CAST(signed_dr_id AS CHAR) id,
          CAST(document_id AS CHAR) documentId,
          received_at receivedAt
          FROM signed_delivery_receipt
          WHERE delivery_receipt_id=?
          ORDER BY signed_dr_id LIMIT 1 FOR UPDATE`,
        [String(receipt.delivery_receipt_id)]
      );

      if (existing) {
        requireThat(
          existing.documentId === String(body.documentId),
          'CONFLICT'
        );

        return ok({
          id: existing.id,
          documentId: existing.documentId,
          receivedAt: existing.receivedAt,
          alreadySubmitted: true
        });
      }

      if (receipt.deliveryStatus === 'in_transit') {
        await changed(c,
          "UPDATE delivery SET status='delivered',delivered_date=COALESCE(delivered_date,UTC_DATE()) WHERE delivery_id=? AND status='in_transit'",
          [target]
        );

        await audit(
          c,a,'delivery.status_changed','delivery',target,
          {status:'in_transit'},
          {
            status:'delivered',
            confirmationSource:'signed_delivery_receipt'
          }
        );
      }

      const signed = await insert(c, 'INSERT INTO signed_delivery_receipt(delivery_receipt_id,document_id,submitted_by_user_id,received_at) VALUES (?,?,?,UTC_TIMESTAMP(3))', [String(receipt.delivery_receipt_id), body.documentId, a.userId]);
      await audit(c, a, 'delivery_receipt.signed', 'signed_delivery_receipt', signed, null, {
        deliveryId: target
      });
      const submitted = await one(c,
        `SELECT received_at receivedAt
          FROM signed_delivery_receipt
          WHERE signed_dr_id=?`,
        [signed]
      );

      requireThat(submitted, 'INVALID_STATE');

      // Count ordered quantities covered by completed deliveries
      // with an available, officially submitted signed receipt.

      const remaining = await one(c,
        `SELECT COUNT(*) n
          FROM job_order_item ji
          WHERE ji.jo_id=?
            AND ji.quantity>COALESCE((
              SELECT SUM(di.quantity)
              FROM delivery_item di
              JOIN delivery dx
                ON dx.delivery_id=di.delivery_id
              WHERE di.jo_item_id=ji.jo_item_id
                AND dx.jo_id=ji.jo_id
                AND dx.status IN ('delivered','picked_up')
                AND EXISTS(
                  SELECT 1
                  FROM delivery_receipt dr
                  JOIN signed_delivery_receipt sr
                    ON sr.delivery_receipt_id=dr.delivery_receipt_id
                  JOIN document sd
                    ON sd.document_id=sr.document_id
                    AND sd.storage_status='available'
                  WHERE dr.delivery_id=dx.delivery_id
                )
            ),0)`,
        [receipt.jobOrderId]
      );

      const ordered = await one(c,
        "SELECT COUNT(*) n FROM job_order_item WHERE jo_id=?",
        [receipt.jobOrderId]
      );

      const fulfillmentCompleted =
        Number(ordered.n) > 0 &&
        Number(remaining.n) === 0;

      if (fulfillmentCompleted) {
        await rows(c,
          "UPDATE job_order SET status='delivered' WHERE jo_id=? AND status='ready_for_dispatch'",
          [String(receipt.jobOrderId)]
        );
        await rows(c,
          "UPDATE inquiry SET status='delivered' WHERE inquiry_id=? AND status<>'delivered'",
          [inquiryId]
        );
        await rows(c,
          `UPDATE sales_invoice v
            JOIN job_order j ON j.po_id=v.po_id
            JOIN signed_delivery_receipt sr
              ON sr.signed_dr_id=?
            SET v.delivered_date=DATE(sr.received_at),
                v.due_date=DATE_ADD(
                  DATE(sr.received_at),
                  INTERVAL IF(v.payment_terms='NET15',15,30) DAY
                )
            WHERE j.jo_id=?
              AND v.payment_terms IN ('NET15','NET30')
              AND v.delivered_date IS NULL
              AND v.due_date IS NULL`,
          [signed, receipt.jobOrderId]
        );
      }

      return ok({
        fulfillmentCompleted,
        id: signed,
        documentId: String(body.documentId),
        receivedAt: submitted.receivedAt,
        alreadySubmitted: false
      });
    })
  };
}
