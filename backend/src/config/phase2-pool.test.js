import test from 'node:test';
import assert from 'node:assert/strict';
import { guardPhase2Pool } from './phase2-pool.js';

const uuid = 'be8fec6b-e6db-11f1-9b34-06d4adf80920';
function fixture({ databaseUser = 'enterflow_dev_amiaz', row = {}, stream = {} } = {}) {
  const calls = [];
  const c = {
    connection: { stream: { encrypted: true, authorized: true, ...stream } },
    async query(sql) {
      calls.push(sql);
      return [[{
        name: 'enterflow_phase2_db', version: '8.4.13', serverUuid: uuid,
        account: `${databaseUser}@${databaseUser === "enterflow_phase2_app" ? "%" : "172.17.0.1"}`, sqlMode: 'STRICT_TRANS_TABLES', ...row
      }]];
    },
    async execute(sql, params) { calls.push([sql, params]); return [['result']]; },
    release() { calls.push('release'); },
    destroy() { calls.push('destroy'); }
  };
  const raw = { getConnection: async () => c, end: async () => calls.push('end') };
  return { calls, c, raw, pool: guardPhase2Pool(raw, { phase2: { serverUuid: uuid, databaseUser, shared: databaseUser !== "enterflow_phase2_app" } }) };
}

for (const databaseUser of ['enterflow_phase2_app', 'enterflow_dev_amiaz']) {
  test(`guards every checkout and preserves delegation for ${databaseUser}`, async () => {
    const { pool, calls } = fixture({ databaseUser });
    assert.deepEqual(await pool.execute('business SQL', ['1']), [['result']]);
    assert.match(calls[0], /^SELECT DATABASE/);
    assert.equal(calls[1], "SET SESSION time_zone='+00:00'");
    assert.deepEqual(calls[2], ['business SQL', ['1']]);
    assert.equal(calls[3], 'release');
    await pool.query('read SQL');
    assert.match(calls[4], /^SELECT DATABASE/);
    assert.equal(calls[6], 'read SQL');
    assert.equal(calls[7], 'release');
    await pool.end();
    assert.equal(calls.at(-1), 'end');
  });
}

for (const [name, options] of [
  ['plaintext transport', { stream: { encrypted: false } }],
  ['untrusted TLS', { stream: { authorized: false } }],
  ['wrong database', { row: { name: 'enterflow_db' } }],
  ['wrong version', { row: { version: '8.4.12' } }],
  ['wrong UUID', { row: { serverUuid: 'wrong' } }],
  ['local account on shared target', { row: { account: 'enterflow_phase2_app@%' } }],
  ['username prefix collision', { row: { account: 'enterflow_dev_amiaz_extra@%' } }],
  ['missing strict mode', { row: { sqlMode: 'NO_ENGINE_SUBSTITUTION' } }]
]) {
  test(`destroys connection before business SQL: ${name}`, async () => {
    const { pool, calls } = fixture(options);
    await assert.rejects(pool.execute('business SQL', []), /Phase 2 database identity verification failed/);
    assert.equal(calls.at(-1), 'destroy');
    assert(!calls.includes('release'));
    assert(!calls.some(call => Array.isArray(call)));
    assert(!calls.some(call => typeof call === 'string' && call.startsWith('SET SESSION')));
  });
}

test('preserves non-Phase-2 pool behavior', () => {
  const { raw } = fixture();
  assert.equal(guardPhase2Pool(raw, { phase2: null }), raw);
});

async function failedCheckout(t, error) {
  const entries = [];
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'error', entry => entries.push(entry));
  const pool = guardPhase2Pool({ async getConnection() { throw error; } }, { phase2: {} });
  await assert.rejects(pool.getConnection(), actual => actual === error);
  return entries;
}

test('connection diagnostic retains unclassified MySQL metadata and excludes private fields', async t => {
  const secret = 'synthetic-private-value';
  const error = Object.assign(new Error(secret), {
    code: 'ER_DBACCESS_DENIED_ERROR', errno: 1044, sqlState: '42000',
    sqlMessage: secret, sql: secret, password: secret, connection: { password: secret }
  });
  const entries = await failedCheckout(t, error);
  assert.equal(entries[0], 'PHASE2_CONNECTION_ERROR_CATEGORY=OTHER');
  assert.deepEqual(JSON.parse(entries[1]), {
    event: 'phase2_connection_failed', stage: 'connection_acquire',
    code: 'ER_DBACCESS_DENIED_ERROR', errno: 1044, sqlState: '42000'
  });
  assert(!entries.join('').includes(secret));
});

test('connection diagnostic preserves category and bounded cause metadata', async t => {
  const cause = Object.assign(new Error('private TLS details'), {
    code: 'CERT_HAS_EXPIRED', errno: 2026, sqlState: 'HY000'
  });
  cause.cause = cause;
  const entries = await failedCheckout(t, Object.assign(new Error('private wrapper', { cause }), {
    code: 'HANDSHAKE_SSL_ERROR'
  }));
  assert.equal(entries[0], 'PHASE2_CONNECTION_ERROR_CATEGORY=HANDSHAKE_SSL_ERROR');
  assert.deepEqual(JSON.parse(entries[1]), {
    event: 'phase2_connection_failed', stage: 'connection_acquire',
    code: 'HANDSHAKE_SSL_ERROR', errno: null, sqlState: null,
    cause: { code: 'CERT_HAS_EXPIRED', errno: 2026, sqlState: 'HY000' }
  });
});

test('connection diagnostic rejects malformed metadata without invoking getters or coercion', async t => {
  let getterCalls = 0;
  const error = {
    get code() { getterCalls++; throw new Error('private getter'); },
    errno: { toJSON() { throw new Error('private errno'); } },
    sqlState: 'private state',
    get cause() { getterCalls++; throw new Error('private cause'); }
  };
  const entries = await failedCheckout(t, error);
  assert.equal(getterCalls, 0);
  assert.deepEqual(JSON.parse(entries[1]), {
    event: 'phase2_connection_failed', stage: 'connection_acquire',
    code: 'UNKNOWN', errno: null, sqlState: null
  });
});

test('connection diagnostic rejects arbitrary text and does not replace errors when logging fails', async t => {
  const entries = await failedCheckout(t, {
    code: 'private\nPHASE2_CHECK=CONNECTED', errno: '1045', sqlState: '123456'
  });
  assert.deepEqual(JSON.parse(entries[1]), {
    event: 'phase2_connection_failed', stage: 'connection_acquire',
    code: 'UNKNOWN', errno: null, sqlState: null
  });
  const error = new Error('original connection error');
  t.mock.method(console, 'error', () => { throw new Error('logging unavailable'); });
  const pool = guardPhase2Pool({ async getConnection() { throw error; } }, { phase2: {} });
  await assert.rejects(pool.getConnection(), actual => actual === error);
});
