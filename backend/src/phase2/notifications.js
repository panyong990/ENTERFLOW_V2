import { ok, read, rows, id, paging, requireThat, notify, object } from './core.js';
import { inquiryReferenceSql, presentInquiryReferences } from './inquiry-reference.js';
import { purchaseOrderReferenceSql, presentPurchaseOrderReferences } from './purchase-order-reference.js';
import { jobOrderReferenceSql, presentJobOrderReferences } from './job-order-reference.js';
import { presentNotificationDocumentReferences, notificationQuotationSearch, notificationCategory } from './notification-document-references.js';
export async function recordInquiryRejectionNotification(c, order, actorId, reason) {
  const [r] = await c.execute('SELECT CAST(client_user_id AS CHAR) id FROM client_user WHERE client_id=?', [order.clientId]);
  if (r[0]) await notify(c, r[0].id, 'Inquiry rejected', reason, 'inquiry');
}
export function createSalesNotificationsService({
  db
}) {
  return {
    list: (userId, query = {}, { clientFacingOnly = false } = {}) => read(db, async c => {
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
      const [items] = await c.execute(`SELECT CAST(notification_id AS CHAR) id,title,message,notification_type type,is_read isRead,created_at createdAt,read_at readAt FROM notification WHERE ${filter} ORDER BY created_at ${direction},notification_id ${direction} LIMIT ? OFFSET ?`, [...params, String(pageSize), String(offset)]);
      const presented = await presentNotificationDocumentReferences(c,await presentJobOrderReferences(c, await presentPurchaseOrderReferences(c, await presentInquiryReferences(c, items))));
      return ok({
        items: presented.map((r,index) => ({
          ...r,
          category: notificationCategory(r.type),
          searchText: [items[index].title,items[index].message,r.title,r.message].join(' '),
          isRead: Boolean(Number(r.isRead))
        })),
        total: Number(summary.total),
        unreadCount: Number(summary.unread),
        page,
        pageSize
      });
    }),
    markRead: (userId, notificationId) => read(db, async c => {
      requireThat(id(userId) && id(notificationId));
      const r = await rows(c, 'UPDATE notification SET is_read=1,read_at=COALESCE(read_at,UTC_TIMESTAMP(3)) WHERE notification_id=? AND user_id=?', [notificationId, userId]);
      return r.affectedRows ? ok({
        notificationId,
        isRead: true
      }) : {
        success: false,
        code: 'NOT_FOUND'
      };
    })
  };
}
