
import {
  validateSalesClientId,
  validateSalesClientListQuery
} from '../validation/sales.validation.js';
import {paymentTermLabel} from '../phase2/core.js';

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

const clientColumns = `${clientProfileColumns},
  c.default_payment_terms paymentTermLabel,
  CASE WHEN c.status = 'active' THEN 1 ELSE 0 END active,
  NULL updatedAt
`;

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

      const [[count]] = await connection.execute(
        `SELECT COUNT(*) total FROM ${from}
         WHERE ${filter}`,
        parameters
      );

      const total = Number(count.total);
      const page = Math.min(
        input.page,
        Math.max(1, Math.ceil(total / input.pageSize))
      );

      const [rows] = await connection.execute(
        `SELECT ${clientColumns}
         FROM ${from}
         WHERE ${filter}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
        [
          ...parameters,
          String(input.pageSize),
          String((page - 1) * input.pageSize)
        ]
      );

      return {
        success: true,
        data: {
          items: rows.map(project),
          total,
          page,
          pageSize: input.pageSize
        }
      };
    });
  }

  async function detail(id) {
    const validation = validateSalesClientId(id);
    if (!validation.success) return validation;

    return withConnection(db, async connection => {
      const [rows] = await connection.execute(
        `SELECT ${clientColumns}
         FROM client c
         WHERE c.client_id = ?`,
        [id]
      );

      return rows.length
        ? { success: true, data: project(rows[0]) }
        : { success: false, code: 'NOT_FOUND' };
    });
  }

  return { list, detail };
}
