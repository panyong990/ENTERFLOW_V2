// Migration 009 extension-stream socket state machine. Shared deployment is
// pinned separately from the independently attested disposable test path.
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { isProtected009Server, shared009Schema, validateApproved009Target } from './migration-009-contract.mjs';

const LOCK = 'enterflow:phase2:enterflow_phase2_db';
const HISTORY = '_enterflow_phase2_extension_history';
const FILE009 = '009_client_registration_profile.sql';
const LEDGER_SELECT = `SELECT file,checksum,state,started_at,applied_at,error_code FROM \`${HISTORY}\` WHERE file=?`;
const fail = message => { throw new Error(message); };
const requireThat = (condition, message) => { if (!condition) fail(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function literal(value) {
  requireThat(typeof value === 'string' && /^[A-Za-z0-9_.:+-]+$/.test(value), 'Unsafe SQL literal');
  return `'${value}'`;
}
function jsonRows(lines) {
  requireThat(Array.isArray(lines), 'Invalid socket response');
  return lines.map(line => {
    const row = JSON.parse(line);
    requireThat(row && typeof row === 'object' && !Array.isArray(row), 'Invalid JSON row');
    return row;
  });
}
async function one(transport, sql) {
  const rows = jsonRows(await transport.query(sql));
  requireThat(rows.length === 1, 'Expected one JSON row');
  return rows[0];
}
function validateTarget(target) {
  requireThat(target && /^enterflow_it_[a-z0-9_]+$/.test(target.schema) && target.schema.length <= 64,
    'Disposable schema required');
  requireThat(typeof target.serverUuid === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(target.serverUuid), 'Expected disposable UUID required');
  requireThat(!isProtected009Server(target.serverUuid), 'Known shared server refused');
}
function allowedFiles(part1) {
  requireThat(Array.isArray(part1) && part1.length === 6, 'Unexpected Phase 2 baseline length');
  for (const [index, [name, checksum]] of part1.entries()) {
    requireThat(new RegExp(`^00${index + 1}_[a-zA-Z0-9_]+\\.sql$`).test(name) && /^[0-9a-f]{64}$/.test(checksum), 'Unexpected baseline key or checksum');
  }
  return new Set([...part1.map(([name]) => name), FILE009]);
}
async function ledgerRow(transport, allowed, file) {
  requireThat(allowed.has(file), 'Non-allowlisted ledger key refused');
  // DATE_FORMAT preserves milliseconds and the connection is explicitly UTC.
  const sql = `SELECT JSON_OBJECT('file',file,'checksum',checksum,'state',state,` +
    `'started_at',DATE_FORMAT(started_at,'%Y-%m-%dT%H:%i:%s.%fZ'),` +
    `'applied_at',DATE_FORMAT(applied_at,'%Y-%m-%dT%H:%i:%s.%fZ'),` +
    `'error_code',error_code) FROM \`${HISTORY}\` WHERE file=${literal(file)}`;
  const rows = jsonRows(await transport.query(sql));
  requireThat(rows.length <= 1, 'Duplicate ledger key');
  return rows;
}
function socketDb(transport, allowed) {
  return Object.freeze({
    async query(sql) {
      if (/^SELECT JSON_OBJECT\(/i.test(sql)) {
        // readPhase2Metadata uses JSON_OBJECT(... ) AS metadata. Keep its mysql2 shape.
        return [jsonRows(await transport.query(sql)).map(metadata => ({ metadata }))];
      }
      const count = sql.match(/^SELECT COUNT\(\*\) AS (total|n) FROM /i);
      if (count) {
        const lines = await transport.query(sql);
        requireThat(lines.length === 1 && /^\d+$/.test(lines[0]), 'Invalid count result');
        const value = Number(lines[0]);
        requireThat(Number.isSafeInteger(value), 'Unsafe count');
        return [[{ [count[1]]: value }]];
      }
      fail('Unsupported metadata query');
    },
    async execute(sql, args) {
      requireThat(sql === LEDGER_SELECT && Array.isArray(args) && args.length === 1, 'Unsupported ledger query');
      return [await ledgerRow(transport, allowed, args[0])];
    },
  });
}
async function identity(transport, target) {
  const row = await one(transport, "SELECT JSON_OBJECT('schema',DATABASE(),'version',VERSION(),'uuid',@@server_uuid,'account',CURRENT_USER(),'id',CONNECTION_ID())");
  requireThat(row.schema === target.schema && row.version === '8.4.13' && row.uuid === target.serverUuid && row.account === 'root@localhost', 'MySQL socket identity mismatch');
  requireThat(Number.isSafeInteger(Number(row.id)) && Number(row.id) > 0, 'Invalid connection ID');
  return Number(row.id);
}
async function privilegeCheck(transport) {
  const rows = jsonRows(await transport.query("SELECT JSON_OBJECT('privilege',PRIVILEGE_TYPE) FROM information_schema.USER_PRIVILEGES WHERE GRANTEE=CONCAT(QUOTE('root'),'@',QUOTE('localhost'))"));
  const actual = new Set(rows.map(row => row.privilege));
  for (const privilege of ['SELECT','INSERT','UPDATE','ALTER','CREATE','TRIGGER','SHOW VIEW','EVENT','CREATE ROUTINE']) {
    requireThat(actual.has(privilege), `Bootstrap administrator privilege missing: ${privilege}`);
  }
}
async function verifySharedSession(transport) {
  const row = await one(transport, "SELECT JSON_OBJECT('sqlMode',@@SESSION.sql_mode,'foreignKeys',@@SESSION.foreign_key_checks,'uniqueChecks',@@SESSION.unique_checks)");
  const modes = String(row.sqlMode).split(',');
  requireThat(modes.includes('STRICT_TRANS_TABLES') || modes.includes('STRICT_ALL_TABLES'), 'Strict SQL mode required');
  requireThat(Number(row.foreignKeys) === 1 && Number(row.uniqueChecks) === 1, 'Foreign-key and uniqueness checks must be enabled');
}
async function confirmLock(transport, connectionId, target) {
  requireThat(await identity(transport, target) === connectionId, 'Socket connection changed');
  const row = await one(transport, `SELECT JSON_OBJECT('owner',IS_USED_LOCK(${literal(LOCK)}),'id',CONNECTION_ID())`);
  requireThat(Number(row.owner) === connectionId && Number(row.id) === connectionId, 'Deployment lock lost');
}
function validatedStatements(bytes, contract) {
  requireThat(contract.migration009Filename === FILE009 && /^[0-9a-f]{64}$/.test(contract.migration009Checksum), 'Migration identity mismatch');
  requireThat(hash(bytes) === contract.migration009Checksum, 'Exact Migration 009 checksum mismatch; do not normalize or retry automatically');
  // The reviewed file contains two plain ALTER TABLE statements and line comments.
  const statements = bytes.toString('utf8').split(/\r?\n/).filter(line => !/^\s*--/.test(line)).join('\n').split(';').map(s => s.trim()).filter(Boolean);
  requireThat(statements.length === 2, 'Expected exactly two ALTER statements');
  for (const [index, table] of ['client_applications','client'].entries()) {
    const expected = `ALTER TABLE ${table} ` + contract.migration009Columns.filter(s => s.table === table).map(s => `ADD COLUMN ${s.column} ${s.type} NULL AFTER ${s.after}`).join(', ');
    const normalize = value => value.replace(/\s+/g, ' ').trim().toLowerCase();
    requireThat(normalize(statements[index]) === normalize(expected), `Unreviewed SQL in ${table} ALTER`);
  }
  return statements;
}
function assertAnchors(metadata) {
  for (const [table,column,type,nullable] of [['client_applications','company_name','varchar(200)','NO'],['client_applications','contact_person','varchar(160)','NO'],['client','contact_person','varchar(160)','YES']]) {
    const found = metadata.columns.find(row => row.table === table && row.column === column);
    requireThat(found && String(found.type).toLowerCase() === type && found.nullable === nullable, `009 anchor mismatch: ${table}.${column}`);
  }
}

function equivalentDisposableStatements(contract) {
  return ['client_applications', 'client'].map(table => {
    const columns = contract.migration009Columns.filter(spec => spec.table === table);
    return `ALTER TABLE \`${table}\` ` + columns.map(spec =>
      `ADD COLUMN \`${spec.column}\` ${spec.type} NULL AFTER \`${spec.after}\``).join(', ');
  });
}
async function mutation(transport, sql) {
  // The result query MUST be in the same transport request as the mutation:
  // the transport appends its own SELECT marker, which would reset ROW_COUNT.
  const row = await one(transport, `${sql};\nSELECT JSON_OBJECT('affected',ROW_COUNT(),'warnings',@@warning_count)`);
  requireThat(Number(row.affected) === 1 && Number(row.warnings) === 0, 'Migration marker not acknowledged cleanly');
}
async function ddl(transport, sql) {
  const row = await one(transport, `${sql};\nSELECT JSON_OBJECT('warnings',@@warning_count)`);
  requireThat(Number(row.warnings) === 0, 'DDL warning; stop for reconciliation');
}

// Private core accepts dependencies to permit offline state-machine tests. The
// public wrapper below always loads the actual repository contracts.
async function core({ transport, target, mode, phase2, contract, ledger, bytes,
  equivalentDdl = false, sharedTarget = false, sharedCompatibility = false, log = () => {} }) {
  if (sharedTarget) requireThat(target.schema === shared009Schema && sharedCompatibility && !equivalentDdl, 'Invalid shared 009 deployment contract');
  else validateTarget(target);
  requireThat(mode === 'preflight' || mode === 'apply', 'Unknown adapter mode');
  const allowed = allowedFiles(phase2.phase2Part1Files);
  let lock = false, markerAttempted = false, failure;
  try {
    const reviewedStatements = validatedStatements(bytes, contract);
    const statements = equivalentDdl ? equivalentDisposableStatements(contract) : reviewedStatements;
    const baseline = await phase2.loadPhase2Baseline();
    await transport.query("SET SESSION time_zone='+00:00'");
    await transport.query('SET SESSION autocommit=1');
    const id = await identity(transport, target);
    await privilegeCheck(transport);
    const acquired = await one(transport, `SELECT JSON_OBJECT('acquired',GET_LOCK(${literal(LOCK)},0))`);
    requireThat(Number(acquired.acquired) === 1, 'Phase 2 lock unavailable');
    lock = true;
    await confirmLock(transport,id,target);
    await privilegeCheck(transport);
    if (sharedCompatibility) await verifySharedSession(transport);
    if (sharedTarget && mode === 'apply') await transport.query('SET SESSION lock_wait_timeout=20');
    const db = socketDb(transport, allowed);
    async function inspectSchema() {
      const metadata = await phase2.readPhase2Metadata(db);
      phase2.verifyPhase2HistoryObject(metadata, baseline);
      assertAnchors(metadata);
      const schema = phase2.phase2Migration009State(metadata);
      requireThat(schema === 'absent' || schema === 'applied', 'Invalid 009 schema state');
      const expected = sharedCompatibility
        ? phase2.phase2ExpectedShared009Metadata(baseline, schema === 'applied')
        : phase2.phase2ExpectedMetadataForActual(baseline, phase2.phase2Part1Files.length, true, metadata);
      if (sharedCompatibility) phase2.verifyPhase2Shared009Metadata(metadata, expected);
      else phase2.verifyPhase2Metadata(metadata, expected);
      return schema;
    }
    const beforeSchema = await inspectSchema();
    const before = await ledger.inspect009AllowlistedLedger(db,beforeSchema,{includeRows:true});
    requireThat(before.state === 'pending' || before.state === 'applied', 'Unexpected migration state');
    await confirmLock(transport,id,target);
    if (mode === 'preflight' || before.state === 'applied') return {state:before.state,changed:false,mode};
    requireThat(Array.isArray(before.extensionRows) && before.extensionRows.length === 6, 'Missing verified baseline rows');
    const clock = await one(transport, "SELECT JSON_OBJECT('now',DATE_FORMAT(UTC_TIMESTAMP(3),'%Y-%m-%dT%H:%i:%s.%fZ'))");
    requireThat(Date.parse(clock.now) >= Date.parse(before.extensionRows.at(-1).applied_at),'Server clock precedes baseline; stop');
    const file = literal(contract.migration009Filename), checksum = literal(contract.migration009Checksum);
    // autocommit makes this durable before either implicitly committing ALTER.
    // Any uncertain outcome after this point must be reconciled, not retried.
    markerAttempted = true;
    await mutation(transport, `INSERT INTO \`${HISTORY}\` (file,checksum,state,started_at) VALUES (${file},${checksum},'applying',UTC_TIMESTAMP(3))`);
    await confirmLock(transport,id,target);
    for (const statement of statements) {
      await confirmLock(transport,id,target);
      await ddl(transport,statement);
    }
    await confirmLock(transport,id,target);
    requireThat(await inspectSchema() === 'applied', '009 post-DDL schema verification failed');
    const pending = await ledgerRow(transport,allowed,FILE009);
    requireThat(pending.length === 1 && pending[0].file === FILE009 && pending[0].checksum === contract.migration009Checksum && pending[0].state === 'applying' && pending[0].applied_at === null && pending[0].error_code === null, 'Unexpected 009 applying marker');
    // Compare the same six previously verified rows byte-for-value. Never
    // enumerate unknown ledger rows or treat the applying marker as applied.
    const [[count]] = await db.query(`SELECT COUNT(*) AS total FROM \`${HISTORY}\``);
    requireThat(count.total === phase2.phase2Part1Files.length+1,'Unexpected post-DDL ledger count');
    const baseRows = [];
    for (const [name] of phase2.phase2Part1Files) baseRows.push((await ledgerRow(transport,allowed,name))[0] ?? null);
    requireThat(JSON.stringify(baseRows) === JSON.stringify(before.extensionRows), 'Post-DDL baseline rows changed');
    const started = Date.parse(pending[0].started_at), lastApplied = Date.parse(baseRows.at(-1).applied_at);
    requireThat(Number.isFinite(started) && Number.isFinite(lastApplied) && started >= lastApplied, '009 applying timestamp out of order');
    await confirmLock(transport,id,target);
    await mutation(transport, `UPDATE \`${HISTORY}\` SET state='applied',applied_at=UTC_TIMESTAMP(3) WHERE file=${file} AND checksum=${checksum} AND state='applying' AND applied_at IS NULL AND error_code IS NULL`);
    const afterSchema = await inspectSchema();
    const after = await ledger.inspect009AllowlistedLedger(db,afterSchema);
    requireThat(after.state === 'applied','009 final ledger verification failed');
    await confirmLock(transport,id,target);
    log('009 schema and extension tracking verified');
    return {state:'applied',changed:true,mode};
  } catch (error) {
    failure = error;
    if (markerAttempted) throw new Error('009 marker or DDL may have committed. STOP: no automatic retry or recovery. Inspect only 009 state and target schema through reviewed procedure.',{cause:error});
    throw error;
  } finally {
    try {
      if (lock) {
        const row=await one(transport,`SELECT JSON_OBJECT('released',RELEASE_LOCK(${literal(LOCK)}))`);
        requireThat(Number(row.released)===1,'Could not verify lock release');
      }
    } catch (error) {
      if (!failure) throw error;
    } finally { transport.close(); }
  }
}

// Integration entry point for the existing disposable initializer. It must
// independently attest the run-owned container, restricted app account,
// socket UUID, TLS endpoint, network and disposable storage before calling.
// A fresh persistent root socket is needed for each invocation.
async function runReviewed009(options) {
  const {transport} = options;
  try {
    const phase2 = await import('./migration-phase2.mjs');
    const contract = await import('./migration-009-contract.mjs');
    const reader = await import('./migration-009-extension-ledger.mjs');
    const directory = new URL('./migrations/', import.meta.url);
    const source = new URL(FILE009, directory);
    requireThat(!(await lstat(new URL('./migrations', import.meta.url))).isSymbolicLink() && (await lstat(source)).isFile(),
      'Expected a regular Migration 009 source and non-symlinked directory');
    const bytes = await readFile(source);
    return await core({...options,phase2,contract,ledger:reader,bytes});
  } catch (error) { transport.close(); throw error; }
}

export async function run009DisposableSocket({transport,target,mode='preflight',equivalentDdl=false,sharedCompatibility=false,log}) {
  try {
    validateTarget(target);
    requireThat(!sharedCompatibility || mode === 'preflight', 'Shared compatibility fixture supports read-only preflight only');
    return await runReviewed009({transport,target,mode,equivalentDdl,sharedCompatibility,log});
  } catch (error) { transport.close(); throw error; }
}

export async function run009SharedSocket({transport,profile,mode,confirmation,backupReady,maintenanceApproved}) {
  try {
    requireThat(mode === 'preflight' || mode === 'apply', 'Explicit shared 009 mode required');
    if (mode === 'apply') {
      requireThat(confirmation === FILE009 && backupReady === true && maintenanceApproved === true,
        'Explicit 009, verified backup and approved maintenance confirmations required');
    }
    const {serverUuid} = validateApproved009Target('socket', profile);
    return await runReviewed009({transport,target:{schema:shared009Schema,serverUuid},mode,sharedTarget:true,sharedCompatibility:true});
  } catch (error) { transport.close(); throw error; }
}

// Standalone offline control-flow tests. These use a simulated transport and
// simulated repository contracts; they are NOT a disposable MySQL proof.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] !== '--self-test') {
    console.error('No standalone deployment CLI. Use --self-test for offline checks.');
    process.exitCode = 1;
  } else {
    const {test} = await import('node:test');
    const assert = (await import('node:assert/strict')).default;
    const {session} = await import('./test-fixtures/phase2-double.mjs');
    const [[protectedFixture]] = await session({}, {}).query('SELECT DATABASE()');
    const specs = [
      ['client_applications','company_address','varchar(255)','company_name'],
      ['client_applications','representative_first_name','varchar(160)','contact_person'],
      ['client_applications','representative_middle_name','varchar(160)','representative_first_name'],
      ['client_applications','representative_last_name','varchar(160)','representative_middle_name'],
      ['client','representative_first_name','varchar(160)','contact_person'],
      ['client','representative_middle_name','varchar(160)','representative_first_name'],
      ['client','representative_last_name','varchar(160)','representative_middle_name'],
    ].map(([table,column,type,after])=>({table,column,type,after}));
    const bytes = Buffer.from(['client_applications','client'].map(table=>`ALTER TABLE ${table} ${specs.filter(s=>s.table===table).map(s=>`ADD COLUMN ${s.column} ${s.type} NULL AFTER ${s.after}`).join(', ')};`).join('\n'));
    const contract={migration009Filename:FILE009,migration009Checksum:hash(bytes),migration009Columns:specs};
    function fixture(options={}) {
      const target={schema:'enterflow_it_offline',serverUuid:'11111111-1111-1111-1111-111111111111'};
      const part1=Array.from({length:6},(_,i)=>[`00${i+1}_fixture.sql`,String(i+1).repeat(64)]);
      const records=part1.map(([file,checksum],i)=>({file,checksum,state:'applied',started_at:`2026-01-0${i+1}T00:00:00.000Z`,applied_at:`2026-01-0${i+1}T00:00:01.000Z`,error_code:null}));
      const anchors=[{table:'client_applications',column:'company_name',type:'varchar(200)',nullable:'NO'},{table:'client_applications',column:'contact_person',type:'varchar(160)',nullable:'NO'},{table:'client',column:'contact_person',type:'varchar(160)',nullable:'YES'}];
      if(options.anchorBad) anchors[0].type='varchar(199)';
      let alterations=options.applied?2:0, marker=options.applied?{file:FILE009,checksum:contract.migration009Checksum,state:'applied',started_at:'2026-01-07T00:00:00.000Z',applied_at:'2026-01-07T00:00:01.000Z',error_code:null}:null;
      let locked=false,closed=false,dead=false;
      const calls=[];
      const j=o=>[JSON.stringify(o)];
      const transport={
        async query(sql) {
          calls.push(sql);
          if(dead) throw Error('connection dead');
          if(sql.startsWith('SET SESSION')) return [];
          if(sql.includes("'schema',DATABASE()")) return j({schema:options.wrongSchema?'wrong':target.schema,version:'8.4.13',uuid:target.serverUuid,account:'root@localhost',id:3});
          if(sql.includes('USER_PRIVILEGES')) return ['SELECT','INSERT','UPDATE','ALTER','CREATE','TRIGGER','SHOW VIEW','EVENT','CREATE ROUTINE'].filter(p=>!options.noPrivilege||p!=='ALTER').map(privilege=>JSON.stringify({privilege}));
          if(sql.includes('GET_LOCK(')) {locked=!options.lockBusy;return j({acquired:locked?1:0});}
          if(sql.includes('IS_USED_LOCK(')) return j({owner:locked?3:null,id:3});
          if(sql.includes('RELEASE_LOCK(')) {locked=false;return j({released:1});}
          if(sql.includes('AS metadata')) return anchors.map(row=>JSON.stringify(row));
          if(sql.includes('COUNT(*) AS total')) return [String(records.length+(marker?1:0)+(options.extra?1:0))];
          if(sql.includes("'now',DATE_FORMAT")) return j({now:'2026-01-07T00:00:00.000Z'});
          if(sql.startsWith('SELECT JSON_OBJECT(') && sql.includes(`FROM \`${HISTORY}\` WHERE file=`)) {
            const key=sql.match(/WHERE file='([^']+)'$/)[1];
            const row=key===FILE009?marker:records.find(r=>r.file===key);
            return row?j(row):[];
          }
          if(sql.startsWith('INSERT INTO')) {assert.ok(locked);marker={file:FILE009,checksum:contract.migration009Checksum,state:'applying',started_at:'2026-01-07T00:00:00.000Z',applied_at:null,error_code:null};return j({affected:1,warnings:0});}
          if(sql.startsWith('ALTER TABLE')) {assert.ok(locked);assert.equal(marker.state,'applying');if(options.failSecond&&alterations===1){dead=true;throw Error('DDL failed');}alterations++;return j({warnings:0});}
          if(sql.startsWith('UPDATE ')) {assert.ok(locked);assert.equal(alterations,2);marker.state='applied';marker.applied_at='2026-01-07T00:00:01.000Z';return j({affected:1,warnings:0});}
          throw Error('Unexpected SQL: '+sql);
        },close(){closed=true;locked=false;}
      };
      const phase2={phase2Part1Files:part1,loadPhase2Baseline:async()=>({}),
        readPhase2Metadata:async db=>({columns:(await db.query('SELECT JSON_OBJECT() AS metadata FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()'))[0].map(r=>r.metadata)}),
        verifyPhase2HistoryObject:()=>{},phase2Migration009State:()=>alterations===2?'applied':alterations===0?'absent':'partial',
        phase2ExpectedMetadataForActual:()=>({}),verifyPhase2Metadata:()=>{}};
      const ledger={async inspect009AllowlistedLedger(db,schema,{includeRows=false}={}) {
        const [[{total}]]=await db.query(`SELECT COUNT(*) AS total FROM \`${HISTORY}\``);
        const rows=[];for(const [file] of part1) rows.push((await db.execute(LEDGER_SELECT,[file]))[0][0]);
        const row=(await db.execute(LEDGER_SELECT,[FILE009]))[0][0];
        assert.equal(total,6+(row?1:0),'Unexpected ledger count');
        assert.deepEqual(rows,records);
        assert.equal(schema,row?'applied':'absent');
        if(row)assert.equal(row.state,'applied');
        return {state:row?'applied':'pending',...(includeRows?{extensionRows:rows}:{})};
      }};
      return {args:{transport,target,mode:options.mode??'apply',phase2,ledger,contract,bytes:options.wrongHash?Buffer.from('bad'):bytes},calls,get marker(){return marker},get alterations(){return alterations},get closed(){return closed}};
    }
    const mutations=f=>f.calls.filter(s=>/^(INSERT|UPDATE|ALTER) /i.test(s));
    test('preflight performs no DML or DDL',async()=>{const f=fixture({mode:'preflight'});assert.deepEqual(await core(f.args),{state:'pending',changed:false,mode:'preflight'});assert.equal(mutations(f).length,0);assert.ok(f.closed);});
    test('applies marker, two ALTERs, and completion in order',async()=>{const f=fixture();assert.equal((await core(f.args)).state,'applied');assert.deepEqual(mutations(f).map(s=>s.split(' ')[0]),['INSERT','ALTER','ALTER','UPDATE']);assert.equal(f.alterations,2);assert.ok(f.closed);});
    test('applied state does not reapply DDL',async()=>{const f=fixture({applied:true});assert.equal((await core(f.args)).changed,false);assert.equal(mutations(f).length,0);});
    test('unexpected ledger count stops before marker',async()=>{const f=fixture({extra:true});await assert.rejects(core(f.args),/Unexpected ledger count/);assert.equal(mutations(f).length,0);});
    test('second ALTER failure leaves applying marker and never retries',async()=>{const f=fixture({failSecond:true});await assert.rejects(core(f.args),/no automatic retry/);assert.equal(f.marker.state,'applying');assert.equal(f.alterations,1);assert.deepEqual(mutations(f).map(s=>s.split(' ')[0]),['INSERT','ALTER','ALTER']);assert.ok(f.closed);});
    for(const [option,pattern] of [['wrongSchema',/identity mismatch/],['noPrivilege',/privilege missing/],['lockBusy',/lock unavailable/],['anchorBad',/anchor mismatch/],['wrongHash',/checksum mismatch/]]) {
      test(`${option} fails before mutation`,async()=>{const f=fixture({[option]:true});await assert.rejects(core(f.args),pattern);assert.equal(mutations(f).length,0);assert.ok(f.closed);});
    }
    test('shared schema or protected UUID refused before SQL',async()=>{for(const target of [{schema:'enterflow_phase2_db',serverUuid:'11111111-1111-1111-1111-111111111111'},{schema:'enterflow_it_offline',serverUuid:protectedFixture.serverUuid}]){const f=fixture();await assert.rejects(core({...f.args,target}),/Disposable schema required|Known shared server refused/);assert.equal(f.calls.length,0);}});
  }
}
