import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createProductionSketchService } from './production-sketch.service.js';
import { createProductionRouter } from '../routes/production.routes.js';

const actor = {
  userId:'8', roleCode:'production', accountType:'employee'
};

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR6kAAAAASUVORK5CYII=',
  'base64'
);

const drawing = {
  itemId:'601',
  productName:'Synthetic test filter',
  linkedId:'701',
  fileId:'701',
  originalFilename:'drawing.png',
  mimeType:'image/png',
  sizeBytes:png.length,
  storageStatus:'available',
  bucketName:'local',
  objectKey:'test-only/drawing.png',
  generation:null
};

function harness(options = {}) {
  const calls = [];
  const storageCalls = [];

  const db = {
    async getConnection() {
      return {
        async execute(sql,params) {
          const query = sql.replace(/\s+/g,' ').trim();
          calls.push({query,params});

          assert.match(query,/archived_at IS NULL/);

          if (query.includes('FROM job_order WHERE') || query.includes('FROM job_order j WHERE')) {
            return [params[0] === '501' ? [{id:'501'}] : []];
          }

          assert.match(query,/ji.jo_id=j.jo_id/);
          assert.match(query,/doc.document_id=ji.final_sketch_document_id/);

          if (params.length === 3) {
            assert.match(query,/ji.jo_item_id=\?/);
            assert.match(query,/doc.document_id=\?/);

            if (params.join(',') !== '501,601,701') return [[]];
          }

          if (params[0] !== '501') return [[]];

          return [options.records ?? [drawing]];
        },
        release() {}
      };
    }
  };

  const storage = {
    async get(args) {
      storageCalls.push(args);

      return {
        buffer:options.buffer ?? png,
        mimeType:'image/png',
        generation:null
      };
    }
  };

  return {
    service:createProductionSketchService({db,storage}),
    calls,storageCalls
  };
}

test('Production sketch list exposes metadata without storage locations', async () => {
  const h = harness();
  const result = await h.service.list(actor,'501');

  assert.equal(result.success,true);
  assert.equal(result.data[0].status,'available');
  assert.equal(result.data[0].fileId,'701');

  assert.doesNotMatch(
    JSON.stringify(result),/bucketName|objectKey|test-only/
  );

  assert.equal(h.storageCalls.length,0);
});

test('Unlinked and unavailable drawings remain distinct', async () => {
  const h = harness({
    records:[
      {...drawing,linkedId:null,fileId:null},
      {...drawing,itemId:'602',storageStatus:'pending'}
    ]
  });

  const result = await h.service.list(actor,'501');

  assert.deepEqual(
    result.data.map(row => row.status),
    ['none','unavailable']
  );
  assert.ok(result.data.every(row => row.fileId === null));
});

test('Authorized Production and Operations may retrieve linked drawing bytes', async () => {
  for (const roleCode of ['production','operations']) {
    const h = harness();

    const result = await h.service.retrieve(
      {...actor,roleCode},'501','601','701'
    );

    assert.equal(result.success,true);
    assert.deepEqual(result.data.buffer,png);
    assert.equal(result.data.mimeType,'image/png');
    assert.equal(h.storageCalls.length,1);
  }
});

test('Unrelated JO, item and document combinations do not reach storage', async () => {
  for (const ids of [
    ['999','601','701'],
    ['501','999','701'],
    ['501','601','999']
  ]) {
    const h = harness();
    const result = await h.service.retrieve(actor,...ids);

    assert.equal(result.code,'NOT_FOUND');
    assert.equal(h.storageCalls.length,0);
  }
});

test('Invalid identifiers and unauthorized roles fail before database access', async () => {
  const h = harness();

  assert.equal(
    (await h.service.list(actor,'0')).code,
    'VALIDATION_ERROR'
  );

  for (const roleCode of ['sales','warehouse','client']) {
    assert.equal(
      (await h.service.retrieve(
        {...actor,roleCode},'501','601','701'
      )).code,
      'FORBIDDEN'
    );
  }

  assert.equal(h.calls.length,0);
});

test('Invalid drawing bytes are never returned', async () => {
  const h = harness({buffer:Buffer.from('invalid')});

  const result = await h.service.retrieve(
    actor,'501','601','701'
  );

  assert.equal(result.success,false);
  assert.equal(result.data,undefined);
});

test('Production sketch HTTP routes retain auth and safe response headers', async t => {
  const token = 'b'.repeat(64);
  let roleCode = 'production';
  const h = harness();

  const router = createProductionRouter({
    service:{},
    sketchService:h.service,
    validateSessionService:async value =>
      value === token ? {
        ...actor,roleCode,sessionId:'s',active:1,
        displayName:'Synthetic employee'
      } : null,
    updateSessionActivityService:async () => true,
    permissionChecker:(role,resource,action) =>
      ['production','operations'].includes(role) &&
      resource === 'production' && action === 'read'
  });

  const app = express();
  app.use('/api/production',router);

  const server = await new Promise((resolve,reject) => {
    const instance = app.listen(0,'127.0.0.1',() => resolve(instance));
    instance.once('error',reject);
  });

  t.after(() => new Promise(resolve => server.close(resolve)));

  const base = `http://127.0.0.1:${server.address().port}/api/production`;
  const headers = {Cookie:`enterflow_session=${token}`};
  const path = '/job-orders/501/items/601/sketches/701';

  assert.equal((await fetch(base+path)).status,401);

  roleCode = 'sales';
  assert.equal((await fetch(base+path,{headers})).status,403);

  roleCode = 'operations';

  const list = await fetch(base+'/job-orders/501/sketches',{headers});
  assert.equal(list.status,200);

  const response = await fetch(base+path,{headers});

  assert.equal(response.status,200);
  assert.match(response.headers.get('content-type'),/^image\/png/);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.match(response.headers.get('content-security-policy'),/sandbox/);
  assert.match(response.headers.get('content-disposition'),/^inline;/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()),png);
});
