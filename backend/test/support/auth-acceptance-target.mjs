// Pure preflight only. This does not create connections or authorize execution.
import { isProtected009Server } from '../../../database/migration-009-contract.mjs';

export function isDisposableAuthPort(port) {
  return Number.isSafeInteger(port) && port >= 1024 && port <= 65535 &&
    ![3306,3307,3308,3309,62286,63306].includes(port);
}
export function validateAuthTarget({ runId, host, port, database, uuid, tlsVerified, containerId, containerLabel, image, tmpfs, mounts, bindHost, grantsVerified }) {
  if (!/^[a-f0-9]{16}$/.test(runId ?? '') || host !== '127.0.0.1' || bindHost !== '127.0.0.1' ||
      !isDisposableAuthPort(port) ||
      database !== `enterflow_it_${runId}` || !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(uuid ?? '') ||
      isProtected009Server(uuid) ||
      !/^[a-f0-9]{64}$/.test(containerId ?? '') || containerLabel !== `enterflow-auth-${runId}` ||
      image !== 'mysql@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902' ||
      tlsVerified !== true || tmpfs !== true || !Array.isArray(mounts) || mounts.length !== 0 || grantsVerified !== true) {
    throw new Error('Isolated AUTH target evidence rejected');
  }
  // Callers must independently obtain and re-attest these facts; booleans alone
  // are not proof and this helper must not be used as execution authorization.
  return Object.freeze({ runId, host, port, database, uuid, containerId });
}
