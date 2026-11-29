import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Duplex } from 'node:stream';
import { createRequire } from 'node:module';
import path from 'node:path';
import mysql from 'mysql2';
import { observePhase2Connection, installPhase2HandshakeDiagnostics } from './phase2-handshake-diagnostics.js';

function fixture({ tlsError, sslError, authError, logger } = {}) {
  const entries = [], calls = [];
  const tcp = new EventEmitter(), tls = new EventEmitter();
  const connection = new EventEmitter();
  const command = new EventEmitter();
  Object.assign(command, {
    next() { this.handshake = {}; this.sendSSLRequest(connection); connection.startTLS(error => {
      calls.push('tls_callback');
      if (!error) this.sendCredentials(connection);
    }); return 'original-next'; },
    sendSSLRequest() { calls.push('ssl_request'); if (sslError) throw sslError; return 17; },
    sendCredentials() { calls.push('credentials'); if (authError) throw authError; return 23; }
  });
  Object.assign(connection, {
    stream: tcp, _command: command,
    startTLS(callback) { calls.push('tls_wrap'); this.stream = tls; this.callback = callback; return 31; }
  });
  // Stand in for the driver's existing error listeners.
  for (const emitter of [tcp, tls, connection]) emitter.on('error', () => {});
  observePhase2Connection(connection, { logger: logger ?? { log: entry => entries.push(JSON.parse(entry)) } });
  return { entries, calls, tcp, tls, connection, command,
    begin() { tcp.emit('connect'); return command.next(); },
    secure() { connection.callback(tlsError); } };
}

const markers = f => f.entries.map(entry => entry.marker);

test('orders handshake markers, correlates IDs/timestamps and preserves delegation', () => {
  const f = fixture();
  assert.equal(f.begin(), 'original-next');
  f.secure();
  f.connection.emit('connect', { private: 'must-not-log' });
  assert.deepEqual(markers(f), ['attempt_started', 'tcp_connected', 'greeting_parsed',
    'ssl_request_submitted', 'tls_wrapping_started', 'tls_verification_succeeded',
    'authentication_response_submitted', 'handshake_completed']);
  assert.deepEqual(f.calls, ['ssl_request', 'tls_wrap', 'tls_callback', 'credentials']);
  assert.equal(new Set(f.entries.map(entry => entry.attemptId)).size, 1);
  f.entries.forEach((entry, index) => {
    assert.equal(entry.sequence, index + 1);
    assert.equal(new Date(entry.timestamp).toISOString(), entry.timestamp);
  });
  assert.notEqual(f.entries[0].attemptId, fixture().entries[0].attemptId);
});

test('closure before greeting, during TLS, and after authentication remains distinguishable', () => {
  const before = fixture();
  before.tcp.emit('connect'); before.tcp.emit('end'); before.tcp.emit('close', false);
  assert.deepEqual(markers(before), ['attempt_started', 'tcp_connected', 'socket_end', 'socket_close']);
  const during = fixture(); during.begin(); during.tls.emit('end'); during.tls.emit('close', true);
  assert(!markers(during).includes('tls_verification_succeeded'));
  assert.deepEqual(during.entries.at(-1), { ...during.entries.at(-1), marker: 'socket_close', transport: 'tls', hadError: true });
  const after = fixture(); after.begin(); after.secure(); after.tls.emit('close', false);
  assert(markers(after).includes('authentication_response_submitted'));
  assert(!markers(after).includes('handshake_completed'));
});

test('TLS errors retain only safe codes, prevent auth markers, and do not mutate errors', () => {
  const error = Object.assign(new Error('synthetic-private'), {
    code: 'ERR_TLS_CERT_ALTNAME_INVALID', certificate: 'synthetic-private', password: 'synthetic-private'
  });
  const f = fixture({ tlsError: error }); f.begin(); f.secure();
  f.tls.emit('error', error); f.connection.emit('error', { code: 'PROTOCOL_CONNECTION_LOST' });
  assert.equal(f.entries.find(e => e.marker === 'tls_setup_failed').code, error.code);
  assert(!markers(f).includes('authentication_response_submitted'));
  assert(!JSON.stringify(f.entries).includes('synthetic-private'));
  assert.equal(error.code, 'ERR_TLS_CERT_ALTNAME_INVALID');
});

test('failed SSLRequest and auth submission do not emit false success markers', () => {
  for (const [option, absent] of [['sslError', 'ssl_request_submitted'], ['authError', 'authentication_response_submitted']]) {
    const error = new Error('synthetic-private');
    const f = fixture({ [option]: error });
    assert.throws(() => { f.begin(); f.secure(); }, actual => actual === error);
    assert(!markers(f).includes(absent));
  }
});

test('listeners are not duplicated and unsafe error fields/getters are never serialized', () => {
  const f = fixture();
  const counts = ['end', 'close', 'error'].map(name => f.tcp.listenerCount(name));
  observePhase2Connection(f.connection);
  assert.deepEqual(['end', 'close', 'error'].map(name => f.tcp.listenerCount(name)), counts);
  let reads = 0;
  f.tcp.emit('error', { get code() { reads++; throw new Error('synthetic-private'); } });
  f.tcp.emit('error', { code: 'private\ntext', sql: 'synthetic-private', stack: 'synthetic-private' });
  assert.equal(reads, 0);
  assert(f.entries.filter(e => e.marker === 'socket_error').every(e => e.code === 'UNKNOWN'));
  assert(!JSON.stringify(f.entries).includes('synthetic-private'));
});

test('logging failures preserve TLS return value and callback receiver/arguments', () => {
  const f = fixture({ logger: { log() { throw new Error('sink unavailable'); } } });
  const receiver = {};
  let observed;
  assert.equal(f.connection.startTLS(function (...args) { observed = [this, args]; return 47; }), 31);
  assert.equal(f.connection.callback.call(receiver, undefined, 'extra'), 47);
  assert.deepEqual(observed, [receiver, [undefined, 'extra']]);
});

test('pool observer is installed once and preserves queue push behavior', () => {
  const entries = [], f = fixture();
  const queue = { values: [], push(value) { this.values.push(value); return 19; } };
  const raw = { pool: { _allConnections: queue } };
  const options = { logger: { log: value => entries.push(value) } };
  installPhase2HandshakeDiagnostics(raw, options);
  const push = queue.push;
  installPhase2HandshakeDiagnostics(raw, options);
  assert.equal(queue.push, push);
  assert.equal(queue.push(f.connection), 19);
  assert.equal(queue.values[0], f.connection);
});

// Real installed mysql2 parser/handshake, entirely in memory. No TCP, TLS,
// credentials from the environment, or SQL. Server advertises no TLS support.
test('installed driver parses greeting and reports TLS rejection before any authentication', async () => {
  const require = createRequire(import.meta.url);
  const Handshake = require(path.join(path.dirname(require.resolve('mysql2')), 'lib/packets/handshake.js'));
  const entries = [];
  let writes = 0;
  const socket = new Duplex({ read() {}, write(chunk, encoding, callback) { writes++; callback(); } });
  const raw = mysql.createPool({ host: 'localhost', user: 'offline-only', password: 'offline-only',
    ssl: { rejectUnauthorized: true, verifyIdentity: true }, stream: () => socket });
  installPhase2HandshakeDiagnostics({ pool: raw }, { logger: { log: value => entries.push(JSON.parse(value)) } });
  const result = new Promise(resolve => raw.getConnection(error => resolve(error)));
  socket.emit('connect');
  const packet = new Handshake({ protocolVersion: 10, serverVersion: '8.4.13',
    capabilityFlags: 0, connectionId: 1, characterSet: 45, statusFlags: 2,
    authPluginData1: Buffer.alloc(8), authPluginData2: Buffer.alloc(12) }).toPacket(0);
  packet.writeHeader(0);
  socket.push(packet.buffer);
  const error = await result;
  assert.equal(error.code, 'HANDSHAKE_NO_SSL_SUPPORT');
  assert.deepEqual(entries.map(e => e.marker), ['attempt_started', 'tcp_connected', 'greeting_parsed', 'connection_error']);
  assert.equal(writes, 0);
  await new Promise(resolve => raw.end(resolve));
  socket.destroy();
});

test('installed driver completes an in-memory handshake through the observed TLS boundary', async () => {
  const require = createRequire(import.meta.url);
  const driverRoot = path.dirname(require.resolve('mysql2'));
  const Handshake = require(path.join(driverRoot, 'lib/packets/handshake.js'));
  const flags = require(path.join(driverRoot, 'lib/constants/client.js'));
  const entries = [];
  let tcpWrites = 0, tlsWrites = 0;
  const tcp = new Duplex({ read() {}, write(chunk, encoding, callback) { tcpWrites++; callback(); } });
  const tls = new Duplex({ read() {}, write(chunk, encoding, callback) { tlsWrites++; callback(); } });
  const connection = mysql.createConnection({ host: 'localhost', user: 'offline-only', password: 'offline-only',
    ssl: { rejectUnauthorized: true, verifyIdentity: true }, stream: () => tcp });
  // Simulate the TLS boundary on this connection only; actual TLS is not tested.
  connection.startTLS = function (callback) {
    this.stream.removeAllListeners('data');
    tls.on('data', data => this.packetParser.execute(data));
    this.stream = tls;
    queueMicrotask(() => callback());
  };
  observePhase2Connection(connection, { logger: { log: value => entries.push(JSON.parse(value)) } });
  const connected = new Promise((resolve, reject) => connection.connect(error => error ? reject(error) : resolve()));
  tcp.emit('connect');
  const packet = new Handshake({ protocolVersion: 10, serverVersion: '8.4.13',
    capabilityFlags: flags.SSL | flags.PROTOCOL_41 | flags.SECURE_CONNECTION,
    connectionId: 1, characterSet: 45, statusFlags: 2,
    authPluginData1: Buffer.alloc(8), authPluginData2: Buffer.alloc(12) }).toPacket(0);
  packet.writeHeader(0);
  tcp.push(packet.buffer);
  await new Promise(resolve => setImmediate(resolve));
  // Server OK packet, following greeting/SSLRequest/auth response sequence IDs.
  tls.push(Buffer.from([7, 0, 0, 3, 0, 0, 0, 2, 0, 0, 0]));
  await connected;
  assert.deepEqual(entries.map(e => e.marker), ['attempt_started', 'tcp_connected', 'greeting_parsed',
    'ssl_request_submitted', 'tls_wrapping_started', 'tls_verification_succeeded',
    'authentication_response_submitted', 'handshake_completed']);
  assert.equal(tcpWrites, 1);
  assert.equal(tlsWrites, 1);
  connection.destroy();
  tcp.destroy(); tls.destroy();
});

test('installed driver unexpected close retains PROTOCOL_CONNECTION_LOST and attempt correlation', async () => {
  const entries = [];
  const socket = new Duplex({ read() {}, write(chunk, encoding, callback) { callback(); } });
  const raw = mysql.createPool({ stream: () => socket });
  installPhase2HandshakeDiagnostics({ pool: raw }, { logger: { log: value => entries.push(JSON.parse(value)) } });
  const result = new Promise(resolve => raw.getConnection(error => resolve(error)));
  socket.emit('connect');
  socket.destroy();
  const error = await result;
  assert.equal(error.code, 'PROTOCOL_CONNECTION_LOST');
  assert.deepEqual(entries.map(e => e.marker), ['attempt_started', 'tcp_connected', 'socket_close', 'connection_error']);
  assert.equal(entries[2].hadError, false);
  assert.equal(new Set(entries.map(e => e.attemptId)).size, 1);
  await new Promise(resolve => raw.end(resolve));
});
