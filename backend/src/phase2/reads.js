import { jobOrderReferenceSql } from './job-order-reference.js';
import { quotationDeliveryMethod } from './delivery-method.js';
import {readQuotationChildren} from './quotation-children.js';
import { ok, read as databaseRead, rows, one, id, requireThat, paging, paymentTermLabel, decimal, revision, inquiryRevision, validDownpayment } from './core.js';
import { logServiceFailure } from '../controllers/service-failure-log.js';
import { currentRequestId } from '../config/request-context.js';
import { isGeneratedQuotationReference, presentInvoiceQuotationReferences, quotationAliasFields, quotationDisplayReferences, searchQuotationAlias } from './quotation-display-reference.js';
import { inquiryReference, inquiryReferenceSql } from './inquiry-reference.js';
import { businessPurchaseOrderReferenceSql, purchaseOrderReference, purchaseOrderReferenceSql, publicPurchaseOrder } from './purchase-order-reference.js';
import { validateSalesOrderListQuery } from '../validation/sales.validation.js';
import { manilaDate, quotationDaysBetween } from '../../../shared/quotationValidity.mjs';
import {createOrderReadContext} from './order-read-context.js';
import {ledgerActivationColumns,ledgerLifecycleSql} from './accounting-ledger-policy.js';
import { readRegisteredQuotationAddress } from '../services/company-address-projection.js';
export function termDisplay(row) {
  return {
    ...row,
    paymentTermLabel: paymentTermLabel(row.paymentTermCode)
  };
}
export function invoiceDisplay(row) {
  const outstanding = decimal(row.outstandingAmount, 2);
  return {
    ...termDisplay(row),
    isOverdue: row.status !== 'cancelled' && outstanding > 0n && Boolean(row.dueOn) && String(row.dueOn instanceof Date ? row.dueOn.toISOString().slice(0, 10) : row.dueOn).slice(0, 10) < manilaDate()
  };
}
export const inquiryColumns = `CAST(i.inquiry_id AS CHAR) id,i.inquiry_no reference,(SELECT CAST(sp.po_id AS CHAR) FROM purchase_order sp JOIN quotation sq ON sq.quotation_id=sp.quotation_id WHERE sq.inquiry_id=i.inquiry_id ORDER BY sp.po_id DESC LIMIT 1) purchaseOrderId,(SELECT CAST(bp.po_id AS CHAR) FROM purchase_order bp JOIN quotation bq ON bq.quotation_id=bp.quotation_id WHERE bq.inquiry_id=i.inquiry_id ORDER BY bp.po_id ASC LIMIT 1) businessPurchaseOrderId,(SELECT sp.po_no FROM purchase_order sp JOIN quotation sq ON sq.quotation_id=sp.quotation_id WHERE sq.inquiry_id=i.inquiry_id ORDER BY sp.po_id DESC LIMIT 1) legacyPurchaseOrderReference,CAST(i.client_id AS CHAR) clientId,c.company_name companyName,i.status stageCode,i.status,i.contact_person contactPerson,i.payment_terms paymentTermCode,i.required_by_date requestedDeliveryDate,i.general_notes generalNotes,i.rejection_reason rejectionReason,i.created_at createdAt,i.updated_at updatedAt,(SELECT COALESCE(SUM(t.amount),0) FROM payment_transaction t JOIN sales_invoice sv ON sv.invoice_id=t.invoice_id JOIN purchase_order sp ON sp.po_id=sv.po_id JOIN quotation sq ON sq.quotation_id=sp.quotation_id WHERE sq.inquiry_id=i.inquiry_id AND t.approval_status='approved') verifiedPaymentAmount,(SELECT v.total_amount FROM sales_invoice v JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=i.inquiry_id ORDER BY v.invoice_id DESC LIMIT 1) invoiceAmount,(SELECT COUNT(*) FROM inquiry_item ci WHERE ci.inquiry_id=i.inquiry_id) itemCount,(SELECT q.status
  FROM quotation q
  WHERE q.inquiry_id=i.inquiry_id
    AND q.is_current=1
  LIMIT 1) latestQuotationStatus,(SELECT CAST(q.valid_until AS CHAR) FROM quotation q WHERE q.inquiry_id=i.inquiry_id AND q.is_current=1 LIMIT 1) latestQuotationValidUntil,(SELECT EXISTS(SELECT 1 FROM quotation_revision_request rr JOIN quotation rq ON rq.quotation_id=rr.quotation_id WHERE rq.inquiry_id=i.inquiry_id AND (rr.status='pending' OR rr.status='approved' AND NOT EXISTS(SELECT 1 FROM audit_event ae WHERE ae.subject_type='quotation_revision_request' AND ae.subject_id=rr.request_id AND ae.action='quotation.revision_fulfilled')))) hasBlockingRevision,(SELECT EXISTS(SELECT 1 FROM purchase_order p JOIN quotation pq ON pq.quotation_id=p.quotation_id WHERE pq.inquiry_id=i.inquiry_id) OR EXISTS(SELECT 1 FROM sales_invoice v JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation pq ON pq.quotation_id=p.quotation_id WHERE pq.inquiry_id=i.inquiry_id) OR EXISTS(SELECT 1 FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation pq ON pq.quotation_id=p.quotation_id WHERE pq.inquiry_id=i.inquiry_id)) hasDownstream`;
export const invoiceFrom = 'sales_invoice v JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id';
const dimensionText = column => `TRIM(TRAILING '.' FROM TRIM(TRAILING '0' FROM CAST(ii.${column} AS CHAR)))`;
export const quotationLineSpecifications = `NULLIF(CONCAT_WS(' Â· ',
  CONCAT('OD1 ',${dimensionText('od1_mm')},' mm'), CONCAT('OD2 ',${dimensionText('od2_mm')},' mm'), CONCAT('ID1 ',${dimensionText('id1_mm')},' mm'),
  CONCAT('ID2 ',${dimensionText('id2_mm')},' mm'), CONCAT('Height ',${dimensionText('height_mm')},' mm'),
  CONCAT('Media: ',NULLIF(TRIM(ii.filter_media),'')), CONCAT('Rating: ',NULLIF(TRIM(ii.filtration_rating),''))),'') subDescription`;
// Issuance automatically releases the invoice. Sending remains a distinct, unused legacy field.
export const invoiceColumns = `CAST(v.invoice_id AS CHAR) id,CAST(i.inquiry_id AS CHAR) orderId,CAST(p.po_id AS CHAR) purchaseOrderId,CAST(q.quotation_id AS CHAR) quotationId,q.quotation_no quotationReference,${businessPurchaseOrderReferenceSql()} purchaseOrderReference,p.po_no legacyPurchaseOrderReference,CONCAT('INV-',LPAD(CAST(v.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(v.invoice_id AS CHAR))),'0')) reference,v.invoice_no legacyInvoiceReference,CAST(v.invoice_date AS CHAR) issuedOn,(SELECT DATE_FORMAT(e.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ') FROM audit_event e WHERE e.subject_type='sales_invoice' AND e.subject_id=v.invoice_id AND e.action='invoice.issued' ORDER BY e.audit_event_id ASC LIMIT 1) issuedAt,NULL sentAt,CAST(v.due_date AS CHAR) dueOn,CAST(v.delivered_date AS CHAR) paymentCycleStartedAt,v.total_amount amount,v.payment_terms paymentTermCode,v.status,q.downpayment_amount requiredDownpayment,
  COALESCE((SELECT SUM(t.amount) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.transaction_type='DOWNPAYMENT' AND t.approval_status='approved'),0) verifiedDownpaymentAmount,
  COALESCE((SELECT SUM(t.amount) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.approval_status='approved'),0) verifiedAmount,
  v.total_amount-COALESCE((SELECT SUM(t.amount) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.approval_status='approved'),0) outstandingAmount`;
export const deliveryFrom = 'delivery d JOIN job_order j ON j.jo_id=d.jo_id JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id JOIN client c ON c.client_id=i.client_id JOIN delivery_method dm ON dm.delivery_method_id=d.delivery_method_id';
export const deliveryColumns = `CAST(d.delivery_id AS CHAR) id,CAST(d.jo_id AS CHAR) jobOrderId,CAST(i.inquiry_id AS CHAR) orderId,${inquiryReferenceSql()} orderReference,i.inquiry_no legacyOrderReference,c.company_name companyName,${jobOrderReferenceSql()} jobOrderReference,dm.method_name deliveryMethodLabel,CAST(dm.delivery_method_id AS CHAR) deliveryMethodId,d.status,d.tracking_link trackingLink,d.dispatch_date dispatchedAt,d.delivered_date deliveredAt,d.estimated_delivery_date estimatedDeliveryDate,d.driver_name driverName,d.driver_contact driverPhone,d.vehicle_plate vehiclePlate,d.received_by receivedBy,
    (SELECT dr.dr_no
      FROM delivery_receipt dr
      JOIN document doc ON doc.document_id=dr.document_id
      WHERE dr.delivery_id=d.delivery_id
        AND doc.storage_status='available'
        AND EXISTS(
          SELECT 1 FROM audit_event ae
          WHERE ae.subject_type='delivery'
            AND ae.subject_id=d.delivery_id
            AND ae.action='delivery.sent_to_client'
        )
      LIMIT 1) clientReceiptReference,
    (SELECT CAST(dr.document_id AS CHAR)
      FROM delivery_receipt dr
      JOIN document doc ON doc.document_id=dr.document_id
      WHERE dr.delivery_id=d.delivery_id
        AND doc.storage_status='available'
        AND EXISTS(
          SELECT 1 FROM audit_event ae
          WHERE ae.subject_type='delivery'
            AND ae.subject_id=d.delivery_id
            AND ae.action='delivery.sent_to_client'
        )
      LIMIT 1) clientReceiptDocumentId,
    (SELECT MIN(ae.occurred_at)
      FROM audit_event ae
      WHERE ae.subject_type='delivery'
        AND ae.subject_id=d.delivery_id
        AND ae.action='delivery.sent_to_client'
    ) clientReceiptSentAt,
    (SELECT CAST(sr.document_id AS CHAR)
      FROM signed_delivery_receipt sr
      JOIN delivery_receipt dr
        ON dr.delivery_receipt_id=sr.delivery_receipt_id
      JOIN document doc ON doc.document_id=sr.document_id
      WHERE dr.delivery_id=d.delivery_id
        AND doc.storage_status='available'
        AND EXISTS(
          SELECT 1 FROM audit_event ae
          WHERE ae.subject_type='delivery'
            AND ae.subject_id=d.delivery_id
            AND ae.action='delivery.sent_to_client'
        )
      ORDER BY sr.signed_dr_id DESC LIMIT 1
    ) clientSignedReceiptDocumentId,
    (SELECT sr.received_at
      FROM signed_delivery_receipt sr
      JOIN delivery_receipt dr
        ON dr.delivery_receipt_id=sr.delivery_receipt_id
      JOIN document doc ON doc.document_id=sr.document_id
      WHERE dr.delivery_id=d.delivery_id
        AND doc.storage_status='available'
        AND EXISTS(
          SELECT 1 FROM audit_event ae
          WHERE ae.subject_type='delivery'
            AND ae.subject_id=d.delivery_id
            AND ae.action='delivery.sent_to_client'
        )
      ORDER BY sr.signed_dr_id DESC LIMIT 1
    ) clientSignedReceiptReceivedAt,
    (SELECT doc.file_name
      FROM signed_delivery_receipt sr
      JOIN delivery_receipt dr
        ON dr.delivery_receipt_id=sr.delivery_receipt_id
      JOIN document doc ON doc.document_id=sr.document_id
      WHERE dr.delivery_id=d.delivery_id
        AND doc.storage_status='available'
        AND EXISTS(
          SELECT 1 FROM audit_event ae
          WHERE ae.subject_type='delivery'
            AND ae.subject_id=d.delivery_id
            AND ae.action='delivery.sent_to_client'
        )
      ORDER BY sr.signed_dr_id DESC LIMIT 1
    ) clientSignedReceiptFilename`;
const pick = (row, keys) => Object.fromEntries(keys.filter(k => Object.hasOwn(row, k)).map(k => [k, row[k]]));
export const publicInquiry = (row, client, businessDate = manilaDate()) => {
const value = pick(row, [
  'id', 'reference', 'clientId', 'companyName', 'contactPerson',
  'paymentTermCode', 'requestedDeliveryDate', 'rejectionReason',
  'createdAt', 'updatedAt', 'status', 'stageLabel',
  'archiveReason', 'archiveNote', 'archivedAt', 'itemCount',
  ...(client
    ? ['latestQuotationStatus', 'latestQuotationValidUntil']
    : ['stageCode', 'generalNotes', 'verifiedPaymentAmount', 'invoiceAmount', 'latestQuotationStatus', 'latestQuotationValidUntil'])
]);
  const eligibleForExpiry = value.status === 'quotation' && value.latestQuotationStatus === 'sent' &&
    quotationDaysBetween(businessDate, row.latestQuotationValidUntil) < 0 &&
    !Number(row.hasBlockingRevision) && !Number(row.hasDownstream);
  if (eligibleForExpiry) value.latestQuotationStatus = 'expired';
  if (value.itemCount !== undefined) value.itemCount = Number(value.itemCount);
  // Phase 2 creates the inquiry during submission and returns created_at in the submit response.
  if (row.createdAt !== undefined) value.submittedAt = row.createdAt;
  value.legacyReference = row.reference;
  value.reference = inquiryReference(value.id);
  if (row.purchaseOrderId != null) {
    value.purchaseOrderId = row.purchaseOrderId;
    value.purchaseOrderReference = purchaseOrderReference(row.purchaseOrderId);
    value.businessPurchaseOrderReference = purchaseOrderReference(row.businessPurchaseOrderId ?? row.purchaseOrderId);
    value.legacyPurchaseOrderReference = row.legacyPurchaseOrderReference;
  }
  // A saved draft is not a client-visible quotation stage. Correct older rows
  // that were advanced by the pre-fix draft workflow as well.
  if (value.status === 'quotation' && value.latestQuotationStatus === 'draft') {
    value.status = 'inquiry';
    if (value.stageCode !== undefined) value.stageCode = 'inquiry';
  }
  value.stageLabel ??= {
    inquiry: 'Inquiry',
    quotation: 'Quotation',
    po: 'Purchase Order',
    jo: 'Job Order',
    in_production: 'In Production',
    ready_for_dispatch: 'Ready for Dispatch',
    delivered: 'Delivered',
    cancelled: 'Cancelled',
    rejected: 'Rejected'
  }[value.status ?? value.stageCode] ?? value.status;
  return termDisplay(value);
};
const clientShipment = row => ({
  ...pick(row, ['id', 'jobOrderId', 'orderId', 'jobOrderReference', 'orderReference', 'legacyOrderReference', 'deliveryMethodLabel', 'dispatchedAt', 'deliveredAt', 'estimatedDeliveryDate']),
  statusCode: row.status,
  status: {
    pending: 'Pending',
    in_transit: 'In transit',
    delivered: 'Delivered',
    picked_up: 'Picked up',
    cancelled: 'Cancelled'
  }[row.status] ?? row.status
});
export function createPhase2Reads({
  db,
  clientId = null,
  includeQuotationDestination = false,
  logger = console
}) {
  const read = (database, work, operation) => databaseRead(database, work, error => logServiceFailure({logger, operation: `orders.read.${operation}`, requestId: currentRequestId(), stage: 'related_read', error}));
  const scope = (alias = 'i') => clientId ? ` AND ${alias}.client_id=?` : '';
  const params = extra => [...extra, ...(clientId ? [clientId] : [])];
  async function owned(c, inquiryId) {
    requireThat(id(inquiryId));
    const i = await one(c, `SELECT ${inquiryColumns} FROM inquiry i JOIN client c ON c.client_id=i.client_id WHERE i.inquiry_id=?${scope()}`, params([inquiryId]));
    requireThat(i, 'NOT_FOUND');
    return i;
  }
  return {
    list: query => {
      const v = validateSalesOrderListQuery(query, { allowClientId: true });
      if (!v.success) return Promise.resolve(v);
      return read(db, async c => {
        const q = v.data,
          {
            pageSize
          } = q,
          values = [],
          where = ['1=1'];
        if (clientId) {
          where.push('i.client_id=?');
          values.push(clientId);
        }
        if (q.clientId !== undefined) {
          where.push('i.client_id=?');
          values.push(q.clientId);
        }
        let quotationMatch;
        if (q.q) {
          const quotationSearch = /^QT-/i.test(q.q);
          const conciseQuotationSearch = /^QT-\d+(?:-R\d+)?$/i.test(q.q);
          if (quotationSearch) quotationMatch = await searchQuotationAlias(c, q.q, clientId);
          if (quotationMatch) {
            where.push('i.inquiry_id=?');
            values.push(quotationMatch.inquiryId);
          } else {
            const matches = conciseQuotationSearch ? [] : ['i.inquiry_no LIKE ?', `${inquiryReferenceSql()} LIKE ?`, 'c.company_name LIKE ?', 'i.contact_person LIKE ?',
              `EXISTS(SELECT 1 FROM purchase_order sp JOIN quotation sq ON sq.quotation_id=sp.quotation_id WHERE sq.inquiry_id=i.inquiry_id AND (sp.po_no LIKE ? OR ${purchaseOrderReferenceSql('sp.po_id')} LIKE ?))`];
            if (!conciseQuotationSearch) values.push(...Array(6).fill('%' + q.q + '%'));
            const partialStoredReference = quotationSearch && !conciseQuotationSearch;
            matches.push(`EXISTS(SELECT 1 FROM quotation qs WHERE qs.inquiry_id=i.inquiry_id AND qs.quotation_no ${partialStoredReference ? 'LIKE' : '='} ?${clientId ? " AND qs.status NOT IN ('draft','approved')" : ''})`);
            values.push(partialStoredReference ? '%' + q.q + '%' : q.q);
            where.push(`(${matches.join(' OR ')})`);
          }
        }
        if (q.status !== 'all') where.push(`i.status ${q.status === 'open' ? 'NOT IN' : 'IN'} ('cancelled','rejected','archived')`);
        if (q.stage !== 'all') {
          where.push('i.status=?');
          values.push(q.stage);
        }
        if (q.cancellationStatus !== undefined) {
          where.push(`EXISTS(SELECT 1 FROM cancellation_request cr WHERE cr.inquiry_id=i.inquiry_id${q.cancellationStatus === 'all' ? '' : ' AND cr.status=?'})`);
          if (q.cancellationStatus !== 'all') values.push(q.cancellationStatus === 'declined' ? 'rejected' : q.cancellationStatus);
        }
        const filter = where.join(' AND '),
          from = 'inquiry i JOIN client c ON c.client_id=i.client_id';
        const count = await one(c, `SELECT COUNT(*) total FROM ${from} WHERE ${filter}`, values);
        const total = Number(count.total),
          page = Math.min(q.page, Math.max(1, Math.ceil(total / pageSize))),
          sort = {
            'submitted-asc': 'i.created_at ASC,i.inquiry_id ASC',
            'submitted-desc': 'i.created_at DESC,i.inquiry_id DESC',
            'client-asc': 'c.company_name ASC,i.inquiry_id ASC',
            'client-desc': 'c.company_name DESC,i.inquiry_id DESC',
            'id-asc': 'i.inquiry_id ASC',
            'id-desc': 'i.inquiry_id DESC'
          }[q.sort];
        const data = await rows(c, `SELECT ${inquiryColumns} FROM ${from} WHERE ${filter} ORDER BY ${sort} LIMIT ? OFFSET ?`, [...values, String(pageSize), String((page - 1) * pageSize)]);
        let summaryQuotes=[],summaryRequests=[];let summaryAliases=new Map();
        if(!clientId&&data.length){
          const ids=data.map(row=>row.id),bind=ids.map(()=>'?').join(',');
          summaryQuotes=await rows(c,`SELECT CAST(inquiry_id AS CHAR) orderId,CAST(quotation_id AS CHAR) id,quotation_no reference,status FROM quotation WHERE inquiry_id IN (${bind}) ORDER BY revision_no,quotation_id`,ids);
          if(summaryQuotes.some(row=>isGeneratedQuotationReference(row.reference)))summaryAliases=await quotationDisplayReferences(c,{inquiryIds:ids});
          summaryRequests=await rows(c,`SELECT CAST(inquiry_id AS CHAR) orderId,CAST(request_id AS CHAR) id,'cancellation' kind,reason,status,submitted_at requestedAt FROM cancellation_request WHERE inquiry_id IN (${bind}) UNION ALL SELECT CAST(q.inquiry_id AS CHAR) orderId,CAST(r.request_id AS CHAR) id,'quotation_revision' kind,r.reason,r.status,r.submitted_at requestedAt FROM quotation_revision_request r JOIN quotation q ON q.quotation_id=r.quotation_id WHERE q.inquiry_id IN (${bind})`,[...ids,...ids]);
        }
        const businessDate = manilaDate();
        return ok({
          items: data.map(r => ({
            ...publicInquiry(r, clientId, businessDate),
            archived: ['cancelled', 'rejected', 'archived'].includes(r.status),
            ...(!clientId?{searchQuotations:summaryQuotes.filter(q=>q.orderId===r.id).map(q=>({...q,...quotationAliasFields(summaryAliases,q.id,q.reference)})),pipelineRequests:summaryRequests.filter(request=>request.orderId===r.id)}:{}),
            ...(quotationMatch?.quotationId && quotationMatch.inquiryId === r.id ? { matchedQuotationId: quotationMatch.quotationId } : {})
          })),
          total,
          page,
          pageSize
        });
      });
    },
    detail: inquiryId => read(db, async connection => {
      const c=createOrderReadContext(connection,{onComplete:metrics=>{
        if(process.env.ORDER_READ_DIAGNOSTICS==='1')logger.info('order_read',metrics);
      }});
      try {
      const inquiry = await owned(c, inquiryId);
      const items = await rows(c, `SELECT CAST(ii.inquiry_item_id AS CHAR) id,CAST(ii.inquiry_item_id AS CHAR) specificationId,CAST(ii.inquiry_id AS CHAR) orderId,ii.line_no lineNumber,CAST(ii.filter_type_id AS CHAR) filterTypeId,ft.filter_type_name filterTypeCode,ii.filter_name filterName,ii.quantity,ii.od1_mm od1,ii.od2_mm od2,ii.id1_mm id1,ii.id2_mm id2,ii.height_mm height,ii.overall_height_mm overallHeight,ii.filter_media media,ii.inner_core innerCore,ii.outer_core outerCore,ii.o_ring oring,ii.gasket,ii.filtration_rating filtrationRating,ii.template_specifications templateSpecifications,CAST(ii.sketch_document_id AS CHAR) sketchDocumentId FROM inquiry_item ii JOIN filter_type ft ON ft.filter_type_id=ii.filter_type_id WHERE ii.inquiry_id=? ORDER BY ii.line_no`, [inquiryId]);
      const revisionRequests = await rows(c, `SELECT CAST(rr.request_id AS CHAR) id,CAST(rr.quotation_id AS CHAR) quotationId,q.quotation_no quotationReference,q.revision_no revisionNumber,rr.reason,rr.status,rr.submitted_at requestedAt,rr.reviewed_at decidedAt,rr.review_note reviewNote,
        EXISTS(SELECT 1 FROM audit_event ae WHERE ae.subject_type='quotation_revision_request' AND ae.subject_id=rr.request_id AND ae.action='quotation.revision_fulfilled') fulfilled
        FROM quotation_revision_request rr JOIN quotation q ON q.quotation_id=rr.quotation_id WHERE q.inquiry_id=? ORDER BY rr.request_id`, [inquiryId]);
      const cancellationHistory = await rows(c, `SELECT CAST(request_id AS CHAR) id,CAST(quotation_id AS CHAR) quotationId,CAST(po_id AS CHAR) purchaseOrderId,reason,'client' requestedBy,status resolution,submitted_at requestedAt,reviewed_at resolvedAt,review_note response FROM cancellation_request WHERE inquiry_id=? ORDER BY request_id`, [inquiryId]);
      const result = {
        ...publicInquiry(inquiry, clientId),
        ...(includeQuotationDestination && !clientId ? {
          registeredCompanyAddress: await readRegisteredQuotationAddress(c, inquiry.clientId)
        } : {}),
        items,
        revisionRequests,
        cancellationHistory,
        archived: ['cancelled', 'rejected', 'archived'].includes(inquiry.status)
      };
      result.revision = inquiryRevision(inquiry, cancellationHistory);
      const related = createPhase2Reads({
        db: {
          getConnection: async () => ({
            execute: c.execute.bind(c),
            release() {}
          })
        },
        clientId,
        logger
      });
      for (const [key, method] of [['quotations', 'quotations'], ['purchaseOrder', 'purchaseOrder'], ['jobOrders', 'jobOrders'], ['deliveries', 'delivery'], ['invoices', 'invoices'], ['payments', 'payments']]) {
        const value = await related[method](inquiryId);
        if (!value.success && clientId && value.code !== 'NOT_FOUND' && value.code !== 'FORBIDDEN') {
          (result.unavailableSections ??= []).push(key);
          continue;
        }
        requireThat(value.success || key === 'purchaseOrder' && value.code === 'PURCHASE_ORDER_NOT_FOUND', value.code);
        result[key] = value.success ? key === 'jobOrders' ? value.data.jobOrders : key === 'deliveries' ? value.data.shipments : value.data : null;
      }
      const quotesById = new Map((result.quotations ?? []).map(quote => [quote.id, quote]));
      for (const request of [...revisionRequests, ...cancellationHistory]) {
        const quote = quotesById.get(request.quotationId);
        if (quote?.revisionDisplayReference) request.quotationDisplayReference = quote.revisionDisplayReference;
      }
      return ok(result);
      } finally {c.complete();}
    }, 'detail'),
    quotations: inquiryId => read(db, async c => {
      await owned(c, inquiryId);
      const quotes = await rows(c, `SELECT CAST(quotation_id AS CHAR) id,quotation_no reference,revision_no revisionNumber,is_current isCurrent,status,CAST(quotation_date AS CHAR) issuedOn,CAST(valid_until AS CHAR) validUntil,terms_of_payment paymentTermCode,total_amount totalAmount,subtotal,addons_total addonsTotal,downpayment_percent downpaymentPercent,downpayment_amount downpaymentAmount,sent_at sentAt,time_of_delivery timeOfDelivery,place_of_delivery placeOfDelivery,highlight_note note,highlight_tag highlightTag,requires_downpayment requiresDownpayment,created_at createdAt,
        (SELECT e.occurred_at FROM audit_event e WHERE e.subject_type='quotation' AND e.subject_id=quotation.quotation_id
          AND e.action IN ('quotation.accepted','quotation.rejected') ORDER BY e.audit_event_id DESC LIMIT 1) decidedAt
        FROM quotation WHERE inquiry_id=?${clientId ? " AND status NOT IN ('draft','approved')" : ''} ORDER BY revision_no,quotation_id`, [inquiryId]);
      const aliases = quotes.some(q => isGeneratedQuotationReference(q.reference))
        ? await quotationDisplayReferences(c, { inquiryIds: [inquiryId] }) : new Map();
      const lineSql = `SELECT CAST(qi.quotation_item_id AS CHAR) id,CAST(qi.quotation_id AS CHAR) quotationId,CAST(qi.inquiry_item_id AS CHAR) orderItemId,qi.line_no lineNumber,qi.description,${quotationLineSpecifications},qi.quantity,qi.unit_price unitPrice,qi.line_total lineTotal,CAST(qi.uom_id AS CHAR) uomId,u.abbreviation unitLabel FROM quotation_item qi JOIN unit_of_measure u ON u.uom_id=qi.uom_id LEFT JOIN inquiry_item ii ON ii.inquiry_item_id=qi.inquiry_item_id WHERE qi.quotation_id=? ORDER BY qi.line_no`;
      const addonSql = 'SELECT CAST(quotation_addon_id AS CHAR) id,CAST(quotation_id AS CHAR) quotationId,addon_type kind,CAST(raw_material_id AS CHAR) materialId,label,quantity,unit_price unitPrice,line_total lineTotal,include_in_unit_price includeInUnitPrice FROM quotation_addon WHERE quotation_id=? ORDER BY quotation_addon_id';
      const children = quotes.length > 1 ? await readQuotationChildren(c,quotes.map(q=>q.id),lineSql,addonSql) : null;
      for (const q of quotes) {
        if (clientId) {
          for (const key of Object.keys(q)) if (!['id', 'reference', 'revisionNumber', 'isCurrent', 'isLatestRevision', 'status', 'issuedOn', 'validUntil', 'createdAt', 'decidedAt', 'paymentTermCode', 'totalAmount', 'subtotal', 'addonsTotal', 'downpaymentPercent', 'downpaymentAmount', 'sentAt', 'timeOfDelivery', 'placeOfDelivery', 'note', 'highlightTag', 'requiresDownpayment'].includes(key)) delete q[key];
        }
        Object.assign(q, await quotationDeliveryMethod(c, q.id, false));
        Object.assign(q, quotationAliasFields(aliases, q.id, q.reference));
        q.noteHighlighted=q.highlightTag==='NOTE';
        q.decision = ['accepted', 'rejected'].includes(q.status) ? q.status : null;
        q.sent = Boolean(q.sentAt);
        q.isLatestRevision = Boolean(Number(q.isCurrent ?? q.isLatestRevision));
        q.downpaymentValid = validDownpayment(q.downpaymentPercent, q.downpaymentAmount, q.totalAmount);
        q.paymentTermLabel = paymentTermLabel(q.paymentTermCode);
        q.lines = children ? children.lines.get(q.id) : await rows(c,lineSql,[q.id]);
        for (const line of q.lines) for (const key of Object.keys(line)) if (!['id', 'quotationId', 'orderItemId', 'lineNumber', 'description', 'subDescription', 'quantity', 'unitPrice', 'lineTotal', 'uomId', 'unitLabel'].includes(key)) delete line[key];
        try {
  q.addons = children ? children.addons.get(q.id) : await rows(c,addonSql,[q.id]);
} catch (error) {
  if (error?.code !== 'ER_NO_SUCH_TABLE') throw error;
  q.addons = [];
}
for (const addon of q.addons) {
  addon.includeInUnitPrice = Boolean(Number(addon.includeInUnitPrice));
}
        // Read only commercial presentation fields, never audit actors or costing.
        const pricing = await one(c, "SELECT JSON_UNQUOTE(JSON_EXTRACT(after_value,'$.discountPercent')) discountPercent,JSON_EXTRACT(after_value,'$.pricingSummary') pricingSummary FROM audit_event WHERE subject_type='quotation' AND subject_id=? AND action IN ('quotation.drafted','quotation.sent') AND JSON_EXTRACT(after_value,'$.discountPercent') IS NOT NULL ORDER BY audit_event_id DESC LIMIT 1", [q.id]);
        q.discountPercent = pricing?.discountPercent ?? null;
        let summary = pricing?.pricingSummary;
        if (typeof summary === 'string') try { summary = JSON.parse(summary); } catch { summary = null; }
        q.pricingSummary = summary && typeof summary === 'object' ? pick(summary, ['discountPercent','discountAmount','vatType','vatRate','applyVat','vatAmount']) : null;
        if (!clientId) {
          q.costing = await rows(c, 'SELECT CAST(ce.estimate_id AS CHAR) id,CAST(ce.quotation_item_id AS CHAR) quotationItemId,CAST(qi.inquiry_item_id AS CHAR) orderItemId,ce.labor_cost_per_unit laborCost,ce.include_labor includeLabor,ce.markup_percent markupPercent,ce.apply_markup applyMarkup,ce.vat_type vatType,ce.vat_rate vatRate,ce.apply_vat applyVat,ce.material_cost_per_unit materialCostPerUnit,ce.unit_cost_with_vat unitPrice,ce.is_locked isLocked FROM cost_estimate ce JOIN quotation_item qi ON qi.quotation_item_id=ce.quotation_item_id WHERE qi.quotation_id=? ORDER BY qi.line_no,ce.estimate_id', [q.id]);
          for (const estimate of q.costing) estimate.materials = await rows(c, 'SELECT CAST(cm.raw_material_id AS CHAR) rawMaterialId,cm.qty_per_filter qtyPerFilter,CAST(cm.uom_id AS CHAR) uomId,cm.unit_price_snapshot unitPriceSnapshot,m.material_name materialName,mc.category_name category FROM cost_estimate_material cm JOIN raw_material m ON m.material_id=cm.raw_material_id LEFT JOIN material_category mc ON mc.material_category_id=m.material_category_id WHERE cm.estimate_id=? ORDER BY cm.estimate_material_id', [estimate.id]);
        }
      }
      return ok(quotes);
    }, 'quotations'),
    purchaseOrder: inquiryId => read(db, async c => {
      await owned(c, inquiryId);
      const records = await rows(c, `SELECT CAST(p.po_id AS CHAR) id,p.po_no reference,CAST(p.quotation_id AS CHAR) acceptedQuotationId,p.received_date receivedAt,
        DATE_FORMAT(p.created_at,'%Y-%m-%dT%H:%i:%s.%fZ') submittedAt,p.payment_terms paymentTermCode,CAST(p.delivery_method_id AS CHAR) deliveryMethodId,(SELECT dm.method_name FROM delivery_method dm WHERE dm.delivery_method_id=p.delivery_method_id) deliveryMethodLabel,
        CAST(p.po_document_id AS CHAR) fileId,d.storage_status documentStatus,d.file_name originalFilename,d.mime_type mimeType,d.size_bytes sizeBytes,
        DATE_FORMAT(d.uploaded_at,'%Y-%m-%dT%H:%i:%s.%fZ') uploadedAt,q.quotation_no acceptedQuotationReference,
        (SELECT e.action FROM audit_event e WHERE e.subject_type='purchase_order' AND e.subject_id=p.po_id AND e.action IN ('purchase_order.validated','purchase_order.rejected') ORDER BY e.audit_event_id DESC LIMIT 1) decisionAction,
        (SELECT JSON_ARRAYAGG(JSON_OBJECT('sequence',CAST(e.audit_event_id AS CHAR),'action',e.action,'reason',e.reason,'decidedAt',DATE_FORMAT(e.occurred_at,'%Y-%m-%dT%H:%i:%s.%fZ'))) FROM audit_event e WHERE e.subject_type='purchase_order' AND e.subject_id=p.po_id AND e.action IN ('purchase_order.validated','purchase_order.rejected')) decisionEvents
        FROM purchase_order p JOIN quotation q ON q.quotation_id=p.quotation_id LEFT JOIN document d ON d.document_id=p.po_document_id WHERE q.inquiry_id=? ORDER BY p.po_id DESC`, [inquiryId]);
      if (!records.length) return clientId ? ok(null) : { success: false, code: 'PURCHASE_ORDER_NOT_FOUND' };
      const aliases = records.some(row => isGeneratedQuotationReference(row.acceptedQuotationReference))
        ? await quotationDisplayReferences(c, { inquiryIds: [inquiryId] }) : new Map();
      const ordered = [...records].sort((a,b) => BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0);
      // The original submission's existing reference anchors the business label.
      // Every submission keeps its own ID, UUID/reference and document association.
      const businessReference = purchaseOrderReference(ordered[0].id);
      const submissions = ordered.map((row, index) => {
        const rawEvents = typeof row.decisionEvents === 'string' ? JSON.parse(row.decisionEvents) : row.decisionEvents;
        const decisions = (Array.isArray(rawEvents) ? [...rawEvents] : [])
          .filter(event => ['purchase_order.validated','purchase_order.rejected'].includes(event.action))
          .sort((a,b) => BigInt(a.sequence ?? 0) < BigInt(b.sequence ?? 0) ? -1 : BigInt(a.sequence ?? 0) > BigInt(b.sequence ?? 0) ? 1 : 0)
          .map(event => ({
          status: event.action === 'purchase_order.rejected' ? 'rejected' : 'validated',
          reason: event.action === 'purchase_order.rejected' && typeof event.reason === 'string' && event.reason.trim() ? event.reason.trim() : null,
          decidedAt: event.decidedAt ?? null
        }));
        const latest = decisions.at(-1);
        const status = latest?.status ?? row.decisionAction?.split('.').at(-1) ?? 'received';
        // PO clearance means Sales validation, not payment clearance. Only the
        // latest decision for this exact submission can supply its timestamp.
        const clearedAt = status === 'validated' ? latest?.decidedAt ?? null : null;
        const safe = pick(row, ['id','reference','acceptedQuotationId','acceptedQuotationReference','receivedAt','submittedAt','uploadedAt','paymentTermCode','deliveryMethodId','deliveryMethodLabel','fileId','documentStatus','originalFilename','mimeType','sizeBytes']);
        const { revisionDisplayReference } = quotationAliasFields(aliases, row.acceptedQuotationId, row.acceptedQuotationReference);
        return {
          ...termDisplay(publicPurchaseOrder(safe)), businessReference, status, submissionNumber: index + 1,
          ...(revisionDisplayReference ? { acceptedQuotationDisplayReference: revisionDisplayReference } : {}),
          decisionReason: status === 'rejected' ? latest?.reason ?? null : null,
          decidedAt: latest?.decidedAt ?? null, decisions, received: Boolean(row.receivedAt),
          clearedAt, cleared: Boolean(clearedAt),
          files: row.fileId && (row.documentStatus === 'available' || !clientId && row.documentStatus) ? [{ id: row.fileId, purchaseOrderId: row.id,
            originalFilename: row.originalFilename, mimeType: row.mimeType, sizeBytes: row.sizeBytes,
            state: row.documentStatus, uploadedAt: row.uploadedAt }] : []
        };
      });
      return ok({ ...submissions.at(-1), submissions });
    }, 'purchaseOrder'),
    jobOrders: inquiryId => read(db, async c => {
      await owned(c, inquiryId);
      const jobs = await rows(c, `SELECT CAST(j.jo_id AS CHAR) id,${jobOrderReferenceSql()} reference,j.jo_no legacyReference,CAST(j.po_id AS CHAR) purchaseOrderId,j.status,j.payment_terms paymentTermCode,CASE j.payment_terms WHEN 'NET15' THEN '15-Day Terms' WHEN 'NET30' THEN '30-Day Terms' END paymentTermLabel,j.jo_date joDate,j.created_at createdAt,j.due_date productionDueDate,(SELECT GROUP_CONCAT(ji.item_name ORDER BY ji.line_no SEPARATOR ', ') FROM job_order_item ji WHERE ji.jo_id=j.jo_id) itemNames,CAST(j.delivery_method_id AS CHAR) deliveryMethodId,(SELECT dm.method_name FROM delivery_method dm WHERE dm.delivery_method_id=j.delivery_method_id) deliveryMethodLabel,j.completed_at completedAt,(SELECT SUM(ji.quantity) FROM job_order_item ji WHERE ji.jo_id=j.jo_id) quantity,(SELECT ps.stage_order-1 FROM job_order_stage js JOIN production_stage ps ON ps.stage_id=js.stage_id WHERE js.jo_id=j.jo_id AND js.status<>'completed' ORDER BY ps.stage_order LIMIT 1) currentStageCursor,(SELECT ps.stage_name FROM job_order_stage js JOIN production_stage ps ON ps.stage_id=js.stage_id WHERE js.jo_id=j.jo_id AND js.status<>'completed' ORDER BY ps.stage_order LIMIT 1) currentStageLabel,(SELECT COUNT(*) FROM cost_estimate_material cm JOIN cost_estimate ce ON ce.estimate_id=cm.estimate_id JOIN job_order_item ji ON ji.quotation_item_id=ce.quotation_item_id WHERE ji.jo_id=j.jo_id) bomLineCount FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=? ORDER BY j.jo_id`, [inquiryId]);
      if (!clientId) for (const job of jobs) job.productionEvents = await rows(c, 'SELECT CAST(e.stage_event_id AS CHAR) id,s.stage_name stageLabel,s.stage_order-1 stagePosition,e.action,e.reason,e.occurred_at occurredAt FROM production_stage_event e JOIN job_order_stage js ON js.jo_stage_id=e.jo_stage_id JOIN production_stage s ON s.stage_id=js.stage_id WHERE js.jo_id=? ORDER BY e.stage_event_id', [job.id]);
      return ok({
        orderId: inquiryId,
        jobOrders: clientId ? jobs.map(j => ({
          ...pick(j, ['id', 'reference', 'purchaseOrderId', 'quantity', 'itemNames', 'productionDueDate', 'deliveryMethodId', 'deliveryMethodLabel', 'completedAt', 'paymentTermCode', 'paymentTermLabel']),
          statusCode: j.status,
          status: {
            prepared: 'Prepared',
            in_production: 'In production',
            ready_for_dispatch: 'Ready for dispatch',
            delivered: 'Delivered',
            cancelled: 'Cancelled'
          }[j.status] ?? j.status,
          productionStageLabel: j.currentStageLabel ?? j.productionStageLabel ?? null,
          completed: Boolean(j.completedAt)
        })) : jobs
      });
    }, 'jobOrders'),
    delivery: inquiryId => read(db, async c => {
      await owned(c, inquiryId);
      let shipments = await rows(c,
        `SELECT ${deliveryColumns}${clientId ? '' : ", NULLIF(TRIM(q.place_of_delivery),'') deliveryAddress"},
          (SELECT GROUP_CONCAT(ji.item_name ORDER BY ji.line_no SEPARATOR ', ')
            FROM delivery_item di
            JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id
              AND ji.jo_id=d.jo_id
            WHERE di.delivery_id=d.delivery_id) itemNames,
          (SELECT CAST(SUM(di.quantity) AS CHAR)
            FROM delivery_item di
            JOIN job_order_item ji ON ji.jo_item_id=di.jo_item_id
              AND ji.jo_id=d.jo_id
            WHERE di.delivery_id=d.delivery_id) totalQuantity,
          (SELECT MIN(sent.occurred_at)
            FROM audit_event sent
            WHERE sent.subject_type='delivery'
            AND sent.subject_id=d.delivery_id
            AND sent.action='delivery.sent_to_client')
            deliveryReceiptSentToClientAt
          FROM ${deliveryFrom}
          WHERE i.inquiry_id=?
          ORDER BY d.delivery_id`,
        [inquiryId]
      );
      if (clientId) shipments = shipments.map(shipment => ({
        ...clientShipment(shipment),
        itemNames: shipment.itemNames ?? null,
        totalQuantity: shipment.totalQuantity ?? null,
        clientReceiptReference: shipment.clientReceiptReference ?? null,
        clientReceiptDocumentId: shipment.clientReceiptDocumentId ?? null,
        clientReceiptSentAt: shipment.clientReceiptSentAt ?? null,
        clientSignedReceiptDocumentId: shipment.clientSignedReceiptDocumentId ?? null,
        clientSignedReceiptReceivedAt: shipment.clientSignedReceiptReceivedAt ?? null,
        clientSignedReceiptFilename: shipment.clientSignedReceiptFilename ?? null,
        trackingLink: shipment.deliveryReceiptSentToClientAt
          ? shipment.trackingLink ?? null
          : null,
        deliveryReceiptSentToClientAt:
          shipment.deliveryReceiptSentToClientAt ?? null
      }));
      const waybills = [],
        deliveryReceipts = [];
      for (const shipment of shipments) {
        waybills.push(...(await rows(c, 'SELECT CAST(waybill_id AS CHAR) id,CAST(delivery_id AS CHAR) shipmentId,waybill_no reference,printed_at printedAt FROM waybill WHERE delivery_id=?', [shipment.id])));
        const receipts = await rows(c,
          `SELECT CAST(dr.delivery_receipt_id AS CHAR) id,
            CAST(dr.delivery_id AS CHAR) shipmentId,
            dr.dr_no reference,
            dr.generated_at generatedAt,
            CAST(dr.document_id AS CHAR) documentId,
            (SELECT MIN(sent.occurred_at)
              FROM audit_event sent
              WHERE sent.subject_type='delivery'
              AND sent.subject_id=dr.delivery_id
              AND sent.action='delivery.sent_to_client')
              sentToClientAt
            FROM delivery_receipt dr
            WHERE dr.delivery_id=?
            ${clientId ? " AND EXISTS(SELECT 1 FROM audit_event sent WHERE sent.subject_type='delivery' AND sent.subject_id=dr.delivery_id AND sent.action='delivery.sent_to_client')" : ""}
          `,
          [shipment.id]
        );
        for (const receipt of receipts) receipt.signedReceipts = await rows(c, "SELECT CAST(sr.signed_dr_id AS CHAR) id,CAST(sr.document_id AS CHAR) fileId,d.uploaded_at uploadedAt,sr.submitted_at submittedAt,sr.received_at receivedAt,d.file_name originalFilename,d.mime_type mimeType,d.size_bytes sizeBytes FROM signed_delivery_receipt sr JOIN document d ON d.document_id=sr.document_id AND d.storage_status='available' WHERE sr.delivery_receipt_id=? ORDER BY sr.signed_dr_id", [receipt.id]);
        deliveryReceipts.push(...receipts);
      }
      return ok({
        orderId: inquiryId,
        shipments,
        waybills,
        deliveryReceipts
      });
    }, 'delivery'),
    invoices: inquiryId => read(db, async c => {
      await owned(c, inquiryId);
      const records = await rows(c, clientId ? `SELECT e.*, ${ledgerLifecycleSql} ledgerSection FROM (
        SELECT ${invoiceColumns},EXISTS(SELECT 1 FROM proof_of_payment rp WHERE rp.invoice_id=v.invoice_id AND rp.review_status='pending') hasPendingProof${ledgerActivationColumns}
        FROM ${invoiceFrom} CROSS JOIN (SELECT UTC_TIMESTAMP(3) ledgerAsOf) clock
        WHERE i.inquiry_id=? AND v.status IN ('issued','partially_paid','paid')
      ) e ORDER BY CAST(e.id AS UNSIGNED)` : `SELECT ${invoiceColumns} FROM ${invoiceFrom} WHERE i.inquiry_id=? ORDER BY v.invoice_id`, [inquiryId]);
      const invoices = await presentInvoiceQuotationReferences(c, records);
      if (clientId) {
for (const record of invoices) {
      const receipt = await one(c, `
        SELECT
          COUNT(*) paymentCount,
          COUNT(t.official_receipt_document_id) linkedCount,
          COUNT(DISTINCT t.official_receipt_document_id) documentCount,
          CAST(MIN(t.official_receipt_document_id) AS CHAR) documentId
        FROM payment_transaction t
        WHERE t.invoice_id=?
          AND t.approval_status='approved'
      `, [record.id]);

      record.officialReceiptDocumentId = null;
      record.officialReceiptReference = null;
      record.officialReceiptIssuedAt = null;
      record.officialReceiptStatus = 'not_issued';

      if (Number(receipt?.linkedCount ?? 0) === 0) {
        continue;
      }

      if (
        Number(receipt.documentCount) !== 1 ||
        Number(receipt.linkedCount) !== Number(receipt.paymentCount)
      ) {
        record.officialReceiptStatus = 'conflict';
        continue;
      }

      const document = await one(c, `
        SELECT
          CAST(document_id AS CHAR) documentId,
          file_name filename,
          uploaded_at issuedAt
        FROM document
        WHERE document_id=?
          AND storage_status='available'
          AND mime_type='application/pdf'
      `, [receipt.documentId]);

      if (
        !document ||
        !/^OR-[0-9]{4}-[0-9]+[.]pdf$/.test(document.filename) ||
        !document.filename.endsWith(
          '-' + String(record.id).padStart(4, '0') + '.pdf'
        )
      ) {
        record.officialReceiptStatus = 'unavailable';
        continue;
      }

      record.officialReceiptDocumentId = document.documentId;
      record.officialReceiptReference = document.filename.slice(0,-4);
      record.officialReceiptIssuedAt = document.issuedAt;
      record.officialReceiptStatus = 'issued';
    }
      }
      return ok(invoices.map(r => {
        const result = invoiceDisplay(clientId ? pick(r, ['id', 'orderId', 'purchaseOrderId', 'quotationId', 'quotationReference', 'quotationDisplayReference', 'purchaseOrderReference', 'legacyPurchaseOrderReference', 'reference', 'issuedOn', 'issuedAt', 'dueOn', 'paymentCycleStartedAt', 'amount', 'paymentTermCode', 'status', 'requiredDownpayment', 'verifiedDownpaymentAmount', 'verifiedAmount', 'outstandingAmount', 'ledgerSection']) : r);
        return clientId ? {
          ...result,
          officialReceiptDocumentId: r.officialReceiptDocumentId,
          officialReceiptReference: r.officialReceiptReference,
          officialReceiptIssuedAt: r.officialReceiptIssuedAt,
          officialReceiptStatus: r.officialReceiptStatus
        } : result;
      }));
    }, 'invoices'),
    payments: inquiryId => read(db, async c => {
      await owned(c, inquiryId);
      const proofs = await rows(c, `SELECT CAST(r.receipt_id AS CHAR) id,CAST(r.invoice_id AS CHAR) invoiceId,r.amount_declared submittedAmount,r.review_status verificationStatus,r.review_note rejectionReason,r.sent_at submittedAt,r.reviewed_at reviewedAt,
        CASE WHEN r.review_status='verified' THEN (SELECT CASE WHEN COUNT(DISTINCT t.transaction_type)=1 THEN
          CASE MIN(t.transaction_type) WHEN 'DOWNPAYMENT' THEN 'DOWNPAYMENT' WHEN 'BALANCE' THEN 'BALANCE_PAYMENT' WHEN 'FULL_PAYMENT' THEN 'FULL_PAYMENT' ELSE NULL END
          ELSE NULL END FROM payment_transaction t WHERE t.client_receipt_id=r.receipt_id AND t.invoice_id=r.invoice_id AND t.approval_status='approved') ELSE NULL END paymentType,
        CASE WHEN r.review_status='verified' THEN (SELECT CASE WHEN COUNT(DISTINCT DATE(t.date_paid))=1 THEN DATE_FORMAT(MIN(t.date_paid),'%Y-%m-%d') ELSE NULL END
          FROM payment_transaction t WHERE t.client_receipt_id=r.receipt_id AND t.invoice_id=r.invoice_id AND t.approval_status='approved') ELSE NULL END paidOn,
        CASE WHEN r.review_status='verified' THEN (SELECT SUM(t.amount) FROM payment_transaction t WHERE t.client_receipt_id=r.receipt_id AND t.approval_status='approved') ELSE NULL END verifiedAmount,(SELECT CAST(MIN(f.document_id) AS CHAR) FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id AND d.storage_status='available' WHERE f.receipt_id=r.receipt_id) proofFileId FROM proof_of_payment r JOIN sales_invoice v ON v.invoice_id=r.invoice_id JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id WHERE q.inquiry_id=? ORDER BY r.receipt_id DESC`, [inquiryId]);
      if(proofs.length>1){
        const files=await rows(c,`SELECT CAST(f.receipt_id AS CHAR) receiptId,CAST(f.document_id AS CHAR) fileId,d.uploaded_at uploadedAt FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id WHERE f.receipt_id IN (${proofs.map(()=>'?').join(',')}) ORDER BY f.receipt_id,f.document_id`,proofs.map(r=>r.id));
        for(const r of proofs)r.files=files.filter(f=>f.receiptId===r.id).map(({receiptId,...file})=>file);
      }else for (const r of proofs) r.files = await rows(c, 'SELECT CAST(f.document_id AS CHAR) fileId,d.uploaded_at uploadedAt FROM proof_of_payment_file f JOIN document d ON d.document_id=f.document_id WHERE f.receipt_id=? ORDER BY f.document_id', [r.id]);
      return ok(clientId ? proofs.map(r => pick(r, ['id', 'invoiceId', 'paymentType', 'paidOn', 'submittedAmount', 'verificationStatus', 'rejectionReason', 'submittedAt', 'reviewedAt', 'verifiedAmount', 'proofFileId', 'files'])) : proofs);
    }, 'payments'),
    dashboard: () => read(db, async c => {
      requireThat(clientId, 'FORBIDDEN');
      const counts = await one(c, `SELECT
      (SELECT COUNT(*) FROM inquiry WHERE client_id=? AND status NOT IN ('cancelled','rejected','archived')) activeOrders,
      (SELECT COUNT(*) FROM inquiry WHERE client_id=? AND status='inquiry') pendingInquiries,
      (SELECT COUNT(*) FROM quotation q JOIN inquiry i ON i.inquiry_id=q.inquiry_id WHERE i.client_id=? AND q.is_current=1 AND q.status='sent') sentQuotations,
      (SELECT COUNT(*) FROM ${invoiceFrom} WHERE i.client_id=? AND v.status IN ('issued','partially_paid') AND v.total_amount>COALESCE((SELECT SUM(t.amount) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.approval_status='approved'),0)) openInvoices`, [clientId, clientId, clientId, clientId]);
      const activity = await rows(c, `SELECT ${inquiryColumns} FROM inquiry i JOIN client c ON c.client_id=i.client_id WHERE i.client_id=? ORDER BY i.updated_at DESC,i.inquiry_id DESC LIMIT 5`, [clientId]);
      const upcoming = await rows(c, `SELECT ${deliveryColumns} FROM ${deliveryFrom} WHERE i.client_id=? AND d.status IN ('pending','in_transit') ORDER BY d.estimated_delivery_date,d.delivery_id LIMIT 5`, [clientId]);
      return ok({
        activeOrders: Number(counts.activeOrders ?? 0),
        pendingInquiries: Number(counts.pendingInquiries ?? 0),
        sentQuotations: Number(counts.sentQuotations ?? 0),
        openInvoices: Number(counts.openInvoices ?? 0),
        recentOrderActivity: activity.map(r => publicInquiry(r, true)),
        upcomingDeliveries: upcoming.map(clientShipment)
      });
    })
  };
}
