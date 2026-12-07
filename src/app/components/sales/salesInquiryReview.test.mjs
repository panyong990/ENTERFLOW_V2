import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const pipeline = await readFile(new URL('../SalesOrders.tsx', import.meta.url), 'utf8');
const adapter = await readFile(new URL('./useOriginalSalesAdapter.ts', import.meta.url), 'utf8');
const resource = await readFile(new URL('./useSalesReadResource.ts',import.meta.url),'utf8');
const details = await readFile(new URL('./SalesDocumentSections.tsx', import.meta.url), 'utf8');
const clientData = await readFile(new URL('../client/data.tsx', import.meta.url), 'utf8');
const salesApi = await readFile(new URL('../../api/salesOrders.js', import.meta.url), 'utf8');

test('client inquiry submission signals an open Sales pipeline to refresh', () => {
  assert.match(clientData, /client-inquiry-submitted/);
  assert.match(adapter, /useSalesReadResource/);
  assert.match(resource, /addEventListener\('enterflow:client-inquiry-submitted',changed\)/);
  assert.match(resource, /removeEventListener\('enterflow:client-inquiry-submitted',changed\)/);
  assert.match(pipeline, /onSaved=\{\(\) => void live\.refreshOrder\(liveAction\.inquiry\.id\)\}/);
});

test('Sales refreshes inquiries on tab return and keeps an explicit retry', () => {
  assert.match(pipeline, /Retry Sales records/);
  assert.match(pipeline, /onClick=\{live\.refresh\}/);
  assert.match(resource, /addEventListener\('focus',update\)/);
  assert.match(resource, /addEventListener\('visibilitychange',update\)/);
});

test('Sales review uses the existing authenticated order list and detail APIs', () => {
  assert.match(adapter, /listSalesOrders/);
  assert.match(adapter, /getSalesOrder\(inquiry\.id\)/);
  assert.match(adapter, /originalSalesInquiry\(detail \? \{ \.\.\.row, \.\.\.detail \} : row, detail\)/);
  assert.match(adapter, /page \* result\.pageSize >= result\.total/);
  assert.match(salesApi, /\/api\/sales\/orders/);
  assert.match(salesApi, /getSalesOrder/);
});

test('Real Sales review preserves authenticated rejection behavior and does not infer unsupported PO states', () => {
  assert.match(adapter, /rejectSalesInquiry\(inquiry\.id, reason\.trim\(\), detail\.revision\)/);
  assert.match(adapter, /locks\.current/);
  assert.match(details, /label="Processing status" value=\{purchaseOrderStatusLabel\(purchaseOrder\.status\)\}/);
  assert.match(details, /No inventory or Job Order is created by this action/);
});
