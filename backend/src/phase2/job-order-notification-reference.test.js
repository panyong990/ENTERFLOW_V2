
import test from 'node:test';
import assert from 'node:assert/strict';
import { presentJobOrderReferences } from './job-order-reference.js';
import { createSalesNotificationsService } from './notifications.js';

const legacy = 'JO-642aac8c-cef0-47a5-b59d-b31775ff2eaa';

test('Historical JO notification displays permanent reference without modifying original record', async () => {
  const original = [{
    id:'91',
    title:'Completed JO ready for Warehouse',
    message:legacy+': Production completed.',
    isRead:0,
    createdAt:'2026-11-29T16:40:26.105Z'
  }];

  const connection = {
    async execute(sql,params) {
      assert.match(sql,/FROM job_order WHERE jo_no IN/);
      assert.deepEqual(params,[legacy.toLowerCase()]);
      return [[{
        id:'1',
        referenceYear:2026,
        legacyReference:legacy
      }]];
    }
  };

  const result = await presentJobOrderReferences(connection,original);

  assert.equal(result[0].message,'JO-2026-0001: Production completed.');
  assert.equal(original[0].message,legacy+': Production completed.');
  assert.equal(result[0].id,original[0].id);
  assert.equal(result[0].title,original[0].title);
  assert.equal(result[0].isRead,original[0].isRead);
  assert.equal(result[0].createdAt,original[0].createdAt);
});

test('Repeated JO tokens resolve once across title and message', async () => {
  let calls = 0;

  const connection = {
    async execute(sql,params) {
      calls++;
      assert.equal(params.length,1);
      return [[{
        id:'12345',
        referenceYear:2025,
        legacyReference:legacy
      }]];
    }
  };

  const result = await presentJobOrderReferences(connection,[{
    title:legacy,
    message:legacy+' / '+legacy.toUpperCase()
  }]);

  assert.equal(calls,1);
  assert.equal(result[0].title,'JO-2025-12345');
  assert.equal(result[0].message,'JO-2025-12345 / JO-2025-12345');
});

test('Already formatted notifications require no additional SQL', async () => {
  const records = [{message:'JO-2026-0001 prepared'}];

  const result = await presentJobOrderReferences({
    async execute() {
      throw new Error('Unexpected SQL');
    }
  },records);

  assert.deepEqual(result,records);
});

test('Unknown legacy reference is preserved rather than fabricated', async () => {
  const records = [{message:legacy}];

  const result = await presentJobOrderReferences({
    async execute() { return [[]]; }
  },records);

  assert.deepEqual(result,records);
});

test('Notification service searches JO display numbers and preserves recipient filtering', async () => {
  const calls = [];

  const db = {
    async getConnection() {
      return {
        async execute(sql,params) {
          calls.push({sql,params});

          if (sql.startsWith('SELECT COUNT(*)')) {
            return [[{total:1,unread:1}]];
          }

          if (sql.includes('FROM job_order WHERE jo_no IN')) {
            return [[{
              id:'1',
              referenceYear:2026,
              legacyReference:legacy
            }]];
          }

          return [[{
            id:'91',
            title:'Completed JO ready for Warehouse',
            message:legacy+': Production completed.',
            isRead:0
          }]];
        },
        release() {}
      };
    }
  };

  const result = await createSalesNotificationsService({db})
    .list('71',{q:'JO-2026-0001'});

  assert.equal(result.success,true);
  assert.equal(result.data.items[0].message,
    'JO-2026-0001: Production completed.');
  assert.equal(result.data.items[0].isRead,false);

  assert.match(calls[0].sql,/user_id=\?/);
  assert.match(calls[0].sql,/FROM job_order nj/);
  assert.equal(calls[0].params.length,9);
  assert.equal(calls[0].params[0],'71');

  for (const call of calls) {
    assert.equal((call.sql.match(/\?/g) ?? []).length,call.params.length);
    assert.doesNotMatch(call.sql,/\b(INSERT|UPDATE|DELETE)\b/i);
  }
});
