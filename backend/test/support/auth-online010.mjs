import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from '@playwright/test';
import { instant010Statements, verify010Sql } from '../../../database/preflight-010-socket.mjs';
import { migration009Checksum, migration009Filename } from '../../../database/migration-009-contract.mjs';
import { phase2Part1Files, phase2History, readPhase2Metadata } from '../../../database/migration-phase2.mjs';
import { inspect009AllowlistedLedger } from '../../../database/migration-009-extension-ledger.mjs';
import { authRequest } from './auth-cross-module-browser.mjs';
import { seedAuthCrossModuleOrder } from './auth-cross-module-fixture.mjs';
import { runLiveAuth } from './auth-disposable-live.mjs';

const lock = 'enterflow:phase2:enterflow_phase2_db';
const file = '010_client_address_components.sql';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const quote = name => {
  assert.match(name, /^[a-z0-9_]+$/);
  return `\`${name}\``;
};
const pass = message => console.log('ONLINE_010_PASS ' + message);
const mysql = ['--no-defaults', '--no-login-paths', '--protocol=socket', '--user=root'];
const dump = ['--single-transaction', '--quick', '--skip-lock-tables', '--skip-add-locks', '--skip-add-drop-table',
  '--no-tablespaces', '--set-gtid-purged=OFF', '--hex-blob', '--default-character-set=utf8mb4',
  '--skip-comments', '--order-by-primary', '--complete-insert', '--skip-extended-insert'];
const prior = [...phase2Part1Files, [migration009Filename, migration009Checksum]];
const allowedNames = prior.map(([name]) => "'" + name + "'").join(',');

function command(exe, args, { input, env = process.env, timeout = 60000, outputLimit = 8 * 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(exe, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], timeout });
    const output = [];
    let size = 0;
    let errors = '';
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > outputLimit) child.kill();
      else output.push(chunk);
    });
    child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4096); });
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => {
      const sqlCode = errors.match(/ERROR (\d{4})/)?.[1];
      if (code !== 0 || errors) reject(Object.assign(new Error(`Disposable ${path.basename(exe)} command failed (${code})`), { sqlCode }));
      else resolve(Buffer.concat(output));
    });
    child.stdin.end(input);
  });
}

function rowEvidence(bytes, tables) {
  const rows = new Map(tables.map(table => [table, []]));
  for (const line of bytes.toString('utf8').split(/\r?\n/)) {
    if (!line.startsWith('INSERT INTO ')) continue;
    const name = /^INSERT INTO \`([a-z0-9_]+)\` /.exec(line)?.[1];
    assert.ok(rows.has(name) && line.endsWith(';'), 'Unexpected row in single-row backup');
    rows.get(name).push(line);
  }
  return Object.fromEntries([...rows].map(([name, entries]) => [
    name, { count: entries.length, digest: hash(entries.join('\n')) },
  ]));
}

export { dump as onlineDumpArgs, mysql as mysqlSocketArgs, rowEvidence as onlineRowEvidence };

export async function runOnline010(options) {
  const legacy = await mkdtemp(path.resolve('.vite', 'online010-legacy-'));
  try {
    const safeDirectory = process.cwd().replaceAll('\\', '/');
    const git = args => command('git', ['-c', 'safe.directory=' + safeDirectory, ...args], { outputLimit: 24 * 1024 * 1024 });
    const requested = process.env.AUTH_LEGACY_APP_REVISION;
    if (requested) assert.match(requested, /^[a-f0-9]{40}$/);
    const revision = (await git(['rev-parse', '--verify', (requested ?? 'HEAD') + '^{commit}'])).toString().trim();
    assert.match(revision, /^[a-f0-9]{40}$/);
    const source = await git(['archive', revision, 'backend/src', 'shared', 'src', 'index.html', 'vite.config.ts', 'config', 'package.json']);
    await command('tar', ['-xf', '-', '-C', legacy], { input: source });
    await runLiveAuth({ ...options, browser: true, frontendRoot: legacy, serverEntry: path.join(legacy, 'backend/src/server.js'),
      browserSuite: live => exerciseOnline010({ ...options, ...live, revision }) });
  } finally {
    await rm(legacy, { recursive: true, force: true });
  }
}

async function exerciseOnline010({ admin, runtime, attest, database, containerId, cli, rootPassword, origin, password, runId, revision, storageDir }) {
  assert.match(database, /^enterflow_it_[a-f0-9]{16}$/);
  const checksum = await verify010Sql();
  const statements = await instant010Statements();
  const browser = await chromium.launch({ headless: true, executablePath: process.env.ENTERFLOW_TEST_CHROMIUM });
  const runMysql = (exe, args, input) => command(cli,
    ['--context', 'desktop-linux', 'exec', '-i', '-e', 'MYSQL_PWD', containerId, exe, ...mysql, ...args],
    { input, env: { ...process.env, MYSQL_PWD: rootPassword } });
  let locked = false;
  let backupLocked = false;
  let blocker = false;
  let selected = null;
  let stopWrites = false;
  let writer;
  const activity = [];
  async function page() {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const p = await context.newPage();
    await p.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await p.routeWebSocket('**/*', socket => socket.close());
    await p.goto(origin);
    return p;
  }
  async function api(p, url, options, status = 200) {
    const response = await authRequest(p, url, options);
    assert.equal(response.status, status, url);
    return response.data;
  }
  async function register(p, suffix, throughForm = false) {
    const username = `online_${runId}_${suffix}`;
    const companyAddress = `Synthetic legacy address ${suffix}`;
    const registration = {
      companyName: `Online 010 ${runId} ${suffix}`, companyAddress, representativeFirstName: 'Online',
      representativeLastName: 'Fixture', email: username + '@registration-fixture.enterflow-qa.dev', username, password,
    };
    if (throughForm) {
      await p.getByRole('button', { name: /New client\? Apply/ }).click();
      const fields = {
        'registration-company': registration.companyName, 'registration-province': 'Metro Manila',
        'registration-city': 'Quezon City', 'registration-barangay': 'San Isidro',
        'registration-zip': '0123', 'registration-street': companyAddress,
        'registration-first-name': registration.representativeFirstName, 'registration-last-name': registration.representativeLastName,
        'registration-username': username, 'login-identifier': registration.email,
        'login-password': password, 'confirm-password': password,
      };
      for (const [id, value] of Object.entries(fields)) await p.locator('#' + id).fill(value);
      const [response] = await Promise.all([
        p.waitForResponse(response => new URL(response.url()).pathname === '/api/auth/register' && response.request().method() === 'POST'),
        p.getByRole('button', { name: 'Submit registration' }).click(),
      ]);
      assert.equal(response.status(), 201);
      const sent = response.request().postDataJSON();
      assert.ok(!Object.hasOwn(sent, 'industry') && !Object.hasOwn(sent, 'addressComponents'));
      registration.companyAddress = companyAddress + ', San Isidro, Quezon City, Metro Manila 0123';
      assert.equal(sent.companyAddress, registration.companyAddress);
    } else {
      await api(p, '/api/auth/register', { method: 'POST', body: registration }, 201);
    }
    const [[app]] = await runtime.execute('SELECT CAST(application_id AS CHAR) id,company_address address FROM client_applications WHERE username=?', [username]);
    assert.equal(app.address, registration.companyAddress);
    return { username, app };
  }
  async function assertLock() {
    await attest(selected);
    const [[row]] = await admin.execute('SELECT IS_USED_LOCK(?)=CONNECTION_ID() AS owned', [lock]);
    assert.equal(Number(row.owned), 1);
  }
  try {
    const client = await page();
    const { username, app } = await register(client, 'initial');
    const operator = await page();
    await api(operator, '/api/auth/login', { method: 'POST', body: { identifier: 'admin_' + runId, password, portal: 'staff' } });
    const approval = await api(operator, '/api/client-applications/' + app.id + '/approve', { method: 'POST', body: {} });
    await api(client, '/api/auth/login', { method: 'POST', body: { identifier: username, password, portal: 'client' } });
    const url = '/api/client/profile';
    assert.equal((await api(client, url)).addressLine1, app.address);
    const order = await seedAuthCrossModuleOrder(runtime, { runId, storageDir, username });

    await attest(null);
    await admin.query(`USE ${quote(database)}`);
    selected = database;
    await admin.query(`CREATE TABLE ${quote(phase2History)} (file VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,checksum CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,state ENUM('applying','applied','failed') NOT NULL,started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),applied_at DATETIME(3) NULL,error_code VARCHAR(80) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    for (const [index, [name, digest]] of prior.entries()) {
      const at = `2020-01-01 00:00:0${index}.000`;
      await admin.execute(`INSERT INTO ${quote(phase2History)}(file,checksum,state,started_at,applied_at) VALUES (?,?,'applied',?,?)`, [name, digest, at, at]);
    }
    const [[acquired]] = await admin.execute('SELECT GET_LOCK(?,0) acquired', [lock]);
    assert.equal(Number(acquired.acquired), 1);
    locked = true;
    await admin.query("SET SESSION time_zone='+00:00', lock_wait_timeout=2");
    const ledger = async () => (await admin.query(`SELECT file,checksum,state,started_at,applied_at,error_code FROM ${quote(phase2History)} WHERE file IN (${allowedNames}) ORDER BY file`))[0];
    const originalLedger = await ledger();
    assert.deepEqual(await inspect009AllowlistedLedger(admin, 'applied'), { state: 'applied', total: 7 });

    writer = (async () => {
      for (let i = 1; !stopWrites; i++) {
        const phone = '010-' + i;
        const started = Date.now();
        const patched = await api(client, url, { method: 'PATCH', body: { phone } });
        assert.equal(patched.phone, phone);
        const profile = await api(client, url);
        assert.equal(profile.phone, phone);
        assert.equal(profile.addressLine1, app.address);
        activity.push({ started, finished: Date.now(), phone });
        await delay(5);
      }
    })();
    writer.catch(() => {});
    async function waitForWrite(count) {
      for (let tries = 0; activity.length < count && tries < 300; tries++) {
        await Promise.race([delay(20), writer.then(() => { throw Error('Writer stopped early'); })]);
      }
      assert.ok(activity.length >= count, 'No application write committed');
    }
    await waitForWrite(1);
    await assertLock();
    await admin.query('LOCK INSTANCE FOR BACKUP');
    backupLocked = true;
    await assert.rejects(runMysql('mysql', ['--batch', '--skip-reconnect',
      '--execute=SET SESSION lock_wait_timeout=2; CREATE TABLE online010_backup_lock_probe (id INT PRIMARY KEY)', database]),
    { sqlCode:'1205' });
    const sourceSchema = await readPhase2Metadata(admin);
    const triggerSettings = () => admin.query(`SELECT TRIGGER_NAME,DEFINER,SQL_MODE,CHARACTER_SET_CLIENT,
      COLLATION_CONNECTION,DATABASE_COLLATION FROM information_schema.TRIGGERS
      WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME`).then(([rows]) => rows);
    const sourceTriggers = await triggerSettings();
    const orderedMetadata = schema => Object.fromEntries(Object.entries(schema).map(([key, rows]) =>
      [key, rows.map(row => JSON.stringify(row)).sort()]));
    const tables = sourceSchema.tables.map(row => row.table).filter(name => name !== phase2History).sort();
    assert.equal(tables.length, 45);
    assert.equal(sourceSchema.triggers.length, 47);
    assert.ok(sourceSchema.tables.every(table => table.engine === 'InnoDB'));
    const captureStarted = Date.now();
    const applicationSql = await runMysql('mysqldump', [...dump, '--routines', '--events', '--triggers', database, ...tables]);
    const ledgerSql = await runMysql('mysqldump', [...dump, '--skip-triggers', `--where=file IN (${allowedNames})`, database, phase2History]);
    const captured = Date.now();
    await assertLock();
    assert.deepEqual(await ledger(), originalLedger);
    await admin.query('UNLOCK INSTANCE');
    backupLocked = false;
    const hashes = [hash(applicationSql), hash(ledgerSql)];
    const applicationRows = rowEvidence(applicationSql, tables);
    const ledgerRows = rowEvidence(ledgerSql, [phase2History]);
    assert.equal(ledgerRows[phase2History].count, 7);
    assert.ok(applicationRows.client.count > 0);
    assert.ok(activity.some(entry => entry.finished >= captureStarted && entry.finished <= captured), 'Capture did not overlap a committed application write');
    pass('application and allowlisted ledger captured while legacy API writes committed under the DDL-exclusion lock');

    const restore = database + '_restore';
    await attest(selected);
    const [[collation]] = await admin.query("SELECT @@character_set_database AS charset,@@collation_database AS collation");
    await admin.query(`CREATE DATABASE ${quote(restore)} CHARACTER SET ${quote(collation.charset)} COLLATE ${quote(collation.collation)}`);
    for (const [index, bytes] of [applicationSql, ledgerSql].entries()) {
      assert.equal(hash(bytes), hashes[index]);
      await assertLock();
      await runMysql('mysql', ['--batch', '--binary-mode', '--skip-reconnect', restore], bytes);
    }
    await admin.query(`USE ${quote(restore)}`);
    selected = restore;
    await assertLock();
    assert.deepEqual(orderedMetadata(await readPhase2Metadata(admin)), orderedMetadata(sourceSchema));
    assert.deepEqual(await triggerSettings(), sourceTriggers);
    assert.deepEqual(await ledger(), originalLedger);
    assert.deepEqual(await inspect009AllowlistedLedger(admin, 'applied'), { state: 'applied', total: 7 });
    const restoredApplication = await runMysql('mysqldump', [...dump, '--skip-triggers', '--no-create-info', restore, ...tables]);
    const restoredLedger = await runMysql('mysqldump', [...dump, '--skip-triggers', '--no-create-info', `--where=file IN (${allowedNames})`, restore, phase2History]);
    assert.deepEqual(rowEvidence(restoredApplication, tables), applicationRows);
    assert.deepEqual(rowEvidence(restoredLedger, [phase2History]), ledgerRows);
    const [[consistent]] = await admin.execute(`SELECT c.phone,
      (SELECT COUNT(*) FROM audit_event a WHERE a.subject_type='client' AND a.subject_id=c.client_id
        AND a.action='client.profile.updated') AS updates FROM client c WHERE c.client_id=?`, [approval.clientId]);
    assert.ok(Number(consistent.updates) > 0);
    assert.equal(consistent.phone, '010-' + consistent.updates, 'Snapshot split an application write from its audit event');
    pass('isolated restore matches dump hashes, schema, 47 triggers, per-table digests, seven ledger records and the profile/audit snapshot witness');
    await admin.query(`USE ${quote(database)}`);
    selected = database;

    await assertLock();
    await admin.execute(`INSERT INTO ${quote(phase2History)} (file,checksum,state) VALUES (?,?,'applying')`, [file, checksum]);
    const state = async () => (await admin.execute(`SELECT checksum,state,applied_at FROM ${quote(phase2History)} WHERE file=?`, [file]))[0][0];
    const additions = async () => (await admin.query(`SELECT TABLE_NAME tbl,COLUMN_NAME col,COLUMN_TYPE type,IS_NULLABLE nullable,COLUMN_DEFAULT def
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
      AND ((TABLE_NAME='client_applications' AND COLUMN_NAME IN ('address_components','industry'))
        OR (TABLE_NAME='client' AND COLUMN_NAME IN ('province','city_municipality','barangay'))) ORDER BY tbl,col`))[0];
    const innodb = async () => (await admin.execute(`SELECT NAME AS name,TABLE_ID AS tableId,TOTAL_ROW_VERSIONS AS versions
      FROM information_schema.INNODB_TABLES WHERE NAME IN (?,?) ORDER BY NAME`, [database+'/client',database+'/client_applications']))[0];
    const originalTables = await innodb();
    assert.equal(originalTables.length, 2);
    const ddl = async statement => {
      await assertLock();
      const [result] = await admin.query(statement);
      assert.equal(result.warningStatus, 0, 'Unexpected INSTANT DDL warning');
    };
    const applyStarted = Date.now();
    await ddl(statements[0]);
    const first = [
      { tbl:'client_applications', col:'address_components', type:'json', nullable:'YES', def:null },
      { tbl:'client_applications', col:'industry', type:'varchar(120)', nullable:'YES', def:null },
    ];
    assert.deepEqual(await additions(), first);

    await runtime.query('START TRANSACTION READ ONLY');
    blocker = true;
    await runtime.execute('SELECT client_id FROM client WHERE client_id=?', [approval.clientId]);
    const waitStarted = Date.now();
    await assert.rejects(ddl(statements[1]), { code: 'ER_LOCK_WAIT_TIMEOUT' });
    const waitEnded = Date.now();
    assert.ok(waitEnded - waitStarted < 4000, 'DDL metadata timeout exceeded the disposable bound');
    assert.deepEqual(await additions(), first);
    assert.deepEqual(await state(), { checksum, state:'applying', applied_at:null });
    await runtime.rollback();
    blocker = false;
    const during = await register(operator, 'partial');
    const [[partial]] = await runtime.execute('SELECT address_components,industry FROM client_applications WHERE application_id=?', [during.app.id]);
    assert.deepEqual(partial, { address_components:null, industry:null });
    assert.equal((await api(operator, '/api/client-applications/' + during.app.id + '/approve', { method:'POST', body:{} })).status, 'approved');
    pass('blocked second ALTER timed out, preserved applying marker and exact partial schema; old registration and approval still worked');

    // Test-only forward reconciliation after explicitly checking the marker and absence of the second ALTER.
    await ddl(statements[1]);
    const applyEnded = Date.now();
    assert.deepEqual(await additions(), [
      ...['barangay','city_municipality','province'].map(col => ({ tbl:'client', col, type:'varchar(255)', nullable:'YES', def:null })),
      ...first,
    ]);
    assert.deepEqual(await innodb(), originalTables.map(row => ({ ...row, versions:Number(row.versions)+1 })));
    assert.deepEqual(await ledger(), originalLedger);
    await assertLock();
    const [updated] = await admin.execute(`UPDATE ${quote(phase2History)} SET state='applied',applied_at=UTC_TIMESTAMP(3)
      WHERE file=? AND checksum=? AND state='applying' AND applied_at IS NULL AND error_code IS NULL`, [file, checksum]);
    assert.equal(updated.affectedRows, 1);
    assert.equal((await state()).state, 'applied');
    assert.ok(activity.some(entry => entry.started <= applyEnded && entry.finished >= applyStarted));
    await waitForWrite(activity.length + 1);
    assert.ok(activity.some(entry => entry.started <= waitEnded && entry.finished >= waitStarted), 'No application request overlapped the metadata wait');
    const after = await register(await page(), 'applied', true);
    const approvedAfter = await api(operator, '/api/client-applications/' + after.app.id + '/approve', { method:'POST', body:{} });
    assert.equal(approvedAfter.status, 'approved');
    const [[approvedLegacy]] = await runtime.execute('SELECT address_line1,industry FROM client WHERE client_id=?', [approvedAfter.clientId]);
    assert.deepEqual(approvedLegacy, { address_line1:after.app.address, industry:null });
    pass(`legacy browser and backend ${revision.slice(0,8)} submitted and approved an unchanged legacy form after both ALTERs`);
    stopWrites = true;
    await writer;
    const [[final]] = await runtime.execute('SELECT phone,address_line1,province,city_municipality,barangay FROM client WHERE client_id=?', [approval.clientId]);
    assert.deepEqual(final, { phone:activity.at(-1).phone, address_line1:app.address, province:null, city_municipality:null, barangay:null });
    const [[saved]] = await runtime.execute('SELECT place_of_delivery AS destination FROM quotation WHERE quotation_id=?', [order.quotation]);
    assert.equal(saved.destination, order.deliveryAddress);
    pass(`both checksum-pinned additions succeeded with ALGORITHM=INSTANT; old backend ${revision.slice(0,8)} completed concurrent reads and writes with durable read-back`);
  } finally {
    stopWrites = true;
    if (blocker) await runtime.rollback();
    try { await writer; }
    finally {
      try {
        if (locked) {
          if (backupLocked) await admin.query('UNLOCK INSTANCE');
          const [[release]] = await admin.execute('SELECT RELEASE_LOCK(?) released', [lock]);
          assert.equal(Number(release.released), 1);
        }
      } finally { await browser.close(); }
    }
  }
}
