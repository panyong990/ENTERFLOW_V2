import test from 'node:test';
import assert from 'node:assert/strict';
import { createSalesClientsService } from './sales-clients.service.js';
import { createClientPortalService } from '../phase2/workflows.js';
import { validateSalesOrderListQuery } from '../validation/sales.validation.js';

function database(rows = []) {
  const calls = [];
  const connection = {
    async execute(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT COUNT(*) total,')) return [[{ total: rows.length, active: rows.filter(row => Number(row.active) === 1).length, inactive: rows.filter(row => Number(row.active) !== 1).length, activeJobs: 4 }]];
      if (sql.startsWith('SELECT COUNT(*)')) return [[{ total: rows.length }]];
      return [rows];
    },
    release() {}
  };
  return { db: { async getConnection() { return connection; } }, calls };
}

const active = {
  id: '1', companyName: 'Alpha Company', industry: 'Manufacturing',
  contactPerson: 'A Contact', email: 'contact@example.test', phone: '123',
  paymentTermCode: 'NET15', paymentTermLabel: '15-Day Terms', active: 1,
  totalOrders: 3, activeJobs: 2, lastOrderAt: '2026-12-04T10:00:00.000000Z',
  joinedOn: '2026-01-01', createdAt: '2026-01-01T00:00:00.000000Z', updatedAt: '2026-01-01T00:00:00.000000Z'
};
const inactive = { ...active, id: '2', companyName: 'Beta Company', active: 0 };

test('Sales client list includes inactive companies and uses pagination parameters', async () => {
  const h = database([active, inactive]);
  const service = createSalesClientsService(h);
  const result = await service.list({ page: '1', pageSize: '2', sort: 'name-asc' });
  assert.equal(result.success, true);
  assert.equal(result.data.total, 2);
  assert.equal(result.data.items.length, 2);
  assert.equal(result.data.items[1].active, false);
  assert.equal(result.data.items[1].status, 'inactive');
  assert.equal(result.data.items[0].totalOrders, 3);
  assert.equal(result.data.items[0].activeJobs, 2);
  assert.equal(result.data.items[0].lastOrderAt, active.lastOrderAt);
  assert.deepEqual(result.data.summary, { total: 2, active: 1, inactive: 1, activeJobs: 4 });
  assert.match(h.calls.at(-1).sql, /LIMIT \? OFFSET \?/);
  assert.deepEqual(h.calls.at(-1).params.slice(-2), ['2', '0']);
});

test('Sales client detail returns a client without internal or credential fields', async () => {
  const h = database([active]);
  const result = await createSalesClientsService(h).detail('1');
  assert.equal(result.success, true);
  assert.equal(result.data.id, '1');
  assert.equal('internalNotes' in result.data, false);
  assert.equal('passwordHash' in result.data, false);
  assert.equal('username' in result.data, false);
});

test('Sales client detail returns not found for a valid missing ID', async () => {
  const h = database([]);
  const result = await createSalesClientsService(h).detail('999');
  assert.deepEqual(result, { success: false, code: 'NOT_FOUND' });
});

test('Client profile updates are visible through the existing Sales client directory projection', async () => {
  const company = { id: '21', companyName: 'Alpha Company', industry: 'Old industry', contactPerson: 'Registered Representative', email: 'contact@example.test', phone: '555-0100', addressLine1: 'Old address', addressLine2: null, cityProvince: 'Laguna', postalCode: '4000', paymentTermCode: 'NET30', paymentTermLabel: '30-Day Terms', active: 1, status: 'active' };
  Object.assign(company, { representativeFirstName: 'Registered', representativeMiddleName: null, representativeLastName: 'Representative' });
  const calls = [];
  const connection = {
    async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('FROM user_account u JOIN role r') && sql.includes('FOR SHARE')) return [[{ userId: '9', roleCode: 'client', status: 'active', clientId: '21', clientStatus: 'active', mustChangePassword: 0 }]];
      if (sql.includes('FROM client WHERE client_id=?')) return [[company]];
      if (sql.startsWith('UPDATE client SET')) {
        const fields = [...sql.matchAll(/\b(industry|address_line1|address_line2|city_province|zip_code|phone)=\?/g)].map(match => match[1]);
        const keys = { industry: 'industry', address_line1: 'addressLine1', address_line2: 'addressLine2', city_province: 'cityProvince', zip_code: 'postalCode', phone: 'phone' };
        fields.forEach((field, index) => { company[keys[field]] = params[index]; });
        return [{ affectedRows: 1 }];
      }
      if (sql.startsWith('INSERT INTO audit_event')) return [{ affectedRows: 1, insertId: '991' }];
      if (sql.startsWith('SELECT COUNT(*)')) return [[{ total: 1 }]];
      if (sql.includes('FROM client c')) return [[{ id: company.id, companyName: company.companyName, industry: company.industry, contactPerson: company.contactPerson, email: company.email, phone: company.phone, addressLine1: company.addressLine1, addressLine2: company.addressLine2, cityProvince: company.cityProvince, postalCode: company.postalCode, paymentTermCode: company.paymentTermCode, paymentTermLabel: company.paymentTermLabel, active: company.active, updatedAt: null }]];
      throw new Error(`Unexpected SQL: ${sql}`);
    }
  };
  const db = { async getConnection() { return connection; } };
  const portal = createClientPortalService({ db });
  const updated = await portal.updateProfile('21', '9', { industry: 'Food processing', addressLine1: 'New address', phone: '(02) 8323-4567' });
  assert.equal(updated.success, true);
  const reloaded = await portal.profile('21');
  assert.equal(reloaded.data.addressLine1, 'New address');
  assert.equal(reloaded.data.representativeFirstName, 'Registered');
  assert.equal(reloaded.data.representativeMiddleName, null);
  assert.equal(reloaded.data.representativeLastName, 'Representative');
  assert.equal((await portal.updateProfile('22', '9', { addressLine1: 'Different Client' })).code, 'FORBIDDEN');
  assert.equal((await portal.updateProfile('21', '9', { representativeFirstName: 'Unauthorized' })).code, 'VALIDATION_ERROR');
  const sales = await createSalesClientsService({ db }).list({ page: '1', pageSize: '10', sort: 'name-asc' });
  const row = sales.data.items[0];
  assert.equal(row.industry, 'Food processing');
  assert.equal(row.addressLine1, 'New address');
  assert.equal(row.phone, '+63283234567');
  assert.equal(row.contactPerson, 'Registered Representative');
  assert.ok(calls.some(call => call.sql.includes('c.address_line1 addressLine1')));
  assert.ok(calls.some(call => call.sql.includes('c.industry')));
});

test('Sales client validation rejects invalid IDs and unsupported query fields', async () => {
  const h = database([]);
  const service = createSalesClientsService(h);
  assert.equal((await service.detail('0')).code, 'VALIDATION_ERROR');
  assert.equal((await service.list({ password: 'unexpected' })).code, 'VALIDATION_ERROR');
  assert.equal(h.calls.length, 0);
});

test('Sales order list validates the optional client scope identifier', () => {
  assert.equal(validateSalesOrderListQuery({ clientId: '21' }, { allowClientId: true }).success, true);
  assert.equal(validateSalesOrderListQuery({ clientId: 'invalid' }, { allowClientId: true }).success, false);
  assert.equal(validateSalesOrderListQuery({ clientId: '21' }).success, false);
});
