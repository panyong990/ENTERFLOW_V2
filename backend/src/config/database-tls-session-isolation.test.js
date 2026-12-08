import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createDatabaseTlsOptions } from './database-tls.js';

const require = createRequire(import.meta.url);
const mysql = require('mysql2');
const driver = dirname(require.resolve('mysql2/package.json'));
const TlsSessionSlot = require(join(driver, 'lib/tls_session_cache.js'));

test('pinned pool connections cannot share TLS session tickets', async () => {
  const peers = new Set();
  const clients = [];
  const server = createServer(socket => {
    peers.add(socket);
    socket.on('close', () => peers.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');

  let pool;

  try {
    const options = createDatabaseTlsOptions({
      host: '127.0.0.1',
      port: server.address().port,
      ca: 'offline-test-ca',
      expectedIdentity: 'db.test',
      isolateTlsSessions: true
    });

    pool = mysql.createPool({
      ...options,
      connectionLimit: 2
    });

    // Driver internals are used only by this regression test.
    // No MySQL handshake, credentials or SQL are sent.
    const first = pool._createConnectionConfig();
    const second = pool._createConnectionConfig();

    clients.push(options.stream({ config: first }));
    clients.push(options.stream({ config: second }));

    await Promise.all(clients.map(s => once(s, 'connect')));

    const slot = config => new TlsSessionSlot(
      config.ssl, config.host, config.port,
      config.ssl.rejectUnauthorized, config.ssl.verifyIdentity
    );

    const firstSlot = slot(first);
    const ticket = Buffer.from('synthetic-session-ticket');
    firstSlot.set(ticket);

    assert.deepEqual(firstSlot.get(), ticket);

    assert.equal(
      slot(second).get(),
      undefined,
      'TLS cache crossed physical connections'
    );

    assert.notEqual(first.ssl, second.ssl);

    for (const config of [first, second]) {
      assert.equal(config.ssl.ca, options.ssl.ca);
      assert.equal(config.ssl.rejectUnauthorized, true);
      assert.equal(config.ssl.verifyIdentity, true);
      assert.equal(config.host, 'db.test');
    }

    assert.equal(pool.config.connectionLimit, 2);
  } finally {
    for (const socket of clients) socket.destroy();
    for (const socket of peers) socket.destroy();
    if (pool) await new Promise(resolve => pool.end(resolve));
    await new Promise(resolve => server.close(resolve));
  }
});
