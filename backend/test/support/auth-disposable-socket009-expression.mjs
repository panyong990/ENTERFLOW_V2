import assert from 'node:assert/strict';
import {
  loadPhase2Baseline,
  phase2ExpectedShared009Metadata,
  readPhase2Metadata,
  verifyPhase2Metadata,
  verifyPhase2Shared009Metadata,
} from '../../../database/migration-phase2.mjs';

export async function testActiveUsernameMetadata({database,admin,runtime}) {
  assert.match(database, /^enterflow_it_[a-f0-9]{16}$/);
  const table = `\`${database}\`.client_applications`;
  const generation = (charset, second = 'approved') =>
    `CASE WHEN application_status IN (_${charset}'pending',_${charset}'${second}') THEN username ELSE NULL END`;
  const generated = expression => `active_username VARCHAR(100) GENERATED ALWAYS AS (${expression}) STORED`;
  await admin.query(`CREATE TABLE ${table} (
    application_status ENUM('pending','approved','rejected') NOT NULL,
    username VARCHAR(100) NOT NULL,
    ${generated(generation('utf8mb4'))}
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
  await runtime.execute('INSERT INTO client_applications(application_status,username) VALUES (?,?),(?,?),(?,?)',
    ['pending','José','approved','花子','rejected','Lucía']);
  const expected = await readPhase2Metadata(runtime);
  const findGenerated = metadata => metadata.columns.find(row => row.column === 'active_username').generated;
  const pinned = phase2ExpectedShared009Metadata(await loadPhase2Baseline(),false).columns
    .find(row => row.table === 'client_applications' && row.column === 'active_username');
  assert.equal(findGenerated(expected).replaceAll("\\'", "'"), pinned.generated);
  const values = async () => (await runtime.query('SELECT active_username FROM client_applications ORDER BY application_status'))[0]
    .map(row => row.active_username);
  assert.deepEqual(await values(), ['José','花子',null]);

  await admin.query(`ALTER TABLE ${table} MODIFY COLUMN ${generated(generation('latin1'))}`);
  const latin1 = await readPhase2Metadata(runtime);
  assert.equal(findGenerated(latin1).replaceAll("\\'", "'"), pinned.generated.replaceAll('_utf8mb4', '_latin1'));
  assert.throws(() => verifyPhase2Metadata(latin1,expected), /mismatch: columns/);
  verifyPhase2Shared009Metadata(latin1,expected);
  assert.deepEqual(await values(), ['José','花子',null]);

  await admin.query(`ALTER TABLE ${table} MODIFY COLUMN ${generated(generation('latin1','rejected'))}`);
  const changed = await readPhase2Metadata(runtime);
  assert.throws(() => verifyPhase2Shared009Metadata(changed,expected), /mismatch: columns/);
  console.log('SOCKET_009_PASS exact latin1 metadata equivalent, all three statuses and Unicode usernames agree, changed predicate rejected');
}
