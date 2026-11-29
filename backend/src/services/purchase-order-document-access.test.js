import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createPhase2Reads } from '../phase2/reads.js';
import { createDocumentWorkflowsService } from '../phase2/documents.js';
import { createDocumentRouter } from '../routes/document.routes.js';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';

const submissions = [
  { id: '16', fileId: '701', reference: 'PO-old-16', originalFilename: 'original.pdf', mimeType: 'application/pdf' },
  { id: '17', fileId: '702', reference: 'PO-old-17', originalFilename: 'corrected.png', mimeType: 'image/png' }
];

test('PO reads attach each file to its own returned submission and expose metadata only', async () => {
  for (const po of submissions) {
    const h = fixture({ handler(sql) {
      if (sql.includes('FROM inquiry i JOIN client')) return [{ id: '19', reference: 'INQ-legacy' }];
      if (sql.includes('FROM purchase_order p JOIN quotation')) return [{ ...po, documentStatus: 'available', bucketName: 'private', objectKey: 'private-key', sizeBytes: '100', uploadedAt: '2026-11-28T03:00:00Z', submittedAt: '2026-11-28T03:01:00Z' }];
    }});
    const output = result(await createPhase2Reads(h).purchaseOrder('19'));
    assert.deepEqual(output.files, [{ id: po.fileId, purchaseOrderId: po.id, originalFilename: po.originalFilename, mimeType: po.mimeType, sizeBytes: '100', state: 'available', uploadedAt: '2026-11-28T03:00:00Z' }]);
    assert.equal(output.submittedAt, '2026-11-28T03:01:00Z');
    assert.equal(output.submissions[0].submissionNumber, 1);
    const query = h.calls.find(call => call.sql.includes('FROM purchase_order p JOIN quotation')).sql;
    assert.match(query, /p\.created_at[^\n]*submittedAt/);
    assert.match(query, /d\.uploaded_at[^\n]*uploadedAt/);
    assert.match(query, /p\.received_date receivedAt/);
    for (const key of ['bucketName', 'objectKey', 'storagePath', 'downloadUrl', 'dataUrl']) {
      assert.equal(Object.hasOwn(output, key), false);
      assert.equal(Object.hasOwn(output.files[0], key), false);
    }
  }
});

// Explicit offline DB/storage doubles. SQL predicates and bindings are checked;
// these tests do not open MySQL connections or read actual stored documents.
function retrieval(role = 'sales') {
  const fetched = [];
  const h = fixture({ role, handler(sql, params) {
    if (sql.includes('FROM document d JOIN purchase_order')) {
      assert.match(sql, /JOIN purchase_order p ON p\.po_document_id=d\.document_id/);
      assert.match(sql, /WHERE d\.document_id=\? AND p\.po_id=\? AND d\.storage_status='available'/);
      assert.doesNotMatch(sql, /ORDER BY|LIMIT|MAX\(/);
      if (role === 'client') assert.match(sql, /AND i\.client_id=\?/);
      const found = submissions.find(po => po.fileId === params[0] && po.id === params[1]);
      if (!found || role === 'client' && params[2] !== '29') return [];
      return [{ originalFilename: found.originalFilename, mimeType: found.mimeType, bucketName: 'offline-only', objectKey: `object-${found.fileId}`, generation: '1' }];
    }
  }});
  const service = createDocumentWorkflowsService({ ...h, storage: { async get(input) {
    fetched.push(input.objectKey); return { buffer: Buffer.from(input.objectKey) };
  }} });
  return { ...h, service, fetched };
}

test('Sales can retrieve both original and corrected files using their exact PO/file pair', async () => {
  const h = retrieval();
  for (const po of submissions) {
    const output = result(await h.service.retrieveFile({ actor: actor('sales'), fileId: po.fileId, purchaseOrderId: po.id }));
    assert.equal(output.originalFilename, po.originalFilename);
    assert.equal(output.buffer.toString(), `object-${po.fileId}`);
    assert.deepEqual(Object.keys(output).sort(), ['buffer', 'mimeType', 'originalFilename']);
  }
  assert.deepEqual(h.fetched, ['object-701', 'object-702']);
});

test('mixed historical/current PO-file pairs are rejected before storage is accessed', async () => {
  const h = retrieval();
  for (const [fileId, purchaseOrderId] of [['701', '17'], ['702', '16'], ['999', '16']]) {
    result(await h.service.retrieveFile({ actor: actor('sales'), fileId, purchaseOrderId }), 'NOT_FOUND');
  }
  assert.deepEqual(h.fetched, []);
});

test('existing role, account and client ownership authorization remain enforced', async () => {
  const wrongRole = retrieval('accounting');
  result(await wrongRole.service.retrieveFile({ actor: actor('accounting'), fileId: '701', purchaseOrderId: '16' }), 'FORBIDDEN');
  assert(wrongRole.calls.every(call => call.sql === 'RELEASE'));
  const inactive = retrieval(); inactive.state.user.status = 'inactive';
  result(await inactive.service.retrieveFile({ actor: actor('sales'), fileId: '701', purchaseOrderId: '16' }), 'FORBIDDEN');
  assert.deepEqual(inactive.fetched, []);
  const otherClient = retrieval('client'); otherClient.state.user.clientId = '30';
  result(await otherClient.service.retrieveFile({ actor: { ...actor('client'), clientId: '30' }, fileId: '701', purchaseOrderId: '16' }), 'NOT_FOUND');
  assert.deepEqual(otherClient.fetched, []);
});

test('missing or display identifiers cannot replace internal PO/file IDs', async () => {
  const h = retrieval();
  for (const pair of [{ fileId: '701' }, { fileId: '701', purchaseOrderId: 'PO-016' }, { fileId: 'file.pdf', purchaseOrderId: '16' }]) {
    result(await h.service.retrieveFile({ actor: actor('sales'), ...pair }), 'VALIDATION_ERROR');
  }
  assert(h.calls.every(call => call.sql === 'RELEASE')); assert.deepEqual(h.fetched, []);
});

test('the authenticated Sales route serves the scoped upload inline and rejects anonymous or mismatched requests', async t => {
  const { service, fetched } = retrieval();
  const app = express();
  const token = 'b'.repeat(64);
  app.use('/api/documents', createDocumentRouter({
    service, sketchService: {}, permissionChecker: () => true,
    validateSessionService: async value => value === token ? { ...actor('sales'), sessionId: '1', active: 1 } : null,
    updateSessionActivityService: async () => true,
  }));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const path = `http://127.0.0.1:${server.address().port}/api/documents/sales/purchase-order-files/701`;
  const headers = { Cookie: `enterflow_session=${token}` };
  assert.equal((await fetch(`${path}?purchaseOrderId=16`)).status, 401);
  assert.equal((await fetch(`${path}?purchaseOrderId=17`, { headers })).status, 404);
  const response = await fetch(`${path}?purchaseOrderId=16`, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/pdf');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('content-disposition'), /^inline;/);
  assert.equal(await response.text(), 'object-701');
  assert.deepEqual(fetched, ['object-701']);
});
