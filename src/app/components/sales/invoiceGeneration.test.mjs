import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Module } from 'node:module';
import { transformSync } from 'esbuild';
import * as cancellation from './cancellationModel.mjs';
import * as pipeline from './pipelineModel.mjs';

const source = readFileSync(new URL('./useSalesInvoiceGeneration.ts', import.meta.url), 'utf8');
const compiled = transformSync(source, { loader: 'ts', format: 'cjs' }).code;
const issued = { id: '69', orderId: '19', purchaseOrderId: '16', quotationId: '9', status: 'issued', reference: 'INV-original' };
const eligible = () => ({
  id: '19', purchaseOrderId: '16', stageCode: 'po', requests: [], invoices: [],
  purchaseOrders: [{ id: '16', status: 'validated', acceptedQuotationId: '9', paymentTermCode: 'NET15' }],
  quotations: [{ id: '9', status: 'accepted', isCurrent: true }]
});

function fixture() {
  const h = { detail: eligible(), response: async () => issued, calls: [] };
  let actions = {};
  const stubs = {
    react: {
      useState: () => [actions, next => { actions = next; }],
      useRef: value => ({ current: value }),
    },
    '../../api/salesOrderDocuments.js': { generateSalesInvoice: id => { h.calls.push(['POST', id]); return h.response(); } },
    '../../api/salesOrders.js': { mapSalesOrder: value => value, getSalesOrder: async id => { h.calls.push(['GET', id]); return h.detail; } },
    './cancellationModel.mjs': cancellation,
    './pipelineModel.mjs': pipeline
  };
  const module = new Module('issue-invoice.fixture.cjs');
  module.require = name => stubs[name];
  module._compile(compiled, module.id);
  return Object.assign(h, { issue: module.exports.useSalesInvoiceGeneration().issueInvoice, action: () => actions['19'] });
}

test('one click posts once, blocks duplicates while busy, and only publishes the server response', async () => {
  const h = fixture();
  const response = Promise.withResolvers();
  h.response = () => response.promise;
  const first = h.issue('19', '16');
  assert.equal(h.action().busy, true);
  assert.equal(h.action().invoice, undefined);
  assert.equal(await h.issue('19', '16'), undefined);
  assert.deepEqual(h.calls, [['GET', '19'], ['POST', '19']]);
  response.resolve(issued);
  assert.equal(await first, issued);
  assert.equal(h.action().invoice, issued);
  assert.equal(await h.issue('19', '16'), undefined);
  assert.equal(h.calls.length, 2);
});

test('an existing invoice is returned without a POST and changed eligibility fails before a POST', async () => {
  const existing = fixture();
  existing.detail.invoices = [issued];
  assert.equal(await existing.issue('19', '16'), issued);
  assert.deepEqual(existing.calls, [['GET', '19']]);
  for (const update of [
    detail => { detail.purchaseOrders[0].status = 'rejected'; },
    detail => { detail.purchaseOrderId = '17'; },
    detail => { detail.quotations[0].isCurrent = false; },
    detail => { detail.requests = [{ kind: 'cancellation', status: 'pending' }]; }
  ]) {
    const h = fixture();
    update(h.detail);
    assert.equal(await h.issue('19', '16'), undefined);
    assert.match(h.action().error, /Refresh the Sales order/);
    assert.deepEqual(h.calls, [['GET', '19']]);
  }
});

test('a definite failure preserves retry and an unconfirmed write offers read-only recovery', async () => {
  const h = fixture();
  h.response = async () => { throw Object.assign(Error('Sales must validate the PO first.'), { status: 409 }); };
  assert.equal(await h.issue('19', '16'), undefined);
  assert.equal(h.action().error, 'Sales must validate the PO first.');
  assert.equal(h.action().unconfirmed, false);
  h.response = async () => { throw Object.assign(Error('Connection lost.'), { status: 0 }); };
  assert.equal(await h.issue('19', '16'), undefined);
  assert.equal(h.action().invoice, undefined);
  assert.match(h.action().error, /Check invoice status/);
  assert.equal(await h.issue('19', '16'), undefined);
  h.detail.invoices = [issued];
  assert.equal(await h.issue('19', '16', true), issued);
  assert.deepEqual(h.calls, [['GET', '19'], ['POST', '19'], ['GET', '19'], ['POST', '19'], ['GET', '19']]);
});
