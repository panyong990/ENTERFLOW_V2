import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { history, root, checksum, splitSql } from './migration-core.mjs';
import { migration009Checksum, migration009Columns, migration009Filename, migration009Path, migration009ColumnState } from './migration-009-contract.mjs';
import { validatePhase2Target, verifyPhase2ServerIdentity } from './migration-phase2.mjs';
import { phase2CertificateName, verifyPhase2Peer } from './migration-phase2-tls.mjs';

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const lockName = 'enterflow:phase2:enterflow_phase2_db';
const quote = identifier => `\`${identifier.replaceAll('`', '``')}\``;

async function loadReviewedMigration(base) {
  const filename = path.join(base, migration009Path);
  let cursor = base;
  for (const part of migration009Path.split('/')) {
    cursor = path.join(cursor, part);
    assert(!(await lstat(cursor)).isSymbolicLink(), 'Migration 009 refuses symlinked paths');
  }
  const text = await readFile(filename, 'utf8');
  assert(checksum(text) === migration009Checksum, 'Migration 009 checksum mismatch; deployment refused');
  const statements = splitSql(text);
  assert(statements.length === 2 && statements.every(statement => /^ALTER TABLE\b/i.test(statement)),
    'Migration 009 statement contract mismatch');
  return statements;
}

function verifyTargetTables(tables) {
  for (const name of ['client_applications', 'client']) {
    const table = tables.find(row => row.name === name);
    assert(table?.type === 'BASE TABLE' && table.engine === 'InnoDB', `Migration 009 target table is unavailable or incompatible: ${name}`);
  }
}

function verifyAnchors(columns) {
  for (const [table, column] of [
    ['client_applications', 'company_name'],
    ['client_applications', 'contact_person'],
    ['client', 'contact_person'],
  ]) {
    assert(columns.some(row => row.table === table && row.column === column),
      `Migration 009 anchor column is missing: ${table}.${column}`);
  }
}

const canonicalHistoryColumns = new Map([
  ['file', ['varchar(255)', 'NO', 'PRI', 'ascii', 'ascii_bin']],
  ['checksum', ['char(64)', 'NO', '', 'ascii', 'ascii_general_ci']],
  ['state', ["enum('applying','applied','failed')", 'NO', '', 'utf8mb4', null]],
  ['method', ["enum('execute','baseline')", 'NO', '', 'utf8mb4', null]],
  ['started_at', ['datetime(3)', 'NO', '', null, null]],
  ['applied_at', ['datetime(3)', 'YES', '', null, null]],
  ['error_code', ['varchar(80)', 'YES', '', 'utf8mb4', null]],
]);

function verifyHistoryObject(table, columns) {
  assert(table?.type === 'BASE TABLE' && table.engine === 'InnoDB', 'Canonical migration history table is incompatible');
  assert(columns.length === canonicalHistoryColumns.size, 'Canonical migration history columns are incompatible');
  for (const column of columns) {
    const expected = canonicalHistoryColumns.get(column.column);
    assert(expected && String(column.type).toLowerCase() === expected[0] && column.nullable === expected[1] &&
      (column.key ?? '') === expected[2] && (expected[3] === null || column.charset === expected[3]) &&
      (expected[4] === null || column.collation === expected[4]) &&
      column.extra === (column.column === 'started_at' ? 'DEFAULT_GENERATED' : '') && !column.generated &&
      Number(column.position) === [...canonicalHistoryColumns.keys()].indexOf(column.column) + 1 &&
      (column.column !== 'started_at' || String(column.default).toUpperCase() === 'CURRENT_TIMESTAMP(3)') &&
      (column.column === 'started_at' || column.default == null),
    `Canonical migration history column is incompatible: ${column.column}`);
  }
}

function verifyHistoryRow(row, columnState) {
  if (!row) {
    assert(columnState === 'absent', 'Migration 009 schema exists without its canonical history record');
    return 'pending';
  }
  assert(row.checksum === migration009Checksum, 'Migration 009 history checksum mismatch');
  assert(row.method === 'execute', 'Migration 009 history method mismatch');
  assert(row.state === 'applied' || row.state === 'applying' || row.state === 'failed', 'Migration 009 history state is invalid');
  if (row.state === 'applying' || row.state === 'failed') {
    throw new Error(`Migration 009 is ${row.state}; partial DDL may exist and requires manual reconciliation`);
  }
  assert(row.applied_at != null && row.error_code == null && columnState === 'applied',
    'Migration 009 applied history does not match the completed schema');
  return 'applied';
}

async function verifyConnection(db, env, verifyPeer) {
  validatePhase2Target(env);
  verifyPeer(db.connection?.stream, phase2CertificateName(env));
  const [[identity]] = await db.query('SELECT DATABASE() AS name, VERSION() AS version, @@server_uuid AS serverUuid');
  verifyPhase2ServerIdentity(identity, env);
  return identity;
}

async function inspect009(db) {
  const [tables] = await db.query(`SELECT TABLE_NAME AS name,TABLE_TYPE AS type,ENGINE AS engine
    FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?,?)`,
  ['client_applications', 'client', history]);
  verifyTargetTables(tables);
  const [columns] = await db.query(`SELECT TABLE_NAME AS \`table\`,COLUMN_NAME AS \`column\`,COLUMN_TYPE AS type,
    IS_NULLABLE AS nullable,ORDINAL_POSITION AS position,COLUMN_DEFAULT AS \`default\`,EXTRA AS extra,
    GENERATION_EXPRESSION AS generated,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation,COLUMN_KEY AS \`key\`
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?)`,
  ['client_applications', 'client']);
  verifyAnchors(columns);
  const columnState = migration009ColumnState(columns);
  const historyTable = tables.find(row => row.name === history);
  let row = null;
  if (historyTable) {
    // Fetch only history object metadata and the exact 009 row; no other ledger rows are read.
    const [ledgerColumns] = await db.query(`SELECT COLUMN_NAME AS \`column\`,COLUMN_TYPE AS type,IS_NULLABLE AS nullable,
      COLUMN_KEY AS \`key\`,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation,
      COLUMN_DEFAULT AS \`default\`,EXTRA AS extra,GENERATION_EXPRESSION AS generated,ORDINAL_POSITION AS position
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=?`, [history]);
    verifyHistoryObject(historyTable, ledgerColumns);
    const [records] = await db.execute(`SELECT file,checksum,state,method,started_at,applied_at,error_code
      FROM ${quote(history)} WHERE file=?`, [migration009Path]);
    assert(records.length <= 1, 'Duplicate Migration 009 history records');
    row = records[0] ?? null;
  }
  const historyState = verifyHistoryRow(row, columnState);
  return { tables, columns, columnState, historyTable: Boolean(historyTable), historyState };
}

function statusReport(identity, details, command) {
  return {
    command,
    readOnly: command !== 'migrate-009',
    target: { database: identity.name, version: identity.version, serverUuid: identity.serverUuid },
    migration: { file: migration009Path, checksum: migration009Checksum, schema: details.columnState,
      history: details.historyTable ? details.historyState : 'absent',
      ready: details.historyTable && (details.historyState === 'pending' || details.historyState === 'applied') },
  };
}

export async function inspectMigration009(db, env, command, base = root, log = console.log,
  { verifyPeer = (socket, name) => verifyPhase2Peer(socket, name) } = {}) {
  assert(command === 'preflight-009' || command === 'status-009', 'Read-only Migration 009 command required');
  await loadReviewedMigration(base);
  const identity = await verifyConnection(db, env, verifyPeer);
  const details = await inspect009(db);
  const report = statusReport(identity, details, command);
  log(JSON.stringify(report, null, 2));
  return report;
}

export async function migratePhase2Registration009(db, env, base = root, log = console.log,
  { verifyPeer = (socket, name) => verifyPhase2Peer(socket, name), confirmation } = {}) {
  assert(confirmation === migration009Filename, 'Explicit Migration 009 deployment confirmation is required');
  const statements = await loadReviewedMigration(base);
  const identity = await verifyConnection(db, env, verifyPeer);
  const [[lock]] = await db.execute('SELECT GET_LOCK(?,0) AS acquired', [lockName]);
  assert(Number(lock.acquired) === 1, 'Phase 2 lock unavailable; Migration 009 was not started');
  let applyingRecorded = false;
  let statementIndex = 0;
  try {
    let details = await inspect009(db);
    if (details.historyState === 'applied') {
      const report = statusReport(identity, details, 'migrate-009');
      report.alreadyApplied = true;
      log(JSON.stringify(report, null, 2));
      return report;
    }
    assert(details.columnState === 'absent', 'Migration 009 requires all seven columns to be absent');
    assert(details.historyTable, 'Canonical migration history is absent; reconcile the migration lineage first');
    const [marker] = await db.execute(`INSERT INTO ${quote(history)} (file,checksum,state,method) VALUES (?,?,'applying','execute')`,
      [migration009Path, migration009Checksum]);
    assert(marker.affectedRows === 1 && !marker.warningStatus, 'Migration 009 applying marker was not recorded');
    await db.commit();
    applyingRecorded = true;
    for (const [index, sql] of statements.entries()) {
      statementIndex = index + 1;
      const [result] = await db.query(sql);
      assert(!result?.warningStatus, 'Migration 009 SQL warning; automatic retry is blocked');
    }
    details = await inspect009SchemaOnly(db);
    assert(details.columnState === 'applied', 'Migration 009 postcondition did not match all seven reviewed columns');
    const [completed] = await db.execute(`UPDATE ${quote(history)} SET state='applied',applied_at=UTC_TIMESTAMP(3),error_code=NULL
      WHERE file=? AND checksum=? AND method='execute' AND state='applying' AND applied_at IS NULL`,
    [migration009Path, migration009Checksum]);
    assert(completed.affectedRows === 1 && !completed.warningStatus, 'Migration 009 applied marker was not recorded');
    await db.commit();
    const finalDetails = await inspect009(db);
    assert(finalDetails.historyState === 'applied' && finalDetails.columnState === 'applied', 'Migration 009 final history/schema verification failed');
    const report = statusReport(identity, finalDetails, 'migrate-009');
    report.alreadyApplied = false;
    log(JSON.stringify(report, null, 2));
    return report;
  } catch (error) {
    await db.rollback().catch(() => {});
    if (applyingRecorded) {
      await db.execute(`UPDATE ${quote(history)} SET state='failed',error_code=?
        WHERE file=? AND checksum=? AND state='applying' AND applied_at IS NULL`,
      [String(error.code ?? 'PHASE2_MIGRATION_009_FAILURE').slice(0, 80), migration009Path, migration009Checksum])
        .then(() => db.commit()).catch(() => {});
    }
    const progress = applyingRecorded
      ? `stopped at statement ${statementIndex || 'post-marker'}; partial DDL may exist`
      : 'pre-deployment check failed; Migration 009 SQL was not executed';
    throw new Error(`Migration 009 ${progress} (${error.message}); no automatic retry; manual reconciliation required.`);
  } finally {
    await db.execute('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
  }
}

async function inspect009SchemaOnly(db) {
  const [tables] = await db.query(`SELECT TABLE_NAME AS name,TABLE_TYPE AS type,ENGINE AS engine
    FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?)`, ['client_applications', 'client']);
  verifyTargetTables(tables);
  const [columns] = await db.query(`SELECT TABLE_NAME AS \`table\`,COLUMN_NAME AS \`column\`,COLUMN_TYPE AS type,
    IS_NULLABLE AS nullable,ORDINAL_POSITION AS position,COLUMN_DEFAULT AS \`default\`,EXTRA AS extra,
    GENERATION_EXPRESSION AS generated FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?)`, ['client_applications', 'client']);
  verifyAnchors(columns);
  return { columnState: migration009ColumnState(columns) };
}
