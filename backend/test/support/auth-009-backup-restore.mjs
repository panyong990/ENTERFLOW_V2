import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, realpath, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  loadPhase2Baseline, phase2ExpectedShared009Metadata, phase2History, phase2Migration009State,
  phase2Part1Files, readPhase2Metadata, verifyPhase2Shared009Metadata,
} from '../../../database/migration-phase2.mjs';
import { loadApproved009Target, migration009Filename, shared009Schema as sharedDb, validateApproved009Target } from '../../../database/migration-009-contract.mjs';
import { inspect009AllowlistedLedger } from '../../../database/migration-009-extension-ledger.mjs';
import { run009SharedSocket } from '../../../database/migration-009-socket-adapter-candidate.mjs';
import { openDockerMysqlSocket } from '../../../database/mysql-docker-socket-transport.mjs';
import { attestContainer } from '../../../database/deploy-009-socket.mjs';

const allow = [...phase2Part1Files.map(([name])=>name),migration009Filename];
const where = `file IN (${allow.map(file=>`'${file}'`).join(',')})`;
const mysqlFlags = ['--no-defaults','--no-login-paths','--protocol=socket','--user=root'];
const dumpFlags = ['--single-transaction','--quick','--skip-lock-tables','--skip-add-locks',
  '--skip-add-drop-table','--no-tablespaces','--set-gtid-purged=OFF','--hex-blob','--default-character-set=utf8mb4'];
const quote = name => {
  assert.match(name,/^[a-z0-9_]+$/);
  return `\`${name}\``;
};

function docker(cli, args, {password,fdIn='ignore',fdOut='pipe',label}={}) {
  const env = {...process.env};
  delete env.MYSQL_PWD;
  if (password) env.MYSQL_PWD = password;
  const result = spawnSync(cli,args,{env,encoding:'utf8',stdio:[fdIn,fdOut,'pipe'],timeout:300000,maxBuffer:2*1024*1024,windowsHide:true});
  if (result.status !== 0) {
    const code = result.stderr?.match(/(?:ERROR|Got error:) (\d+)/)?.[1] ?? result.error?.code;
    throw Error(`${label ?? args[0]} failed (exit ${result.status ?? 'unknown'}${code ? ', code '+code : ''})`);
  }
  return result.stdout ?? '';
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function same(actual,expected,message) {
  // No record counts or individual metadata values are printed on a mismatch.
  if (JSON.stringify(actual)!==JSON.stringify(expected)) throw Error(message);
}
function jsonLines(output) {
  try { return output.trimEnd().split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)); }
  catch { throw Error('Invalid MySQL metadata response'); }
}
const scopeQuery = "SELECT JSON_OBJECT('schema',DATABASE(),'uuid',@@server_uuid,'version',VERSION(),'account',CURRENT_USER(),'charset',@@character_set_database,'collation',@@collation_database)";
const triggerQuery = "SELECT JSON_OBJECT('name',TRIGGER_NAME,'definer',DEFINER,'mode',SQL_MODE,'clientCharset',CHARACTER_SET_CLIENT,'connectionCollation',COLLATION_CONNECTION,'databaseCollation',DATABASE_COLLATION) AS metadata FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME";
const ledgerQuery = `SELECT JSON_OBJECT('file',file,'checksum',checksum,'state',state,
  'started',DATE_FORMAT(started_at,'%Y-%m-%dT%H:%i:%s.%fZ'),
  'applied',DATE_FORMAT(applied_at,'%Y-%m-%dT%H:%i:%s.%fZ'),'error',error_code) AS metadata
  FROM ${quote(phase2History)} WHERE ${where} ORDER BY file`;
const countSql = tables => tables.map(name => `SELECT JSON_OBJECT('table','${name}','rows',CAST(COUNT(*) AS CHAR)) AS metadata FROM ${quote(name)}`).join(' UNION ALL ');
const checksumSql = tables => 'CHECKSUM TABLE ' + tables.map(quote).join(',') + ' EXTENDED';
const sortTables = entries => entries.sort((a,b)=>a.table.localeCompare(b.table));
const getTable = qualified => String(qualified).split('.').at(-1);
const allFiles = ['application.sql','extension-ledger.sql'];

async function privateSet(dir) {
  const selected = await realpath(dir);
  const privateRoot = await realpath(path.join(process.env.LOCALAPPDATA,'EnterFlow-Phase2-Backups'));
  if (path.dirname(selected).toLowerCase()!==privateRoot.toLowerCase()) throw Error('Use a private backup set directory');
  return selected;
}

async function capture(dir,cli,profile) {
  const target = validateApproved009Target('socket',profile);
  const {containerId:sharedId,serverUuid:sharedUuid} = target;
  const pinned = await loadPhase2Baseline();
  const expected = phase2ExpectedShared009Metadata(pinned,false);
  const tables = expected.tables.map(row=>row.table).filter(name=>name!==phase2History).sort();
  assert.equal(tables.length,45);
  attestContainer(cli,target);
  const bootstrap = 'set -e; if [ -n "$MYSQL_ROOT_PASSWORD" ]; then printf "%s" "$MYSQL_ROOT_PASSWORD"; elif [ -n "$MYSQL_ROOT_PASSWORD_FILE" ]; then value=$(cat "$MYSQL_ROOT_PASSWORD_FILE"); printf "%s" "$value"; else exit 64; fi';
  let password = docker(cli,['--context','desktop-linux','exec',sharedId,'sh','-c',bootstrap],{label:'Existing container credential'});
  assert.ok(password,'Existing container credential unavailable');
  try {
    const exec = ['--context','desktop-linux','exec','-e','MYSQL_PWD',sharedId];
    const output = sql => docker(cli,[...exec,'mysql',...mysqlFlags,'--batch','--raw','--skip-column-names','--skip-reconnect',`--execute=${scopeQuery}; ${sql}`,sharedDb],
      {password,label:'Shared read-only backup verification'});
    const read = sql => {
      const [identity,...lines] = output(sql).trimEnd().split(/\r?\n/);
      const [source] = jsonLines(identity);
      if (source?.schema!==sharedDb || source.uuid!==sharedUuid || source.version!=='8.4.13' || source.account!=='root@localhost') {
        throw Error('Shared MySQL identity changed');
      }
      return {source,lines:lines.join('\n')};
    };
    const live = openDockerMysqlSocket({docker:cli,container:sharedId,database:sharedDb,password});
    const preflight = await run009SharedSocket({transport:live,profile:target,mode:'preflight'});
    assert.deepEqual(preflight,{state:'pending',changed:false,mode:'preflight'});
    const captureReadback = () => {
      const {source,lines} = read(countSql(tables));
      const counts = sortTables(jsonLines(lines));
      const checksums = sortTables(read(checksumSql(tables)).lines.split(/\r?\n/).map(line=>{
        const [table,value] = line.split('\t');
        assert.match(value??'',/^\d+$/,'An application record checksum was unavailable');
        return {table:getTable(table),value};
      }));
      const triggers = jsonLines(read(triggerQuery).lines);
      const ledger = jsonLines(read(ledgerQuery).lines);
      assert.equal(counts.length,45); assert.equal(checksums.length,45);
      assert.equal(triggers.length,47); assert.equal(ledger.length,6);
      return {source,counts,checksums,triggers,ledger};
    };
    const before = captureReadback();
    const dump = async (file,args) => {
      const dest = await open(path.join(dir,file),'wx',0o600);
      try {
        docker(cli,[...exec,'mysqldump',...mysqlFlags,...dumpFlags,...args],{password,fdOut:dest.fd,label:file});
        assert.ok((await dest.stat()).size>0,`${file} is empty`);
        await dest.sync();
      } finally { await dest.close(); }
    };
    attestContainer(cli,target);
    await dump(allFiles[0],['--routines','--events','--triggers',sharedDb,...tables]);
    await dump(allFiles[1],['--skip-triggers',`--where=${where}`,sharedDb,phase2History]);
    same(captureReadback(),before,'Shared records or objects changed across the backup window');
    const sha256 = await Promise.all(allFiles.map(file=>digest(path.join(dir,file))));
    await writeFile(path.join(dir,'verification.json'),JSON.stringify({capturedAt:new Date().toISOString(),...before,sha256},null,2),
      {mode:0o600,flag:'wx'});
    console.log('BACKUP_CAPTURED: two private dumps hashed. Source counts, checksums, triggers and six allowlisted ledger rows stable.');
  } finally { password=undefined; }
}

export async function restore009Backup({cli,containerId,database,uuid,rootPassword,runtime,admin,attest,profile}) {
  const {containerId:sharedId,serverUuid:sharedUuid} = validateApproved009Target('socket',profile);
  assert.match(database,/^enterflow_it_[a-f0-9]{16}$/);
  assert.ok(containerId!==sharedId && uuid!==sharedUuid,'Shared target refused for restore');
  const dir = await privateSet(process.env.AUTH_009_BACKUP_DIR);
  const manifest = JSON.parse(await readFile(path.join(dir,'verification.json'),'utf8'));
  assert.equal(manifest.source.uuid,sharedUuid);
  assert.equal(manifest.source.schema,sharedDb);
  same(await Promise.all(allFiles.map(file=>digest(path.join(dir,file)))),manifest.sha256,'Private backup hash mismatch');
  const {charset,collation} = manifest.source;
  await attest();
  await admin.query(`ALTER DATABASE ${quote(database)} CHARACTER SET ${quote(charset)} COLLATE ${quote(collation)}`);
  for (const file of allFiles) {
    await attest();
    const source = await open(path.join(dir,file),'r');
    try {
      docker(cli,['--context','desktop-linux','exec','-i','-e','MYSQL_PWD',containerId,'mysql',...mysqlFlags,
        '--batch','--binary-mode','--skip-reconnect',database],{password:rootPassword,fdIn:source.fd,fdOut:'ignore',label:`Restore ${file}`});
    } finally { await source.close(); }
  }
  await attest();
  const expected = phase2ExpectedShared009Metadata(await loadPhase2Baseline(),false);
  const tables = expected.tables.map(row=>row.table).filter(name=>name!==phase2History).sort();
  // Root can see full trigger metadata. A restricted account performs record
  // and ledger read-back over the independently verified local TLS endpoint.
  await admin.query(`USE ${quote(database)}`);
  const metadata = await readPhase2Metadata(admin);
  verifyPhase2Shared009Metadata(metadata,expected);
  assert.equal(phase2Migration009State(metadata),'absent');
  const [[{metadata:identity}]] = await admin.query(scopeQuery+' AS metadata');
  const selected = typeof identity==='string'?JSON.parse(identity):identity;
  assert.equal(selected.schema,database); assert.equal(selected.uuid,uuid);
  assert.equal(selected.charset,charset); assert.equal(selected.collation,collation);
  const jsonRows = ([rows]) => rows.map(({metadata:row})=>typeof row==='string'?JSON.parse(row):row);
  const checksums = sortTables((await runtime.query(checksumSql(tables)))[0]
    .map(row=>({table:getTable(row.Table),value:String(row.Checksum)})));
  same(sortTables(jsonRows(await runtime.query(countSql(tables)))),manifest.counts,'Restored per-table record counts differ');
  same(checksums,manifest.checksums,'Restored per-table record checksums differ');
  same(jsonRows(await admin.query(triggerQuery)),manifest.triggers,'Restored trigger definers or creation settings differ');
  same(jsonRows(await runtime.query(ledgerQuery)),manifest.ledger,'Restored allowlisted ledger differs');
  const state = await inspect009AllowlistedLedger(runtime,'absent');
  assert.deepEqual(state,{state:'pending',total:6});
  console.log('BACKUP_RESTORE_PASS: 45 application tables, 47 triggers, per-table counts and checksums, six ledger rows, pre-009 schema.');
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [action,confirmation,dir,...rest] = process.argv.slice(2);
  try {
    if (action!=='capture' || confirmation!=='--writers-paused' || !dir || rest.length) throw Error('Usage: capture --writers-paused <private set directory>');
    const profile = await loadApproved009Target('socket',process.env.ENTERFLOW_009_SOCKET_TARGET_FILE);
    await capture(await privateSet(dir),process.env.DOCKER_EXE || 'docker',profile);
  } catch (error) { console.error(error.message); process.exitCode=1; }
}
