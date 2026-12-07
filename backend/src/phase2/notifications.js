import { ok, read, rows, id, paging, requireThat, notify, object } from './core.js';
import { inquiryReferenceSql, presentInquiryReferences } from './inquiry-reference.js';
import { purchaseOrderReferenceSql, presentPurchaseOrderReferences } from './purchase-order-reference.js';
import { jobOrderReferenceSql, presentJobOrderReferences } from './job-order-reference.js';
import { presentNotificationDocumentReferences, notificationQuotationSearch, notificationCategory } from './notification-document-references.js';
const managementNotificationTypes = "notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','stock_request','warehouse','inventory','production','delivery','logistics','waybill')";
export async function recordInquiryRejectionNotification(c, order, actorId, reason) {
  const [r] = await c.execute('SELECT CAST(client_user_id AS CHAR) id FROM client_user WHERE client_id=?', [order.clientId]);
  if (r[0]) await notify(c, r[0].id, 'Inquiry rejected', reason, 'inquiry');
}
export function createSalesNotificationsService({
  db
}) {
  return {
    list: (userId, query = {}, { clientFacingOnly = false, accountingFacingOnly = false, salesFacingOnly = false, warehouseFacingOnly = false, productionFacingOnly = false, logisticsFacingOnly = false, managementFacingOnly = false } = {}) => read(db, async c => {
      requireThat(id(userId), 'FORBIDDEN');
      object(query, ['page', 'pageSize', 'limit', 'unread', 'status', 'q', 'sort']);
      requireThat(query.unread === undefined || ['true', 'false', true, false].includes(query.unread));
      requireThat(query.status === undefined || ['all', 'read', 'unread'].includes(query.status));
      requireThat(query.sort === undefined || ['created-asc', 'created-desc'].includes(query.sort));
      requireThat(query.q === undefined || typeof query.q === 'string' && query.q.length <= 254);
      const {
          page,
          pageSize,
          offset
        } = paging(query),
        params = [userId],
        where = ['user_id=?'];
      if (clientFacingOnly) where.push("notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','receipt','invoice','delivery','logistics','waybill')");
      if (accountingFacingOnly) where.push("notification_type IN ('payment','payments','receipt','invoice','delivery','logistics')");
      if (salesFacingOnly) where.push("notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','stock_request','warehouse','inventory')");
      if (warehouseFacingOnly) where.push("notification_type IN ('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production')");
      if (productionFacingOnly) where.push("notification_type IN ('production','warehouse')");
      if (logisticsFacingOnly) where.push("notification_type IN ('delivery','logistics','waybill','warehouse')");
      if (managementFacingOnly) where.push(managementNotificationTypes);
      if (query.unread === true || query.unread === 'true' || query.status === 'unread') where.push('is_read=0');else if (query.status === 'read') where.push('is_read=1');
      if (query.q) {
        where.push(`(title LIKE ? OR message LIKE ? OR EXISTS(SELECT 1 FROM inquiry ni WHERE ${inquiryReferenceSql('ni.inquiry_id')} LIKE ? AND (LOCATE(ni.inquiry_no,title)>0 OR LOCATE(ni.inquiry_no,message)>0)) OR EXISTS(SELECT 1 FROM purchase_order np WHERE (np.po_no LIKE ? OR ${purchaseOrderReferenceSql('np.po_id')} LIKE ?) AND (LOCATE(np.po_no,title)>0 OR LOCATE(np.po_no,message)>0 OR LOCATE(${purchaseOrderReferenceSql('np.po_id')},title)>0 OR LOCATE(${purchaseOrderReferenceSql('np.po_id')},message)>0)) OR EXISTS(SELECT 1 FROM job_order nj WHERE (nj.jo_no LIKE ? OR ${jobOrderReferenceSql('nj')} LIKE ?) AND (LOCATE(nj.jo_no,title)>0 OR LOCATE(nj.jo_no,message)>0 OR LOCATE(${jobOrderReferenceSql('nj')},title)>0 OR LOCATE(${jobOrderReferenceSql('nj')},message)>0)))`);
        params.push(...Array(7).fill('%' + query.q + '%'));
        // Invoice aliases use the existing permanent invoice identity. Keep the
        // entire search expression inside the authenticated recipient boundary.
        where[where.length-1]=where.at(-1).slice(0,-1)+` OR EXISTS(SELECT 1 FROM sales_invoice nv WHERE CONCAT('INV-',LPAD(CAST(nv.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(nv.invoice_id AS CHAR))),'0')) LIKE ? AND (LOCATE(nv.invoice_no,title)>0 OR LOCATE(nv.invoice_no,message)>0)))`;
        params.push('%'+query.q+'%');
        const quotationReferences=await notificationQuotationSearch(c,query.q);
        if(quotationReferences.length) {
          const aliases=quotationReferences.map(()=>'(LOCATE(?,title)>0 OR LOCATE(?,message)>0)').join(' OR ');
          where[where.length-1]=where.at(-1).slice(0,-1)+` OR ${aliases})`;
          for(const reference of quotationReferences)params.push(reference,reference);
        }
      }
      const filter = where.join(' AND '),
        direction = query.sort === 'created-asc' ? 'ASC' : 'DESC';
      const [[summary]] = await c.execute(`SELECT COUNT(*) total,COALESCE(SUM(is_read=0),0) unread FROM notification WHERE ${filter}`, params);
      const invoiceClientScope = clientFacingOnly ? ' AND EXISTS(SELECT 1 FROM client_user cu WHERE cu.client_id=ii.client_id AND cu.client_user_id=?)' : '';
      const invoiceReference = "CONCAT('INV-',LPAD(CAST(iv.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(iv.invoice_id AS CHAR))),'0'))";
      const deliveryLinkProjection = `,
        (SELECT CAST(d.delivery_id AS CHAR) FROM delivery d WHERE
          (n.title IN ('Delivery Receipt ready for issuance','Signed Delivery Receipt received') AND LOCATE(CONCAT('Delivery #',CAST(d.delivery_id AS CHAR),':'),n.message)>0)
          OR (n.title='Delivery handed off' AND (n.message=CONCAT('Delivery #',CAST(d.delivery_id AS CHAR),': Ready for Logistics dispatch.') OR n.message=CAST(d.delivery_id AS CHAR))) LIMIT 1) deliveryId`;
      const warehouseLinkProjection = `,
        (SELECT CAST(j.jo_id AS CHAR) FROM job_order j WHERE n.title='Completed JO ready for Warehouse'
          AND (LOCATE(CONCAT(j.jo_no,':'),n.message)>0 OR LOCATE(CONCAT(${jobOrderReferenceSql('j')},':'),n.message)>0) LIMIT 1) jobOrderId,
        (SELECT CAST(q.inquiry_id AS CHAR) FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id
          WHERE n.title='Completed JO ready for Warehouse' AND (LOCATE(CONCAT(j.jo_no,':'),n.message)>0 OR LOCATE(CONCAT(${jobOrderReferenceSql('j')},':'),n.message)>0) LIMIT 1) warehouseInquiryId,
        (SELECT CAST(r.report_id AS CHAR) FROM material_shortage_report r WHERE n.title IN ('Production material shortage reported','Production material shortages resolved')
          AND LOCATE(CONCAT('Material shortage report ',CAST(r.report_id AS CHAR),'.'),n.message)>0 LIMIT 1) materialShortageId`;
      const productionLinkProjection = `,
        (SELECT CAST(j.jo_id AS CHAR) FROM job_order j WHERE n.notification_type='production'
          AND (LOCATE(CONCAT(j.jo_no,':'),n.message)>0 OR LOCATE(CONCAT(${jobOrderReferenceSql('j')},':'),n.message)>0) LIMIT 1) productionJobOrderId,
        (SELECT CAST(q.inquiry_id AS CHAR) FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id
          WHERE n.notification_type='production' AND (LOCATE(CONCAT(j.jo_no,':'),n.message)>0 OR LOCATE(CONCAT(${jobOrderReferenceSql('j')},':'),n.message)>0) LIMIT 1) productionInquiryId,
        (SELECT CAST(r.report_id AS CHAR) FROM material_shortage_report r WHERE n.notification_type='production'
          AND LOCATE(CONCAT('Material shortage report ',CAST(r.report_id AS CHAR),'.'),n.message)>0 LIMIT 1) productionShortageId`;
      const stockRequestLinkProjection = `,
        (SELECT CAST(sr.stock_request_id AS CHAR) FROM stock_request sr
          WHERE LOCATE(CONCAT('SR-',CAST(sr.stock_request_id AS CHAR),':'),n.title)>0 OR LOCATE(CONCAT('SR-',CAST(sr.stock_request_id AS CHAR),':'),n.message)>0 LIMIT 1) stockRequestId,
        (SELECT CAST(sr.inquiry_id AS CHAR) FROM stock_request sr
          WHERE LOCATE(CONCAT('SR-',CAST(sr.stock_request_id AS CHAR),':'),n.title)>0 OR LOCATE(CONCAT('SR-',CAST(sr.stock_request_id AS CHAR),':'),n.message)>0 LIMIT 1) stockRequestOrderId`;
      const relatedOrderProjection = `,
        (SELECT CAST(ni.inquiry_id AS CHAR) FROM inquiry ni WHERE LOCATE(${inquiryReferenceSql('ni.inquiry_id')},n.title)>0 OR LOCATE(${inquiryReferenceSql('ni.inquiry_id')},n.message)>0 LIMIT 1) inquiryOrderId,
        (SELECT CAST(nq.inquiry_id AS CHAR) FROM quotation nq WHERE LOCATE(nq.quotation_no,n.title)>0 OR LOCATE(nq.quotation_no,n.message)>0 LIMIT 1) quotationOrderId,
        (SELECT CAST(nq.inquiry_id AS CHAR) FROM purchase_order np JOIN quotation nq ON nq.quotation_id=np.quotation_id WHERE LOCATE(np.po_no,n.title)>0 OR LOCATE(np.po_no,n.message)>0 OR LOCATE(${purchaseOrderReferenceSql('np.po_id')},n.title)>0 OR LOCATE(${purchaseOrderReferenceSql('np.po_id')},n.message)>0 LIMIT 1) purchaseOrderOrderId`;
      const invoiceLinkProjection = `,
        (SELECT CAST(iv.invoice_id AS CHAR) FROM sales_invoice iv JOIN purchase_order ip ON ip.po_id=iv.po_id JOIN quotation iq ON iq.quotation_id=ip.quotation_id JOIN inquiry ii ON ii.inquiry_id=iq.inquiry_id WHERE (LOCATE(${invoiceReference},n.title)>0 OR LOCATE(${invoiceReference},n.message)>0)${invoiceClientScope} LIMIT 1) invoiceId,
        (SELECT CAST(ii.inquiry_id AS CHAR) FROM sales_invoice iv JOIN purchase_order ip ON ip.po_id=iv.po_id JOIN quotation iq ON iq.quotation_id=ip.quotation_id JOIN inquiry ii ON ii.inquiry_id=iq.inquiry_id WHERE (LOCATE(CONCAT('INV-',LPAD(CAST(iv.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(iv.invoice_id AS CHAR))),'0')),n.title)>0 OR LOCATE(CONCAT('INV-',LPAD(CAST(iv.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(iv.invoice_id AS CHAR))),'0')),n.message)>0)${invoiceClientScope} LIMIT 1) invoiceOrderId`;
      const linkParams = clientFacingOnly ? [userId, userId] : [];
      const [items] = await c.execute(`SELECT CAST(n.notification_id AS CHAR) id,n.title,n.message,n.notification_type type,n.is_read isRead,n.created_at createdAt,n.read_at readAt${invoiceLinkProjection}${deliveryLinkProjection}${warehouseLinkProjection}${productionLinkProjection}${stockRequestLinkProjection}${relatedOrderProjection} FROM notification n WHERE ${filter.replaceAll('user_id=?','n.user_id=?')} ORDER BY n.created_at ${direction},n.notification_id ${direction} LIMIT ? OFFSET ?`, [...linkParams, ...params, String(pageSize), String(offset)]);
      const presented = await presentNotificationDocumentReferences(c,await presentJobOrderReferences(c, await presentPurchaseOrderReferences(c, await presentInquiryReferences(c, items))));
      return ok({
        items: presented.map((r,index) => ({
          ...r,
          category: notificationCategory(r.type),
          invoiceId: r.invoiceId ?? null,
          deliveryId: r.deliveryId ?? null,
          stockRequestId: r.stockRequestId ?? null,
          jobOrderId: r.productionJobOrderId ?? r.jobOrderId ?? null,
          materialShortageId: r.productionShortageId ?? r.materialShortageId ?? null,
          inquiryId: r.productionInquiryId ?? r.warehouseInquiryId ?? null,
          orderId: r.orderId ?? r.invoiceOrderId ?? r.stockRequestOrderId ?? r.inquiryOrderId ?? r.quotationOrderId ?? r.purchaseOrderOrderId ?? null,
          searchText: [items[index].title,items[index].message,r.title,r.message].join(' '),
          isRead: Boolean(Number(r.isRead))
        })),
        total: Number(summary.total),
        unreadCount: Number(summary.unread),
        page,
        pageSize
      });
    }),
    markRead: (userId, notificationId, { accountingFacingOnly = false, salesFacingOnly = false, warehouseFacingOnly = false, productionFacingOnly = false, logisticsFacingOnly = false, managementFacingOnly = false } = {}) => read(db, async c => {
      requireThat(id(userId) && id(notificationId));
      const accountingScope = accountingFacingOnly ? " AND notification_type IN ('payment','payments','receipt','invoice','delivery','logistics')" : '';
      const salesScope = salesFacingOnly ? " AND notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','stock_request','warehouse','inventory')" : '';
      const warehouseScope = warehouseFacingOnly ? " AND notification_type IN ('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production')" : '';
      const productionScope = productionFacingOnly ? " AND notification_type IN ('production','warehouse')" : '';
      const logisticsScope = logisticsFacingOnly ? " AND notification_type IN ('delivery','logistics','waybill','warehouse')" : '';
      const managementScope = managementFacingOnly ? ` AND ${managementNotificationTypes}` : '';
      const r = await rows(c, `UPDATE notification SET is_read=1,read_at=COALESCE(read_at,UTC_TIMESTAMP(3)) WHERE notification_id=? AND user_id=?${accountingScope}${salesScope}${warehouseScope}${productionScope}${logisticsScope}${managementScope}`, [notificationId, userId]);
      return r.affectedRows ? ok({
        notificationId,
        isRead: true
      }) : {
        success: false,
        code: 'NOT_FOUND'
      };
    }),
    markAllRead: (userId, { accountingFacingOnly = false, salesFacingOnly = false, warehouseFacingOnly = false, productionFacingOnly = false, logisticsFacingOnly = false, managementFacingOnly = false } = {}) => read(db, async c => {
      requireThat(id(userId), 'FORBIDDEN');
      const accountingScope = accountingFacingOnly ? " AND notification_type IN ('payment','payments','receipt','invoice','delivery','logistics')" : '';
      const salesScope = salesFacingOnly ? " AND notification_type IN ('inquiry','quotation','purchase_order','cancellation','sales','payment','payments','stock_request','warehouse','inventory')" : '';
      const warehouseScope = warehouseFacingOnly ? " AND notification_type IN ('sales','inquiry','quotation','purchase_order','stock_request','warehouse','inventory','production')" : '';
      const productionScope = productionFacingOnly ? " AND notification_type IN ('production','warehouse')" : '';
      const logisticsScope = logisticsFacingOnly ? " AND notification_type IN ('delivery','logistics','waybill','warehouse')" : '';
      const managementScope = managementFacingOnly ? ` AND ${managementNotificationTypes}` : '';
      const result = await rows(c, `UPDATE notification SET is_read=1,read_at=COALESCE(read_at,UTC_TIMESTAMP(3)) WHERE user_id=? AND is_read=0${accountingScope}${salesScope}${warehouseScope}${productionScope}${logisticsScope}${managementScope}`, [userId]);
      return ok({ isRead: true, updatedCount: Number(result.affectedRows ?? 0) });
    })
  };
}
