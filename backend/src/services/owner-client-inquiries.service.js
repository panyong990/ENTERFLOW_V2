import { fail, ok, one, read, rows } from '../phase2/core.js';
import { inquiryReferenceSql } from '../phase2/inquiry-reference.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { purchaseOrderReferenceSql } from '../phase2/purchase-order-reference.js';
import { quotationAliasFields, quotationDisplayReferences, searchQuotationAlias } from '../phase2/quotation-display-reference.js';
import { validateSalesClientId, validateSalesClientListQuery } from '../validation/sales.validation.js';

export const eligibleOwnerInquiry = "i.status NOT IN ('archived','cancelled','rejected')";
const visibleQuote = "q.status NOT IN ('draft','approved')";
const visibleJob = "j.archived_at IS NULL AND j.status<>'cancelled'";
const inquiryScope = `i.client_id=? AND ${eligibleOwnerInquiry}`;
const quotationPOs = 'purchase_order p JOIN quotation q ON q.quotation_id=p.quotation_id';
const inquiryProducts = 'inquiry_item ii LEFT JOIN filter_type ft ON ft.filter_type_id=ii.filter_type_id';
const inquiryTimestamp = "DATE_FORMAT(i.created_at,'%Y-%m-%dT%H:%i:%s.%fZ')";

const children = {
  products: {
    from: inquiryProducts,
    where: 'ii.inquiry_id=?',
    columns: `CAST(ii.inquiry_item_id AS CHAR) id, ii.filter_name name, ft.filter_type_name type,
      CAST(ii.quantity AS CHAR) quantity, ii.od1_mm od1, ii.od2_mm od2, ii.id1_mm id1, ii.id2_mm id2,
      ii.height_mm height, ii.overall_height_mm overallHeight, ii.filter_media media,
      ii.filtration_rating filtrationRating, ii.inner_core innerCore, ii.outer_core outerCore,
      ii.o_ring oRing, ii.gasket`,
    order: 'ii.line_no, ii.inquiry_item_id'
  },
  quotations: {
    from: 'quotation q',
    where: `q.inquiry_id=? AND ${visibleQuote}`,
    columns: `CAST(q.quotation_id AS CHAR) id, q.quotation_no reference, q.revision_no revisionNumber,
      q.is_current isCurrent, q.status, DATE_FORMAT(q.sent_at,'%Y-%m-%dT%H:%i:%s.%fZ') sentAt,
      DATE_FORMAT(q.quotation_date,'%Y-%m-%d') issuedOn`,
    order: 'q.revision_no DESC, q.quotation_id DESC'
  },
  'purchase-orders': {
    from: quotationPOs,
    where: 'q.inquiry_id=?',
    columns: `CAST(p.po_id AS CHAR) id, ${purchaseOrderReferenceSql()} reference,
      DATE_FORMAT(p.received_date,'%Y-%m-%d') receivedOn,
      CAST(q.quotation_id AS CHAR) quotationId,
      CASE WHEN ${visibleQuote} THEN q.quotation_no ELSE NULL END quotationReference,
      (SELECT CASE ae.action WHEN 'purchase_order.validated' THEN 'validated' ELSE 'rejected' END
       FROM audit_event ae WHERE ae.subject_type='purchase_order' AND ae.subject_id=p.po_id
        AND ae.action IN ('purchase_order.validated','purchase_order.rejected')
       ORDER BY ae.audit_event_id DESC LIMIT 1) reviewStatus`,
    order: 'p.po_id DESC'
  },
  'job-orders': {
    from: `job_order j JOIN purchase_order p ON p.po_id=j.po_id JOIN quotation q ON q.quotation_id=p.quotation_id`,
    where: `q.inquiry_id=? AND ${visibleJob}`,
    columns: `CAST(j.jo_id AS CHAR) id, ${jobOrderReferenceSql()} reference, j.status,
      CAST(p.po_id AS CHAR) purchaseOrderId, ${purchaseOrderReferenceSql()} purchaseOrderReference,
      DATE_FORMAT(j.jo_date,'%Y-%m-%d') issuedOn,
      (SELECT COUNT(*) FROM job_order_item ji WHERE ji.jo_id=j.jo_id) productCount`,
    order: 'j.jo_date DESC, j.jo_id DESC'
  }
};

function queryFor(query, allowed) {
  if (Object.keys(query).some(key => !allowed.includes(key))) return fail('VALIDATION_ERROR');
  return validateSalesClientListQuery(query);
}

async function pageRows(connection, source, columns, order, bindings, input) {
  const total = Number((await one(connection, `SELECT COUNT(*) total FROM ${source}`, bindings)).total);
  const page = Math.min(input.page, Math.max(1, Math.ceil(total / input.pageSize)));
  const items = total === 0 ? [] : await rows(connection, `SELECT ${columns} FROM ${source}
    ORDER BY ${order} LIMIT ? OFFSET ?`, [...bindings, String(input.pageSize), String((page - 1) * input.pageSize)]);
  return { items, total, page, pageSize: input.pageSize };
}

async function inquirySearch(connection, clientId, search) {
  if (!search) return { sql: '', bindings: [] };
  const alias = await searchQuotationAlias(connection, search, clientId);
  return {
    sql: ` AND (
      LOCATE(?, ${inquiryReferenceSql()}) > 0
      OR EXISTS (SELECT 1 FROM quotation q WHERE q.inquiry_id=i.inquiry_id AND ${visibleQuote}
        AND (LOCATE(?,q.quotation_no)>0 OR LOCATE(?,CONCAT('Revision ',q.revision_no))>0))
      OR EXISTS (SELECT 1 FROM ${quotationPOs} WHERE q.inquiry_id=i.inquiry_id
        AND (LOCATE(?,${purchaseOrderReferenceSql()})>0 OR LOCATE(?,p.po_no)>0))
      OR EXISTS (SELECT 1 FROM ${children['job-orders'].from} WHERE q.inquiry_id=i.inquiry_id AND ${visibleJob}
        AND (LOCATE(?,${jobOrderReferenceSql()})>0 OR LOCATE(?,j.jo_no)>0))
      OR EXISTS (SELECT 1 FROM ${inquiryProducts} WHERE ii.inquiry_id=i.inquiry_id
        AND (LOCATE(?,ii.filter_name)>0 OR LOCATE(?,ft.filter_type_name)>0))
      OR EXISTS (SELECT 1 FROM ${children['job-orders'].from}
        JOIN job_order_item ji ON ji.jo_id=j.jo_id
        WHERE q.inquiry_id=i.inquiry_id AND ${visibleJob} AND LOCATE(?,ji.item_name)>0)
      ${alias ? 'OR i.inquiry_id=?' : ''})`,
    bindings: [...Array(10).fill(search), ...(alias ? [alias.inquiryId] : [])]
  };
}

export function createOwnerClientInquiryReads(db) {
  return {
    async inquiries(clientId, query = {}) {
      if (!validateSalesClientId(clientId).success) return fail('VALIDATION_ERROR');
      const valid = queryFor(query, ['q', 'page', 'pageSize']);
      if (!valid.success) return valid;
      return read(db, async connection => {
        if (!await one(connection, 'SELECT 1 FROM client WHERE client_id=?', [clientId])) return fail('NOT_FOUND');
        const search = await inquirySearch(connection, clientId, valid.data.q);
        const result = await pageRows(connection, `inquiry i WHERE ${inquiryScope}${search.sql}`,
          `CAST(i.inquiry_id AS CHAR) id, ${inquiryReferenceSql()} reference, i.status,
            ${inquiryTimestamp} submittedAt,
            (SELECT COUNT(*) FROM inquiry_item ii WHERE ii.inquiry_id=i.inquiry_id) productCount,
            (SELECT ${purchaseOrderReferenceSql()}
               FROM ${quotationPOs} WHERE q.inquiry_id=i.inquiry_id ORDER BY p.po_id LIMIT 1) businessPurchaseOrderReference,
            (SELECT COUNT(*) FROM ${quotationPOs} WHERE q.inquiry_id=i.inquiry_id) purchaseOrderCount`,
          'i.created_at DESC, i.inquiry_id DESC', [clientId, ...search.bindings], valid.data);
        return ok(result);
      });
    },
    async inquiryRecords(clientId, inquiryId, kind, query = {}) {
      if (!validateSalesClientId(clientId).success || !validateSalesClientId(inquiryId).success ||
          !Object.hasOwn(children, kind)) return fail('VALIDATION_ERROR');
      const valid = queryFor(query, ['page', 'pageSize']);
      if (!valid.success) return valid;
      const child = children[kind];
      return read(db, async connection => {
        const inquiry = await one(connection, `SELECT 1 FROM inquiry i WHERE ${inquiryScope} AND i.inquiry_id=?`, [clientId, inquiryId]);
        if (!inquiry) return fail('NOT_FOUND');
        // Keep ownership and eligibility in the child queries as well.
        const source = `${child.from} WHERE ${child.where} AND EXISTS
          (SELECT 1 FROM inquiry i WHERE ${inquiryScope} AND i.inquiry_id=?)`;
        const result = await pageRows(connection, source, child.columns, child.order,
          [inquiryId, clientId, inquiryId], valid.data);
        if (kind === 'quotations' || kind === 'purchase-orders') {
          const aliases = result.items.length ? await quotationDisplayReferences(connection, { inquiryIds: [inquiryId] }) : new Map();
          for (const item of result.items) {
            if (kind === 'quotations') {
              item.reference = quotationAliasFields(aliases, item.id, item.reference).revisionDisplayReference ?? item.reference;
              item.isCurrent = item.isCurrent == null ? null : Number(item.isCurrent) === 1;
            } else {
              item.quotationReference = quotationAliasFields(aliases, item.quotationId, item.quotationReference).revisionDisplayReference ?? item.quotationReference;
            }
          }
        }
        return ok(result);
      });
    }
  };
}
