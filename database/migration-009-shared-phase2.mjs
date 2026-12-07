// Separately scoped shared Phase 2 deployment path for Migration 009.
// It deliberately refuses to bootstrap an absent canonical history table:
// doing so without a reconciled full migration baseline would fabricate history.
import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { root, checksum, history, splitSql } from './migration-core.mjs';
import { migration009Checksum, migration009Columns, migration009Filename, migration009Path, shared009Schema, validateApproved009Target } from './migration-009-contract.mjs';
import { verifyPhase2Peer } from './migration-phase2-tls.mjs';

export function sharedPhase2Target(profile) {
  return Object.freeze({ ...profile, database:shared009Schema, version:'8.4.13', tlsName:'localhost' });
}

function approvedTarget(options) {
  return sharedPhase2Target((options.verifyTargetProfile ?? validateApproved009Target)('tcp', options.profile));
}
const lockName = 'enterflow:phase2:enterflow_phase2_db';
const quote = value => `\`${String(value).replaceAll('`', '``')}\``;
const sqlString = value => `'${String(value).replaceAll("'", "''")}'`;
const assert = (ok, message) => { if (!ok) throw new Error(message); };

export async function verifySharedMigration009Contract(base = root) {
  assert(migration009Filename === '009_client_registration_profile.sql' &&
    migration009Path === 'migrations/009_client_registration_profile.sql', 'Pinned Migration 009 path mismatch');
  let cursor = base;
  for (const part of ['migrations', migration009Filename]) {
    cursor = path.join(cursor, part);
    assert(!(await lstat(cursor)).isSymbolicLink(), 'Migration 009 refuses symlinked paths');
  }
  const sql = await readFile(cursor, 'utf8');
  assert(checksum(sql) === migration009Checksum && migration009Checksum ===
    '2d6b9e6f4b8329d1bcd0816fd5166f2f3b3a1c4d25302d43ccd5b420d0b8e209', 'Migration 009 checksum mismatch');
  const statements = splitSql(sql);
  assert(statements.length === 2 && statements.every(statement => /^ALTER TABLE\b/i.test(statement)), 'Migration 009 must contain exactly two ALTER statements');
  const expected = [
    ['client_applications', 'company_address', 'varchar(255)'],
    ['client_applications', 'representative_first_name', 'varchar(160)'],
    ['client_applications', 'representative_middle_name', 'varchar(160)'],
    ['client_applications', 'representative_last_name', 'varchar(160)'],
    ['client', 'representative_first_name', 'varchar(160)'],
    ['client', 'representative_middle_name', 'varchar(160)'],
    ['client', 'representative_last_name', 'varchar(160)'],
  ];
  for (const [table, column, type] of expected) {
    const expectedClause = `add column ${column} ${type} null`.toLowerCase();
    const tableSql = statements.find(statement => new RegExp('^ALTER\\s+TABLE\\s+`?' + table + '`?(?:\\s|$)', 'i').test(statement))
      ?.replace(/\s+/g, ' ').toLowerCase() ?? '';
    assert(tableSql.split(expectedClause).length === 2 && migration009Columns.some(item => item.table === table && item.column === column && item.type === type),
      `Migration 009 SQL contract mismatch: ${table}.${column}`);
  }
  return { file: migration009Path, checksum: migration009Checksum, statements };
}

export function validateSharedTarget(env, identity, t) {
  assert(env.DB_HOST === t.host && String(env.DB_PORT) === String(t.port) && env.DB_NAME === t.database,
    'Shared Phase 2 endpoint mismatch');
  assert(typeof env.DB_MIGRATION_USER === 'string' && /^[A-Za-z0-9_$.-]{1,80}$/.test(env.DB_MIGRATION_USER),
    'An explicitly configured migration account is required');
  assert(env.DB_TLS_SERVER_NAME === t.tlsName, 'Shared Phase 2 TLS identity mismatch');
  assert(identity?.name === t.database && identity.version === t.version && identity.serverUuid === t.serverUuid,
    'Shared Phase 2 database identity mismatch');
  assert(typeof identity.account === 'string' && identity.account.startsWith(`${env.DB_MIGRATION_USER}@`),
    'Authenticated account does not match the explicitly configured migration identity');
}

function parseGrantRows(rows) {
  const grants = [];
  for (const row of rows) {
    const text = String(Object.values(row ?? {})[0] ?? '');
    const match = /^GRANT\s+(.+?)\s+ON\s+(.+?)\s+TO\s+/i.exec(text);
    if (match) grants.push({ privileges: match[1].split(/,\s*/), scope: match[2] });
  }
  return grants;
}

function scopeCovers(scope, table) {
  const db = quote(shared009Schema);
  const t = quote(table);
  return scope === '*.*' || scope === `${db}.*` || scope === `${db}.${t}`;
}

export function checkMigrationPrivileges(directRows, effectiveRows, historyExists = true) {
  const grants = [...parseGrantRows(directRows), ...parseGrantRows(effectiveRows)];
  const has = (privilege, table) => grants.some(grant => scopeCovers(grant.scope, table) &&
    (grant.privileges.includes('ALL PRIVILEGES') || grant.privileges.includes(privilege)));
  const required = [
    ...['client_applications', 'client'].flatMap(table => ['ALTER', 'CREATE', 'INSERT'].map(privilege => [privilege, table])),
    ...(historyExists ? [['SELECT', history], ['INSERT', history], ['UPDATE', history]] : []),
  ];
  const missing = required.filter(([privilege, table]) => !has(privilege, table)).map(([privilege, table]) => `${privilege} on ${table}`);
  return { sufficient: missing.length === 0, missing };
}

const historyColumns = [
  ['file','varchar(255)','NO','PRI','ascii','ascii_bin',null,''],
  ['checksum','char(64)','NO','','ascii','ascii_general_ci',null,''],
  ['state',"enum('applying','applied','failed')",'NO','','utf8mb4',null,null,''],
  ['method',"enum('execute','baseline')",'NO','','utf8mb4',null,null,''],
  ['started_at','datetime(3)','NO','',null,null,'CURRENT_TIMESTAMP(3)','DEFAULT_GENERATED'],
  ['applied_at','datetime(3)','YES','',null,null,null,''],
  ['error_code','varchar(80)','YES','','utf8mb4',null,null,''],
];

function assertHistory(table, columns) {
  assert(table?.tableType === 'BASE TABLE' && table.engine === 'InnoDB', 'Canonical migration history table is missing or incompatible');
  assert(columns.length === historyColumns.length, 'Canonical migration history column set is incompatible');
  for (const [index, [column,type,nullable,key,charset,collation,defaultValue,extra]] of historyColumns.entries()) {
    const actual = columns.find(item => item.columnName === column);
    assert(actual && actual.columnType.toLowerCase() === type && actual.nullable === nullable &&
      (actual.columnKey ?? '') === key && (charset == null || actual.charset === charset) &&
      (collation == null || actual.collation === collation) && (actual.defaultValue ?? null) === defaultValue &&
      (actual.extra ?? '') === extra && Number(actual.position) === index + 1 && !(actual.generationExpression ?? ''),
    `Canonical migration history column is incompatible: ${column}`);
  }
}

function assertRegistrationSchema(tables, columns) {
  for (const name of ['client_applications','client']) {
    const table = tables.find(item => item.tableName === name);
    assert(table?.tableType === 'BASE TABLE' && table.engine === 'InnoDB' &&
      table.tableCollation === 'utf8mb4_unicode_ci', `Migration target table is incompatible: ${name}`);
  }
  const byName = new Map(columns.map(item => [`${item.tableName}.${item.columnName}`, item]));
  for (const [table,column,type,nullable] of [
    ['client_applications','company_name','varchar(200)','NO'],
    ['client_applications','contact_person','varchar(160)','NO'],
    ['client','contact_person','varchar(160)','YES'],
  ]) {
    const actual = byName.get(`${table}.${column}`);
    assert(actual?.columnType === type && actual.nullable === nullable && actual.defaultValue == null &&
      !(actual.extra ?? '') && !(actual.generationExpression ?? '') && actual.charset === 'utf8mb4' &&
      actual.collation === 'utf8mb4_unicode_ci', `Migration anchor is incompatible: ${table}.${column}`);
  }
  let present = 0;
  for (const [table,column,type] of [
    ['client_applications','company_address','varchar(255)'],
    ['client_applications','representative_first_name','varchar(160)'],
    ['client_applications','representative_middle_name','varchar(160)'],
    ['client_applications','representative_last_name','varchar(160)'],
    ['client','representative_first_name','varchar(160)'],
    ['client','representative_middle_name','varchar(160)'],
    ['client','representative_last_name','varchar(160)'],
  ]) {
    const actual = byName.get(`${table}.${column}`);
    if (actual) present++;
    if (actual) assert(actual.columnType === type && actual.nullable === 'YES' &&
      actual.defaultValue == null && !(actual.extra ?? '') && !(actual.generationExpression ?? '') &&
      actual.charset === 'utf8mb4' && actual.collation === 'utf8mb4_unicode_ci',
    `Migration 009 column definition mismatch: ${table}.${column}`);
  }
  assert(present === 0 || present === 7, 'Migration 009 schema is partial; manual reconciliation required');
  if (present === 7) {
    for (const spec of migration009Columns) {
      const actual = byName.get(`${spec.table}.${spec.column}`);
      const anchor = byName.get(`${spec.table}.${spec.after}`);
      assert(anchor && Number(actual.position) === Number(anchor.position) + 1,
        `Migration 009 column position mismatch: ${spec.table}.${spec.column}`);
    }
  }
  return present === 7 ? 'applied' : 'absent';
}

async function inspect(db, env, target, { grants = true, allowApplyingPostcondition = false } = {}) {
  const [[identity]] = await db.query(`SELECT DATABASE() AS name,VERSION() AS version,@@server_uuid AS serverUuid,
    CURRENT_USER() AS account,@@SESSION.sql_mode AS sqlMode`);
  validateSharedTarget(env, identity, target);
  assert(/(?:^|,)\s*(?:STRICT_TRANS_TABLES|STRICT_ALL_TABLES)\s*(?:,|$)/i.test(identity.sqlMode), 'Strict SQL mode is not enabled');
  const [tables] = await db.query(`SELECT TABLE_NAME AS tableName,TABLE_TYPE AS tableType,ENGINE AS engine,TABLE_COLLATION AS tableCollation
    FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?,?)`,
  ['client_applications','client',history]);
  const [columns] = await db.query(`SELECT TABLE_NAME AS tableName,COLUMN_NAME AS columnName,COLUMN_TYPE AS columnType,
    IS_NULLABLE AS nullable,ORDINAL_POSITION AS position,COLUMN_DEFAULT AS defaultValue,EXTRA AS extra,
    GENERATION_EXPRESSION AS generationExpression,CHARACTER_SET_NAME AS charset,COLLATION_NAME AS collation,COLUMN_KEY AS columnKey
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN (?,?,?) ORDER BY TABLE_NAME,ORDINAL_POSITION`,
  ['client_applications','client',history]);
  const schema = assertRegistrationSchema(tables, columns);
  const historyTable = tables.find(item => item.tableName === history);
  // Never bootstrap an empty canonical ledger: the normal runner needs a
  // reconciled full baseline, and earlier/protected history must not be invented.
  let record = null;
  if (historyTable) {
    assertHistory(historyTable, columns.filter(item => item.tableName === history));
    const [rows] = await db.execute(`SELECT \`file\`,\`checksum\`,\`state\`,\`method\`,\`applied_at\`,\`error_code\`
      FROM ${quote(history)} WHERE \`file\`=?`, [migration009Path]);
    assert(rows.length <= 1, 'Duplicate Migration 009 history records');
    record = rows[0] ?? null;
  }
  let migrationState = historyTable ? 'pending' : 'absent';
  if (record) {
    assert(record.checksum === migration009Checksum && record.method === 'execute', 'Migration 009 history checksum or method mismatch');
    assert(['applying','applied','failed'].includes(record.state), 'Migration 009 history state is invalid');
    assert(record.state === 'applied' ||
      (allowApplyingPostcondition && record.state === 'applying' && schema === 'applied'),
    `Migration 009 history is ${record.state}; manual reconciliation required`);
    if (record.state === 'applied') assert(record.applied_at != null && record.error_code == null && schema === 'applied', 'Applied history does not match exact schema');
    if (record.state !== 'applied') migrationState = record.state;
    else migrationState = 'applied';
  } else if (historyTable) {
    assert(schema === 'absent', 'Migration 009 columns exist without an applied history record');
  } else if (schema === 'applied') migrationState = 'missing_record_schema_present';
  let privilegeStatus = { sufficient: false, missing: ['privileges not inspected'] };
  if (grants) {
    const [direct] = await db.query('SHOW GRANTS FOR CURRENT_USER()');
    const [roles] = await db.query(`SELECT ROLE_NAME AS roleName,ROLE_HOST AS roleHost FROM information_schema.ENABLED_ROLES`);
    let effective = direct;
    if (roles.length) {
      const roleList = roles.map(role => `${sqlString(role.roleName)}@${sqlString(role.roleHost)}`).join(',');
      const [roleGrants] = await db.query(`SHOW GRANTS FOR CURRENT_USER() USING ${roleList}`);
      effective = roleGrants;
    }
    privilegeStatus = checkMigrationPrivileges(direct, effective, Boolean(historyTable));
  }
  return { identity, schema, history: migrationState, historyExists: Boolean(historyTable), privileges: privilegeStatus };
}

export async function inspectSharedMigration009(db, env, command, base = root, options = {}) {
  assert(command === 'preflight-009-shared' || command === 'status-009-shared', 'Read-only shared Migration 009 command required');
  const target = approvedTarget(options);
  await verifySharedMigration009Contract(base);
  (options.verifyPeer ?? verifyPhase2Peer)(db.connection?.stream, target.tlsName);
  const details = await inspect(db, env, target);
  const pending = details.schema === 'absent' && details.history === 'pending';
  const applied = details.schema === 'applied' && details.history === 'applied';
  const ready = details.historyExists && details.privileges.sufficient &&
    (pending || (command === 'status-009-shared' && applied));
  return { command, readOnly: true, target: { host: target.host, port: target.port,
    database: details.identity.name, version: details.identity.version, serverUuid: details.identity.serverUuid,
    account: details.identity.account, tlsAuthorized: true, strictSqlMode: true },
  migration: { file: migration009Path, checksum: migration009Checksum, schema: details.schema,
    history: details.history, canonicalHistoryTablePresent: details.historyExists },
  privileges: details.privileges, ready };
}

export async function deploySharedMigration009(db, env, base = root, options = {}) {
  assert(options.confirmation === migration009Filename, 'Explicit Migration 009 confirmation is required');
  assert(options.backupReady === true, 'Explicit verified-backup readiness confirmation is required');
  assert(options.maintenanceApproved === true, 'Explicit maintenance coordination confirmation is required');
  const target = approvedTarget(options);
  const contract = await verifySharedMigration009Contract(base);
  (options.verifyPeer ?? verifyPhase2Peer)(db.connection?.stream, target.tlsName);
  const [[identity]] = await db.query(`SELECT DATABASE() AS name,VERSION() AS version,@@server_uuid AS serverUuid,
    CURRENT_USER() AS account,@@SESSION.sql_mode AS sqlMode`);
  validateSharedTarget(env, identity, target);
  assert(/(?:^|,)\s*(?:STRICT_TRANS_TABLES|STRICT_ALL_TABLES)\s*(?:,|$)/i.test(identity.sqlMode), 'Strict SQL mode is not enabled');
  const [[lock]] = await db.execute('SELECT GET_LOCK(?,10) AS acquired', [lockName]);
  assert(Number(lock.acquired) === 1, 'Migration lock unavailable after bounded 10 second wait');
  let markedApplying = false;
  let statementIndex = 0;
  try {
    const before = await inspect(db, env, target);
    assert(before.privileges.sufficient, `Migration privileges insufficient: ${before.privileges.missing.join(', ')}`);
    if (before.history === 'applied') return { alreadyApplied: true, schema: before.schema, history: before.history };
    assert(before.historyExists, 'Canonical migration history table is absent or not visible; reconcile the full migration baseline before Migration 009.');
    assert(before.schema === 'absent' && before.history === 'pending', 'Deployment requires all seven columns absent and no unresolved history');
    const [insert] = await db.execute(`INSERT INTO ${quote(history)} (\`file\`,\`checksum\`,\`state\`,\`method\`) VALUES (?,?,'applying','execute')`,
      [migration009Path, migration009Checksum]);
    assert(insert.affectedRows === 1 && !insert.warningStatus, 'Applying history marker was not recorded');
    await db.commit();
    markedApplying = true;
    for (const [index, statement] of contract.statements.entries()) {
      statementIndex = index + 1;
      const [result] = await db.query(statement);
      assert(!result?.warningStatus, 'Migration 009 DDL returned a warning');
    }
    const post = await inspect(db, env, target, { grants: true, allowApplyingPostcondition: true });
    assert(post.schema === 'applied', 'Migration 009 exact postcondition verification failed');
    const [update] = await db.execute(`UPDATE ${quote(history)} SET \`state\`='applied',\`applied_at\`=UTC_TIMESTAMP(3),\`error_code\`=NULL
      WHERE \`file\`=? AND \`checksum\`=? AND \`method\`='execute' AND \`state\`='applying' AND \`applied_at\` IS NULL`,
    [migration009Path, migration009Checksum]);
    assert(update.affectedRows === 1 && !update.warningStatus, 'Applied history marker was not recorded');
    await db.commit();
    const final = await inspect(db, env, target);
    assert(final.schema === 'applied' && final.history === 'applied' && final.privileges.sufficient, 'Final schema/history verification failed');
    return { alreadyApplied: false, schema: final.schema, history: final.history, checksum: migration009Checksum };
  } catch (error) {
    await db.rollback().catch(() => {});
    if (markedApplying) {
      await db.execute(`UPDATE ${quote(history)} SET \`state\`='failed',\`error_code\`=? WHERE \`file\`=? AND \`checksum\`=? AND \`state\`='applying'`,
        [String(error.code ?? 'MIGRATION_009_FAILURE').slice(0,80), migration009Path, migration009Checksum])
        .then(() => db.commit()).catch(() => {});
    }
    throw new Error(`Shared Migration 009 stopped at ${markedApplying ? `statement ${statementIndex || 'post-marker'}` : 'preflight'}; MySQL DDL may be partially applied and is not transactionally reversible. No automatic retry; administrator reconciliation required. ${error.message}`);
  } finally {
    await db.execute('SELECT RELEASE_LOCK(?)', [lockName]).catch(() => {});
  }
}

export async function verifySharedCa(ca, target) {
  const actual = createHash('sha256').update(ca).digest('hex');
  assert(actual === target.caSha256, 'Approved shared Phase 2 CA fingerprint mismatch');
  return true;
}
