import * as timestamps from '../../workflowTimestamps.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import { transformSync } from 'esbuild';
import { parse } from '@babel/parser';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createPhase2Reads } from '../../../../backend/src/phase2/reads.js';
import { fixture, result } from '../../../../backend/test/phase2-service-fixture.mjs';
import * as pipeline from './pipelineModel.mjs';

const require = createRequire(import.meta.url);
function compile(source, stubs = {}, loader = 'tsx') {
  const module = new Module('po-preview.fixture.cjs');
  module.require = name => Object.hasOwn(stubs, name) ? stubs[name] : require(name);
  module._compile(transformSync(source, { loader, format: 'cjs', jsx: 'automatic' }).code, 'po-preview.fixture.cjs');
  return module.exports;
}
function functions(file, names, preamble, stubs) {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const nodes = parse(source, { sourceType: 'module', plugins: ['typescript', 'jsx'] }).program.body
    .map(node => node.type === 'ExportNamedDeclaration' ? node.declaration : node)
    .filter(node => node?.type === 'FunctionDeclaration' && names.includes(node.id.name));
  assert.equal(nodes.length, names.length);
  return compile(`${preamble}\n${nodes.map(node => source.slice(node.start, node.end)).join('\n')}\nexport {${names.join(',')}};`, stubs);
}
const api = compile(readFileSync(new URL('../../api/salesOrderDocuments.js', import.meta.url), 'utf8'), {
  './client': { api() { throw new Error('No network requests are permitted in this fixture'); } }
}, 'js');
const { mapSalesPurchaseOrder } = api;
let requestedPath, effect, loaded, failure, historicalSelection;
const { POViewerModal, SecurePOPreview } = functions('./OriginalSalesForms.tsx', ['POViewerModal', 'SecurePOPreview', 'POUploadUnavailable'],
  "import {ModalShell,poNumberForDisplay} from 'fixtures'; import {useEffect,useState} from 'react'; import {formatWorkflowTimestamp} from '../../workflowTimestamps.mjs';", {
    fixtures: { ModalShell: ({ title, children }) => React.createElement('div', { role: 'dialog', 'aria-label': title }, children), poNumberForDisplay: inquiry => inquiry.poNumber },
    react: {
      useEffect: callback => { effect = callback; },
      useState: initial => initial === null
        ? [loaded ?? null, value => { loaded = value; }]
        : [failure ?? '', value => { failure = value; }]
    }
  });
const poHistory=compile(readFileSync(new URL('../PurchaseOrderHistory.tsx',import.meta.url),'utf8'), { '../workflowTimestamps.mjs': timestamps });
const { PurchaseOrderSection, MetadataFiles } = functions('./SalesDocumentSections.tsx', ['PurchaseOrderSection', 'MetadataFiles'],
  "import {useState} from 'react'; import {POViewerModal} from 'preview'; import {PurchaseOrderHistory,purchaseOrderStatusLabel} from 'po-history'; import {canDecidePurchaseOrder} from 'pipeline'; import {validDocumentId} from 'api'; import {formatWorkflowDate as formatDate,formatWorkflowTimestamp as timestamp,purchaseOrderFileUploadedAt} from '../../workflowTimestamps.mjs'; const DetailField=()=>null;", {
    react: { ...React, useState: initial => [initial === null ? historicalSelection ?? null : initial === false ? !historicalSelection : initial, () => {}] },
    preview: { POViewerModal: props => {
      const tree = POViewerModal(props);
      const children = React.Children.toArray(tree.props.children);
      requestedPath = children.find(child => child.type === SecurePOPreview)?.props.path;
      return tree;
    } }, 'po-history': poHistory, api, pipeline
  });
const client = { clientName: 'Offline client', contactPerson: 'Offline contact' };
function renderSection(purchaseOrder, compact = false) {
  return renderToStaticMarkup(React.createElement(PurchaseOrderSection, {
    purchaseOrder, compact, loading: false, error: '', retry() {}, client, readOnly: true,
    processPurchaseOrder() { throw new Error('No PO decisions are permitted in this fixture'); }, actionLoading: false, actionError: ''
  }));
}

test('PO response flows through the actual adapter and Sales PDF preview with matching parent/file IDs', async () => {
  for (const [poId, fileId] of [['16', '701'], ['17', '702']]) {
    const h = fixture({ handler(sql) {
      if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '19', reference: 'INQ-legacy' }];
      if (sql.includes('FROM purchase_order p JOIN quotation')) return [{ id: poId, reference: `PO-legacy-${poId}`, fileId, documentStatus: 'available', mimeType: 'application/pdf', originalFilename: `po-${poId}.pdf`, uploadedAt: '2026-11-28T10:30:00Z', submittedAt: '2026-11-28T10:32:00Z' }];
    }});
    const po = mapSalesPurchaseOrder(result(await createPhase2Reads(h).purchaseOrder('19')));
    const html = renderSection(po);
    const url = `/api/documents/sales/purchase-order-files/${fileId}?purchaseOrderId=${poId}`;
    assert.equal(requestedPath, url);
    assert(html.includes("Loading purchase-order document"));
    assert(html.includes("Nov 28, 2026, 6:30 PM"));
    assert(html.includes("Nov 28, 2026, 6:32 PM"));
    assert(html.includes(`href="${url}"`));
    assert(html.includes('Open securely'));
    assert(!html.includes('Original upload unavailable'));
    assert(!html.includes('purchaseOrderId=19'));
    assert(!html.includes('storage_key'));
  }
});

test('Sales image preview uses the authenticated document route', () => {
  const html = renderSection({ id: '17', reference: 'PO-017', files: [{ id: '702', purchaseOrderId: '17', mimeType: 'image/png', originalFilename: 'corrected.png' }] });
  assert.equal(requestedPath, '/api/documents/sales/purchase-order-files/702?purchaseOrderId=17');
  assert(html.includes('Loading purchase-order document'));
});

test('historical preview and submission history keep each exact upload and event timestamp', () => {
  const historical = {
    id: '16', reference: 'PO-016', acceptedQuotationReference: 'QT-approval-reference', status: 'rejected',
    submittedAt: '2026-11-28T09:34:00Z', receivedAt: '2026-11-28',
    decisions: [{ status: 'rejected', reason: 'Missing signature', decidedAt: '2026-11-28T09:44:00Z' }],
    files: [{ id: '701', purchaseOrderId: '16', mimeType: 'image/jpeg', uploadedAt: '2026-11-28T09:30:00Z' }],
  };
  const current = {
    id: '17', reference: 'PO-017', submittedAt: '2026-11-28T10:35:00Z',
    files: [{ id: '702', purchaseOrderId: '17', uploadedAt: '2026-11-28T10:30:00Z' }],
  };
  historicalSelection = { submission: historical, file: historical.files[0] };
  try {
    const html = renderSection({ ...current, submissions: [historical, current] }, true);
    assert.equal(requestedPath, '/api/documents/sales/purchase-order-files/701?purchaseOrderId=16');
    for (const value of ['5:30 PM', '5:34 PM', '5:44 PM', '6:30 PM', '6:35 PM', 'QT-approval-reference', 'Missing signature']) {
      assert(html.includes(value), value);
    }
    const preview = html.slice(html.indexOf('role="dialog" aria-label="PURCHASE ORDER"'));
    assert.match(preview, /PO-016[\s\S]*Uploaded[\s\S]*5:30 PM/);
    assert.doesNotMatch(preview, /6:30 PM/);
  } finally {
    historicalSelection = undefined;
  }
});

test('preview selects the file belonging to the viewed PO rather than the first or newest file', () => {
  const html = renderSection({ id: '16', reference: 'PO-016', files: [
    { id: '702', purchaseOrderId: '17', mimeType: 'application/pdf', originalFilename: 'corrected.pdf' },
    { id: '701', purchaseOrderId: '16', mimeType: 'application/pdf', originalFilename: 'original.pdf' }
  ] });
  assert.equal(requestedPath, '/api/documents/sales/purchase-order-files/701?purchaseOrderId=16');
  assert(!html.includes('purchase-order-files/702'));
});

test('secure metadata links retain each file parent instead of substituting the current PO', () => {
  const html = renderToStaticMarkup(React.createElement(MetadataFiles, { label: 'PO files', files: [
    { id: '701', purchaseOrderId: '16' }, { id: '702', purchaseOrderId: '17' }
  ] }));
  assert(html.includes('href="/api/documents/sales/purchase-order-files/701?purchaseOrderId=16"'));
  assert(html.includes('href="/api/documents/sales/purchase-order-files/702?purchaseOrderId=17"'));
  assert(!html.includes('purchase-order-files/701?purchaseOrderId=17'));
});

test('missing parent metadata keeps preview unavailable without fabricating a link', () => {
  const html = renderSection({ id: '17', reference: 'PO-017', files: [{ id: '701', mimeType: 'application/pdf' }] });
  assert(html.includes('Original upload unavailable'));
  assert.equal(requestedPath, undefined);
  assert(!html.includes('/api/documents/sales/purchase-order-files/'));
});

test('existing Demo PDF preview still renders its data URL', () => {
  const html = renderToStaticMarkup(React.createElement(POViewerModal, {
    inquiry: { ...client, code: 'INQ-demo', poNumber: 'PO-demo', poFileDataUrl: 'data:application/pdf;base64,JVBERg==' }, onClose() {}
  }));
  assert(html.includes('<iframe src="data:application/pdf;base64,JVBERg=="'));
  assert(!html.includes('Original upload unavailable'));
});

test('secure preview reads the authenticated response as JPEG, PNG or PDF and reports missing uploads', async t => {
  const path = '/api/documents/sales/purchase-order-files/13?purchaseOrderId=1';
  const renderPreview = () => renderToStaticMarkup(React.createElement(SecurePOPreview, { path, label: 'PO-001' }));
  for (const [status, mimeType] of [[200, 'image/jpeg'], [200, 'image/png'], [200, 'application/pdf'], [404, 'application/json']]) {
    await t.test(`${status} ${mimeType}`, async subtest => {
      loaded = failure = undefined;
      const fetch = subtest.mock.method(globalThis, 'fetch', async () => new Response('fixture', {
        status, headers: { 'Content-Type': mimeType },
      }));
      assert.match(renderPreview(), /Loading purchase-order document/);
      const cleanup = effect();
      try {
        await new Promise(resolve => setImmediate(resolve));
        const [actualPath, options] = fetch.mock.calls[0].arguments;
        assert.equal(actualPath, path);
        assert.equal(options.credentials, 'same-origin');
        const html = renderPreview();
        if (status === 404) assert.match(html, /Original upload unavailable.*could not find this upload/);
        else {
          assert.match(html, mimeType === 'application/pdf' ? /<iframe src="blob:/ : /<img src="blob:/);
          assert(html.includes(`href="${path}"`));
        }
      } finally {
        cleanup();
        assert.equal(fetch.mock.calls[0].arguments[1].signal.aborted, true);
        loaded = failure = undefined;
      }
    });
  }
});
