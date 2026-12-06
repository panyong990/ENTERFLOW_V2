import test from 'node:test';
import assert from 'node:assert/strict';
import { createPhase2Reads } from './reads.js';

test('Sales order list scopes count and records to the validated selected client', async () => {
  const calls = [];
  const connection = {
    async execute(sql, params) {
      calls.push({ sql, params });
      if (sql.startsWith('SELECT COUNT(*) total')) return [[{ total: 0 }]];
      return [[]];
    },
    release() {}
  };
  const db = { async getConnection() { return connection; } };
  const result = await createPhase2Reads({ db }).list({ clientId: '21', page: '1', pageSize: '50' });
  assert.equal(result.success, true);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.match(call.sql, /i\.client_id=\?/);
    assert.equal(call.params[0], '21');
  }
});

test('Sales order list rejects an invalid client scope before querying', async () => {
  let calls = 0;
  const db = { async getConnection() { calls += 1; throw new Error('unexpected query'); } };
  const result = await createPhase2Reads({ db }).list({ clientId: 'not-a-client' });
  assert.equal(result.success, false);
  assert.equal(result.code, 'VALIDATION_ERROR');
  assert.equal(calls, 0);
});
