import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSalesRouter } from './sales.routes.js';

const token = 'a'.repeat(64);

async function harness(t, { role = 'sales', accountType = 'employee', allowed = true, quotationAllowed = true, quotationCreateAllowed = true, ordersUpdateAllowed = true, inquiriesUpdateAllowed = true, dashboardAllowed = true, notificationsAllowed = true, inventoryAllowed = true, service, ordersService, dashboardService, notificationsService, productionCalendarService } = {}) {
  const calls = [];
  const router = createSalesRouter({
    service: service ?? {
      async list(query) { calls.push(['list', query]); return { success: true, data: { items: [], total: 0, page: 1, pageSize: 25 } }; },
      async detail(id) { calls.push(['detail', id]); return { success: true, data: { id, companyName: 'Example', active: false, status: 'inactive' } }; }
    },
    ordersService: ordersService ?? {
      async list(query) { calls.push(['orders-list', query]); return { success: true, data: { items: [], total: 0, page: 1, pageSize: 25 } }; },
      async detail(id) { calls.push(['orders-detail', id]); return { success: true, data: { id, reference: 'ORD-1', stageCode: 'inquiry', items: [] } }; },
      async quotations(id) { calls.push(['quotations', id]); return { success: true, data: [] }; },
      async purchaseOrder(id) { calls.push(['purchase-order', id]); return { success: true, data: null }; },
      async jobOrders(id) { calls.push(['job-orders', id]); return { success: true, data: { orderId: id, jobOrders: [] } }; },
      async delivery(id) { calls.push(['delivery', id]); return { success: true, data: { orderId: id, shipments: [], waybills: [], deliveryReceipts: [] } }; },
      async stockAvailability(id) { calls.push(['stock-availability', id]); return { success: true, data: { orderId: id, overallStatus: 'available', assessments: [], unmappedItems: [], stockChanged: false } }; }
      , async createQuotation(id, body, actor) { calls.push(['create-quotation', id, body, actor]); return { success: true, data: { id: '101', orderId: id, status: body.status, totalAmount: '1.00' } }; }
      , async processPurchaseOrder(id, actor, body) { calls.push(['process-po', id, actor, body]); return { success: true, data: { id: '77', orderId: id, status: body.decision } }; }
      , async createJobOrders(id, actor, body) { calls.push(['create-job-orders', id, actor, body]); return { success: true, data: { orderId: id, jobOrders: [{ id: '88', reference: 'JO-2026-0001', status: 'jo' }] } }; }
      , async reviewCancellation(id, requestId, decision, actor, context) { calls.push(['review-cancellation', id, requestId, decision, actor, context]); return { success: true, data: { id, archiveReason: decision === 'approved' ? 'cancelled' : null, cancellationRequest: { id: requestId, status: decision } } }; }
    },
    dashboardService: dashboardService ?? {
      async dashboard() { calls.push(['dashboard']); return { success: true, data: { pendingInquiries: 0, quotationsSent: 0, purchaseOrdersReceived: 0, verifiedRevenue: '0', monthlyVerifiedRevenue: [] } }; }
    },
    notificationsService: notificationsService ?? {
      async list(userId, query) { calls.push(['notifications', userId, query]); return { success: true, data: { items: [], total: 0, page: 1, pageSize: 25 } }; }
    },
    productionCalendarService: productionCalendarService ?? {
      async list(query) { calls.push(['production-calendar', query]); return { success: true, data: {
        items: [{ id: '90071992547409931', reference: 'JO-31', clientName: 'Example Co', firstItemName: 'Panel filter', itemCount: 1, productSummary: 'Panel filter', status: 'in_production', productionDueDate: '2026-12-12', completedAt: null, paused: false, currentStageLabel: 'Assembling', pauseReason: 'private', stages: [{ label: 'private' }] }], total: 1, page: Number(query.page), pageSize: Number(query.pageSize)
      } }; }
    },
    validateSessionService: async value => value === token ? {
      userId: '71', sessionId: 'session-internal', active: 1,
      roleCode: role, accountType, displayName: 'Test Employee'
    } : null,
    updateSessionActivityService: async value => value === token,
    permissionChecker: (roleCode, resource, action) => allowed && roleCode === 'sales' &&
      ((resource === 'clients' && action === 'read') || (resource === 'orders' && (action === 'read' || (action === 'update' && ordersUpdateAllowed))) || (resource === 'inventory' && action === 'read' && inventoryAllowed) || (resource === 'quotations' && ((action === 'read' && quotationAllowed) || (action === 'create' && quotationCreateAllowed))) || (resource === 'inquiries' && ((action === 'read' && dashboardAllowed) || (action === 'update' && inquiriesUpdateAllowed))) || (resource === 'notifications' && action === 'read' && notificationsAllowed))
  });
  const app = express();
  app.use('/api/sales', router);
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}/api/sales`;
  return { calls, request: (path, authenticated = true, options = {}) => fetch(`${base}${path}`, {
    ...options,
    headers: { ...(options.headers ?? {}), ...(authenticated ? { Cookie: `enterflow_session=${token}` } : {}) }
  }) };
}

test('Sales client routes require authentication, employee account, Sales role, and clients:read', async t => {
  const unauthenticated = await harness(t);
  assert.equal((await unauthenticated.request('/clients', false)).status, 401);
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/clients')).status, 403);
  assert.equal(denied.calls.length, 0);
  const wrongRole = await harness(t, { role: 'operations' });
  assert.equal((await wrongRole.request('/clients')).status, 403);
  const clientAccount = await harness(t, { accountType: 'client' });
  assert.equal((await clientAccount.request('/clients')).status, 403);
});

test('cancellation history filters and pagination reach the existing permissioned order list', async t => {
  const h = await harness(t);
  const response = await h.request('/orders?status=all&cancellationStatus=approved&page=2&pageSize=10');
  assert.equal(response.status, 200);
  assert.deepEqual({ ...h.calls[0][1] }, { status: 'all', cancellationStatus: 'approved', page: '2', pageSize: '10' });
  const denied = await harness(t, { role: 'warehouse' });
  assert.equal((await denied.request('/orders?status=all&cancellationStatus=approved')).status, 403);
  assert.equal(denied.calls.length, 0);
});

test('Sales order list accepts a validated client filter for Client Info Management history', async t => {
  const h = await harness(t);
  assert.equal((await h.request('/orders?clientId=21&page=1&pageSize=100&status=all&stage=all')).status, 200);
  assert.equal(h.calls[0][0], 'orders-list');
  assert.deepEqual({ ...h.calls[0][1] }, { clientId: '21', page: '1', pageSize: '100', status: 'all', stage: 'all' });
});

test('Sales client list accepts pagination and detail route retrieves one client', async t => {
  const h = await harness(t);
  const list = await h.request('/clients?page=2&pageSize=10&sort=id-desc');
  assert.equal(list.status, 200);
  assert.equal((await list.json()).success, true);
  assert.deepEqual(h.calls[0][0], 'list');
  assert.deepEqual({ ...h.calls[0][1] }, { page: '2', pageSize: '10', sort: 'id-desc' });
  const detail = await h.request('/clients/42');
  assert.equal(detail.status, 200);
  assert.equal((await detail.json()).data.id, '42');
  assert.deepEqual(h.calls[1], ['detail', '42']);
});

test('Sales client routes preserve not-found and validation responses', async t => {
  const h = await harness(t, { service: {
    async list() { return { success: false, code: 'VALIDATION_ERROR', errors: { query: 'Invalid' } }; },
    async detail() { return { success: false, code: 'NOT_FOUND' }; }
  } });
  assert.equal((await h.request('/clients?bad=1')).status, 400);
  assert.equal((await h.request('/clients/999')).status, 404);
});

test('Sales order routes require orders:read and preserve company-wide read access', async t => {
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/orders')).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  assert.equal((await h.request('/orders')).status, 200);
  assert.equal((await h.request('/orders/9007199254740993')).status, 200);
  assert.equal(h.calls[0][0], 'orders-list');
  assert.equal(h.calls[1][0], 'orders-detail');
  assert.equal(h.calls[1][1], '9007199254740993');
});

test('Sales quotation and purchase-order routes enforce their existing permissions and preserve BIGINT order IDs', async t => {
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/orders/1/quotations')).status, 403);
  assert.equal((await denied.request('/orders/1/purchase-order')).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  assert.equal((await h.request('/orders/9007199254740993/quotations')).status, 200);
  assert.equal((await h.request('/orders/9007199254740993/purchase-order')).status, 200);
  assert.deepEqual(h.calls.slice(0, 2), [['quotations', '9007199254740993'], ['purchase-order', '9007199254740993']]);
  const quotationDenied = await harness(t, { quotationAllowed: false });
  assert.equal((await quotationDenied.request('/orders/1/quotations')).status, 403);
  assert.equal((await quotationDenied.request('/orders/1/purchase-order')).status, 200);
});

test('Sales purchase-order processing is authenticated and permissioned', async t => {
  const unauthenticated = await harness(t);
  assert.equal((await unauthenticated.request('/orders/91/purchase-order/process', false, { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'validated' }) })).status, 401);
  const denied = await harness(t, { ordersUpdateAllowed: false });
  assert.equal((await denied.request('/orders/91/purchase-order/process', true, { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ decision: 'validated' }) })).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  const response = await h.request('/orders/9007199254740993/purchase-order/process', true, { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ purchaseOrderId: '9007199254740994', decision: 'rejected', reason: 'Reference does not match the accepted quotation.' }) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.status, 'rejected');
  assert.equal(h.calls[0][0], 'process-po');
  assert.equal(h.calls[0][1], '9007199254740993');
  assert.equal(h.calls[0][3].decision, 'rejected');
  assert.equal(h.calls[0][3].purchaseOrderId, '9007199254740994');
});

test('Sales cancellation decisions require the authenticated Sales role and both update permissions', async t => {
  const unauthenticated = await harness(t);
  const options = { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: '{}' };
  assert.equal((await unauthenticated.request('/orders/91/cancellation/802/accept', false, options)).status, 401);
  const wrongRole = await harness(t, { role: 'owner' });
  assert.equal((await wrongRole.request('/orders/91/cancellation/802/accept', true, options)).status, 403);
  const deniedInquiry = await harness(t, { inquiriesUpdateAllowed: false });
  assert.equal((await deniedInquiry.request('/orders/91/cancellation/802/decline', true, options)).status, 403);
  assert.equal(deniedInquiry.calls.length, 0);
  const deniedOrder = await harness(t, { ordersUpdateAllowed: false });
  assert.equal((await deniedOrder.request('/orders/91/cancellation/802/decline', true, options)).status, 403);
  assert.equal(deniedOrder.calls.length, 0);
  const h = await harness(t);
  const accepted = await h.request('/orders/91/cancellation/802/accept', true, options);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).data.archiveReason, 'cancelled');
  const declined = await h.request('/orders/91/cancellation/803/decline', true, options);
  assert.equal(declined.status, 200);
  assert.deepEqual(h.calls.slice(-2).map(call => call.slice(0, 4)), [
    ['review-cancellation', '91', '802', 'approved'],
    ['review-cancellation', '91', '803', 'declined']
  ]);
});

test('Sales Job Order creation is authenticated and permissioned', async t => {
  const unauthenticated = await harness(t);
  const options = { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ productionDueDate: '2026-12-31' }) };
  assert.equal((await unauthenticated.request('/orders/91/job-orders', false, options)).status, 401);
  const denied = await harness(t, { ordersUpdateAllowed: false });
  assert.equal((await denied.request('/orders/91/job-orders', true, options)).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  const response = await h.request('/orders/9007199254740993/job-orders', true, options);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.jobOrders[0].status, 'jo');
  assert.equal(h.calls[0][0], 'create-job-orders');
});

test('Sales dashboard requires all existing read permissions and uses the authenticated Sales employee scope', async t => {
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/dashboard')).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  const response = await h.request('/dashboard');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.verifiedRevenue, '0');
  assert.deepEqual(h.calls, [['dashboard']]);
  const inquiryDenied = await harness(t, { dashboardAllowed: false });
  assert.equal((await inquiryDenied.request('/dashboard')).status, 403);
  assert.equal(inquiryDenied.calls.length, 0);
});

test('Sales job-order and delivery routes require orders:read and preserve company-wide BIGINT order IDs', async t => {
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/orders/1/job-orders')).status, 403);
  assert.equal((await denied.request('/orders/1/delivery')).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  assert.equal((await h.request('/orders/9007199254740993/job-orders')).status, 200);
  assert.equal((await h.request('/orders/9007199254740993/delivery')).status, 200);
  assert.deepEqual(h.calls.slice(0, 2), [['job-orders', '9007199254740993'], ['delivery', '9007199254740993']]);
});

test('Sales calendar is an authenticated bounded read with a narrow Job Order projection', async t => {
  const unauthenticated = await harness(t);
  assert.equal((await unauthenticated.request('/production-calendar?dueFrom=2026-12-01&dueTo=2026-12-31', false)).status, 401);
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/production-calendar?dueFrom=2026-12-01&dueTo=2026-12-31')).status, 403);
  assert.equal(denied.calls.length, 0);
  const wrongRole = await harness(t, { role: 'operations' });
  assert.equal((await wrongRole.request('/production-calendar?dueFrom=2026-12-01&dueTo=2026-12-31')).status, 403);
  const h = await harness(t);
  const response = await h.request('/production-calendar?dueFrom=2026-12-01&dueTo=2026-12-31');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.items[0].id, '90071992547409931');
  assert.equal(body.data.items[0].productionDueDate, '2026-12-12');
  assert.equal(body.data.items[0].currentStageLabel, 'Assembling');
  assert.equal('pauseReason' in body.data.items[0], false);
  assert.equal('stages' in body.data.items[0], false);
  assert.deepEqual({ ...h.calls[0][1] }, { status: 'all', dueFrom: '2026-12-01', dueTo: '2026-12-31', page: '1', pageSize: '100' });
  assert.equal((await h.request('/production-calendar?dueFrom=2026-02-30&dueTo=2026-12-31')).status, 400);
  assert.equal((await h.request('/production-calendar?dueFrom=2026-01-01&dueTo=2026-03-31')).status, 400);
});

test('Sales stock availability is authenticated, read-only, and inventory-permissioned', async t => {
  assert.equal((await (await harness(t)).request('/orders/9007199254740993/stock-availability', false)).status, 401);
  const wrongRole = await harness(t, { role: 'operations' });
  assert.equal((await wrongRole.request('/orders/1/stock-availability')).status, 403);
  const denied = await harness(t, { inventoryAllowed: false });
  assert.equal((await denied.request('/orders/1/stock-availability')).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t);
  const response = await h.request('/orders/9007199254740993/stock-availability');
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.stockChanged, false);
  assert.deepEqual(h.calls, [['stock-availability', '9007199254740993']]);
});

test('Sales quotation preparation enforces authentication, create/update permissions, and trusted order ownership', async t => {
  const unauthenticated = await harness(t);
  assert.equal((await unauthenticated.request('/orders/91/quotations', false, { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: '{}' })).status, 401);
  const deniedCreate = await harness(t, { quotationCreateAllowed: false });
  assert.equal((await deniedCreate.request('/orders/91/quotations', true, { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal(deniedCreate.calls.length, 0);
  const h = await harness(t);
  const response = await h.request('/orders/9007199254740993/quotations', true, { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'draft', clientId: '999', totalAmount: '999999' }) });
  assert.equal(response.status, 200);
  assert.equal(h.calls[0][0], 'create-quotation');
  assert.equal(h.calls[0][1], '9007199254740993');
  assert.equal(h.calls[0][2].clientId, '999');
});

test('quotation stale response is a safe conflict and write permissions and origin remain required', async t => {
  const denied = await harness(t, { ordersUpdateAllowed: false });
  const options = { method: 'POST', headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' }, body: '{}' };
  assert.equal((await denied.request('/orders/91/quotations', true, options)).status, 403);
  assert.equal(denied.calls.length, 0);
  const h = await harness(t, { ordersService: { async createQuotation() { return { success: false, code: 'QUOTATION_STALE' }; } } });
  const response = await h.request('/orders/91/quotations', true, options);
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, 'QUOTATION_STALE');
  assert.match(body.message, /newer quotation revision/);
  const badOrigin = await harness(t);
  assert.equal((await badOrigin.request('/orders/91/quotations', true, { ...options, headers: { ...options.headers, Origin: 'https://untrusted.invalid' } })).status, 403);
  assert.equal(badOrigin.calls.length, 0);
});

test('quotation costing returns the approved BOM/material errors needed for correction', async t => {
  const errors = { '11': 'An approved BOM mapping and material price are required.' };
  const h = await harness(t, {
    ordersService: {
      async createQuotation() { return { success: false, code: 'MATERIAL_COSTING_INCOMPLETE', errors }; }
    }
  });
  const response = await h.request('/orders/91/quotations', true, {
    method: 'POST',
    headers: { Origin: 'http://localhost:5173', 'Content-Type': 'application/json' },
    body: '{}'
  });
  assert.equal(response.status, 422);
  assert.deepEqual(await response.json(), {
    success: false,
    code: 'MATERIAL_COSTING_INCOMPLETE',
    message: 'Quotation costing is incomplete.',
    errors
  });
});

test('Sales notifications require authentication, employee Sales role, and notifications:read without mutation', async t => {
  const unauthenticated = await harness(t);
  assert.equal((await unauthenticated.request('/notifications', false)).status, 401);
  const denied = await harness(t, { allowed: false });
  assert.equal((await denied.request('/notifications')).status, 403);
  assert.equal(denied.calls.length, 0);
  const wrongRole = await harness(t, { role: 'operations' });
  assert.equal((await wrongRole.request('/notifications')).status, 403);
  const clientAccount = await harness(t, { accountType: 'client' });
  assert.equal((await clientAccount.request('/notifications')).status, 403);
  const permissionDenied = await harness(t, { notificationsAllowed: false });
  assert.equal((await permissionDenied.request('/notifications')).status, 403);
  assert.equal(permissionDenied.calls.length, 0);
  const h = await harness(t);
  assert.equal((await h.request('/notifications?page=2&pageSize=10&status=unread&sort=created-asc')).status, 200);
  assert.equal(h.calls[0][0], 'notifications');
  assert.equal(h.calls[0][1], '71');
  assert.deepEqual({ ...h.calls[0][2] }, { page: '2', pageSize: '10', status: 'unread', sort: 'created-asc' });
});
