import { createSalesClientNotesService } from './sales-client-notes.service.js';

import {
  validateSalesClientId,
  validateSalesClientListQuery
} from '../validation/sales.validation.js';
import {
  paymentTermLabel, transaction, one,
  requireThat, changed, audit, ok
} from '../phase2/core.js';

import {
  validateSalesClientProfileUpdate
} from '../validation/sales-client-profile.validation.js';
import { validateCurrentAddressUpdate } from '../validation/company-address.validation.js';
import { currentCompanyAddressSql, readWithCompanyAddress, structuredAddressProjection } from './company-address-projection.js';

import {
  salesProfileRevision,
  planSalesProfileChanges,
  profileColumns
} from './sales-client-profile-revision.js';

export const clientProfileColumns = `
  CAST(c.client_id AS CHAR) id,
  c.company_name companyName,
  c.industry,
  c.contact_person contactPerson,
  c.email,
  c.phone,
  c.address_line1 addressLine1,
  c.address_line2 addressLine2,
  c.city_province cityProvince,
  c.zip_code postalCode,
  c.default_payment_terms paymentTermCode,
  DATE_FORMAT(c.client_since, '%Y-%m-%d') joinedOn,
  DATE_FORMAT(c.created_at, '%Y-%m-%dT%H:%i:%s.%fZ') createdAt
`;

export const clientProfileAddressColumns = structured => `${clientProfileColumns}${structured ? structuredAddressProjection('c.') : ''},
  ${currentCompanyAddressSql('c.', structured)} companyAddress`;

const clientColumns = structured => `${clientProfileAddressColumns(structured)},
  c.default_payment_terms paymentTermLabel,
  CASE WHEN c.status = 'active' THEN 1 ELSE 0 END active,
  (SELECT COUNT(*) FROM inquiry i WHERE i.client_id=c.client_id AND i.status NOT IN ('archived','cancelled','rejected')) totalOrders,
  (SELECT COUNT(*) FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id
    JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id
    WHERE i.client_id=c.client_id AND i.status NOT IN ('archived','cancelled','rejected')
      AND j.archived_at IS NULL AND j.status IN ('prepared','in_production')) activeJobs,
  (SELECT DATE_FORMAT(MAX(i.created_at), '%Y-%m-%dT%H:%i:%s.%fZ') FROM inquiry i
    WHERE i.client_id=c.client_id AND i.status NOT IN ('archived','cancelled','rejected')) lastOrderAt,
  NULL updatedAt
`;

const count = value => {
  const number = Number(value);
  return value != null && Number.isSafeInteger(number) && number >= 0 ? number : null;
};

export function clientDirectoryCriteria(input, inactive = "c.status <> 'active'", { includeIndustry = false } = {}) {
  const where = ['1=1'];
  const parameters = [];
  if (input.status === 'active') where.push("c.status = 'active'");
  if (input.status === 'inactive') where.push(inactive);
  if (input.q) {
    where.push(`(
      LOCATE(?, c.company_name) > 0
      OR LOCATE(?, CAST(c.client_id AS CHAR)) > 0
      OR LOCATE(?, COALESCE(c.contact_person, '')) > 0
      OR LOCATE(?, COALESCE(c.email, '')) > 0
      ${includeIndustry ? "OR LOCATE(?, COALESCE(c.industry, '')) > 0" : ''}
    )`);
    parameters.push(input.q, input.q, input.q, input.q);
    if (includeIndustry) parameters.push(input.q);
  }
  const column = input.sort.startsWith('id') ? 'c.client_id' : 'c.company_name';
  const direction = input.sort.endsWith('desc') ? 'DESC' : 'ASC';
  return { filter: where.join(' AND '), parameters, orderBy: `${column} ${direction}, c.client_id ${direction}` };
}

function project(row) {
  if (!row) return null;

  return {
    ...row,
    paymentTermLabel:paymentTermLabel(row.paymentTermCode),
    totalOrders: count(row.totalOrders),
    activeJobs: count(row.activeJobs),
    lastOrderAt: row.lastOrderAt ?? null,
    active: Boolean(Number(row.active)),
    status: Number(row.active) === 1 ? 'active' : 'inactive'
  };
}

async function withConnection(db, work) {
  const connection = await db.getConnection();

  try {
    return await work(connection);
  } finally {
    connection.release();
  }
}

export function createSalesClientsService({ db }) {
  if (!db || typeof db.getConnection !== 'function') {
    throw new TypeError('A database pool is required.');
  }

  async function list(query) {
    const validation = validateSalesClientListQuery(query);
    if (!validation.success) return validation;

    const input = validation.data;

    return withConnection(db, async connection => {
      const { filter, parameters, orderBy } = clientDirectoryCriteria(input);

      const from = 'client c';

      const [[matchedCount]] = await connection.execute(
        `SELECT COUNT(*) total FROM ${from}
         WHERE ${filter}`,
        parameters
      );

      const [[summary]] = await connection.execute(
        `SELECT COUNT(*) total,
          COUNT(CASE WHEN c.status='active' THEN 1 END) active,
          COUNT(CASE WHEN c.status<>'active' THEN 1 END) inactive,
          (SELECT COUNT(*) FROM job_order j JOIN purchase_order p ON p.po_id=j.po_id
            JOIN quotation q ON q.quotation_id=p.quotation_id JOIN inquiry i ON i.inquiry_id=q.inquiry_id
            WHERE i.status NOT IN ('archived','cancelled','rejected')
              AND j.archived_at IS NULL AND j.status IN ('prepared','in_production')) activeJobs
         FROM client c`
      );

      const total = Number(matchedCount.total);
      const page = Math.min(
        input.page,
        Math.max(1, Math.ceil(total / input.pageSize))
      );

      const [rows] = await readWithCompanyAddress(structured => connection.execute(
        `SELECT ${clientColumns(structured)}
         FROM ${from}
         WHERE ${filter}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
        [
          ...parameters,
          String(input.pageSize),
          String((page - 1) * input.pageSize)
        ]
      ));

      return {
        success: true,
        data: {
          items: rows.map(project),
          total,
          page,
          pageSize: input.pageSize,
          summary: {
            total: count(summary.total), active: count(summary.active),
            inactive: count(summary.inactive), activeJobs: count(summary.activeJobs)
          }
        }
      };
    });
  }

  async function detail(id) {
    const validation = validateSalesClientId(id);
    if (!validation.success) return validation;

    return withConnection(db, async connection => {
      const [rows] = await readWithCompanyAddress(structured => connection.execute(
        `SELECT ${clientColumns(structured)}
         FROM client c
         WHERE c.client_id = ?`,
        [id]
      ));

      return rows.length
        ? { success: true, data: { ...project(rows[0]), profileRevision: salesProfileRevision(rows[0]) } }
        : { success: false, code: 'NOT_FOUND' };
    });
  }

  async function updateProfile(actor, id, input) {
    const idValidation = validateSalesClientId(id);
    if (!idValidation.success) return idValidation;

    const validation = validateSalesClientProfileUpdate(input);
    if (!validation.success) return validation;

    return transaction(db, actor, ['sales'], async (c, identity) => {
      const current = await readWithCompanyAddress(structured => one(c,
        `SELECT ${clientProfileAddressColumns(structured)}
         FROM client c
         WHERE c.client_id=?
         FOR UPDATE`,
        [id]
      ));

      requireThat(current, 'NOT_FOUND');

      const plan = planSalesProfileChanges(
        current, validation.data
      );

      requireThat(plan !== null, 'CONFLICT');
      const address = validateCurrentAddressUpdate(current, validation.data.changes);
      if (address) return address;

      if (plan.fields.length) {
        const assignments = plan.fields
          .map(field => `${profileColumns[field]}=?`)
          .join(',');

        await changed(
          c,
          `UPDATE client SET ${assignments} WHERE client_id=?`,
          [...plan.fields.map(field => plan.changes[field]), id]
        );

        await audit(
          c, identity,
          'client.profile.updated',
          'client', id,
          { fields: plan.fields },
          { fields: plan.fields }
        );
      }

      const updated = await readWithCompanyAddress(structured => one(c,
        `SELECT ${clientColumns(structured)}
         FROM client c
         WHERE c.client_id=?`,
        [id]
      ));

      requireThat(updated, 'SERVICE_UNAVAILABLE');

      return ok({
        ...project(updated),
        profileRevision: salesProfileRevision(updated)
      });
    });
  }

  return { list, detail, updateProfile, ...createSalesClientNotesService({ db }) };
}
