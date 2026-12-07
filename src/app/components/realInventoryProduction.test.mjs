import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const inventory = await readFile(new URL('./Inventory.tsx', import.meta.url), 'utf8');
const materials = await readFile(new URL('../store/materials.tsx', import.meta.url), 'utf8');
const production = await readFile(new URL('./ProductionFloor.tsx', import.meta.url), 'utf8');
const operationsProduction = await readFile(new URL('./OperationsProductionFloor.tsx', import.meta.url), 'utf8');
const workspace = await readFile(new URL('./RealRoleWorkspace.tsx', import.meta.url), 'utf8');

test('Real Inventory keeps the existing interface and routes maintenance through authenticated APIs', async () => {
  assert.match(inventory, /const realMode = mode === "real"/);
  assert.match(inventory, /onContextMenu=\{\(event\) =>/);
  assert.match(inventory, /Pencil size=\{13\} \/> Update/);
  assert.match(inventory, /quantityOnHand/);
  assert.match(inventory, /Number\.isFinite\(m\.qtyInStock\)/);
  assert.match(inventory, /const canMaintainRealMaterials = realMode && \(role === "warehouse" \|\| role === "admin"\)/);
  assert.match(inventory, /createInventoryMaterialRequest/);
  assert.match(inventory, /updateInventoryMaterialRequest/);
  assert.match(inventory, /INCOMING STOCK REQUESTS/);
  assert.match(await readFile(new URL('./RealWarehouseStockRequests.tsx', import.meta.url), 'utf8'), /<StockRequestsModal/);
  assert.match(await readFile(new URL('../api/stockRequests.js', import.meta.url), 'utf8'), /normalizeStockRequests/);
  const workspaceSource = await readFile(new URL('./RealRoleWorkspace.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(workspaceSource, /LiveDataNotice/);
  assert.doesNotMatch(workspaceSource, /inventoryHasItsOwnDataState/);
});

test('Real MaterialsProvider preserves catalog references and uses an explicit database identity map', () => {
  const catalogEntries = (materials.match(/MAT\(/g) ?? []).length - 1;
  assert.ok(catalogEntries >= 1);
  assert.match(materials, /export const materialCatalog/);
  assert.match(materials, /mergeInventoryCatalog/);
  assert.match(materials, /inventoryError/);
  assert.match(inventory, /Not recorded/);
});

test('Sales quotation preview preserves authenticated reference pricing and explicit per-product BOM inputs', async () => {
  const costing = await readFile(new URL('./CostEstimationPanel.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(costing, /Authenticated material lookup/);
  assert.match(costing, /serverCosting/);
  // The current committed editor replaced the old read-only placeholder copy.
  // Guard the actual draft contract, rather than requiring that obsolete copy.
  assert.match(costing, /material\.source === "database"/);
  assert.match(costing, /material\.referenceUnitPrice/);
  assert.match(costing, /if \(serverCosting\) return materialDrafts\.current\[activeProductIndex\] \?\? initialBoms\?\.\[activeProductIndex\] \?\? \[\]/);
  const preparation = await readFile(new URL('./sales/RealQuotationPreparation.tsx', import.meta.url), 'utf8');
  assert.match(preparation, /qtyPerFilter: qty/);
  assert.match(preparation, /materials: costingMaterials\[index\]/);
  assert.doesNotMatch(preparation, /approvedCostingPrice\s*[:=]/);
  assert.match(materials, /getInventory\(signal\)/);
});

test('Real Inventory exposes unknown stock separately and shows Finished Goods quantities and status', async () => {
  assert.match(inventory, /<option value="unavailable">Not recorded<\/option>/);
  assert.match(materials, /available: Number\.NaN/);
  const finishedGoods = await readFile(new URL('./FinishedGoodsOrderActivity.tsx', import.meta.url), 'utf8');
  assert.match(finishedGoods, /getFinishedGoodStockStatus/);
  assert.match(finishedGoods, /warehouseFinishedGoodStatus\(row\.item\)/);
  assert.match(finishedGoods, /row\.item\.qtyInStock === null/);
  assert.match(finishedGoods, /row\.item\.quantityStatus === "provisional_sample"/);
  assert.match(finishedGoods, /\{quantityLabel\}/);
  assert.match(finishedGoods, /stockStatus\.label/);
});

test('Real Stock Request views retain order, quotation, original stock snapshots, and quantity limits', async () => {
  const warehouseRequests = await readFile(new URL('./RealWarehouseStockRequests.tsx', import.meta.url), 'utf8');
  const salesRequests = await readFile(new URL('./sales/RealSalesStockRequests.tsx', import.meta.url), 'utf8');
  assert.match(warehouseRequests, /<StockRequestsModal/);
  assert.match(warehouseRequests, /createStockReplenishmentSubmission/);
  assert.match(warehouseRequests, /verifyStockReplenishment/);
  assert.match(warehouseRequests, /synchronizeInventory/);
  assert.doesNotMatch(warehouseRequests, /inventoryUpdates/);
  assert.match(salesRequests, /<StockRequestsModal/);
  assert.match(salesRequests, /createStockRequest/);
  // Readiness now comes from persisted BOM assessments, not the former manual
  // material/quantity selector. These gates are also exercised in the browser.
  assert.match(salesRequests, /report\.requirementsAvailable !== true/);
  assert.match(salesRequests, /report\.unmappedItems\.length/);
  assert.match(salesRequests, /item\.quantityStatus !== "verified"/);
  const submit = salesRequests.slice(salesRequests.indexOf('const submit = async'), salesRequests.indexOf('lock.current = true',salesRequests.indexOf('const submit = async')));
  for (const gate of ['!orderId','!assessmentReady','checking','availabilityError','shortages.length === 0','existingRequest','uncertain','lock.current']) assert.ok(submit.includes(gate),gate);
});

test('Real Production uses authenticated Job Order retrieval while keeping the existing screen read-only', async () => {
  assert.match(production, /const realMode = mode === "real"/);
  assert.match(production, /const readOnly = requestedReadOnly \|\| realMode/);
  assert.match(production, /useProductionJobOrders/);
  assert.doesNotMatch(production, /if \(realMode\) return <ProductionRealJobOrders/);
  assert.match(await readFile(new URL('./ProductionRealJobOrders.tsx', import.meta.url), 'utf8'), /export \{ ProductionFloor as ProductionRealJobOrders \} from "\.\/ProductionFloor"/);
  const productionReal = await readFile(new URL('./productionJobOrderPresentation.tsx', import.meta.url), 'utf8');
  assert.match(productionReal, /Outer diameter 1/);
  assert.doesNotMatch(productionReal, /label=\{key\} value=\{detail\[key\]\}/);
  assert.match(await readFile(new URL('../api/productionJobOrders.js', import.meta.url), 'utf8'), /\/api\/production\/job-orders/);
  assert.match(operationsProduction, /const realMode = mode === "real"/);
  assert.match(operationsProduction, /Production job order metrics/);
  assert.match(operationsProduction, /useProductionJobOrders/);
  assert.match(operationsProduction, /view:'monitoring'/);
});

test('Q02 Warehouse observes only edited fields and keeps raw sample indicators', () => {
  assert.match(inventory, /const \[quantityObserved, setQuantityObserved\] = useState\(false\)/);
  assert.match(inventory, /const \[thresholdObserved, setThresholdObserved\] = useState\(false\)/);
  assert.match(inventory, /materialObservationFields\(\{/);
  assert.match(inventory, /onChange=\{[^\n]*setQuantityObserved\(true\)/);
  assert.match(inventory, /onChange=\{[^\n]*setThresholdObserved\(true\)/);
  assert.match(inventory, /quantityStatus === "provisional_sample"/);
  assert.match(inventory, /thresholdStatus === "provisional_sample"/);
  assert.match(materials, /operationalInventoryNumber\(material.qtyInStock, material.quantityStatus\)/);
  assert.match(materials, /operationalInventoryNumber\(material.threshold, material.thresholdStatus\)/);
});

test('Q02 Stock Request history does not infer current stock status from unversioned request snapshots', async () => {
  const modal = await readFile(new URL('./StockRequestsModal.tsx', import.meta.url), 'utf8');
  assert.match(modal, /stockAtRequest/);
  assert.match(modal, /liveStock/);
  assert.doesNotMatch(modal, /stockAtRequest\s*\?\?\s*material\.stock/);
  assert.match(modal, /material.stockAtRequest == null \? "Not recorded"/);
  assert.match(modal, /material.shortageAtRequest == null \? "Not recorded"/);
  assert.match(modal, /response.status === "sufficient" \? "SUFFICIENT" : "SHORTAGE"/);
});

test('Q02 future source imports retain sample provenance and do not approve reference prices', async () => {
  const importer = await readFile(new URL('../../../database/material-master-source-import.mjs', import.meta.url), 'utf8');
  assert.match(importer, /approved_costing_price,quantity_on_hand,reorder_threshold/);
  assert.match(importer, /NULL,10,2,NULL,TRUE,'provisional_sample','provisional_sample'/);
  // Reads source text only; never imports or invokes the importer module.
});

test('Real role routing continues to use the existing Inventory and Production components', () => {
  assert.match(workspace, /route === "production"/);
  assert.match(workspace, /route === "inventory" \|\| route === "inventory-finished"/);
  assert.doesNotMatch(workspace, /RealInventory|RealProduction/);
});