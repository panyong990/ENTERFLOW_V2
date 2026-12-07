// Pure state verifier: no file discovery, SQL, protected-history lookup or DDL.
// This is not a deployment adapter and does not authorize writes.
import { phase2Part1Files } from './migration-phase2.mjs';
import { migration009Checksum, migration009Filename } from './migration-009-contract.mjs';

const timestamp = value => value instanceof Date ? value.getTime() : Date.parse(value);

export function verify009ExtensionState({ extensionRows, record009, schema, aggregateCount }) {
  if (!Array.isArray(extensionRows) || extensionRows.length !== phase2Part1Files.length) throw Error('Phase 2 extension baseline incomplete');
  if (!Number.isSafeInteger(aggregateCount) || aggregateCount !== extensionRows.length + (record009 ? 1 : 0)) throw Error('Unexpected extension ledger entries or invalid aggregate count');
  let previousApplied=0;
  for (const [index,[file,checksum]] of phase2Part1Files.entries()) {
    const row=extensionRows[index];
    if (!row || row.file!==file || row.checksum!==checksum || row.state!=='applied' || !row.applied_at || row.error_code != null) throw Error('Phase 2 extension baseline mismatch');
    const start=timestamp(row.started_at),end=timestamp(row.applied_at);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < previousApplied) throw Error('Phase 2 extension ordering mismatch');
    previousApplied=end;
  }
  if (!['absent','applied'].includes(schema)) throw Error('Migration 009 schema incompatible or partial');
  if (!record009) {
    if (schema!=='absent') throw Error('Schema exists without 009 tracking');
    return 'pending';
  }
  if (record009.file!==migration009Filename || record009.checksum!==migration009Checksum) throw Error('Migration 009 identity or checksum mismatch');
  if (record009.state!=='applied' || !record009.applied_at || record009.error_code != null) throw Error('Migration 009 unresolved or failed; stop for reconciliation');
  const start=timestamp(record009.started_at),end=timestamp(record009.applied_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < previousApplied) throw Error('Migration 009 ordering mismatch');
  if (schema!=='applied') throw Error('Applied 009 tracking does not match schema');
  return 'applied';
}
