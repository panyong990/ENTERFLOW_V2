import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../app.js';
import { createOwnerEmployeeDirectoryRouter } from './owner-employee-directory.routes.js';
import { createOwnerClientsService } from '../services/owner-clients.service.js';
import { hasPermission } from '../config/permissions.js';

const companyId = '9007199254740993';
const ownerInquiriesPath = `/clients/${companyId}/inquiries`;
const inquiryRecordsPath = `${ownerInquiriesPath}/42/records`;
const generatedQuote = 'QT-12345678-1234-4123-8123-123456789012';
const company = {
  id: companyId, companyName: 'Owner Fixture', status: 'active', contactPerson: 'Business Contact',
  paymentTermCode: 'NET30', totalOrders: '4', activeJobs: '2', lastOrderAt: '2026-11-30T12:00:00Z',
  username: 'private', passwordHash: 'private', internalNotes: 'private'
};

async function harness(t, deniedPermission, sqlFailure = false) {
  const calls = [];
  const roles = ['owner', 'admin', 'sales', 'operations', 'accounting', 'production', 'warehouse', 'logistics', 'client', 'owner-client'];
  const tokens = new Map(roles.map((role, index) => [(index + 1).toString(16).repeat(64), role]));
  const clientsService = createOwnerClientsService({ db: {
    async getConnection() {
      return {
        async execute(sql, parameters) {
          calls.push({ sql, parameters });
          assert.match(sql, /^(SELECT|WITH)\b/);
          if (sqlFailure) throw new Error('PRIVATE_SQL');
          if (sql.startsWith('SELECT COUNT(*) total,') && sql.includes('FROM client')) {
            return [[{ total: '6', active: '4', inactive: '2', activeJobs: '9' }]];
          }
          if (sql.startsWith('SELECT COUNT(*) total FROM client c')) return [[{ total: '3' }]];
          if (sql.startsWith('SELECT 1 FROM client')) return [parameters[0] === companyId ? [{ found: 1 }] : []];
          if (sql.startsWith('SELECT 1 FROM inquiry')) return [parameters[0] === companyId && parameters[1] === '42' ? [{ found: 1 }] : []];
          if (sql.startsWith('WITH family_rows')) return [[{
            quotationId: '29', inquiryId: '42', reference: generatedQuote, status: 'sent',
            displayReference: 'QT-029', revisionDisplayReference: 'QT-029-R01'
          }]];
          if (sql.startsWith('SELECT COUNT(*) total FROM inquiry i')) return [[{ total: parameters.includes('no match') ? '0' : '4' }]];
          if (sql.startsWith('SELECT CAST(i.inquiry_id AS CHAR) id')) return [[{
            id: '42', reference: 'INQ-042', status: 'ready_for_dispatch',
            submittedAt: '2026-12-02T18:00:00Z', productCount: '2',
            purchaseOrderCount: '2', businessPurchaseOrderReference: 'PO-071'
          }]];
          if (sql.startsWith('SELECT COUNT(*) total FROM') && sql.includes('AND EXISTS')) return [[{ total: '2' }]];
          if (sql.startsWith('SELECT CAST(ii.inquiry_item_id')) return [[{ id: '1', name: 'Filter A' }, { id: '2', name: 'Filter B' }]];
          if (sql.startsWith('SELECT CAST(q.quotation_id')) return [[
            { id: '30', reference: 'QT-030-R02', revisionNumber: 2, isCurrent: 1, status: 'accepted' },
            { id: '29', reference: generatedQuote, revisionNumber: 1, isCurrent: 0, status: 'sent' }
          ]];
          if (sql.startsWith('SELECT CAST(p.po_id')) return [[
            { id: '72', reference: 'PO-072', quotationId: '30', quotationReference: 'QT-030-R02', reviewStatus: 'validated' },
            { id: '71', reference: 'PO-071', quotationId: '29', quotationReference: generatedQuote, reviewStatus: 'rejected' }
          ]];
          if (sql.startsWith('SELECT CAST(j.jo_id')) return [[
            { id: '8', reference: 'JO-2026-0008', purchaseOrderId: '72', purchaseOrderReference: 'PO-072' },
            { id: '7', reference: 'JO-2026-0007', purchaseOrderId: '71', purchaseOrderReference: 'PO-071' }
          ]];
          if (sql.includes('SELECT COUNT(*) total FROM history_rows')) return [[{ total: '2' }]];
          if (sql.includes('FROM history_rows ORDER BY')) return [[{
            kind: 'job_order', id: '5001', inquiryId: '42', inquiryReference: 'INQ-042',
            reference: 'JO-2026-5001', recordedOn: '2026-11-30', status: 'in_production',
            purchaseOrderReference: 'PO-071', privateProofFile: 'private'
          }]];
          if (sql.includes('FROM client c WHERE c.client_id=?')) return [parameters[0] === companyId ? [company] : []];
          return [[sql.includes("c.status = 'inactive'") ? { ...company, status: 'inactive' } : company]];
        },
        release() {}
      };
    }
  } });
  const router = createOwnerEmployeeDirectoryRouter({
    clientsService,
    permissionChecker: (role, resource, action) => resource !== deniedPermission && hasPermission(role, resource, action),
    validateSessionService: async token => {
      const role = tokens.get(token);
      if (!role) return null;
      return { userId: '7', sessionId: '1', active: 1, roleCode: role === 'owner-client' ? 'owner' : role,
        accountType: ['client', 'owner-client'].includes(role) ? 'client' : 'employee' };
    },
    updateSessionActivityService: async () => true
  });
  const server = await new Promise(resolve => {
    const instance = createApp({ ownerEmployeeDirectory: router }).listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return { calls, async request(path, role = 'owner', method = 'GET') {
    const token = [...tokens].find(([, name]) => name === role)?.[0];
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/owner${path}`, {
      method, headers: token ? { Cookie: `enterflow_session=${token}` } : {}
    });
    return { status: response.status, data: await response.json(), cache: response.headers.get('Cache-Control') };
  } };
}

test('Owner directory uses global company and active JO counts with parameterized filtered pagination', async t => {
  const h = await harness(t);
  const response = await h.request('/clients?q=O%27Brien&status=inactive&sort=id-desc&page=6&pageSize=2');
  assert.equal(response.status, 200);
  assert.equal(response.cache, 'no-store');
  const { items, summary, ...pagination } = response.data.data;
  assert.deepEqual(summary, { total: 6, active: 4, inactive: 2, activeJobs: 9 });
  assert.deepEqual(pagination, { total: 3, page: 2, pageSize: 2 });
  assert.equal(items[0].id, companyId);
  assert.equal(items[0].totalOrders, 4);
  assert.equal(items[0].activeJobs, 2);
  assert.equal(items[0].status, 'inactive');
  assert.doesNotMatch(JSON.stringify(items), /private|internalNotes|passwordHash|username/);
  const [global, filtered, directory] = h.calls;
  assert.deepEqual(global.parameters, []);
  assert.match(global.sql, /COUNT\(CASE WHEN status='active'/);
  assert.match(global.sql, /COUNT\(CASE WHEN status='inactive'/);
  assert.match(filtered.sql, /c.status = 'inactive'/);
  assert.match(directory.sql, /ORDER BY c.client_id DESC.*LIMIT \? OFFSET \?/);
  assert.match(filtered.sql, /c.industry/);
  assert.deepEqual(directory.parameters, [...Array(5).fill("O'Brien"), '2', '2']);
  assert.doesNotMatch(directory.sql, /O'Brien/);
  for (const query of [global.sql, directory.sql]) {
    assert.match(query, /job_order j JOIN purchase_order p ON p.po_id=j.po_id/);
    assert.match(query, /j.archived_at IS NULL AND j.status IN \('prepared','in_production'\)/);
    assert.match(query, /i.status NOT IN \('archived','cancelled','rejected'\)/);
    assert.doesNotMatch(query, /client_user|user_account|job_order_item|job_order_stage|JOIN delivery/);
  }
});

test('Owner detail and paginated history use scoped relationships and allowlisted fields', async t => {
  const h = await harness(t);
  const detail = await h.request(`/clients/${companyId}`);
  assert.equal(detail.status, 200);
  assert.equal(detail.data.data.status, 'active');
  assert.equal(detail.data.data.paymentTermLabel, '30-Day Terms');
  assert.equal(detail.data.data.lastOrderAt, company.lastOrderAt);
  assert.doesNotMatch(JSON.stringify(detail.data), /private|notes|username/i);
  const result = await h.request(`/clients/${companyId}/history?page=2&pageSize=1`);
  assert.equal(result.status, 200);
  assert.deepEqual(result.data.data, {
    items: [{ kind: 'job_order', id: '5001', reference: 'JO-2026-5001', inquiryReference: 'INQ-042',
      purchaseOrderReference: 'PO-071', recordedOn: '2026-11-30', status: 'in_production' }],
    total: 2, page: 2, pageSize: 1
  });
  const history = h.calls.at(-1);
  assert.deepEqual(history.parameters, [companyId, '1', '1']);
  assert.match(history.sql, /i.client_id=\?/);
  assert.match(history.sql, /q.status NOT IN \('draft','approved'\)/);
  assert.match(history.sql, /j.archived_at IS NULL AND j.status<>'cancelled'/);
  assert.match(history.sql, /q.inquiry_id=e.inquiry_id[\s\S]*p.quotation_id=q.quotation_id[\s\S]*j.po_id=p.po_id/);
  assert.doesNotMatch(history.sql, /sales_invoice|payment_transaction|proof_of_payment|po_document_id/);
  assert.equal((await h.request('/clients/99')).status, 404);
  assert.equal((await h.request('/clients/99/history')).status, 404);
});

test('Owner client routes reject malformed inputs, non-Owner roles and mutations before SQL', async t => {
  const h = await harness(t);
  for (const role of ['admin', 'sales', 'operations', 'accounting', 'production', 'warehouse', 'logistics', 'client', 'owner-client']) {
    for (const path of ['/clients', `/clients/${companyId}`, `/clients/${companyId}/history`, ownerInquiriesPath, `${inquiryRecordsPath}/products`]) {
      assert.equal((await h.request(path, role)).status, 403, `${role} ${path}`);
    }
  }
  assert.equal((await h.request('/clients', 'unauthenticated')).status, 401);
  for (const path of ['/clients/0', '/clients/18446744073709551616', '/clients?status=paused', '/clients?sort=unsupported',
    '/clients?pageSize=101', '/clients?q=x&q=y', `/clients/${companyId}/history?status=all`, `/clients/${companyId}/history?page=0`]) {
    assert.equal((await h.request(path)).status, 400, path);
  }
  assert.equal((await h.request(`/clients/${companyId}`, 'owner', 'PATCH')).status, 404);
  assert.deepEqual(h.calls, []);
});

test('Owner client routes enforce existing read permissions and sanitize failures', async t => {
  for (const permission of ['clients', 'orders', 'production']) {
    const h = await harness(t, permission);
    assert.equal((await h.request('/clients')).status, 403);
    assert.equal((await h.request(`/clients/${companyId}`)).status, 403);
    assert.equal((await h.request(`/clients/${companyId}/history`)).status, 403);
    assert.deepEqual(h.calls, []);
  }
  const history = await harness(t, 'quotations');
  assert.equal((await history.request(`/clients/${companyId}/history`)).status, 403);
  assert.equal((await history.request(ownerInquiriesPath)).status, 403);
  assert.equal((await history.request(`${inquiryRecordsPath}/products`)).status, 403);
  assert.deepEqual(history.calls, []);
  const failure = await harness(t, undefined, true);
  const unavailable = await failure.request('/clients');
  assert.equal(unavailable.status, 503);
  assert.doesNotMatch(JSON.stringify(unavailable), /PRIVATE_SQL/);
});

test('Owner history searches eligible inquiry headers before paging, including canonical quotation aliases', async t => {
  const h = await harness(t);
  const { status, data } = await h.request(`${ownerInquiriesPath}?q=QT-029-R01&page=2&pageSize=2`);
  assert.equal(status, 200);
  assert.equal(data.data.total, 4);
  assert.equal(data.data.page, 2);
  assert.equal(data.data.items[0].productCount, '2');
  assert.equal(data.data.items[0].businessPurchaseOrderReference, 'PO-071');
  const page = h.calls.at(-1);
  assert.deepEqual(page.parameters, [companyId, ...Array(10).fill('QT-029-R01'), '42', '2', '2']);
  assert.match(page.sql, /SELECT COUNT\(\*\) FROM inquiry_item ii WHERE ii.inquiry_id=i.inquiry_id/);
  assert.match(page.sql, /FROM inquiry i WHERE i.client_id=\? AND i.status NOT IN/);
  assert.match(page.sql, /LOCATE\(\?, CONCAT\('INQ-'/);
  assert.match(page.sql, /LOCATE\(\?,CONCAT\('PO-'/);
  assert.match(page.sql, /LOCATE\(\?,CONCAT\('JO-'/);
  assert.match(page.sql, /LOCATE\(\?,ii.filter_name\).*LOCATE\(\?,ft.filter_type_name\)/);
  assert.match(page.sql, /LOCATE\(\?,ji.item_name\)/);
  assert.match(page.sql, /ORDER BY i.created_at DESC, i.inquiry_id DESC LIMIT \? OFFSET \?/);
  assert.deepEqual((await h.request(`${ownerInquiriesPath}?q=no%20match`)).data.data.items, []);
});

test('Owner inquiry sections preserve exact PO relationships and independent quotation currentness', async t => {
  const h = await harness(t);
  const get = async kind => (await h.request(`${inquiryRecordsPath}/${kind}?pageSize=2`)).data.data.items;
  assert.equal((await get('products')).length, 2);
  const quotes = await get('quotations');
  assert.deepEqual(quotes.map(q => [q.reference, q.isCurrent, q.status]), [
    ['QT-030-R02', true, 'accepted'], ['QT-029-R01', false, 'sent']
  ]);
  const pos = await get('purchase-orders');
  assert.deepEqual(pos.map(p => [p.reference, p.quotationReference, p.reviewStatus]), [
    ['PO-072', 'QT-030-R02', 'validated'], ['PO-071', 'QT-029-R01', 'rejected']
  ]);
  const jobs = await get('job-orders');
  assert.deepEqual(jobs.map(j => [j.reference, j.purchaseOrderId, j.purchaseOrderReference]), [
    ['JO-2026-0008', '72', 'PO-072'], ['JO-2026-0007', '71', 'PO-071']
  ]);
  const sql = h.calls.at(-1);
  assert.match(sql.sql, /JOIN purchase_order p ON p.po_id=j.po_id/);
  assert.match(sql.sql, /j.archived_at IS NULL AND j.status<>'cancelled'/);
  assert.deepEqual(sql.parameters, ['42', companyId, '42', '2', '0']);
  assert.equal((await h.request(`${ownerInquiriesPath}/43/records/products`)).status, 404);
  assert.equal((await h.request(`${inquiryRecordsPath}/payments`)).status, 400);
});
