import { fail, ok, one, paymentTermLabel, read, rows } from '../phase2/core.js';
import { inquiryReferenceSql } from '../phase2/inquiry-reference.js';
import { jobOrderReferenceSql } from '../phase2/job-order-reference.js';
import { purchaseOrderReferenceSql } from '../phase2/purchase-order-reference.js';
import { isGeneratedQuotationReference, quotationAliasFields, quotationDisplayReferences } from '../phase2/quotation-display-reference.js';
import { validateSalesClientId, validateSalesClientListQuery } from '../validation/sales.validation.js';
import { clientDirectoryCriteria, clientProfileAddressColumns } from './sales-clients.service.js';
import { readWithCompanyAddress } from './company-address-projection.js';
import { createOwnerClientInquiryReads, eligibleOwnerInquiry as eligibleInquiry } from './owner-client-inquiries.service.js';

const activeJob = "j.archived_at IS NULL AND j.status IN ('prepared','in_production')";
const jobs = `job_order j JOIN purchase_order p ON p.po_id=j.po_id
  JOIN quotation q ON q.quotation_id=p.quotation_id`;
const profile = structured => `${clientProfileAddressColumns(structured)}, c.status,
  (SELECT COUNT(*) FROM inquiry i WHERE i.client_id=c.client_id AND ${eligibleInquiry}) totalOrders,
  (SELECT COUNT(*) FROM ${jobs} JOIN inquiry i ON i.inquiry_id=q.inquiry_id
    WHERE i.client_id=c.client_id AND ${eligibleInquiry} AND ${activeJob}) activeJobs`;

function count(value) {
  const number = Number(value);
  return value != null && Number.isSafeInteger(number) && number >= 0 ? number : null;
}

function projectClient(row) {
  const { id, companyName, industry, contactPerson, email, phone, addressLine1,
    addressLine2, cityProvince, postalCode, province, cityMunicipality, barangay, companyAddress,
    status, joinedOn, createdAt, paymentTermCode } = row;
  return {
    id, companyName, industry, contactPerson, email, phone, addressLine1, addressLine2,
    cityProvince, postalCode, province, cityMunicipality, barangay, companyAddress, joinedOn, createdAt,
    status: ['active', 'inactive'].includes(status) ? status : null,
    paymentTermLabel: paymentTermLabel(paymentTermCode),
    totalOrders: count(row.totalOrders), activeJobs: count(row.activeJobs)
  };
}

function pageFor(total, input) {
  const page = Math.min(input.page, Math.max(1, Math.ceil(total / input.pageSize)));
  return { page, bindings: [String(input.pageSize), String((page - 1) * input.pageSize)] };
}

const history = `WITH eligible AS (
  SELECT i.inquiry_id, ${inquiryReferenceSql()} inquiryReference, i.status, i.created_at
  FROM inquiry i WHERE i.client_id=? AND ${eligibleInquiry}
), history_rows AS (
  SELECT 'inquiry' kind, e.inquiry_id recordId, e.inquiry_id, e.inquiryReference,
    e.inquiryReference reference, e.created_at recordedAt, e.status, NULL purchaseOrderReference
  FROM eligible e
  UNION ALL
  SELECT 'quotation', q.quotation_id, e.inquiry_id, e.inquiryReference, q.quotation_no,
    COALESCE(q.sent_at,q.quotation_date), q.status, NULL
  FROM eligible e JOIN quotation q ON q.inquiry_id=e.inquiry_id
  WHERE q.status NOT IN ('draft','approved')
  UNION ALL
  SELECT 'purchase_order', p.po_id, e.inquiry_id, e.inquiryReference, ${purchaseOrderReferenceSql()},
    p.received_date, NULL, NULL
  FROM eligible e JOIN quotation q ON q.inquiry_id=e.inquiry_id
  JOIN purchase_order p ON p.quotation_id=q.quotation_id
  UNION ALL
  SELECT 'job_order', j.jo_id, e.inquiry_id, e.inquiryReference, ${jobOrderReferenceSql()},
    j.jo_date, j.status, ${purchaseOrderReferenceSql()}
  FROM eligible e JOIN quotation q ON q.inquiry_id=e.inquiry_id
  JOIN purchase_order p ON p.quotation_id=q.quotation_id
  JOIN job_order j ON j.po_id=p.po_id
  WHERE j.archived_at IS NULL AND j.status<>'cancelled'
)`;

export function createOwnerClientsService({ db }) {
  return {
    ...createOwnerClientInquiryReads(db),
    async list(query) {
      const valid = validateSalesClientListQuery(query);
      if (!valid.success) return valid;
      const input = valid.data;
      const { filter, parameters, orderBy } = clientDirectoryCriteria(input, "c.status = 'inactive'", { includeIndustry: true });
      return read(db, async c => {
        const global = await one(c, `SELECT COUNT(*) total,
          COUNT(CASE WHEN status='active' THEN 1 END) active,
          COUNT(CASE WHEN status='inactive' THEN 1 END) inactive,
          (SELECT COUNT(*) FROM ${jobs} JOIN inquiry i ON i.inquiry_id=q.inquiry_id
            WHERE ${eligibleInquiry} AND ${activeJob}) activeJobs
          FROM client`);
        const { total: matched } = await one(c, `SELECT COUNT(*) total FROM client c WHERE ${filter}`, parameters);
        const total = Number(matched);
        const { page, bindings } = pageFor(total, input);
        const items = await readWithCompanyAddress(structured => rows(c, `SELECT ${profile(structured)} FROM client c WHERE ${filter}
          ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...parameters, ...bindings]));
        return ok({
          items: items.map(projectClient), total, page, pageSize: input.pageSize,
          summary: { total: count(global.total), active: count(global.active),
            inactive: count(global.inactive), activeJobs: count(global.activeJobs) }
        });
      });
    },
    async detail(id) {
      const valid = validateSalesClientId(id);
      if (!valid.success) return valid;
      return read(db, async c => {
        const row = await readWithCompanyAddress(structured => one(c, `SELECT ${profile(structured)},
          (SELECT DATE_FORMAT(MAX(i.created_at), '%Y-%m-%dT%H:%i:%s.%fZ')
            FROM inquiry i WHERE i.client_id=c.client_id AND ${eligibleInquiry}) lastOrderAt
          FROM client c WHERE c.client_id=?`, [id]));
        return row ? ok({ ...projectClient(row), lastOrderAt: row.lastOrderAt }) : fail('NOT_FOUND');
      });
    },
    async history(id, query = {}) {
      const validId = validateSalesClientId(id);
      if (!validId.success) return validId;
      if (Object.keys(query).some(key => !['page', 'pageSize'].includes(key))) return fail('VALIDATION_ERROR');
      const valid = validateSalesClientListQuery(query);
      if (!valid.success) return valid;
      return read(db, async c => {
        if (!await one(c, 'SELECT 1 FROM client WHERE client_id=?', [id])) return fail('NOT_FOUND');
        const total = Number((await one(c, `${history} SELECT COUNT(*) total FROM history_rows`, [id])).total);
        const { page, bindings } = pageFor(total, valid.data);
        const records = await rows(c, `${history}
          SELECT kind, CAST(recordId AS CHAR) id, CAST(inquiry_id AS CHAR) inquiryId,
            inquiryReference, reference, DATE_FORMAT(recordedAt,'%Y-%m-%d') recordedOn, status, purchaseOrderReference
          FROM history_rows ORDER BY recordedAt DESC, kind, recordId DESC LIMIT ? OFFSET ?`, [id, ...bindings]);
        const aliases = await quotationDisplayReferences(c, {
          inquiryIds: records.filter(row => row.kind === 'quotation' && isGeneratedQuotationReference(row.reference))
            .map(row => row.inquiryId)
        });
        return ok({
          items: records.map(({ kind, id, inquiryReference, reference, recordedOn, status, purchaseOrderReference }) => ({
            kind, id, inquiryReference, recordedOn, status, purchaseOrderReference,
            reference: kind === 'quotation' ? quotationAliasFields(aliases, id, reference).revisionDisplayReference ?? reference : reference
          })),
          total, page, pageSize: valid.data.pageSize
        });
      });
    }
  };
}
