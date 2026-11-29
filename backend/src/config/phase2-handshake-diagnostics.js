import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const driverVersion = require('mysql2/package.json').version;
const observedPools = new WeakSet();
const observedConnections = new WeakSet();
const fixedCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'ECONNABORTED', 'ETIMEDOUT',
  'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN',
  'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'UNABLE_TO_GET_ISSUER_CERT', 'CERT_SIGNATURE_FAILURE']);

function safeCode(error) {
  try {
    const code = Object.getOwnPropertyDescriptor(error, 'code')?.value;
    return typeof code === 'string' && (fixedCodes.has(code) ||
      /^(?:ER_|ERR_|PROTOCOL_|HANDSHAKE_|AUTH_)[A-Z0-9_]{1,70}$/u.test(code)) ? code : 'UNKNOWN';
  } catch { return 'UNKNOWN'; }
}

// mysql2 3.24.6 internals only. No prototype patches, packet inspection,
// authentication hooks, or changes to TLS options. Logger failures are inert.
export function observePhase2Connection(connection, { logger = console } = {}) {
  if (observedConnections.has(connection)) return;
  observedConnections.add(connection);
  const attemptId = randomUUID();
  let sequence = 0;
  const emit = (marker, fields = {}) => {
    try {
      logger.log(JSON.stringify({ event: 'phase2_handshake', attemptId,
        timestamp: new Date().toISOString(), sequence: ++sequence, marker, ...fields }));
    } catch { /* Diagnostics must not affect the connection. */ }
  };
  const sockets = new WeakSet();
  const observeSocket = (socket, transport) => {
    if (!socket || sockets.has(socket)) return;
    sockets.add(socket);
    socket.prependListener('end', () => emit('socket_end', { transport }));
    socket.prependListener('close', hadError => emit('socket_close', { transport, hadError: hadError === true }));
    socket.prependListener('error', error => emit('socket_error', { transport, code: safeCode(error) }));
  };
  emit('attempt_started');
  observeSocket(connection.stream, 'tcp');
  connection.stream.once('connect', () => emit('tcp_connected'));
  connection.prependListener('error', error => emit('connection_error', { code: safeCode(error) }));
  connection.once('connect', () => emit('handshake_completed'));

  const command = connection._command;
  let greetingLogged = false;
  const greeting = () => {
    if (!greetingLogged && command.handshake) {
      greetingLogged = true;
      emit('greeting_parsed');
    }
  };
  command.prependListener('error', greeting);
  // next is handshakeInit after construction. Logging in sendSSLRequest places
  // greeting_parsed after parsing but before the upgrade. The finally path also
  // covers a parsed greeting that is rejected for lack of TLS support.
  const initialState = command.next;
  command.next = function (...args) {
    try { return Reflect.apply(initialState, this, args); }
    finally { greeting(); }
  };
  const sendSSLRequest = command.sendSSLRequest;
  command.sendSSLRequest = function (...args) {
    greeting();
    const result = Reflect.apply(sendSSLRequest, this, args);
    emit('ssl_request_submitted');
    return result;
  };
  const sendCredentials = command.sendCredentials;
  command.sendCredentials = function (...args) {
    const result = Reflect.apply(sendCredentials, this, args);
    emit('authentication_response_submitted');
    return result;
  };
  const startTLS = connection.startTLS;
  connection.startTLS = function (onSecure, ...args) {
    emit('tls_wrapping_started');
    const callback = function (error, ...rest) {
      emit(error ? 'tls_setup_failed' : 'tls_verification_succeeded',
        error ? { code: safeCode(error) } : {});
      return Reflect.apply(onSecure, this, [error, ...rest]);
    };
    try {
      return Reflect.apply(startTLS, this, [callback, ...args]);
    } catch (error) {
      emit('tls_setup_failed', { code: safeCode(error) });
      throw error;
    } finally {
      observeSocket(this.stream, 'tls');
    }
  };
}

export function installPhase2HandshakeDiagnostics(rawPool, options) {
  const pool = rawPool.pool;
  if (observedPools.has(pool)) return;
  if (driverVersion !== '3.24.6' || !pool?._allConnections?.push) {
    // A dependency upgrade must be reviewed before private hooks are reused.
    try { (options?.logger ?? console).log(JSON.stringify({
      event: 'phase2_handshake_diagnostics_unavailable', reason: 'unsupported_driver'
    })); } catch { /* Preserve connection behavior. */ }
    return;
  }
  observedPools.add(pool);
  const queue = pool._allConnections;
  const push = queue.push;
  // The pool registers a new connection here, after its constructor and before
  // connect() waits for the handshake. Scope the hook to this queue instance.
  queue.push = function (connection, ...args) {
    try { observePhase2Connection(connection, options); }
    catch { /* Unsupported internals must not break application startup. */ }
    return Reflect.apply(push, this, [connection, ...args]);
  };
}
