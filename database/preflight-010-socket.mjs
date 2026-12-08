// Read-only operator check on the same pinned socket used for Migration 009.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { attestContainer } from './deploy-009-socket.mjs';
import { hiddenPassword } from './deploy-shared-phase2-migration009.mjs';
import { loadApproved009Target, shared009Schema, validateApproved009Target } from './migration-009-contract.mjs';
import { run009SharedSocket } from './migration-009-socket-adapter-candidate.mjs';
import { openDockerMysqlSocket } from './mysql-docker-socket-transport.mjs';
import { splitSql } from './migration-core.mjs';

const file = '010_client_address_components.sql';
const checksum = 'cd7c135e204ded0949cbae0f203f23230c7cc4f4cc5aa905b1930c1ed53a64f7';
const lock = "'enterflow:phase2:enterflow_phase2_db'";
const directory = new URL('./migrations/', import.meta.url);

async function reviewed010Statements() {
  const source = new URL(file, directory);
  assert.ok(!(await lstat(new URL('./migrations', import.meta.url))).isSymbolicLink() && (await lstat(source)).isFile(), 'Migration 010 file or directory is not regular');
  const sql = await readFile(source);
  assert.equal(createHash('sha256').update(sql).digest('hex'), checksum, 'Exact Migration 010 checksum mismatch');
  const statements = splitSql(sql.toString('utf8'));
  assert.deepEqual(statements.map(statement => statement.replace(/\s+/g, ' ')), [
    'ALTER TABLE client_applications ADD COLUMN address_components JSON NULL, ADD COLUMN industry VARCHAR(120) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL DEFAULT NULL',
    'ALTER TABLE client ADD COLUMN province VARCHAR(255) NULL, ADD COLUMN city_municipality VARCHAR(255) NULL, ADD COLUMN barangay VARCHAR(255) NULL',
  ]);
  return statements;
}

export async function verify010Sql() {
  await reviewed010Statements();
  return checksum;
}

export async function instant010Statements() {
  return (await reviewed010Statements()).map(statement => `${statement}, ALGORITHM=INSTANT`);
}

export async function preflight010Socket({ profile, docker, password }) {
  await verify010Sql();
  profile = validateApproved009Target('socket', profile);
  const open = () => {
    attestContainer(docker, profile);
    return openDockerMysqlSocket({ docker, container: profile.containerId, database: shared009Schema, password, timeoutMs: 60000 });
  };
  const prerequisite = await run009SharedSocket({ transport: open(), profile, mode: 'preflight' });
  assert.equal(prerequisite.state, 'applied', 'Migration 009 prerequisite does not match its applied contract');
  assert.equal(prerequisite.changed, false);
  const socket = open();
  password = undefined;
  let locked = false;
  let transaction = false;
  let failure;
  let instant;
  async function rows(sql) { return (await socket.query(sql)).map(line => JSON.parse(line)); }
  async function one(sql) {
    const result = await rows(sql);
    assert.equal(result.length, 1, 'Expected one metadata row');
    return result[0];
  }
  async function identity() {
    const row = await one("SELECT JSON_OBJECT('schema',DATABASE(),'uuid',@@server_uuid,'version',VERSION(),'account',CURRENT_USER(),'id',CONNECTION_ID(),'sqlMode',@@sql_mode,'foreignKeys',@@foreign_key_checks,'uniqueChecks',@@unique_checks)");
    assert.ok(row.schema === shared009Schema && row.uuid === profile.serverUuid &&
      row.version === '8.4.13' && row.account === 'root@localhost', 'Pinned shared socket identity mismatch');
    assert.ok(row.sqlMode.split(',').some(mode => ['STRICT_ALL_TABLES', 'STRICT_TRANS_TABLES'].includes(mode)) &&
      Number(row.foreignKeys) === 1 && Number(row.uniqueChecks) === 1, 'Unsafe SQL session enforcement');
    return Number(row.id);
  }
  try {
    const connection = await identity();
    const { acquired } = await one(`SELECT JSON_OBJECT('acquired',GET_LOCK(${lock},0))`);
    assert.equal(Number(acquired), 1, 'Phase 2 deployment lock unavailable');
    locked = true;
    const assertLock = async () => {
      assert.equal(await identity(), connection, 'Shared socket connection changed');
      const { owner } = await one(`SELECT JSON_OBJECT('owner',IS_USED_LOCK(${lock}))`);
      assert.equal(Number(owner), connection, 'Phase 2 deployment lock was lost');
    };
    await assertLock();
    await socket.query('SET SESSION lock_wait_timeout=2');
    await socket.query("SET SESSION time_zone='+00:00'");
    await socket.query('SET SESSION TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await socket.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY');
    transaction = true;
    const columns = await rows(`SELECT JSON_OBJECT('key',CONCAT(TABLE_NAME,'.',COLUMN_NAME),'type',COLUMN_TYPE,
      'nullable',IS_NULLABLE,'collation',COLLATION_NAME) FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='client_applications' AND COLUMN_NAME IN ('company_address','address_components','industry'))
      OR (TABLE_NAME='client' AND COLUMN_NAME IN ('address_line1','address_line2','city_province','zip_code','province','city_municipality','barangay','industry'))
      OR (TABLE_NAME='quotation' AND COLUMN_NAME='place_of_delivery'))`);
    const expected = { 'client_applications.company_address': 'varchar(255)', 'client.address_line1': 'varchar(255)',
      'client.address_line2': 'varchar(255)', 'client.city_province': 'varchar(160)', 'client.zip_code': 'varchar(20)',
      'client.industry': 'varchar(120)' };
    for (const [name, type] of Object.entries(expected)) {
      const column = columns.find(value => value.key === name);
      assert.ok(column?.type === type && column.nullable === 'YES' && column.collation === 'utf8mb4_unicode_ci',
        `Incompatible existing column ${name}`);
    }
    assert.equal(columns.length, Object.keys(expected).length + 1, 'Migration 010 columns already or partially present');
    assert.ok(columns.some(column => column.key === 'quotation.place_of_delivery'), 'Historical destination column missing');
    const { tracked } = await one(`SELECT JSON_OBJECT('tracked',COUNT(*)) FROM _enterflow_phase2_extension_history WHERE file='${file}'`);
    assert.equal(Number(tracked), 0, 'Migration 010 already tracked; reconcile before any action');

    const { pageSize } = await one("SELECT JSON_OBJECT('pageSize',@@innodb_page_size)");
    const tables = await rows(`SELECT JSON_OBJECT('table',t.TABLE_NAME,'engine',t.ENGINE,
      'rowFormat',i.ROW_FORMAT,'rowVersions',i.TOTAL_ROW_VERSIONS,'spaceType',i.SPACE_TYPE,'innodbColumns',i.N_COLS,
      'partitions',(SELECT COUNT(*) FROM information_schema.PARTITIONS p WHERE p.TABLE_SCHEMA=t.TABLE_SCHEMA
        AND p.TABLE_NAME=t.TABLE_NAME AND p.PARTITION_NAME IS NOT NULL),
      'fulltext',(SELECT COUNT(*) FROM information_schema.STATISTICS s WHERE s.TABLE_SCHEMA=t.TABLE_SCHEMA
        AND s.TABLE_NAME=t.TABLE_NAME AND s.INDEX_TYPE='FULLTEXT'))
      FROM information_schema.TABLES t JOIN information_schema.INNODB_TABLES i
        ON i.NAME=CONCAT(t.TABLE_SCHEMA,'/',t.TABLE_NAME)
      WHERE t.TABLE_SCHEMA=DATABASE() AND t.TABLE_NAME IN ('client','client_applications')`);
    const columnSizes = await rows(`SELECT JSON_OBJECT('table',TABLE_NAME,'count',COUNT(*),
      'inlineTextBytes',COALESCE(SUM(CASE
        WHEN DATA_TYPE IN ('varchar','varbinary') AND COLUMN_KEY <> 'PRI'
          THEN LEAST(CHARACTER_OCTET_LENGTH,255)
        WHEN DATA_TYPE IN ('char','varchar','binary','varbinary') THEN CHARACTER_OCTET_LENGTH
        WHEN DATA_TYPE IN ('text','tinytext','mediumtext','longtext','blob','tinyblob','mediumblob','longblob','json')
          THEN 40 ELSE 0 END),0))
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
        AND TABLE_NAME IN ('client','client_applications') GROUP BY TABLE_NAME`);
    assert.equal(tables.length, 2, 'Expected both InnoDB target tables');
    instant = tables.map(row => {
      const size = columnSizes.find(item => item.table === row.table);
      const app = row.table === 'client_applications';
      const addedColumns = app ? 2 : 3;
      const newInlineTextBytes = app ? 255 + 40 : 3 * 255;
      // Account for overflow storage of long, non-key values in Dynamic rows.
      // The server must still accept the exact ALGORITHM=INSTANT at apply time.
      const estimatedInlineBytes = Number(size?.inlineTextBytes) + newInlineTextBytes +
        (Number(size?.count) + addedColumns) * 32 + 128;
      assert.ok(row.engine === 'InnoDB' && row.rowFormat.toLowerCase() === 'dynamic' &&
        row.spaceType === 'Single' && Number(row.partitions) === 0 && Number(row.fulltext) === 0 &&
        Number(row.rowVersions) < 64 && Number(row.innodbColumns) + addedColumns <= 1022 &&
        Number(pageSize) === 16384 && estimatedInlineBytes < 8000,
        `Instant metadata screen failed: ${JSON.stringify({ ...row, pageSize, estimatedInlineBytes })}`);
      return { table: row.table, rowFormat: row.rowFormat, rowVersions: Number(row.rowVersions),
        innodbColumns: Number(row.innodbColumns), estimatedInlineBytes };
    });

    const { clients, applications, historical } = await one(`SELECT JSON_OBJECT(
      'clients',(SELECT COUNT(*) FROM client),
      'applications',(SELECT COUNT(*) FROM client_applications),
      'historical',(SELECT COUNT(*) FROM quotation WHERE place_of_delivery IS NOT NULL))`);
    assert.ok([clients, applications, historical].every(value => Number.isSafeInteger(Number(value))), 'Invalid record count result');
    await socket.query('ROLLBACK');
    transaction = false;
    await assertLock();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      if (transaction) await socket.query('ROLLBACK');
      if (locked) {
        const { released } = await one(`SELECT JSON_OBJECT('released',RELEASE_LOCK(${lock}))`);
        assert.equal(Number(released), 1, 'Phase 2 deployment lock release not attested');
      }
    } catch (error) {
      if (!failure) throw error;
    } finally {
      socket.close();
    }
  }
  return { state: 'pending', checksum, readOnly: true, changed: false, prerequisite: 'applied', lock: 'acquired and released', instant };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 2) throw new Error('Usage: node database/preflight-010-socket.mjs');
    const profile = await loadApproved009Target('socket', process.env.ENTERFLOW_009_SOCKET_TARGET_FILE);
    const docker = process.env.DOCKER_EXE || 'docker';
    await verify010Sql();
    attestContainer(docker, profile);
    console.log(JSON.stringify(await preflight010Socket({ profile, docker, password: await hiddenPassword('root@localhost') })));
  } catch (error) {
    console.error('010 preflight stopped: ' + (error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] : error.message));
    process.exitCode = 1;
  }
}
