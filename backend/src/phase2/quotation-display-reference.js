import { id, rows } from './core.js';

const generatedReferencePattern = '^QT-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$';
export const isGeneratedQuotationReference = value => typeof value === 'string' && new RegExp(generatedReferencePattern, 'i').test(value);

// Validate the entire family and both alias forms together in one read snapshot.
// A collision on any revision holds the base and all of its revision aliases.
export async function quotationDisplayReferences(connection, { inquiryIds = [], rootId, clientId = null }) {
  const bindings = rootId ? [rootId] : [...new Set(inquiryIds.filter(id))];
  if (!bindings.length) return new Map();
  const selection = rootId
    ? `q.inquiry_id = (SELECT r.inquiry_id FROM quotation r WHERE r.quotation_id=? AND r.revision_no=1
       ${clientId ? 'AND EXISTS(SELECT 1 FROM inquiry qi WHERE qi.inquiry_id=r.inquiry_id AND qi.client_id=?)' : ''})`
    : `q.inquiry_id IN (${bindings.map(() => '?').join(',')})`;
  if (rootId && clientId) bindings.push(clientId);
  const data = await rows(connection, `WITH family_rows AS (
    SELECT q.quotation_id, q.inquiry_id, q.quotation_no, q.revision_no, q.is_current, q.status
    FROM quotation q WHERE ${selection}
  ), roots AS (
    SELECT inquiry_id, MIN(CASE WHEN revision_no=1 THEN quotation_id END) root_id
    FROM family_rows GROUP BY inquiry_id
    HAVING COUNT(*)=COUNT(DISTINCT revision_no) AND MIN(revision_no)=1 AND MAX(revision_no)=COUNT(*)
      AND COUNT(CASE WHEN is_current=1 THEN 1 END)=1
      AND MAX(CASE WHEN is_current=1 THEN revision_no END)=MAX(revision_no)
      AND COUNT(CASE WHEN is_current IN (0,1) THEN 1 END)=COUNT(*)
      AND COUNT(CASE WHEN REGEXP_LIKE(quotation_no, '${generatedReferencePattern}', 'i') THEN 1 END)=COUNT(*)
  ), bases AS (
    SELECT inquiry_id, CONCAT('QT-',LPAD(CAST(root_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(root_id AS CHAR))),'0')) base_ref
    FROM roots
  ), versions AS (
    SELECT q.*, b.base_ref, CONCAT(b.base_ref,'-R',LPAD(CAST(q.revision_no AS CHAR),GREATEST(2,CHAR_LENGTH(CAST(q.revision_no AS CHAR))),'0')) revision_ref
    FROM family_rows q JOIN bases b ON b.inquiry_id=q.inquiry_id
  ), reserved_references AS (
    SELECT quotation_no stored_ref FROM quotation
    UNION ALL SELECT inquiry_no FROM inquiry
    UNION ALL SELECT po_no FROM purchase_order
    UNION ALL SELECT invoice_no FROM sales_invoice
    UNION ALL SELECT jo_no FROM job_order
    UNION ALL SELECT dr_no FROM delivery_receipt
    UNION ALL SELECT waybill_no FROM waybill
  ), collisions AS (
    SELECT DISTINCT v.inquiry_id FROM versions v JOIN reserved_references s
      ON CONVERT(TRIM(s.stored_ref) USING utf8mb4) COLLATE utf8mb4_0900_ai_ci IN (
        CONVERT(v.base_ref USING utf8mb4) COLLATE utf8mb4_0900_ai_ci,
        CONVERT(v.revision_ref USING utf8mb4) COLLATE utf8mb4_0900_ai_ci)
  )
  SELECT CAST(v.quotation_id AS CHAR) quotationId, CAST(v.inquiry_id AS CHAR) inquiryId,
    v.quotation_no reference,v.status,v.base_ref displayReference,v.revision_ref revisionDisplayReference
  FROM versions v LEFT JOIN collisions c ON c.inquiry_id=v.inquiry_id WHERE c.inquiry_id IS NULL`, bindings);
  return new Map(data.filter(row => id(row.quotationId) && row.displayReference && row.revisionDisplayReference)
    .map(row => [row.quotationId, row]));
}

export function quotationAliasFields(aliases, quotationId, reference) {
  const match = aliases.get(quotationId);
  return match && match.reference === reference
    ? { displayReference: match.displayReference, revisionDisplayReference: match.revisionDisplayReference }
    : {};
}

export async function searchQuotationAlias(connection, value, clientId) {
  const alias = value.trim().toUpperCase();
  const root = /^QT-(\d{3,20})(?:-R\d{2,5})?$/.exec(alias);
  if (!root) return null;
  const rootId = BigInt(root[1]).toString();
  if (!id(rootId)) return null;
  const matches = await quotationDisplayReferences(connection, { rootId, clientId });
  const visible = [...matches.values()].filter(row => !clientId || !['draft', 'approved'].includes(row.status));
  const exact = visible.find(row => row.revisionDisplayReference === alias);
  if (exact) return { inquiryId: exact.inquiryId, quotationId: exact.quotationId };
  const base = visible.find(row => row.displayReference === alias);
  return base ? { inquiryId: base.inquiryId } : null;
}

export async function presentInvoiceQuotationReferences(connection, invoices) {
  const candidates = invoices.filter(row => isGeneratedQuotationReference(row.quotationReference));
  const aliases = await quotationDisplayReferences(connection, { inquiryIds: candidates.map(row => row.orderId) });
  return invoices.map(invoice => {
    const { revisionDisplayReference } = quotationAliasFields(aliases, invoice.quotationId, invoice.quotationReference);
    return revisionDisplayReference ? { ...invoice, quotationDisplayReference: revisionDisplayReference } : invoice;
  });
}
