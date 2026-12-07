import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { history, root } from './migration-core.mjs';
import { loadApproved009Target, validateApproved009Target, migration009Checksum, migration009Columns, migration009Filename, migration009Path } from './migration-009-contract.mjs';
import { checkMigrationPrivileges, deploySharedMigration009, inspectSharedMigration009, sharedPhase2Target, validateSharedTarget, verifySharedCa, verifySharedMigration009Contract } from './migration-009-shared-phase2.mjs';

const fixtureProfile = Object.freeze({
  host:'192.0.2.10', port:13306, serverUuid:'11111111-1111-4111-8111-111111111111',
  caSha256:createHash('sha256').update('synthetic CA fixture').digest('hex'),
});
const target = sharedPhase2Target(fixtureProfile);
const conf = { DB_HOST:target.host, DB_PORT:target.port, DB_NAME:target.database,
  DB_MIGRATION_USER:'authorized_migrator', DB_TLS_SERVER_NAME:target.tlsName };
const allGrants = [{ 'Grants':`GRANT ALTER, CREATE, SELECT, INSERT, UPDATE ON \`${target.database}\`.* TO 'authorized_migrator'@'%'` }];
const historyDef = [
  ['file','varchar(255)','NO','PRI','ascii','ascii_bin',null,''], ['checksum','char(64)','NO','','ascii','ascii_general_ci',null,''],
  ['state',"enum('applying','applied','failed')",'NO','','utf8mb4','utf8mb4_0900_ai_ci',null,''],
  ['method',"enum('execute','baseline')",'NO','','utf8mb4','utf8mb4_0900_ai_ci',null,''],
  ['started_at','datetime(3)','NO','',null,null,'CURRENT_TIMESTAMP(3)','DEFAULT_GENERATED'],
  ['applied_at','datetime(3)','YES',null,null,null,null,''],
  ['error_code','varchar(80)','YES','','utf8mb4','utf8mb4_0900_ai_ci',null,''],
].map(([columnName,columnType,nullable,columnKey,charset,collation,defaultValue,extra],i)=>({ tableName:history,columnName,columnType,nullable,columnKey,charset,collation,defaultValue,extra,position:i+1,generationExpression:'' }));

function metadata({ schema='absent', historyExists=true, badHistory=false }={}) {
  const tables = [
    { tableName:'client_applications',tableType:'BASE TABLE',engine:'InnoDB',tableCollation:'utf8mb4_unicode_ci' },
    { tableName:'client',tableType:'BASE TABLE',engine:'InnoDB',tableCollation:'utf8mb4_unicode_ci' },
    ...(historyExists ? [{ tableName:history,tableType:'BASE TABLE',engine:badHistory?'MyISAM':'InnoDB',tableCollation:'utf8mb4_0900_ai_ci' }] : []),
  ];
  const columns = [
    ['client_applications','company_name','varchar(200)','NO',1], ['client_applications','contact_person','varchar(160)','NO',2],
    ['client','contact_person','varchar(160)','YES',1],
  ].map(([tableName,columnName,columnType,nullable,position])=>({ tableName,columnName,columnType,nullable,position,defaultValue:null,extra:'',generationExpression:'',charset:'utf8mb4',collation:'utf8mb4_unicode_ci',columnKey:'' }));
  if (schema === 'partial' || schema === 'applied') {
    const specs = schema === 'partial' ? migration009Columns.slice(0,1) : migration009Columns;
    for (const spec of specs) {
      const anchor=columns.find(item=>item.tableName===spec.table&&item.columnName===spec.after);
      const position=anchor.position+1;
      for (const c of columns) if (c.tableName===spec.table&&c.position>=position)c.position++;
      columns.push({ tableName:spec.table,columnName:spec.column,columnType:spec.type,nullable:'YES',position,defaultValue:null,
        extra:'',generationExpression:'',charset:'utf8mb4',collation:'utf8mb4_unicode_ci',columnKey:'' });
    }
    for (const c of columns) if (c.tableName==='client_applications'||c.tableName==='client') {
      columns.filter(x=>x.tableName===c.tableName).sort((a,b)=>a.position-b.position).forEach((x,i)=>x.position=i+1);
    }
  }
  return { tables, columns:[...columns,...(historyExists?historyDef.map(row=>badHistory&&row.columnName==='state'?{...row,columnType:'varchar(20)'}:row):[])] };
}

function fakeDb(options={}) {
  const meta=metadata(options); const state={...meta,record:options.record??null,lock:false,lockCalls:0,ddl:[],commits:0,rollbacks:0,failSecond:options.failSecond??false};
  const identity={name:target.database,version:target.version,serverUuid:target.serverUuid,
    account:'authorized_migrator@%',sqlMode:'ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_DATE'};
  const db={ connection:{stream:{}},state,
    async query(sql,params=[]) {
      if(sql.includes('SELECT DATABASE()'))return [[identity]];
      if(sql.includes('FROM information_schema.TABLES'))return [state.tables.filter(t=>params.includes(t.tableName))];
      if(sql.includes('FROM information_schema.COLUMNS'))return [state.columns.filter(c=>params.includes(c.tableName))];
      if(sql==='SHOW GRANTS FOR CURRENT_USER()')return [options.direct??allGrants];
      if(sql.includes('FROM information_schema.ENABLED_ROLES'))return [options.roles??[]];
      if(sql.startsWith('SHOW GRANTS FOR CURRENT_USER() USING'))return [options.effective??allGrants];
      if(/^ALTER TABLE/.test(sql)) {
        const nth=state.ddl.length+1; state.ddl.push(sql);
        if(state.failSecond&&nth===2) { const err=new Error('synthetic DDL failure');err.code='ER_TEST';throw err; }
        const table=sql.match(/^ALTER TABLE `?([a-z_]+)`?/i)?.[1];
        for(const spec of migration009Columns.filter(s=>s.table===table)) {
          const anchor=state.columns.find(c=>c.tableName===table&&c.columnName===spec.after);
          const pos=anchor.position+1; for(const c of state.columns)if(c.tableName===table&&c.position>=pos)c.position++;
          state.columns.push({tableName:table,columnName:spec.column,columnType:spec.type,nullable:'YES',position:pos,defaultValue:null,
            extra:'',generationExpression:'',charset:'utf8mb4',collation:'utf8mb4_unicode_ci',columnKey:''});
        }
        state.columns.filter(c=>c.tableName===table).sort((a,b)=>a.position-b.position).forEach((c,i)=>c.position=i+1);
        return [{warningStatus:0}];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    async execute(sql,params=[]) {
      if(sql.startsWith('SELECT GET_LOCK')) { state.lockCalls++; if(options.lockUnavailable)return [[{acquired:0}]]; state.lock=true;return [[{acquired:1}]]; }
      if(sql.startsWith('SELECT RELEASE_LOCK')) { state.lock=false;return [[{released:1}]]; }
      if(sql.startsWith('SELECT `file`'))return [[...(state.record?[state.record]:[])]];
      if(sql.startsWith('INSERT INTO')) { assert.equal(state.record,null);state.record={file:params[0],checksum:params[1],state:'applying',method:'execute',applied_at:null,error_code:null};return [{affectedRows:1,warningStatus:0}]; }
      if(sql.startsWith('UPDATE')) { if(sql.includes("state`='applied'")){state.record.state='applied';state.record.applied_at=new Date();state.record.error_code=null;}else{state.record.state='failed';state.record.error_code=params[0];}return [{affectedRows:1,warningStatus:0}]; }
      throw new Error(`Unexpected execute: ${sql}`);
    }, async commit(){state.commits++;}, async rollback(){state.rollbacks++;}, async end(){},
  };
  return db;
}
// Fake database and certificate for contract tests. The CLI always uses real profile validation.
const offline = { profile:fixtureProfile, verifyTargetProfile:()=>fixtureProfile, verifyPeer:()=>{} };

test('approved profiles reject substitutions, extra fields and repo-relative locations', async () => {
  assert.throws(()=>validateApproved009Target('tcp',fixtureProfile),/approved identity/);
  assert.throws(()=>validateApproved009Target('tcp',{...fixtureProfile,password:'synthetic'}),/profile fields/);
  assert.throws(()=>validateApproved009Target('socket',{serverUuid:fixtureProfile.serverUuid,
    containerName:'fixture',containerId:'a'.repeat(64),localPort:13306}),/approved identity/);
  await assert.rejects(loadApproved009Target('socket','profile.json'),/absolute private/);
  await assert.rejects(loadApproved009Target('tcp',path.join(root,'package.json')),/outside the repository/);
});

test('default shared operation rejects an unapproved target before querying', async () => {
  let queried = false;
  const db = { query() { queried = true; } };
  await assert.rejects(inspectSharedMigration009(db,conf,'preflight-009-shared',root,{profile:fixtureProfile}),/approved identity/);
  assert.equal(queried,false);
});

test('shared deployment pins original Migration 009 checksum and two ALTER statements',async()=>{
  const result=await verifySharedMigration009Contract(root);
  assert.equal(result.checksum,'2d6b9e6f4b8329d1bcd0816fd5166f2f3b3a1c4d25302d43ccd5b420d0b8e209');
  assert.equal(result.statements.length,2);
  assert.equal((await readFile(path.join(root,migration009Path),'utf8')).includes('company_address VARCHAR(255) NULL'),true);
});

test('rejects wrong host, database, server UUID, account, or TLS identity',()=>{
  const id={name:target.database,version:target.version,serverUuid:target.serverUuid,account:'authorized_migrator@%'};
  for(const change of [{DB_HOST:'127.0.0.1'},{DB_NAME:'other'},{DB_MIGRATION_USER:''},{DB_TLS_SERVER_NAME:'127.0.0.1'}])
    assert.throws(()=>validateSharedTarget({...conf,...change},id,target));
  assert.throws(()=>validateSharedTarget(conf,{...id,serverUuid:'wrong'},target));
  assert.throws(()=>validateSharedTarget(conf,{...id,account:'different_user@%'},target));
});

test('rejects a CA that does not match the approved certificate fingerprint',async()=>{
  await assert.rejects(verifySharedCa(Buffer.from('not-the-approved-ca'),target),/fingerprint mismatch/);
});

test('checks direct and role-derived grants at database and table scope',()=>{
  assert.equal(checkMigrationPrivileges([],allGrants).sufficient,true);
  assert.equal(checkMigrationPrivileges([],[],true).sufficient,false);
  assert.deepEqual(checkMigrationPrivileges(allGrants,[],true).missing,[]);
  const noCreate = allGrants.map(row => ({ Grants: row.Grants.replace('CREATE, ', '') }));
  assert.deepEqual(checkMigrationPrivileges(noCreate,[],true).missing, ['CREATE on client_applications', 'CREATE on client']);
});

test('read-only preflight reports exact absent schema and never writes',async()=>{
  const db=fakeDb(); const report=await inspectSharedMigration009(db,conf,'preflight-009-shared',root,{...offline});
  assert.equal(report.migration.schema,'absent');assert.equal(report.migration.history,'pending');assert.equal(report.ready,true);
  assert.equal(report.readOnly,true);assert.deepEqual(db.state.ddl,[]);assert.equal(db.state.record,null);
});

test('partial schema, missing history, incompatible history, and checksum mismatch fail closed',async()=>{
  await assert.rejects(inspectSharedMigration009(fakeDb({schema:'partial'}),conf,'status-009-shared',root,{...offline}),/partial/);
  const noHistory=await inspectSharedMigration009(fakeDb({historyExists:false}),conf,'status-009-shared',root,{...offline});
  assert.equal(noHistory.migration.canonicalHistoryTablePresent,false);assert.equal(noHistory.migration.history,'absent');assert.equal(noHistory.ready,false);
  await assert.rejects(inspectSharedMigration009(fakeDb({badHistory:true}),conf,'status-009-shared',root,{...offline}),/history table is missing or incompatible/);
  const temp=await mkdtemp(path.join(os.tmpdir(),'migration009-shared-checksum-'));
  try { await import('node:fs/promises').then(fs=>fs.mkdir(path.join(temp,'migrations')));
    await writeFile(path.join(temp,'migrations','009_client_registration_profile.sql'),'ALTER TABLE client ADD COLUMN wrong INT NULL;');
    await assert.rejects(verifySharedMigration009Contract(temp),/checksum mismatch/); }
  finally { await rm(temp,{recursive:true,force:true}); }
});

test('unresolved applying/failed history and applied/schema disagreement fail closed',async()=>{
  for(const state of ['applying','failed']) {
    const db=fakeDb({record:{file:migration009Path,checksum:migration009Checksum,method:'execute',state,applied_at:null,error_code:null}});
    await assert.rejects(inspectSharedMigration009(db,conf,'status-009-shared',root,{...offline}),new RegExp(state));
  }
  const mismatch=fakeDb({record:{file:migration009Path,checksum:migration009Checksum,method:'execute',state:'applied',applied_at:new Date(),error_code:null}});
  await assert.rejects(inspectSharedMigration009(mismatch,conf,'status-009-shared',root,{...offline}),/does not match/);
  const badChecksum=fakeDb({record:{file:migration009Path,checksum:'0'.repeat(64),method:'execute',state:'applied',applied_at:new Date(),error_code:null},schema:'applied'});
  await assert.rejects(inspectSharedMigration009(badChecksum,conf,'status-009-shared',root,{...offline}),/checksum or method mismatch/);
});

test('role-derived grants can satisfy preflight; missing grants are not treated as ready',async()=>{
  const roles=[{roleName:'migration_role',roleHost:'%'}];
  const roleDb=fakeDb({direct:[],roles,effective:allGrants});
  assert.equal((await inspectSharedMigration009(roleDb,conf,'preflight-009-shared',root,{...offline})).privileges.sufficient,true);
  const denied=await inspectSharedMigration009(fakeDb({direct:[],effective:[]}),conf,'preflight-009-shared',root,{...offline});
  assert.equal(denied.ready,false);assert.ok(denied.privileges.missing.includes('ALTER on client'));
});

test('already applied migration with exact schema is idempotent no-op',async()=>{
  const db=fakeDb({schema:'applied',record:{file:migration009Path,checksum:migration009Checksum,method:'execute',state:'applied',applied_at:new Date(),error_code:null}});
  const report=await inspectSharedMigration009(db,conf,'status-009-shared',root,{...offline});
  assert.equal(report.migration.schema,'applied');assert.equal(report.migration.history,'applied');
  assert.equal(report.ready,true);
  const preflight=await inspectSharedMigration009(db,conf,'preflight-009-shared',root,{...offline});
  assert.equal(preflight.ready,false);
  assert.deepEqual(db.state.ddl,[]);
});

test('deployment requires confirmation, backup, and maintenance readiness before lock or DDL',async()=>{
  const db=fakeDb();
  await assert.rejects(deploySharedMigration009(db,conf,root,{...offline}),/confirmation is required/);
  await assert.rejects(deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,...offline}),/backup readiness/);
  await assert.rejects(deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,backupReady:true,...offline}),/maintenance coordination/);
  assert.equal(db.state.lockCalls,0);assert.deepEqual(db.state.ddl,[]);
});

test('bounded lock contention stops before history or DDL writes',async()=>{
  const db=fakeDb({lockUnavailable:true});
  await assert.rejects(deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,backupReady:true,maintenanceApproved:true,...offline}),/lock unavailable/);
  assert.equal(db.state.lockCalls,1);assert.equal(db.state.record,null);assert.deepEqual(db.state.ddl,[]);
});

test('absent canonical history blocks deployment without creating a ledger',async()=>{
  const db=fakeDb({historyExists:false});
  await assert.rejects(deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,backupReady:true,maintenanceApproved:true,...offline}),/history table is absent/);
  assert.equal(db.state.record,null);assert.deepEqual(db.state.ddl,[]);assert.equal(db.state.lock,false);
});

test('complete migration records applying/applied and verifies exact seven-column postcondition',async()=>{
  const db=fakeDb();
  const result=await deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,backupReady:true,maintenanceApproved:true,...offline});
  assert.deepEqual(result,{alreadyApplied:false,schema:'applied',history:'applied',checksum:migration009Checksum});
  assert.equal(db.state.record.state,'applied');assert.equal(db.state.ddl.length,2);assert.equal(db.state.lock,false);
});

test('partial DDL failure records failed state and requires manual reconciliation',async()=>{
  const db=fakeDb({failSecond:true});
  await assert.rejects(deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,backupReady:true,maintenanceApproved:true,...offline}),/not transactionally reversible/);
  assert.equal(db.state.record.state,'failed');assert.equal(db.state.ddl.length,2);assert.equal(db.state.lock,false);
});

test('insufficient privileges never starts deployment',async()=>{
  const db=fakeDb({direct:[],effective:[]});
  await assert.rejects(deploySharedMigration009(db,conf,root,{confirmation:migration009Filename,backupReady:true,maintenanceApproved:true,...offline}),/privileges insufficient/);
  assert.equal(db.state.record,null);assert.deepEqual(db.state.ddl,[]);
});
