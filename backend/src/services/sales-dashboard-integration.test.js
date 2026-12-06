import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createSalesRouter } from '../routes/sales.routes.js';
import { createFinishedGoodsReadService } from './finished-goods-read.service.js';
import { createSalesTopClientsService, loadSalesTopClients } from './sales-top-clients.service.js';
import { mergeCompletedSalesGoods, includeCompletedSalesGoods } from './sales-finished-goods-activity.js';
import { assembleOrderHistory, buildFinishedGoodsResponse, validateFinishedGoodsFilters } from './finished-goods-read.service.js';

const clock=()=>new Date('2026-12-04T06:00:00Z');
const actor = { accountType: 'employee', roleCode: 'sales' };
const good = { id: '9007199254740993', itemCode: 'FG-A', enterFilPN: 'PN', itemName: 'Filter', clientId: '10', client: 'Client', filterTypeId: '2', qtyInStock: 99, bufferMin: 3, demand: 'high', quantityStatus: 'known', thresholdStatus: 'known' };
const line = { orderId: '20', orderCode: 'INQ-020', clientId: '10', status: 'ready_for_dispatch', submittedDate: '2026-12-04', lineId: '30', oem: 'PN', filterName: 'Filter', filterTypeId: '2', filterTypeLabel: 'Air', quantity: 2 };
const period = { startDate: '2025-12-05', endExclusive: '2026-12-05' };
function database({ goods = [good], lines = [line, line], clients = [] } = {}) {
  const calls = [];
  const connection = {
    async query(sql) { calls.push(sql); return [[], []]; },
    async execute(sql, params) {
      calls.push(sql);
      assert.match(sql.trim(), /^(SELECT|WITH)\b/);
      if (sql.includes('FROM finished_good')) return [goods];
      if (sql.includes('FROM inquiry i')) return [lines];
      if (sql.includes('FROM filter_type')) return [[]];
      if (sql.includes('invoice_events')) return [[
        ...clients.map((r,index)=>({kind:'invoice',payload:{id:String(index+1),poId:String(index+1),clientId:r.clientId,clientName:r.client,amount:r.revenue,status:'paid',issuedAt:'2026-01-01T00:00:00.000Z',eventCount:'1',auditAmount:r.revenue}})),
        ...clients.map((r,index)=>({kind:'payment',payload:{id:String(index+1),invoiceId:String(index+1),amount:r.revenue,status:'approved',approvedAt:'2026-12-04T00:00:00.000Z',eventCount:'1',auditAmount:r.revenue}})),
        {kind:'guard',payload:{invalidEvents:'0'}}
      ]];
      if (sql.includes('FROM purchase_order p')) return [clients.flatMap((r,index)=>Array.from({length:Number(r.totalOrders)},(_,n)=>({id:String(index*100+n+1),quotationId:'1',inquiryId:'1',clientId:r.clientId,eventQuotationId:'1',eventInquiryId:'1',eventCount:1,receivedAt:'2026-12-04T00:00:00.000Z'})))];
      if (sql.includes('FROM client')) return [clients.map(({clientId,client,status})=>({clientId,client,status}))];
      if (sql.includes('FROM job_order j')) return [[]];
      throw Error('Unexpected SQL');
    },
    async rollback() { calls.push('ROLLBACK'); },
    release() {}, destroy() {}
  };
  return { calls, async getConnection() { return connection; } };
}

test('Sales finished goods project only Sales columns and deduplicate completed-order lines', async () => {
  const db = database();
  const result = await createFinishedGoodsReadService({ db, audience: 'sales' }).listFinishedGoods(actor);
  assert.equal(result.success, true);
  assert.equal(result.data.items[0].recurringOrders, 1);
  assert.deepEqual(Object.keys(result.data.items[0].item).sort(), ['id','source','itemCode','enterFilPN','itemName','clientId','client','filterTypeId','filterTypeLabel'].sort());
  assert.ok(db.calls.includes('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY'));
  assert.equal(db.calls.at(-1), 'ROLLBACK');
});
test('Warehouse service retains stock fields and denies Sales', async () => {
  const service = createFinishedGoodsReadService({ db: database() });
  assert.equal((await service.listFinishedGoods(actor)).code, 'FORBIDDEN');
  const result = await service.listFinishedGoods({ ...actor, roleCode: 'warehouse' });
  assert.equal(result.data.items[0].item.qtyInStock, 99);
});
test('Sales service excludes other clients and wrong OEM with same name', async () => {
  for (const replacement of [{ clientId: '11' }, { oem: 'WRONG' }]) {
    const service = createFinishedGoodsReadService({ db: database({ lines: [{ ...line, ...replacement }] }), audience: 'sales' });
    assert.equal((await service.listFinishedGoods(actor)).data.items[0].recurringOrders, 0);
  }
});
test('Sales finished goods search covers all five required fields and date/type filters', async () => {
  const service = createFinishedGoodsReadService({ db: database(), audience: 'sales' });
  for (const q of ['FG-A', 'PN', 'Filter', 'Client', 'INQ-020']) {
    const result = await service.listFinishedGoods(actor, { q, month: '12', year: '2026', filterType: '2' });
    assert.equal(result.data.total, 1, q);
  }
  for (const query of [{ month: '01' }, { year: '2025' }, { filterType: '3' }, { q: 'absent' }]) {
    assert.equal((await service.listFinishedGoods(actor, query)).data.total, 0);
  }
});
test('Top clients preserve exact decimal strings, BIGINT IDs, last dates and stored statuses', async () => {
  const clients = [{ clientId: '9007199254740993', client: 'A', totalOrders: '2', revenue: '9007199254740993.11', lastOrder: '2026-12-04', status: 'inactive' }];
  const result = await createSalesTopClientsService({ clock, db: database({ clients }) }).list(actor);
  assert.equal(result.success, true);
  assert.deepEqual(result.data.items, [{ ...clients[0], totalOrders: 2, rank: 1 }]);
  assert.deepEqual(result.data.period, { ...period, timeZone: 'Asia/Manila' });
});
test('Top clients reuses verified financial and receipt source, excluding stored UTC business dates', async () => {
  const db = database(); await loadSalesTopClients(await db.getConnection(),clock());
  assert.ok(db.calls.some(sql=>sql.includes('invoice_events')));
  assert.ok(db.calls.some(sql=>sql.includes("action='purchase_order.received'")));
  assert.doesNotMatch(db.calls.join(' '),/date_paid|received_date|SUM\(DISTINCT/);
});

test('Top clients empty database stays empty', async () => {
  const result = await createSalesTopClientsService({ clock, db: database() }).list(actor);
  assert.deepEqual(result.data.items, []);
  assert.equal(result.data.total, 0);
});
test('Both services reject unauthorized actors before database checkout', async () => {
  const db = { getConnection() { throw Error('Must not access DB'); } };
  for (const roleCode of ['admin','owner','operations','accounting','production','warehouse','logistics','client']) {
    for (const service of [createSalesTopClientsService({ db, clock }), createFinishedGoodsReadService({ db, audience: 'sales' })]) {
      const result = await (service.list ?? service.listFinishedGoods)({ ...actor, roleCode });
      assert.equal(result.code, 'FORBIDDEN');
    }
  }
  assert.equal((await createSalesTopClientsService({ db, clock }).list({ ...actor, accountType: 'client' })).code, 'FORBIDDEN');
});
test('Top clients rejects unsupported filters before database checkout', async () => {
  assert.equal((await createSalesTopClientsService({ clock, db: null }).list(actor, { year: '2020' })).code, 'VALIDATION_ERROR');
});

async function harness(t, { role = 'sales', accountType = 'employee', denied = '', failure = false, throws = false } = {}) {
  const token = 'a'.repeat(64);
  const app = express();
  const db = database();
  app.use('/api/sales', createSalesRouter({
    finishedGoodsService: createFinishedGoodsReadService({ db, audience: 'sales' }),
    topClientsService: failure || throws ? { async list() { if (throws) throw Error('private details'); return { success: false, code: 'DATABASE_ERROR' }; } } : createSalesTopClientsService({ db, clock }),
    validateSessionService: async value => value === token ? { userId: '1', sessionId: '2', active: 1, roleCode: role, accountType } : null,
    updateSessionActivityService: async () => true,
    permissionChecker: (roleCode, resource) => roleCode === 'sales' && resource !== denied
  }));
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return (path, authenticated = true) => fetch(`http://127.0.0.1:${server.address().port}/api/sales${path}`, { headers: authenticated ? { Cookie: `enterflow_session=${token}` } : {} });
}
test('Both Sales endpoints require authentication', async t => {
  const request = await harness(t);
  for (const path of ['/finished-goods','/top-clients']) assert.equal((await request(path, false)).status, 401);
});
test('Both Sales endpoints reject every other role and client accounts', async t => {
  for (const role of ['admin','owner','operations','accounting','production','warehouse','logistics','client']) {
    const request = await harness(t, { role });
    for (const path of ['/finished-goods','/top-clients']) assert.equal((await request(path)).status, 403);
  }
  const request = await harness(t, { accountType: 'client' });
  for (const path of ['/finished-goods','/top-clients']) assert.equal((await request(path)).status, 403);
});
test('Sales finished goods and top clients return actual envelopes without caching', async t => {
  const request = await harness(t);
  for (const path of ['/finished-goods','/top-clients']) {
    const response = await request(path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(result.success, true);
    assert.ok(Array.isArray(result.data.items));
    assert.equal(result.data.total, result.data.items.length);
  }
});
test('Existing resource permissions remain enforced', async t => {
  for (const denied of ['orders','inventory']) {
    assert.equal((await (await harness(t, { denied }))('/finished-goods')).status, 403);
  }
  for (const denied of ['clients','orders','invoices']) {
    assert.equal((await (await harness(t, { denied }))('/top-clients')).status, 403);
  }
});
test('Invalid Sales queries return 400', async t => {
  const request = await harness(t);
  assert.equal((await request('/finished-goods?month=99')).status, 400);
  assert.equal((await request('/top-clients?year=2020')).status, 400);
});
test('Top clients database failures and exceptions return sanitized 503', async t => {
  for (const options of [{ failure: true }, { throws: true }]) {
    const response = await (await harness(t, options))('/top-clients');
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, 'SERVICE_UNAVAILABLE');
  }
});

const completed = { id: '9007199254740993', itemCode: null, enterFilPN: 'INTERNAL-PN', itemName: 'Filter', clientId: '10', client: 'Client', filterTypeId: '2', filterTypeLabel: 'Air', orderId: '20', lineId: '30', jobReference: 'JO-20', purchaseOrderReference: 'PO-20' };
test('Completed JO products appear without catalog records, while inquiries alone do not qualify', () => {
  const data = { items: [], orders: assembleOrderHistory([line]), filterTypes: [] };
  assert.equal(mergeCompletedSalesGoods(data, []).items.length, 0);
  const merged = mergeCompletedSalesGoods(data, [completed, { ...completed, id: '9007199254740994' }]);
  const response = buildFinishedGoodsResponse(merged, validateFinishedGoodsFilters());
  assert.equal(response.total, 1);
  assert.equal(response.items[0].recurringOrders, 1);
  assert.equal(response.items[0].item.originalId, completed.id);
  assert.equal(response.items[0].item.itemCode, '');
  assert.equal(response.items[0].item.source, 'completed-job');
  assert.deepEqual(data.orders[0].products[0].oem, 'PN', 'Inputs remain unchanged');
});
test('Completed products merge with matching catalog PN only for the same client', () => {
  const data = { items: [{ ...good, enterFilPN: completed.enterFilPN }], orders: assembleOrderHistory([line]), filterTypes: [] };
  const merged = mergeCompletedSalesGoods(data, [completed, { ...completed, id: '2', clientId: '11' }]);
  assert.equal(merged.items.length, 2);
  assert.equal(merged.items[0].source, 'catalog');
  const result = buildFinishedGoodsResponse(merged, validateFinishedGoodsFilters());
  assert.equal(result.items.find(row => row.item.clientId === '10').recurringOrders, 1);
  assert.equal(result.items.find(row => row.item.clientId === '11').recurringOrders, 0);
});
test('Sales reference search supports displayed inquiry and recorded JO/PO references', () => {
  const data = mergeCompletedSalesGoods({ items: [], orders: assembleOrderHistory([line]), filterTypes: [] }, [completed]);
  for (const q of ['INQ-020','JO-20','PO-20']) {
    assert.equal(buildFinishedGoodsResponse(data, validateFinishedGoodsFilters({ q })).total, 1);
  }
});
test('Catalog and JO primary key collisions cannot conflate high-demand highlighting', () => {
  const data = mergeCompletedSalesGoods({ items: [{ ...good, id: '1' }], orders: assembleOrderHistory([line]), filterTypes: [] }, [{ ...completed, id: '1', clientId: '11' }]);
  const result = buildFinishedGoodsResponse(data, validateFinishedGoodsFilters());
  assert.equal(result.items.find(row => row.item.source === 'catalog').highlighted, true);
  assert.equal(result.items.find(row => row.item.source === 'completed-job').highlighted, false);
});
test('All Sales sorts rank consecutively and missing item codes are safe', () => {
  const data = mergeCompletedSalesGoods({ items: [good], orders: assembleOrderHistory([line]), filterTypes: [] }, [completed]);
  for (const sort of ['orders-desc','orders-asc','company-asc','type-asc']) {
    const result = buildFinishedGoodsResponse(data, validateFinishedGoodsFilters({ sort }));
    assert.deepEqual(result.items.map(row => row.rank), [1,2]);
    assert.equal(result.items.filter(row => row.highlighted).length, 2);
  }
});
test('Completed Sales SELECT requires recorded completion, non-archived JO and exact line ownership', async () => {
  const c = { async execute(sql) {
    assert.match(sql.trim(), /^SELECT/);
    assert.match(sql, /j.completed_at IS NOT NULL AND j.archived_at IS NULL/);
    assert.match(sql, /j.status IN \('ready_for_dispatch','delivered'\)/);
    assert.match(sql, /ii.inquiry_id=i.inquiry_id/);
    assert.match(sql, /qi.quotation_id=q.quotation_id/);
    assert.doesNotMatch(sql, /qty_in_stock|buffer_min|UPDATE|INSERT/);
    return [[]];
  } };
  assert.deepEqual((await includeCompletedSalesGoods(c, { items: [], orders: [], filterTypes: [] })).items, []);
});
test('Legacy completed products with no internal PN use the explicit linked line without inventing a PN', () => {
  const data = mergeCompletedSalesGoods({ items: [], orders: assembleOrderHistory([line]), filterTypes: [] }, [{ ...completed, enterFilPN: null }]);
  const result = buildFinishedGoodsResponse(data, validateFinishedGoodsFilters());
  assert.equal(result.items[0].recurringOrders, 1);
  assert.equal(result.items[0].item.enterFilPN, null);
});
test('Sales inquiry dates use Manila boundaries while Warehouse query retains its established dates', async () => {
  const salesDb = database();
  await createFinishedGoodsReadService({ db: salesDb, audience: 'sales' }).listFinishedGoods(actor);
  assert.match(salesDb.calls.find(sql => sql.includes('FROM inquiry i')), /i.created_at \+ INTERVAL 8 HOUR/);
  const warehouseDb = database();
  await createFinishedGoodsReadService({ db: warehouseDb }).listFinishedGoods({ ...actor, roleCode: 'warehouse' });
  assert.doesNotMatch(warehouseDb.calls.find(sql => sql.includes('FROM inquiry i')), /INTERVAL 8 HOUR/);
});
