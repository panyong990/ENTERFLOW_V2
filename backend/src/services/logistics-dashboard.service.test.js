import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createLogisticsDashboardService, assembleShipmentCounts, attachShipmentItems, presentLogisticsJobs } from './logistics-dashboard.service.js';
import { canReadLogisticsSummary } from './logistics-summary-policy.js';
import { hasPermission } from '../config/permissions.js';
import { createLogisticsRouter } from '../routes/logistics.routes.js';
import { logisticsHandoffPredicate } from '../phase2/logistics.js';
import { isActiveLogisticsShipment, isCompletedLogisticsShipment } from '../../../src/app/components/logistics/shipmentClassification.mjs';

const actor = { accountType: 'employee', roleCode: 'logistics', userId: '9' };
const stageNames = ['Molding','Cutting of Steel Plate','Spotting of Filter Core','Assembling','Inserting of Filter Media','Trimming','Top/Bottom Cap Sealing (Heating)','Gasket / O-Ring Fitting','Quality / Product Inspection'];
const stagesFor = (id, current = 0) => stageNames.map((label, position) => ({ jobOrderId: id, label, position, status: position < current ? 'completed' : position === current ? 'in_progress' : 'pending' }));
const shipment = { id: '1', jobId: '77', jobReference: 'JO-077', client: 'Customer', methodId: '3', method: 'Historical method', status: 'pending', handed: true, printed: true, availableDR: true };
const job = { id: '9007199254740993', reference: 'JO-9007199254740993', client: 'Customer', firstItemName: 'Actual item', itemCount: '1', dueOn: '2026-12-20', status: 'prepared', archived: false, financialSecret: 'must not escape' };
const line = { id: '1', deliveryId: '1', ownedItemId: '88', itemName: 'Filter', quantity: '3' };

function database({ deliveries = [shipment], jobs = [job], lines = [line], stages = stagesFor(job.id), fail = false } = {}) {
  const calls = [];
  const visible = deliveries.filter(d => d.handed && d.printed && d.availableDR);
  function filteredJobs(sql, params) {
    assert.match(sql, /pending_item\.quantity > COALESCE/);
    assert.ok(sql.includes(logisticsHandoffPredicate));
    let result = jobs.filter(j => !j.archived && (
      ['prepared','in_production'].includes(j.status) ||
      (j.status === 'ready_for_dispatch' && j.outstanding !== false)
    ));
    if (sql.includes('search_item')) {
      const q = params[0].slice(1, -1).toLowerCase();
      result = result.filter(j => [j.reference, j.client, j.firstItemName].some(t => t.toLowerCase().includes(q)));
    }
    return result;
  }
  const c = {
    async query(sql) { calls.push({ sql }); return [[]]; },
    async execute(sql, params = []) {
      calls.push({ sql, params }); assert.match(sql.trim(), /^SELECT/);
      if (fail) throw Error('Private connection details');
      if (sql.includes('GROUP BY d.delivery_method_id')) {
        assert.ok(sql.includes(logisticsHandoffPredicate));
        const groups = new Map();
        for (const d of visible.filter(d => d.status !== 'cancelled')) {
          const key = `${d.methodId}:${d.status}`;
          const group = groups.get(key) ?? { methodId: d.methodId, methodLabel: d.method, status: d.status, total: 0 };
          group.total++; groups.set(key, group);
        }
        return [[...groups.values()]];
      }
      if (sql.includes('SELECT CAST(d.delivery_id AS CHAR) id')) {
        assert.ok(sql.includes(logisticsHandoffPredicate));
        return [visible.filter(d => ['pending','in_transit'].includes(d.status)).slice(0, Number(params[0]))
          .map(d => ({ id: d.id, jobReference: d.jobReference, client: d.client, method: d.method, status: d.status }))];
      }
      if (sql.includes('FROM delivery_item di')) return [lines.filter(l => params.includes(l.deliveryId))];
      if (sql.includes('COUNT(DISTINCT j.jo_id) total')) return [[{ total: filteredJobs(sql, params).length }]];
      if (sql.includes('firstItemName')) {
        const selected = filteredJobs(sql, params);
        const size = Number(params.at(-2)), offset = Number(params.at(-1));
        return [selected.slice(offset, offset + size).map(j => ({ ...j, jobStatus: j.status }))];
      }
      if (sql.includes('FROM job_order_stage js')) return [stages.filter(s => params.includes(s.jobOrderId))];
      throw Error('Unexpected SELECT');
    },
    async rollback() { calls.push({ sql: 'ROLLBACK' }); }, release() {}, destroy() {}
  };
  return { calls, async getConnection() { return c; } };
}
const service = db => createLogisticsDashboardService({ db, now: () => new Date('2026-12-04T00:00:00Z') });

test('Multiple deliveries per JO count separately and use partial shipment quantities', async () => {
  const db = database({ deliveries: [shipment, { ...shipment, id: '2', status: 'in_transit' }], lines: [line, { ...line, id: '2', deliveryId: '2', quantity: '2' }] });
  const result = await service(db).dashboard(actor);
  assert.equal(result.success, true);
  assert.equal(result.data.metrics.activeDeliveries, '2');
  assert.equal(result.data.metrics.inTransit, '1');
  assert.deepEqual(result.data.activeDeliveries.map(d => d.quantity), ['3','2']);
});
test('All five shipment statuses have consistent active and completed classification', () => {
  const states = ['pending','in_transit','delivered','picked_up','cancelled'];
  assert.deepEqual(states.map(status => isActiveLogisticsShipment({ status })), [true,true,false,false,false]);
  assert.deepEqual(states.map(status => isCompletedLogisticsShipment({ status })), [false,false,true,true,false]);
  const data = assembleShipmentCounts(states.map(status => ({ status, total: '1', methodId: '1', methodLabel: 'Vehicle' })));
  assert.deepEqual(data.metrics, { activeDeliveries: '2', inTransit: '1', delivered: '2' });
  assert.equal(data.deliveryMethods[0].count, '4');
});
test('All handoff requirements are required independently and cancelled is excluded', async () => {
  const deliveries = [shipment, ...['handed','printed','availableDR'].map((field, i) => ({ ...shipment, id: String(i+2), [field]: false })), { ...shipment, id: '5', status: 'cancelled' }];
  const result = await service(database({ deliveries })).dashboard(actor);
  assert.equal(result.data.metrics.activeDeliveries, '1');
  assert.equal(result.data.deliveryMethods[0].count, '1');
  assert.equal(result.data.activeDeliveries.length, 1);
});
test('Counts use full history and remain independent of the 20-row preview and old 100-row cap', async () => {
  const deliveries = Array.from({ length: 125 }, (_, i) => ({ ...shipment, id: String(i+1) }));
  const jobs = Array.from({ length: 125 }, (_, i) => ({ ...job, id: String(i+1) }));
  const result = await service(database({ deliveries, jobs })).dashboard(actor);
  assert.equal(result.data.metrics.activeDeliveries, '125');
  assert.equal(result.data.metrics.activeJobs, '125');
  assert.equal(result.data.deliveryMethods[0].count, '125');
  assert.equal(result.data.activeDeliveries.length, 20);
  assert.equal(result.data.activeJobs.length, 20);
});
test('Historical method groups preserve IDs and labels without filtering inactive lookup rows', async () => {
  const result = await service(database({ deliveries: [shipment, { ...shipment, id: '2', methodId: '4', status: 'picked_up' }] })).dashboard(actor);
  assert.equal(result.data.deliveryMethods.length, 2);
  assert.deepEqual(result.data.deliveryMethods.map(m => m.id), ['3','4']);
  assert.equal(result.data.metrics.delivered, '1');
});
test('Shipment item assembly deduplicates lines and preserves exact decimal quantities', () => {
  const result = attachShipmentItems([shipment], [line, line, { ...line, id: '2', itemName: 'Second', quantity: '0.125' }]);
  assert.equal(result[0].quantity, '3.125');
  assert.equal(result[0].itemSummary, 'Filter +1 more');
  assert.equal(attachShipmentItems([shipment], [{ ...line, quantity: '10' }])[0].quantity, '10');
});
test('Missing lines or invalid JO ownership stay unavailable, with no leaked item name', () => {
  for (const lines of [[], [{ ...line, ownedItemId: null, itemName: 'Other client private item' }]]) {
    const row = attachShipmentItems([shipment], lines)[0];
    assert.equal(row.quantity, null);
    assert.equal(row.itemSummary, null);
  }
});
test('Production and outstanding Warehouse JOs qualify', async () => {
  const jobs = ['prepared','in_production','ready_for_dispatch','delivered','cancelled'].map((status, i) => ({ ...job, id: String(i+1), status }));
  jobs.push({ ...job, id: '6', archived: true });
  const result = await service(database({ deliveries: [], jobs })).dashboard(actor);
  assert.equal(result.data.metrics.activeJobs, '3');
  assert.deepEqual(result.data.activeJobs.map(j => j.id), ['1','2','3']);
});
test('Job summary has only the approved fields, stored due date, and validated inspection stage', () => {
  const row = presentLogisticsJobs([{ ...job, jobStatus: 'in_production' }], stagesFor(job.id, 8))[0];
  assert.deepEqual(Object.keys(row).sort(), ['id','reference','client','itemSummary','currentStage','dueOn'].sort());
  assert.equal(row.currentStage, 'Quality Inspection');
  assert.equal(row.dueOn, '2026-12-20');
  assert.equal(row.id, job.id);
  assert.equal(JSON.stringify(row).includes('financialSecret'), false);
});
test('Incomplete/invalid stage coverage and missing due dates remain unavailable', () => {
  for (const stages of [[], stagesFor(job.id).slice(0, 8), stagesFor(job.id).map((s, i) => i === 8 ? { ...s, status: 'nonsense' } : s)]) {
    const row = presentLogisticsJobs([{ ...job, dueOn: null }], stages)[0];
    assert.equal(row.currentStage, null); assert.equal(row.dueOn, null);
  }
});
test('Job summaries support server-side search and pagination without changing dashboard totals', async () => {
  const jobs = Array.from({ length: 25 }, (_, i) => ({ ...job, id: String(i+1), reference: `JO-${i+1}` }));
  const svc = service(database({ jobs }));
  const page = await svc.activeJobs(actor, { page: '2', pageSize: '20' });
  assert.equal(page.data.items.length, 5); assert.equal(page.data.total, '25');
  assert.equal((await svc.activeJobs(actor, { q: 'JO-25' })).data.total, '1');
  assert.equal((await svc.dashboard(actor)).data.metrics.activeJobs, '25');
});
test('The resource policy is narrow and grants neither general Production nor Orders reads', async () => {
  assert.equal(hasPermission('logistics', 'production', 'read'), false);
  assert.equal(hasPermission('logistics', 'orders', 'read'), false);
  assert.equal(canReadLogisticsSummary(actor, 'logistics-active-job-summaries'), true);
  assert.equal(canReadLogisticsSummary(actor, 'production'), false);
  for (const roleCode of ['owner','admin','operations','production','warehouse','accounting','sales','client']) {
    assert.equal((await service(null).dashboard({ ...actor, roleCode })).code, 'FORBIDDEN');
    assert.equal((await service(null).activeJobs({ ...actor, roleCode })).code, 'FORBIDDEN');
  }
  assert.equal(canReadLogisticsSummary({ ...actor, accountType: 'client' }, 'logistics-dashboard'), false);
});
test('Invalid dashboard or job queries fail validation before acquiring a connection', async () => {
  const svc = service(null);
  assert.equal((await svc.dashboard(actor, { q: 'x' })).code, 'VALIDATION_ERROR');
  for (const query of [{ page: '0' }, { pageSize: '101' }, { q: ['bad'] }, { status: 'all' }]) assert.equal((await svc.activeJobs(actor, query)).code, 'VALIDATION_ERROR');
});
test('Dashboard uses at most six read-only bulk SELECTs, exact handoff EXISTS and validated item ownership', async () => {
  const db = database(); await service(db).dashboard(actor);
  const selects = db.calls.filter(c => c.sql.trim().startsWith('SELECT'));
  assert.equal(selects.length, 6);
  assert.ok(db.calls.some(c => c.sql === 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));
  assert.equal(db.calls.at(-1).sql, 'ROLLBACK');
  assert.match(selects[0].sql, /COUNT\(DISTINCT d.delivery_id\)/);
  assert.doesNotMatch(selects[0].sql, /is_active|JOIN waybill|JOIN audit_event|JOIN delivery_item/);
  assert.match(selects[2].sql, /ji.jo_item_id=di.jo_item_id AND ji.jo_id=d.jo_id/);
  for (const { sql } of selects) assert.doesNotMatch(sql, /sales_invoice|payment_transaction|signed_delivery_receipt|invoiceAmount/);
});
test('Empty records produce real zero counts and empty arrays; failures produce no fake metrics', async () => {
  const result = await service(database({ deliveries: [], jobs: [] })).dashboard(actor);
  assert.deepEqual(result.data.metrics, { activeDeliveries: '0', inTransit: '0', delivered: '0', activeJobs: '0' });
  assert.deepEqual(result.data.activeDeliveries, []);
  assert.deepEqual(result.data.activeJobs, []);
  assert.deepEqual(result.data.deliveryMethods, []);
  const failure = await service(database({ fail: true })).dashboard(actor);
  assert.equal(failure.code, 'SERVICE_UNAVAILABLE'); assert.equal(failure.data, undefined);
});

async function http(t, { role = 'logistics', accountType = 'employee', denied = '', fail = false } = {}) {
  const token = 'f'.repeat(64), app = express();
  const permissionChecker = (r, resource, action) => resource !== denied && hasPermission(r, resource, action);
  app.use('/api/logistics', createLogisticsRouter({ dashboardService: createLogisticsDashboardService({ db: database({ fail }), permissionChecker }), permissionChecker,
    validateSessionService: async t => t === token ? { userId: '9', sessionId: '1', active: 1, roleCode: role, accountType } : null,
    updateSessionActivityService: async () => true }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path, auth = true) => fetch(`http://127.0.0.1:${server.address().port}/api/logistics${path}`, { headers: auth ? { Cookie: `enterflow_session=${token}` } : {} });
}
test('Both endpoints require authentication and reject all other roles/accounts', async t => {
  const request = await http(t);
  for (const path of ['/dashboard','/active-jobs']) assert.equal((await request(path, false)).status, 401);
  for (const role of ['owner','admin','operations','production','warehouse','accounting','sales','client']) {
    const req = await http(t, { role });
    for (const path of ['/dashboard','/active-jobs']) assert.equal((await req(path)).status, 403);
  }
  const client = await http(t, { accountType: 'client' });
  assert.equal((await client('/active-jobs')).status, 403);
});
test('Both endpoints enforce existing delivery/waybill permissions and return no-store data', async t => {
  for (const denied of ['deliveries','waybills']) {
    const request = await http(t, { denied });
    for (const path of ['/dashboard','/active-jobs']) assert.equal((await request(path)).status, 403);
  }
  const request = await http(t);
  for (const path of ['/dashboard','/active-jobs']) {
    const response = await request(path); assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const json = await response.json(); assert.equal(json.success, true);
    assert.doesNotMatch(JSON.stringify(json), /financialSecret|productionStages|invoiceAmount/);
  }
});
test('Endpoint errors preserve validation codes and sanitize database failures', async t => {
  const request = await http(t);
  assert.equal((await request('/dashboard?limit=1')).status, 400);
  assert.equal((await request('/active-jobs?page=0')).status, 400);
  const response = await (await http(t, { fail: true }))('/dashboard');
  assert.equal(response.status, 503); assert.doesNotMatch(await response.text(), /Private/);
});


test('Fulfillment labels reflect Production and Warehouse workflow', () => {
  const statuses = ['prepared','in_production','ready_for_dispatch'];
  const jobs = statuses.map((jobStatus, i) => ({
    ...job, id: String(i+1), jobStatus
  }));
  assert.deepEqual(
    presentLogisticsJobs(jobs, []).map(j => j.currentStage),
    ['Prepared','In Production','In Warehouse']
  );
});

test('Outstanding Warehouse fulfillment remains visible until fully handed off', async () => {
  const jobs = [
    { ...job, id: '1', status: 'ready_for_dispatch', outstanding: true },
    { ...job, id: '2', status: 'ready_for_dispatch', outstanding: false },
    { ...job, id: '3', status: 'ready_for_dispatch', outstanding: true },
    { ...job, id: '4', status: 'ready_for_dispatch', outstanding: true, archived: true }
  ];
  const svc = service(database({ jobs, deliveries: [] }));
  const dashboard = await svc.dashboard(actor);
  const page = await svc.activeJobs(actor);
  assert.equal(dashboard.data.metrics.activeJobs, '2');
  assert.equal(page.data.total, '2');
  assert.deepEqual(page.data.items.map(j => j.id), ['1','3']);
  assert.ok(page.data.items.every(j => j.currentStage === 'In Warehouse'));
});
