import test from 'node:test';
import assert from 'node:assert/strict';
import '../test/support/mock-database.js';

test('the full backend app imports and constructs with the isolated database fixture', async () => {
  const { default: app, createApp } = await import('./app.js');
  assert.equal(typeof app.handle, 'function');
  assert.equal(typeof createApp().handle, 'function');
});

test('Owner and Operations still import the shared warehouse stock classifier', async () => {
  const { createOwnerAnalyticsDepartmentsService } = await import('./phase2/owner-analytics-departments.js');
  const { createOperationsDashboardService } = await import('./services/operations-dashboard.service.js');
  const { classifyStock, summarizeWarehouseStock } = await import('./services/warehouse-dashboard-stock.js');

  assert.equal(typeof createOwnerAnalyticsDepartmentsService({ db: null }).summary, 'function');
  assert.equal(typeof createOperationsDashboardService({ db: null }).getDashboard, 'function');
  assert.equal(typeof summarizeWarehouseStock, 'function');
  assert.equal(summarizeWarehouseStock([], []).finishedGoods.totalQuantity, '0');
  assert.equal(classifyStock('2.5000', 'verified', '2.5000', 'verified'), 'low-stock');
  assert.equal(classifyStock('2.5001', 'verified', '2.5000', 'verified'), 'in-stock');
  assert.equal(classifyStock('0', 'verified', null, 'unknown'), 'out-of-stock');
  assert.equal(classifyStock(null, 'unknown', '2.5000', 'verified'), 'unverified');
});
