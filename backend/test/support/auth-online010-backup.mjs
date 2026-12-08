import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, open, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { attestContainer } from '../../../database/deploy-009-socket.mjs';
import { validateApproved009Target, shared009Schema, migration009Filename } from '../../../database/migration-009-contract.mjs';
import { openDockerMysqlSocket } from '../../../database/mysql-docker-socket-transport.mjs';
import { verify010Sql } from '../../../database/preflight-010-socket.mjs';
import { loadPhase2Baseline, phase2ExpectedShared009Metadata, phase2History, phase2Part1Files,
  readPhase2Metadata, verifyPhase2Shared009Metadata } from '../../../database/migration-phase2.mjs';
import { verify009ExtensionState } from '../../../database/migration-009-extension-state.mjs';
import { onlineDumpArgs, mysqlSocketArgs, onlineRowEvidence } from './auth-online010.mjs';
import { saveOnline010ReplaySlice, replayOnline010Slice } from './auth-online010-replay.mjs';
import { setTimeout as delay } from 'node:timers/promises';

const lockName = "'enterflow:phase2:enterflow_phase2_db'";
const files = ['application.sql', 'extension-ledger.sql'];
const allow = [...phase2Part1Files.map(([name]) => name), migration009Filename];
const ledgerFilter = `file IN (${allow.map(name => "'"+name+"'").join(',')})`;
const ledgerSql = `SELECT JSON_OBJECT('file',file,'checksum',checksum,'state',state,'started_at',
  DATE_FORMAT(started_at,'%Y-%m-%dT%H:%i:%s.%fZ'),'applied_at',DATE_FORMAT(applied_at,'%Y-%m-%dT%H:%i:%s.%fZ'),
  'error_code',error_code) AS metadata FROM \`${phase2History}\` WHERE ${ledgerFilter} ORDER BY file`;
const triggerSql = `SELECT JSON_OBJECT('name',TRIGGER_NAME,'definer',DEFINER,'mode',SQL_MODE,'clientCharset',CHARACTER_SET_CLIENT,
  'connectionCollation',COLLATION_CONNECTION,'databaseCollation',DATABASE_COLLATION) AS metadata
  FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE() ORDER BY TRIGGER_NAME`;
const tableCountSql = `SELECT COUNT(*) AS n FROM \`${phase2History}\``;
const quote = value => { assert.match(value,/^[a-z0-9_]+$/); return '\`'+value+'\`'; };
const parse = value => typeof value === 'string' ? JSON.parse(value) : value;
const unpack = ([rows]) => rows.map(row=>parse(row.metadata));
const orderedSchema = schema => Object.fromEntries(Object.entries(schema).map(([key, rows])=>[key,rows.map(row=>JSON.stringify(row)).sort()]));
function same(actual, expected, label) {
  if (JSON.stringify(actual)!==JSON.stringify(expected)) throw Error(label);
}

async function privateSet(dir) {
  const root = path.resolve(process.env.LOCALAPPDATA, 'EnterFlow-Phase2-Backups');
  assert.equal((await lstat(root)).isSymbolicLink(), false, 'Private backup root is a link');
  const resolved = await realpath(dir);
  assert.equal(path.dirname(resolved).toLowerCase(), (await realpath(root)).toLowerCase());
  assert.match(path.basename(resolved), /^phase2-010-online-\d{8}T\d{6}Z-[a-f0-9]{32}$/);
  assert.ok((await lstat(dir)).isDirectory() && !(await lstat(dir)).isSymbolicLink());
  return resolved;
}

async function digest(file) {
  assert.ok((await lstat(file)).isFile());
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function run(exe, args, { env=process.env, stdin='ignore', stdout='ignore', timeout=180000, label } = {}) {
  return new Promise((resolve,reject)=>{
    const child = spawn(exe,args,{env,stdio:[stdin,stdout,'pipe'],timeout,windowsHide:true});
    let stderr='';
    child.stderr.on('data', chunk=>{stderr=(stderr+chunk).slice(-4096);});
    child.on('error', ()=>reject(Error(label+' could not start')));
    child.on('close', (code, signal)=>{
      if (code!==0 || stderr) {
        const mysqlError=stderr.match(/(?:ERROR|Got error:) (\d{4})/)?.[1];
        reject(Error(label+' failed ('+(code??signal)+(mysqlError ? ', MySQL '+mysqlError : '')+')'));
      } else resolve();
    });
  });
}

const mysqlDocker = (docker,id,password) => (program,args,options) =>
  run(docker,['--context','desktop-linux','exec','-i','-e','MYSQL_PWD',id,program,...mysqlSocketArgs,...args],
    {...options,env:{...process.env,MYSQL_PWD:password}});

async function writeDump(runMysql, file, args) {
  const out = await open(file,'wx',0o600);
  try {
    await runMysql('mysqldump',[...onlineDumpArgs,...args],{stdout:out.fd,label:'Pinned snapshot dump'});
    assert.ok((await out.stat()).size>0,'Empty backup file');
    await out.sync();
  } finally { await out.close(); }
}

async function readScope(db) {
  const schema = await readPhase2Metadata(db);
  const triggers = unpack(await db.query(triggerSql));
  const ledger = unpack(await db.query(ledgerSql));
  const [[total]] = await db.query(tableCountSql);
  assert.equal(verify009ExtensionState({ extensionRows:ledger.slice(0,6),record009:ledger[6],schema:'applied',
    aggregateCount:Number(total.n) }), 'applied');
  assert.equal(triggers.length,47);
  const tables = schema.tables.filter(row=>row.table!==phase2History).map(row=>row.table).sort();
  assert.equal(tables.length,45);
  assert.ok(schema.tables.every(row=>row.engine==='InnoDB' && row.type==='BASE TABLE'));
  return {schema:orderedSchema(schema),triggers,ledger,tables,rawSchema:schema};
}

function position(lines) {
  assert.equal(lines.length,1,'No active binary-log position');
  const [file,offset] = lines[0].split('\t');
  assert.match(file,/^[a-zA-Z0-9_.-]+\.\d+$/);
  assert.match(offset,/^\d+$/);
  return {file,offset};
}

export async function captureAndVerifyOnline010({ profile,docker,password,dir,anchored=false }) {
  profile = validateApproved009Target('socket',profile);
  dir = await privateSet(dir);
  const checksum = await verify010Sql();
  const baseline = phase2ExpectedShared009Metadata(await loadPhase2Baseline(), true);
  attestContainer(docker,profile);
  const socket = openDockerMysqlSocket({docker,container:profile.containerId,database:shared009Schema,password,timeoutMs:15000});
  const runMysql = mysqlDocker(docker,profile.containerId,password);
  let advisory=false;
  let backup=false;
  let stage='attesting shared source';
  const one = async sql=>{const rows=await socket.query(sql);assert.equal(rows.length,1);return parse(rows[0]);};
  const db = {query: async sql=>[
    /^SELECT JSON_OBJECT\(/.test(sql) ? (await socket.query(sql)).map(metadata=>({metadata})) :
      [{n:Number((await socket.query(sql))[0])}],
  ]};
  const identity = () => one("SELECT JSON_OBJECT('schema',DATABASE(),'uuid',@@server_uuid,'version',VERSION(),'account',CURRENT_USER(),'id',CONNECTION_ID(),'charset',@@character_set_database,'collation',@@collation_database,'sqlMode',@@SESSION.sql_mode,'foreignKeys',@@SESSION.foreign_key_checks,'uniqueChecks',@@SESSION.unique_checks)");
  try {
    const source = await identity();
    assert.ok(source.schema===shared009Schema && source.uuid===profile.serverUuid && source.version==='8.4.13' && source.account==='root@localhost',
      'Shared identity mismatch');
    assert.ok(/STRICT_(ALL|TRANS)_TABLES/.test(source.sqlMode) && Number(source.foreignKeys)===1 && Number(source.uniqueChecks)===1);
    const hold = async()=>{
      same(await identity(),source,'Shared socket changed');
      const owner=await one(`SELECT JSON_OBJECT('id',IS_USED_LOCK(${lockName}))`);
      assert.equal(Number(owner.id),Number(source.id),'Phase 2 advisory lock lost');
    };
    stage='acquiring bounded online locks';
    const acquired=await one(`SELECT JSON_OBJECT('ok',GET_LOCK(${lockName},0))`);
    assert.equal(Number(acquired.ok),1,'Phase 2 migration lock busy');
    advisory=true;
    await socket.query("SET SESSION time_zone='+00:00', lock_wait_timeout=2");
    await socket.query('LOCK INSTANCE FOR BACKUP');
    backup=true;
    await hold();
    stage='checking the pinned pre-010 schema and ledger';
    const before = await readScope(db);
    verifyPhase2Shared009Metadata(before.rawSchema,baseline);
    const binaryConfig=await one("SELECT JSON_OBJECT('enabled',@@GLOBAL.log_bin,'format',@@GLOBAL.binlog_format,'retention',@@GLOBAL.binlog_expire_logs_seconds)");
    assert.ok(Number(binaryConfig.enabled)===1 && binaryConfig.format==='ROW' && Number(binaryConfig.retention)>0,'Binary log safeguard unavailable');
    const start=position(await socket.query('SHOW BINARY LOG STATUS'));
    const startedAt=new Date().toISOString();
    stage='capturing the application and seven-row ledger snapshots';
    const paths=files.map(file=>path.join(dir,file));
    const anchorOptions = anchored ? ['--init-command=SET SESSION lock_wait_timeout=2','--source-data=2'] : [];
    await writeDump(runMysql,paths[0],[...anchorOptions,'--routines','--events','--triggers',shared009Schema,...before.tables]);
    await hold();
    await writeDump(runMysql,paths[1],['--skip-triggers',`--where=${ledgerFilter}`,shared009Schema,phase2History]);
    let end=position(await socket.query('SHOW BINARY LOG STATUS'));
    const capturedAt=new Date().toISOString();
    let exactSnapshotPosition=null, replay=null;
    if (anchored) {
      const file = await open(paths[0],'r');
      try {
        const prefix = Buffer.alloc(8192);
        const {bytesRead} = await file.read(prefix);
        const anchors = [...prefix.subarray(0,bytesRead).toString('utf8')
          .matchAll(/^-- CHANGE REPLICATION SOURCE TO SOURCE_LOG_FILE='([a-zA-Z0-9_.-]+\.\d+)',\s*SOURCE_LOG_POS=(\d+);/gm)];
        assert.equal(anchors.length,1,'Expected one commented exact snapshot anchor');
        exactSnapshotPosition={file:anchors[0][1],offset:anchors[0][2]};
      } finally { await file.close(); }
      assert.ok(exactSnapshotPosition.file===start.file && exactSnapshotPosition.file===end.file &&
        BigInt(exactSnapshotPosition.offset)>=BigInt(start.offset) && BigInt(exactSnapshotPosition.offset)<=BigInt(end.offset),
      'Exact snapshot anchor or capture crossed an unapproved log boundary');
      stage='observing a bounded application replay window';
      // The dump connection has already released its brief read lock.
      for (let poll=0;poll<8 && JSON.stringify(end)===JSON.stringify(exactSnapshotPosition);poll++) {
        await delay(1000);
        end=position(await socket.query('SHOW BINARY LOG STATUS'));
      }
      await hold();
      const logIdentity=await one("SELECT JSON_OBJECT('base',@@GLOBAL.log_bin_basename,'checksum',@@GLOBAL.binlog_checksum)");
      assert.equal(logIdentity.checksum,'CRC32','Replay requires checksummed binary logs');
      replay=await saveOnline010ReplaySlice({docker,containerId:profile.containerId,dir,logBase:logIdentity.base,
        start:exactSnapshotPosition,end,tables:before.tables});
    }
    const after=await readScope(db);
    same(after.schema,before.schema,'Source schema changed during capture');
    same(after.triggers,before.triggers,'Trigger metadata changed during capture');
    same(after.ledger,before.ledger,'Ledger changed during capture');
    await hold();
    await socket.query('UNLOCK INSTANCE');
    backup=false;
    stage='hashing the private snapshots';
    const sha256=await Promise.all(paths.map(digest));
    const manifest={checksum,source,startedAt,capturedAt,sha256,tables:before.tables,schema:before.schema,
      triggers:before.triggers,ledger:before.ledger,binaryLog:{config:binaryConfig,start,end,exactSnapshotPosition,replay}};
    await writeFile(path.join(dir,'verification.json'),JSON.stringify(manifest,null,2),{mode:0o600,flag:'wx'});
    console.log('ONLINE_BACKUP_CAPTURED: private application and seven-row ledger dumps hashed');
    stage='restoring only in an attested disposable instance';
    await run(process.execPath,['backend/test/support/auth-disposable-initializer.mjs','--010-online-backup-restore'],
      {env:{...process.env,DOCKER_EXE:docker,AUTH_010_BACKUP_DIR:dir,AUTH_DISABLE_TLS_RESUMPTION:'1'},stdout:'inherit',
        timeout:600000,label:'Disposable restore verification'});
    stage='checking source identity, stable ledger and retained binary logs';
    await hold();
    const verified=await readScope(db);
    same(verified.schema,before.schema,'Source schema changed before verification completed');
    same(verified.triggers,before.triggers,'Source trigger settings changed');
    same(verified.ledger,before.ledger,'Source ledger changed before verification completed');
    const inventory=(await socket.query('SHOW BINARY LOGS')).map(line=>line.split('\t')[0]);
    const low=inventory.indexOf(start.file),high=inventory.indexOf(end.file);
    assert.ok(low>=0 && high>=low,'Capture-window binary logs are not retained');
    const used=inventory.slice(low,high+1).map(file=>Number(file.split('.').at(-1)));
    assert.ok(used.every((index,i)=>i===0||index===used[i-1]+1),'Capture-window binary log inventory has a gap');
    await writeFile(path.join(dir,'source-verification.json'),JSON.stringify({verifiedAt:new Date().toISOString(),
      checksum,sha256,binaryLogFiles:inventory.slice(low,high+1),exactSnapshotPosition,
      destructiveCutoverVerified:false},null,2),{mode:0o600,flag:'wx'});
    console.log('ONLINE_BACKUP_VERIFIED: 45 tables, 47 triggers, post-009 schema, seven ledger entries and retained capture-window log range');
    console.log('PRIVATE_BACKUP_SET '+path.basename(dir));
  } catch(error) {
    throw Error(stage+': '+String(error.message).split('\n')[0]);
  } finally {
    try {
      if (backup) await socket.query('UNLOCK INSTANCE');
      if (advisory) {
        const released=await one(`SELECT JSON_OBJECT('ok',RELEASE_LOCK(${lockName}))`);
        assert.equal(Number(released.ok),1,'Phase 2 advisory lock release was not acknowledged');
      }
    } finally { socket.close(); }
  }
}

export async function restoreOnline010Backup({cli,containerId,database,uuid,rootPassword,admin,attest}) {
  assert.match(database,/^enterflow_it_[a-f0-9]{16}$/);
  const dir=await privateSet(process.env.AUTH_010_BACKUP_DIR);
  const manifest=JSON.parse(await readFile(path.join(dir,'verification.json'),'utf8'));
  assert.ok(manifest.checksum===await verify010Sql() && manifest.source.schema===shared009Schema && manifest.source.version==='8.4.13');
  assert.ok(uuid!==manifest.source.uuid, 'Shared UUID refused for restore');
  const source=files.map(file=>path.join(dir,file));
  same(await Promise.all(source.map(digest)),manifest.sha256,'Snapshot file hash mismatch');
  const runMysql=mysqlDocker(cli,containerId,rootPassword);
  await attest(null);
  await admin.query(`ALTER DATABASE ${quote(database)} CHARACTER SET ${quote(manifest.source.charset)} COLLATE ${quote(manifest.source.collation)}`);
  for (const file of source) {
    await attest(null);
    const input=await open(file,'r');
    try {
      await runMysql('mysql',['--batch','--binary-mode','--skip-reconnect',database],{stdin:input.fd,label:'Disposable snapshot import'});
    } finally { await input.close(); }
  }
  await admin.query(`USE ${quote(database)}`);
  await admin.query("SET SESSION time_zone='+00:00'");
  await attest(database);
  const restored=await readScope(admin);
  same(restored.tables,manifest.tables,'Restored table allowlist differs');
  same(restored.schema,manifest.schema,'Restored schema does not match the captured source');
  same(restored.triggers,manifest.triggers,'Restored trigger metadata differs');
  same(restored.ledger,manifest.ledger,'Restored ledger does not match exact allowlisted entries');
  const reExport=files.map(file=>path.join(dir,'verify-'+file));
  const evidence=[];
  try {
    for (const [index,tables] of [restored.tables,[phase2History]].entries()) {
      await attest(database);
      const filter=index===1 ? [`--where=${ledgerFilter}`] : [];
      await writeDump(runMysql,reExport[index],['--no-create-info','--skip-triggers',...filter,database,...tables]);
      const expected=onlineRowEvidence(await readFile(source[index]),tables);
      same(onlineRowEvidence(await readFile(reExport[index]),tables),expected,'Restored row counts or digests differ');
      evidence.push(expected);
    }
    await writeFile(path.join(dir,'restore-verification.json'),JSON.stringify({verifiedAt:new Date().toISOString(),
      checksum:manifest.checksum,sha256:manifest.sha256,disposableSchema:database,serverVersion:'8.4.13',
      tables:restored.tables.length,triggers:restored.triggers.length,ledger:restored.ledger.length,rowEvidence:evidence},null,2),
      {mode:0o600,flag:'wx'});
  } finally {
    for (const file of reExport) await unlink(file).catch(error=>{if (error.code!=='ENOENT') throw error;});
  }
  console.log('ONLINE_RESTORE_PASS: exact dump hashes, full schema, 47 triggers, seven ledger rows and 45 application row digests');
  if (manifest.binaryLog.exactSnapshotPosition) {
    await attest(database);
    await replayOnline010Slice({cli,containerId,database,rootPassword,dir,manifest,runMysql});
    await attest(database);
    const afterReplay=await readScope(admin);
    same(afterReplay.schema,manifest.schema,'Post-replay schema changed');
    same(afterReplay.triggers,manifest.triggers,'Post-replay triggers changed');
    same(afterReplay.ledger,manifest.ledger,'Post-replay allowlisted ledger changed');
  }
}
