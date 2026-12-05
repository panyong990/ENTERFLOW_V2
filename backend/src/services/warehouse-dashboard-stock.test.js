import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  loadOutstandingFinishedGoods, loadTopClientsByOrders, loadWarehouseStock
} from './warehouse-dashboard-stock.js';
import { loadReadyForDispatch } from './warehouse-dashboard-dispatch.js';
import { includeCompletedSalesGoods } from './sales-finished-goods-activity.js';

// Run the query logic on read-only CTE fixtures. This adapter covers dialect
// differences only. MySQL collation and its DECIMAL arithmetic need MySQL.
function fixture(t, tables) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.function('GREATEST', (a, b) => Math.max(a, b));
  db.function('YEAR', date => Number(date.slice(0, 4)));
  db.function('LPAD', (value, length, pad) => value.padStart(length, pad));
  db.function('CHAR_LENGTH', value => value.length);
  db.function('REGEXP_REPLACE', { varargs: true }, value => value?.trim() ?? null);
  const queryRows = async (_connection, sql, params = []) => {
    const translated = sql.trim()
      .replace(/CONVERT\((ji\.\w+) USING utf8mb4\)/g, '$1')
      .replace('CONVERT(CASE', 'CASE')
      .replace('END USING utf8mb4) COLLATE utf8mb4_0900_bin', 'END COLLATE BINARY')
      .replace("DATE_FORMAT(j.completed_at + INTERVAL 8 HOUR, '%Y-%m-%d')", 'SUBSTR(j.completed_at,1,10)')
      .replaceAll('<=>', 'IS')
      .replace('CAST(qty_in_stock AS DECIMAL(40,16))', '(1.0 * qty_in_stock)');
    return db.prepare(`WITH ${tables}${translated.startsWith('WITH ') ? ',' : ' '}
      ${translated.replace(/^WITH /, '')}`).all(...params).map(row => ({ ...row }));
  };
  return {
    queryRows,
    connection: { execute: async (sql, params) => [await queryRows(null, sql, params)] }
  };
}

test('Stock totals count active Inventory records and apply the same verified threshold rule to the preview', async t => {
  const { queryRows } = fixture(t, `
    unit_of_measure(uom_id, abbreviation) AS (VALUES (1,'kg')),
    raw_material(material_id,material_name,qty_in_stock,quantity_status,reorder_threshold,threshold_status,uom_id,is_active) AS (
      VALUES (1,'Empty',0,'verified',NULL,'unknown',1,1),
        (2,'Small balance',1,'verified',10,'verified',1,1),
        (3,'High threshold',20,'verified',100,'verified',1,1),
        (4,'Half threshold',5,'verified',10,'verified',1,1),
        (5,'Exact threshold',5.25,'verified',5.25,'verified',1,1),
        (6,'Equal but lower priority',5,'verified',5,'verified',1,1),
        (7,'Above threshold',5.0001,'verified',5,'verified',1,1),
        (8,'Unknown minimum',1,'verified',NULL,'unknown',1,1),
        (9,'Provisional zero',0,'provisional_sample',4,'verified',1,1),
        (10,'Archived',0,'verified',1,'verified',1,0),
        (11,'Unrecorded',NULL,'unknown',0,'verified',1,1)
    )`);
  const result = await loadWarehouseStock(null, queryRows);
  assert.equal(result.trackedRawMaterialItems, 10);
  assert.deepEqual(result.lowStock, { confirmedItems: 6, unverifiedItems: 3, complete: false });
  assert.deepEqual(result.lowStockAlerts.map(item => item.id), ['1', '2', '3', '4', '6']);
  assert.equal(result.lowStockAlerts[0].minimum, null);
  assert.equal(result.lowStockAlerts[0].status, 'out-of-stock');
  assert.equal(result.lowStockAlerts.at(-1).status, 'low-stock');
});

test('Stock with no eligible materials returns genuine zero totals', async t => {
  const { queryRows } = fixture(t, `
    unit_of_measure(uom_id, abbreviation) AS (VALUES (1,'kg')),
    raw_material(material_id,material_name,qty_in_stock,quantity_status,reorder_threshold,threshold_status,uom_id,is_active)
      AS (VALUES (1,'Archived',0,'verified',0,'verified',1,0))`);
  assert.deepEqual(await loadWarehouseStock(null, queryRows), {
    trackedRawMaterialItems: 0, lowStock: { confirmedItems: 0, unverifiedItems: 0, complete: true }, lowStockAlerts: []
  });
});

const production = `
  client(client_id,company_name) AS (VALUES (1,'Client A'),(2,'Client B')),
  filter_type(filter_type_id,filter_type_name) AS (VALUES (1,'Panel')),
  inquiry(inquiry_id,client_id,status) AS (VALUES
    (1,1,'completed'),(2,1,'completed'),(3,2,'completed'),(4,1,'cancelled'),(5,2,'completed'),(6,2,'archived')),
  inquiry_item(inquiry_item_id,inquiry_id,filter_type_id) AS (VALUES
    (1,1,1),(2,2,1),(3,3,1),(4,4,1),(5,5,1),(6,6,1)),
  quotation(quotation_id,inquiry_id) AS (VALUES (1,1),(2,2),(3,3),(4,4),(5,5),(6,6)),
  quotation_item(quotation_item_id,quotation_id,inquiry_item_id) AS (VALUES
    (1,1,1),(2,2,2),(3,3,3),(4,4,4),(5,5,5),(6,6,6)),
  purchase_order(po_id,quotation_id,po_no) AS (VALUES
    (1,1,'PO1'),(2,2,'PO2'),(3,3,'PO3'),(4,4,'PO4'),(5,5,'PO5'),(6,6,'PO6')),
  job_order(jo_id,po_id,status,completed_at,archived_at,jo_no,jo_date) AS (VALUES
    (1,1,'ready_for_dispatch','2026-01-01',NULL,'JO1','2026-01-01'),
    (2,2,'delivered','2026-01-02',NULL,'JO2','2026-01-02'),
    (3,3,'ready_for_dispatch','2026-01-03',NULL,'JO3','2026-01-03'),
    (4,4,'cancelled','2026-01-04',NULL,'JO4','2026-01-04'),
    (5,5,'ready_for_dispatch','2026-01-05','2026-02-01','JO5','2026-01-05'),
    (6,6,'delivered','2026-01-06',NULL,'JO6','2026-01-06'),
    (7,1,'delivered','2026-01-02',NULL,'JO7','2026-01-02')),
  job_order_item(jo_item_id,jo_id,quotation_item_id,item_code,enterfil_pn,item_name,quantity,line_no) AS (VALUES
    (1,1,1,NULL,' AIR ','Air',10,1),(2,1,1,NULL,'air','Air',5,2),
    (3,2,2,NULL,'OTHER','Other',9,1),(4,3,3,NULL,'air','Air',2,1),
    (5,4,4,NULL,'air','Air',100,1),(6,5,5,NULL,'air','Air',100,1),
    (7,6,6,NULL,'air','Air',100,1),(8,7,1,NULL,'air','Air',2,1)),
  delivery(delivery_id,jo_id,status) AS (VALUES
    (1,1,'delivered'),(2,1,'pending'),(3,2,'picked_up'),(4,1,'cancelled'),(5,7,'delivered'),
    (6,3,'in_transit'),(7,1,'delivered')),
  delivery_item(delivery_id,jo_item_id,quantity) AS (VALUES
    (1,1,3),(2,1,2),(2,2,5),(3,3,9),(4,1,100),(5,8,2),(6,4,2),(7,1,7)),
  audit_event(subject_type,subject_id,action) AS (SELECT 'delivery',delivery_id,'delivery.handed_off' FROM delivery WHERE delivery_id <> 7),
  waybill(delivery_id,printed_at) AS (SELECT delivery_id,'2026-02-02' FROM delivery WHERE delivery_id NOT IN (2,7)),
  delivery_receipt(delivery_id,document_id) AS (SELECT delivery_id,delivery_id FROM delivery),
  document(document_id,storage_status) AS (SELECT delivery_id,'available' FROM delivery)
`;

test('Dashboard matches Warehouse Finished Goods Inventory through partial and confirmed deliveries', async t => {
  const { queryRows, connection } = fixture(t, production);
  const orders = [1, 2, 3, 5].map(id => ({
    id: String(id), clientId: [3, 5].includes(id) ? '2' : '1', products: []
  }));
  const inventory = await includeCompletedSalesGoods(connection, { orders, items: [] },
    { operationsScope: true, activeInventory: true });
  const result = await loadOutstandingFinishedGoods(null, queryRows);
  assert.deepEqual(inventory.items.map(item => [item.clientId, item.outstandingQuantity]), [['1', 12], ['2', 2]]);
  assert.equal(result.recordedItems, inventory.items.length);
  assert.equal(Number(result.totalQuantity), inventory.items.reduce((sum, item) => sum + item.outstandingQuantity, 0));
});

test('Ranking uses completed production, deduplicating several jobs and product lines for one inquiry', async t => {
  const { queryRows } = fixture(t, production);
  assert.deepEqual(await loadTopClientsByOrders(null, queryRows), {
    total: 2,
    items: [
      { clientId: '1', client: 'Client A', totalOrders: 2 },
      { clientId: '2', client: 'Client B', totalOrders: 1 }
    ]
  });
});

test('Dispatch keeps a partial job eligible when it has another unprinted pending shipment', async t => {
  const { queryRows } = fixture(t, production);
  const { items, total } = await loadReadyForDispatch(null, queryRows);
  assert.equal(total, '1');
  assert.deepEqual(items.map(item => [item.id, Number(item.totalQuantity)]), [['1', 12]]);
});
