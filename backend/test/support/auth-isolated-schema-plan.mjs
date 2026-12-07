// Offline plan only. No SQL execution, connection, migration runner or ledger.
import { createHash } from 'node:crypto';
import { inspectAuthSchema, verifyTriggerOrder } from './auth-schema-review.mjs';

const schemaDigest = '8bac211bcc5ecef4b9d59436838784bfd5ab001376f048e57d86e1c07c432a9c';
const orderDigest = '92f236a8d2ce5270cc11ebea0bf8f30693143daa7da1df72ffc57cac3df01a1b';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function prepareAuthSchemaPlan(schema, order) {
  if (sha(schema) !== schemaDigest || sha(order) !== orderDigest) throw new Error('Reviewed snapshot or trigger order changed');
  const report = inspectAuthSchema(schema);
  if (report.tables.length !== 45 || new Set(report.tables).size !== 45 || report.triggers.length !== 47 ||
      report.missingForeignKeys.length || report.missingTriggerTables.length || report.hasDataInsert ||
      report.definers.length !== 1 || report.definers[0] !== '`root`@`localhost`') throw new Error('Snapshot contract mismatch');
  verifyTriggerOrder(report, Buffer.from(order).toString('utf8'));
  // Merely identify the required shape; a reviewed isolated initializer must
  // enforce target identity and verify exact metadata before and after DDL.
  return Object.freeze({ snapshotSha256:schemaDigest, orderSha256:orderDigest,
    schemaColumns:Object.freeze({client_applications:['company_address','representative_first_name','representative_middle_name','representative_last_name'],client:['representative_first_name','representative_middle_name','representative_last_name']}),
    executionReady:false, blockers:['independent target and grant attestation','isolated definer handling','trigger dependency review','schema initializer and postcondition checks'] });
}
