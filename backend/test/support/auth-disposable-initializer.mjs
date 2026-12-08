// Explicit standalone disposable initializer. Never invokes a production migration runner.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes, createHash, X509Certificate } from 'node:crypto';
import mysql from 'mysql2/promise';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isProtected009Server, loadApproved009Target } from '../../../database/migration-009-contract.mjs';
import { isDisposableAuthPort } from './auth-acceptance-target.mjs';
import { createDatabaseTlsOptions } from '../../src/config/database-tls.js';
import { prepareAuthSchemaPlan } from './auth-isolated-schema-plan.mjs';
import { inspectAuthSchema, verifyTriggerOrder } from './auth-schema-review.mjs';
import { instant010Statements } from '../../../database/preflight-010-socket.mjs';

const mode=process.argv.slice(2).join(' ');
const address010 = mode === '--auth-address010-and-cleanup';
const industry010 = mode === '--auth-industry010-and-cleanup';
const online010 = mode === '--auth-online010-and-cleanup';
const restore010 = mode === '--010-online-backup-restore';
const salesShipment = mode === '--auth-sales-shipment-and-cleanup';
const locationEditors = mode === '--auth-location-editors-and-cleanup';
const crossModule = mode === '--auth-cross-module-bootstrap-and-cleanup';
const inquiryMultipart = mode === '--auth-inquiry-multipart-and-cleanup';
const registrationPolicy = mode === '--auth-registration-policy-and-cleanup' || locationEditors || crossModule || inquiryMultipart;
const candidateModes=['--009-candidate-preflight','--009-candidate-success','--009-candidate-partial'];
const emptyModes=['--create-empty-and-cleanup','--socket-transport-test','--009-expression-normalization-test','--009-backup-restore','--010-online-backup-restore','--010-binlog-anchor-and-cleanup'];
if (!registrationPolicy && ![...emptyModes,'--load-reviewed-and-cleanup','--auth-acceptance-and-cleanup','--auth-browser-and-cleanup','--auth-address010-and-cleanup','--auth-industry010-and-cleanup','--auth-online010-and-cleanup','--auth-sales-shipment-and-cleanup',...candidateModes].includes(mode)) throw Error('Explicit disposable mode required');
let schema,order,review;
if (!registrationPolicy && !emptyModes.includes(mode)) {
  const {AUTH_SCHEMA_FILE,AUTH_TRIGGER_ORDER_FILE} = process.env;
  if (![AUTH_SCHEMA_FILE,AUTH_TRIGGER_ORDER_FILE].every(file=>file && path.isAbsolute(file))) {
    throw Error('Set absolute paths to the approved schema and trigger order in AUTH_SCHEMA_FILE and AUTH_TRIGGER_ORDER_FILE');
  }
  schema=await readFile(AUTH_SCHEMA_FILE);
  order=await readFile(AUTH_TRIGGER_ORDER_FILE);
  prepareAuthSchemaPlan(schema,order);
  review=inspectAuthSchema(schema);
}
const backupProfile = mode==='--009-backup-restore'
  ? await loadApproved009Target('socket',process.env.ENTERFLOW_009_SOCKET_TARGET_FILE)
  : undefined;
const image='mysql@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902';
const runId=randomBytes(8).toString('hex'), name=`enterflow-auth-${runId}`, database=`enterflow_it_${runId}`;
const rootPassword=randomBytes(32).toString('hex'), runtimePassword=randomBytes(32).toString('hex');
const cli=process.env.DOCKER_EXE || 'docker';
const networkName=`enterflow-auth-net-${runId}`;
const disableResumption=process.env.AUTH_DISABLE_TLS_RESUMPTION==='1';
let containerId,networkId,admin,runtime,uuid,port,fingerprint,caPem;
function docker(args, optional=false) {
  const r=spawnSync(cli,['--context','desktop-linux',...args],{encoding:'utf8',timeout:30000,env:{...process.env,MYSQL_ROOT_PASSWORD:rootPassword,MYSQL_PWD:rootPassword}});
  if (!optional && r.status!==0) throw Error(`Docker ${args[0]} failed (exit ${r.status ?? 'unknown'})`);
  return r;
}
function networkOwned(expectedMembers) {
  const n=JSON.parse(docker(['network','inspect',networkId]).stdout)[0];
  assert.equal(n.Id,networkId); assert.equal(n.Name,networkName); assert.equal(n.Internal,false); assert.equal(n.Driver,'bridge');
  assert.equal(n.Labels['enterflow.auth.run'],runId);
  assert.deepEqual(Object.keys(n.Containers ?? {}).sort(),expectedMembers.sort());
  return n;
}
function owned() {
  const c=JSON.parse(docker(['inspect',containerId]).stdout)[0];
  assert.equal(c.Id,containerId); assert.equal(c.Name,`/${name}`); assert.equal(c.Config.Labels['enterflow.auth.run'],runId);
  assert.equal(c.Config.Image,image); assert.ok(c.HostConfig.Tmpfs['/var/lib/mysql']);
  assert.ok(c.Mounts.every(m=>!['bind','volume'].includes(m.Type)));
  return c;
}
async function verify(c, selected) {
  const [[row]]=await c.query('SELECT DATABASE() db, VERSION() version, @@server_uuid uuid');
  assert.equal(row.db,selected); assert.equal(row.version,'8.4.13');
  assert.match(row.uuid,/^[a-f0-9-]{36}$/i);
  assert.ok(!isProtected009Server(row.uuid));
  if(uuid) assert.equal(row.uuid,uuid);
  const stream=c.connection.stream; assert.equal(stream.authorized,true);
  const peer=stream.getPeerCertificate(true); if(peer.raw) assert.equal(createHash('sha256').update(peer.raw).digest('hex'),fingerprint); else assert.ok(stream.isSessionReused());
  return row;
}
try {
  assert.equal(JSON.parse(docker(['context','inspect','desktop-linux']).stdout)[0].Endpoints.docker.Host,'npipe:////./pipe/dockerDesktopLinuxEngine');
  docker(['image','inspect',image]); assert.notEqual(docker(['container','inspect',name],true).status,0);
  assert.notEqual(docker(['network','inspect',networkName],true).status,0);
  networkId=docker(['network','create','--driver','bridge','--label',`enterflow.auth.run=${runId}`,networkName]).stdout.trim();
  assert.match(networkId,/^[a-f0-9]{64}$/); networkOwned([]);
  containerId=docker(['create','--name',name,'--pull=never','--label',`enterflow.auth.run=${runId}`,'--network',networkName,'--tmpfs','/var/lib/mysql:rw,nosuid,size=1073741824','-p','127.0.0.1::3306','-e','MYSQL_ROOT_PASSWORD','-e','MYSQL_ROOT_HOST=%',image,...(disableResumption?['--ssl_session_cache_mode=OFF']:[])]).stdout.trim();
  assert.match(containerId,/^[a-f0-9]{64}$/); owned(); docker(['start',containerId]);
  networkOwned([containerId]); assert.deepEqual(Object.keys(owned().NetworkSettings.Networks),[networkName]);
  const bindings=owned().NetworkSettings.Ports['3306/tcp'];
  if (!Array.isArray(bindings) || bindings.length !== 1 || bindings[0].HostIp !== '127.0.0.1') throw Error('Internal network did not provide the required loopback-published MySQL port');
  port=Number(bindings[0].HostPort); assert.ok(isDisposableAuthPort(port));
  let options;
  for(let attempt=0;attempt<60;attempt++) {
    let c;
    try {
      const ca=docker(['exec',containerId,'cat','/var/lib/mysql/ca.pem'],true),cert=docker(['exec',containerId,'cat','/var/lib/mysql/server-cert.pem'],true);
      if(ca.status!==0 || cert.status!==0) throw Error('TLS not ready');
      const authority=new X509Certificate(ca.stdout), server=new X509Certificate(cert.stdout);
      assert.ok(authority.ca && authority.verify(authority.publicKey) && server.verify(authority.publicKey));
      fingerprint=createHash('sha256').update(server.raw).digest('hex');
      caPem=ca.stdout;
      options={...createDatabaseTlsOptions({host:'127.0.0.1',port,ca:ca.stdout,expectedIdentity:'MySQL_Server_8.4.13_Auto_Generated_Server_Certificate'}),user:'root',password:rootPassword,connectTimeout:1500,multipleStatements:false};
      const socket=docker(['exec','-e','MYSQL_PWD',containerId,'mysql','--protocol=socket','-uroot','-N','-e','SELECT @@server_uuid'],true);
      if(socket.status!==0) throw Error('Socket identity not ready');
      uuid=socket.stdout.trim(); assert.match(uuid,/^[a-f0-9-]{36}$/i);
      c=await mysql.createConnection(options); await verify(c,null); admin=c; break;
    } catch { if(c) await c.end().catch(()=>{}); await new Promise(resolve=>setTimeout(resolve,1000)); }
  }
  assert.ok(admin,'TLS MySQL startup or identity verification failed');
  if(disableResumption){const [[setting]]=await admin.query('SELECT @@GLOBAL.ssl_session_cache_mode AS mode');const [status]=await admin.query("SHOW GLOBAL STATUS LIKE 'Ssl_session_cache_mode'");assert.equal(Number(setting.mode),0);assert.equal(String(status[0].Value).toUpperCase(),'OFF');console.log('AUTH_DISPOSABLE_SSL_CACHE OFF');}
  owned(); await verify(admin,null);
  await admin.query(`CREATE DATABASE \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`);
  await admin.query("CREATE USER 'auth_test'@'%' IDENTIFIED BY ? REQUIRE SSL",[runtimePassword]);
  const escaped=database.replaceAll('_','\\_');
  await admin.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON \`${escaped}\`.* TO 'auth_test'@'%'`);
  runtime=await mysql.createConnection({...options,database,user:'auth_test',password:runtimePassword});
  await verify(runtime,database);
  const [grants]=await runtime.query('SHOW GRANTS FOR CURRENT_USER()');
  const text=grants.map(row=>Object.values(row)[0]);
  assert.equal(text.length,2); assert.ok(text.some(x=>/GRANT USAGE ON \*\.\*/i.test(x))); assert.ok(text.some(x=>x.includes(escaped) && /SELECT/i.test(x) && /INSERT/i.test(x) && /UPDATE/i.test(x) && /DELETE/i.test(x) && !/GRANT OPTION|CREATE|ALTER|DROP/i.test(x)));
  const [[empty]]=await runtime.execute('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=?',[database]);
  assert.equal(Number(empty.n),0,'Disposable schema must contain no tables');
  if (mode === '--009-backup-restore') {
    const {restore009Backup}=await import('./auth-009-backup-restore.mjs');
    await restore009Backup({profile:backupProfile,
      cli,containerId,database,uuid,rootPassword,runtime,admin,
      attest:async()=>{owned();networkOwned([containerId]);await verify(admin,null);await verify(runtime,database);},
    });
  }
  if (restore010) {
    const {restoreOnline010Backup}=await import('./auth-online010-backup.mjs');
    await restoreOnline010Backup({cli,containerId,database,uuid,rootPassword,admin,
      attest:async selected=>{owned();networkOwned([containerId]);await verify(admin,selected);await verify(runtime,database);},
    });
  }
  if(mode==='--009-expression-normalization-test') {
    const {testActiveUsernameMetadata}=await import('./auth-disposable-socket009-expression.mjs');
    owned(); networkOwned([containerId]); await verify(admin,null); await verify(runtime,database);
    await testActiveUsernameMetadata({database,admin,runtime});
  }
  if(mode==='--socket-transport-test') {
    const {openDockerMysqlSocket}=await import('../../../database/mysql-docker-socket-transport.mjs');
    const socket=openDockerMysqlSocket({docker:cli,container:containerId,database,password:rootPassword});
    try {
      const [first]=await socket.query('SELECT CONNECTION_ID()');
      assert.match(first,/^[1-9]\d*$/);
      assert.deepEqual(await socket.query("SELECT GET_LOCK('auth-socket-test',0)"),['1']);
      await socket.query('CREATE TABLE socket_transport_probe (id INT NOT NULL PRIMARY KEY)');
      const [second]=await socket.query('SELECT CONNECTION_ID()');assert.equal(second,first);
      const [[competing]]=await admin.query("SELECT GET_LOCK('auth-socket-test',0) AS acquired");assert.equal(Number(competing.acquired),0);
      await assert.rejects(socket.query('SELECT * FROM synthetic_missing_socket_table'));
      await assert.rejects(socket.query('SELECT 1'));
      console.log('SOCKET_PASS stable connection; lock retained across DDL; competitor denied; SQL error terminates session');
    } finally {socket.close();}
    const lost=openDockerMysqlSocket({docker:cli,container:containerId,database,password:rootPassword});
    try {const [connectionId]=await lost.query('SELECT CONNECTION_ID()');assert.match(connectionId,/^[1-9]\d*$/);await admin.query(`KILL CONNECTION ${connectionId}`);await assert.rejects(lost.query('SELECT 1'));await assert.rejects(lost.query('SELECT 1'));console.log('SOCKET_PASS server-terminated connection fails closed without reconnect');} finally {lost.close();}
  }
  if (mode === '--010-binlog-anchor-and-cleanup') {
    const { runOnline010BinlogAnchor } = await import('./auth-online010-binlog-anchor.mjs');
    await runOnline010BinlogAnchor({ cli, containerId, rootPassword, database, admin, runtime,
      attest: async () => { owned(); networkOwned([containerId]); await verify(admin,null); await verify(runtime,database); } });
  }
  if (registrationPolicy) {
    owned(); networkOwned([containerId]); await verify(admin,null); await verify(runtime,database);
    const sources = [
      'phase2-bootstrap/P2B002_revised_erd_greenfield.sql',
      'phase2-extensions/001_auth_sessions.sql',
      'phase2-extensions/002_client_registration.sql',
      'phase2-extensions/003_username_support.sql',
    ];
    for (const source of sources) {
      let sql = await readFile(new URL(`../../../database/${source}`, import.meta.url), 'utf8');
      if (inquiryMultipart) {
        // Build the inquiry fixture at CREATE time without running a migration.
        const representative = 'representative_first_name VARCHAR(160), representative_middle_name VARCHAR(160), representative_last_name VARCHAR(160),';
        sql = sql.replace('CREATE TABLE client (', `CREATE TABLE client (${representative}
          province VARCHAR(255), city_municipality VARCHAR(255), barangay VARCHAR(255),`);
        sql = sql.replace('CREATE TABLE client_applications (', `CREATE TABLE client_applications (${representative}
          company_address VARCHAR(255), address_components JSON, industry VARCHAR(120),`);
      }
      const result = spawnSync(cli,['--context','desktop-linux','exec','-i','-e','MYSQL_PWD',containerId,
        'mysql','--protocol=socket','-uroot',database], { input:sql, encoding:'utf8', timeout:30000,
        env:{ ...process.env, MYSQL_PWD:rootPassword } });
      if (result.status !== 0) throw Error(`Disposable bootstrap failed: ${source}: ${result.stderr?.slice(0,400)}`);
    }
    await admin.query(`USE \`${database}\``);
    await verify(admin,database);
    if (locationEditors || crossModule) {
      const {part1Names,splitPart1Sql} = await import('../../../database/phase2-part1-contract.mjs');
      for (const name of part1Names) {
        const sql = await readFile(new URL(`../../../database/phase2-extensions/${name}`, import.meta.url), 'utf8');
        for (const statement of splitPart1Sql(sql)) await admin.query(statement);
      }
    }
    if (!inquiryMultipart) {
      await admin.query('ALTER TABLE client_applications ADD company_address VARCHAR(255), ADD representative_first_name VARCHAR(160), ADD representative_middle_name VARCHAR(160), ADD representative_last_name VARCHAR(160)');
      await admin.query('ALTER TABLE client ADD representative_first_name VARCHAR(160), ADD representative_middle_name VARCHAR(160), ADD representative_last_name VARCHAR(160)');
      for (const statement of await instant010Statements()) await admin.query(statement);
    }
    const {runLiveAuth} = await import('./auth-disposable-live.mjs');
    const apiSuite = inquiryMultipart ? (await import('./auth-inquiry-multipart.mjs')).runInquiryMultipart
      : (await import('./auth-registration-policy.mjs')).runRegistrationPolicy;
    const browserSuite = locationEditors ? (await import('./auth-location-editors-browser.mjs')).verifyLocationEditors : undefined;
    await runLiveAuth({runtime,verify,networkOwned,owned,containerId,runId,database,uuid,dbPort:port,caPem,
      fingerprint,runtimePassword,apiSuite,browser:locationEditors || crossModule,browserSuite,requireStructured:true,localStorage:inquiryMultipart});
    console.log(`${inquiryMultipart?'INQUIRY_MULTIPART':'AUTH_REGISTRATION_POLICY'}_PASS disposable MySQL schema, API and SQL read-back`);
  }
  if(schema) {
    networkOwned([containerId]); owned(); await verify(admin,null); await verify(runtime,database);
    const result=spawnSync(cli,['--context','desktop-linux','exec','-i','-e','MYSQL_PWD',containerId,'mysql','--protocol=socket','-uroot',database],{input:schema,encoding:'utf8',timeout:120000,env:{...process.env,MYSQL_PWD:rootPassword},maxBuffer:1024*1024});
    if(result.status!==0) throw Error(`Reviewed schema import failed (exit ${result.status ?? 'unknown'}): ${(result.stderr||'').slice(0,400)}`);
    await verify(runtime,database); networkOwned([containerId]);
    const [tables]=await runtime.execute('SELECT TABLE_NAME AS name FROM information_schema.tables WHERE table_schema=? AND table_type=\'BASE TABLE\'',[database]);
    assert.deepEqual(tables.map(x=>x.name).sort(),[...review.tables].sort());
    await verify(admin,null);
    const [triggers]=await admin.execute('SELECT TRIGGER_NAME AS name,EVENT_OBJECT_TABLE AS tbl,ACTION_TIMING AS timing,EVENT_MANIPULATION AS event,ACTION_ORDER AS seq,DEFINER AS definer FROM information_schema.triggers WHERE trigger_schema=?',[database]);
    assert.equal(triggers.length,47); assert.ok(triggers.every(t=>t.definer==='root@localhost'));
    const tsv='EVENT_OBJECT_TABLE\tACTION_TIMING\tEVENT_MANIPULATION\tACTION_ORDER\tTRIGGER_NAME\n'+triggers.map(t=>[t.tbl,t.timing,t.event,t.seq,t.name].join('\t')).join('\n');
    verifyTriggerOrder(review,tsv);
    const [before]=await runtime.execute("SELECT TABLE_NAME AS tbl,COLUMN_NAME AS col FROM information_schema.columns WHERE table_schema=? AND TABLE_NAME IN ('client','client_applications') AND COLUMN_NAME IN ('company_address','representative_first_name','representative_middle_name','representative_last_name')",[database]);
    assert.equal(before.length,0,'AUTH columns unexpectedly exist');
    if(candidateModes.includes(mode)) {
      const {phase2Part1Files}=await import('../../../database/migration-phase2.mjs');
      const {openDockerMysqlSocket}=await import('../../../database/mysql-docker-socket-transport.mjs');
      const {run009DisposableSocket}=await import('../../../database/migration-009-socket-adapter-candidate.mjs');
      owned();networkOwned([containerId]);await verify(admin,null);
      await admin.query(`CREATE TABLE \`${database}\`._enterflow_phase2_extension_history (file VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL PRIMARY KEY,checksum CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,state ENUM('applying','applied','failed') NOT NULL,started_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),applied_at DATETIME(3) NULL,error_code VARCHAR(80) NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      for(const [index,[file,checksum]] of phase2Part1Files.entries()) await admin.execute(`INSERT INTO \`${database}\`._enterflow_phase2_extension_history (file,checksum,state,started_at,applied_at) VALUES (?,?,'applied',?,?)`,[file,checksum,`2020-01-01 00:00:${String(index*2).padStart(2,'0')}.000`,`2020-01-01 00:00:${String(index*2+1).padStart(2,'0')}.000`]);
      const openSocket=()=>openDockerMysqlSocket({docker:cli,container:containerId,database,password:rootPassword});
      const target={schema:database,serverUuid:uuid};
      if(mode==='--009-candidate-preflight') {
        const candidate=await run009DisposableSocket({transport:openSocket(),target,mode:'preflight',sharedCompatibility:true});
        assert.deepEqual(candidate,{state:'pending',changed:false,mode:'preflight'});
        const [[ledger]]=await admin.query(`SELECT COUNT(*) AS total FROM \`${database}\`._enterflow_phase2_extension_history`);
        assert.equal(Number(ledger.total),6);
        const [remaining]=await runtime.execute("SELECT TABLE_NAME FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME IN ('client','client_applications') AND COLUMN_NAME IN ('company_address','representative_first_name','representative_middle_name','representative_last_name')",[database]);
        assert.equal(remaining.length,0);
        console.log('SOCKET_009_PASS complete export, pinned shared compatibility, pending synthetic ledger, no 009 writes');
      } else {
        const {runSocket009Fixture}=await import('./auth-disposable-socket009.mjs');
        await runSocket009Fixture({database,admin,openSocket,target,run009DisposableSocket,
          attest:async()=>{owned();networkOwned([containerId]);await verify(admin,null);},
          partial:mode==='--009-candidate-partial'});
      }
    } else {
    owned(); networkOwned([containerId]); await verify(admin,null);
    await admin.query(`ALTER TABLE \`${database}\`.client_applications ADD COLUMN company_address VARCHAR(255) NULL, ADD COLUMN representative_first_name VARCHAR(160) NULL, ADD COLUMN representative_middle_name VARCHAR(160) NULL, ADD COLUMN representative_last_name VARCHAR(160) NULL`);
    await admin.query(`ALTER TABLE \`${database}\`.client ADD COLUMN representative_first_name VARCHAR(160) NULL, ADD COLUMN representative_middle_name VARCHAR(160) NULL, ADD COLUMN representative_last_name VARCHAR(160) NULL`);
    const [columns]=await runtime.execute("SELECT TABLE_NAME AS tbl,COLUMN_NAME AS col,COLUMN_TYPE AS type,IS_NULLABLE AS nullable FROM information_schema.columns WHERE table_schema=? AND TABLE_NAME IN ('client','client_applications') AND COLUMN_NAME IN ('company_address','representative_first_name','representative_middle_name','representative_last_name')",[database]);
    assert.equal(columns.length,7); assert.ok(columns.every(c=>c.nullable==='YES' && c.type===(c.col==='company_address'?'varchar(255)':'varchar(160)')));
    if (address010 || industry010 || mode === '--auth-browser-and-cleanup') {
      owned(); networkOwned([containerId]); await verify(admin,null); await verify(runtime,database);
      const statements = await instant010Statements();
      const expected = {
        'client_applications.address_components': 'json',
        'client_applications.industry': 'varchar(120)',
        'client.province': 'varchar(255)', 'client.city_municipality': 'varchar(255)', 'client.barangay': 'varchar(255)',
      };
      const inspect = async () => {
        const [rows] = await runtime.execute(`SELECT CONCAT(TABLE_NAME,'.',COLUMN_NAME) name,COLUMN_TYPE type,IS_NULLABLE nullable,
          COLUMN_DEFAULT columnDefault,COLLATION_NAME collation FROM information_schema.columns WHERE TABLE_SCHEMA=DATABASE()
          AND (CONCAT(TABLE_NAME,'.',COLUMN_NAME) IN (?,?,?,?,?) OR (TABLE_NAME='client' AND COLUMN_NAME='zip_code'))`, Object.keys(expected));
        const zip = rows.find(row => row.name === 'client.zip_code');
        assert.equal(zip?.type, 'varchar(20)');
        const additions = rows.filter(row => row !== zip);
        assert.ok(additions.every(row => row.nullable === 'YES' && row.columnDefault === null));
        const industry = additions.find(row => row.name === 'client_applications.industry');
        if (industry) assert.equal(industry.collation, 'utf8mb4_unicode_ci');
        return Object.fromEntries(additions.map(row => [row.name, row.type]));
      };
      assert.deepEqual(await inspect(), {});
      await admin.query(`USE \`${database}\``);
      for (const statement of statements) {
        owned(); networkOwned([containerId]); await verify(admin,database);
        await admin.query(statement);
      }
      assert.deepEqual(await inspect(), expected);
      await verify(runtime,database);
      console.log('MIGRATION_010_PASS five nullable additions and existing textual ZIP on attested disposable MySQL');
    }
    if (online010) {
      const {runOnline010} = await import('./auth-online010.mjs');
      const attest = async selected => { owned(); networkOwned([containerId]); await verify(admin,selected); await verify(runtime,database); };
      await runOnline010({runtime,admin,attest,verify,networkOwned,owned,containerId,runId,database,uuid,dbPort:port,caPem,
        fingerprint,runtimePassword,rootPassword,cli});
    }
    if(address010 || industry010 || salesShipment || ['--auth-acceptance-and-cleanup','--auth-browser-and-cleanup'].includes(mode)) {
      const {runLiveAuth}=await import('./auth-disposable-live.mjs');
      let browserSuite;
      if (address010) browserSuite = (await import('./auth-address010-browser.mjs')).runAddressBrowser;
      if (industry010) browserSuite = (await import('./auth-industry010-browser.mjs')).runIndustryBrowser;
      if (salesShipment) browserSuite = (await import('./auth-sales-shipment-browser.mjs')).runSalesShipmentBrowser;
      await runLiveAuth({runtime,verify,networkOwned,owned,containerId,runId,database,uuid,dbPort:port,caPem,fingerprint,runtimePassword,browser:address010 || industry010 || salesShipment || mode==='--auth-browser-and-cleanup',browserSuite});
    }
    }
  }
  const tableCount = mode==='--009-expression-normalization-test' ? 1 :
    candidateModes.includes(mode)&&mode!=='--009-candidate-preflight' ? 44 : schema || restore010 ? 45 : 0;
  if (!registrationPolicy) console.log(JSON.stringify({result:'PASS',container:name,runId,port,database,serverVersion:'8.4.13',tlsVerified:true,socketUuidMatched:true,restrictedGrantsVerified:true,applicationTablesLoaded:Boolean(schema)||restore010,tables:tableCount,triggers:schema||restore010?47:0,authColumns:mode==='--009-candidate-partial'?4:(schema||restore010)&&mode!=='--009-candidate-preflight'?7:0,outboundNetworkIsolation:false}));
} finally {
  if(runtime) await runtime.end().catch(()=>{}); if(admin) await admin.end().catch(()=>{});
  if(containerId) { owned(); docker(['rm','--force',containerId]); assert.notEqual(docker(['inspect',containerId],true).status,0); console.log('Owned disposable container removed'); }
  if(networkId) { networkOwned([]); docker(['network','rm',networkId]); assert.notEqual(docker(['network','inspect',networkId],true).status,0); console.log('Owned dedicated network removed'); }
}
