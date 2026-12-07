import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { root, history, checksum } from './migration-core.mjs';
import { migration009Checksum, migration009Columns, migration009Path, migration009Filename } from './migration-009-contract.mjs';
import { inspectMigration009, migratePhase2Registration009 } from './migration-009-phase2.mjs';
import { loadPhase2Baseline, phase2ExpectedMetadata, verifyPhase2Metadata, phase2ExpectedMetadataForActual } from './migration-phase2.mjs';
import { main } from './migrate.mjs';
import { session } from './test-fixtures/phase2-double.mjs';

const [[fixtureIdentity]] = await session({}, {}).query('SELECT DATABASE()');

const env = { DB_HOST:'127.0.0.1', DB_PORT:'62286', DB_NAME:'enterflow_phase2_db' };
const emptyResult = { affectedRows:0, warningStatus:0 };

function makeDb(options = {}) {
  const state = {
    tables: [
      { name:'client_applications', type:'BASE TABLE', engine:'InnoDB' },
      { name:'client', type:'BASE TABLE', engine:'InnoDB' },
      ...(options.history ? [{ name:history, type:'BASE TABLE', engine:'InnoDB' }] : []),
    ],
    columns: [
      { table:'client_applications', column:'company_name', type:'varchar(200)', nullable:'NO', position:1, default:null, extra:'', generated:'', charset:'utf8mb4', collation:'utf8mb4_unicode_ci', key:'' },
      { table:'client_applications', column:'contact_person', type:'varchar(160)', nullable:'NO', position:2, default:null, extra:'', generated:'', charset:'utf8mb4', collation:'utf8mb4_unicode_ci', key:'' },
      { table:'client', column:'contact_person', type:'varchar(160)', nullable:'YES', position:1, default:null, extra:'', generated:'', charset:'utf8mb4', collation:'utf8mb4_unicode_ci', key:'' },
    ],
    ledgerColumns: [], ledger:null, ddl:[], commits:0, rollbacks:0, locked:false, released:0,
    identity: options.identity ?? fixtureIdentity,
  };
  if (options.partial) state.columns.push({ ...state.columns[0], column:'company_address', type:'varchar(255)', nullable:'YES', position:2 });
  if (options.history) {
    state.ledgerColumns = [
      ['file','varchar(255)','NO','PRI','ascii','ascii_bin',null,'', '',1],
      ['checksum','char(64)','NO','','ascii','ascii_general_ci',null,'','',2],
      ['state',"enum('applying','applied','failed')",'NO','','utf8mb4','utf8mb4_0900_ai_ci',null,'','',3],
      ['method',"enum('execute','baseline')",'NO','','utf8mb4','utf8mb4_0900_ai_ci',null,'','',4],
      ['started_at','datetime(3)','NO','',null,null,'CURRENT_TIMESTAMP(3)','DEFAULT_GENERATED','',5],
      ['applied_at','datetime(3)','YES','',null,null,null,'','',6],
      ['error_code','varchar(80)','YES','','utf8mb4','utf8mb4_0900_ai_ci',null,'','',7],
    ].map(([column,type,nullable,key,charset,collation,def,extra,generated,position]) => ({ column,type,nullable,key,charset,collation,default:def,extra,generated,position }));
  }
  if (options.row) state.ledger = { file:migration009Path, checksum:migration009Checksum, method:'execute', started_at:new Date(), applied_at:null, error_code:null, ...options.row };

  const addReviewedColumns = table => {
      const specs = migration009Columns.filter(c => c.table === table);
      const existing = state.columns.filter(c => c.table === table).sort((a,b) => a.position-b.position);
      for (const spec of specs) {
        const anchor = existing.findIndex(c => c.column === spec.after);
        const position = anchor + 2;
        for (const c of existing) if (c.position >= position) c.position++;
        const column = { table, column:spec.column, type:spec.type, nullable:'YES', position, default:null, extra:'', generated:'', charset:'utf8mb4', collation:'utf8mb4_unicode_ci', key:'' };
        existing.splice(position-1,0,column); existing.forEach((c,i) => { c.position=i+1; });
        state.columns.push(column);
      }
  };
  const historyRecord = async (sql, params = []) => {
    if (/^INSERT INTO/.test(sql)) {
      assert.equal(state.ledger, null);
      state.ledger = { file:params[0], checksum:params[1], method:'execute', state:'applying', started_at:new Date(), applied_at:null, error_code:null };
      return [{ affectedRows:1, warningStatus:0 }];
    }
    if (/^UPDATE/.test(sql)) {
      const record = state.ledger;
      if (!record || !params.includes(record.file)) return [emptyResult];
      if (sql.includes("state='applied'")) Object.assign(record,{ state:'applied',applied_at:new Date(),error_code:null });
      else if (sql.includes("state='failed'")) Object.assign(record,{ state:'failed',error_code:params[0] });
      return [{ affectedRows:1, warningStatus:0 }];
    }
    return [[...(state.ledger ? [state.ledger] : [])]];
  };
  const db = {
    connection:{ stream:{} }, state,
    async query(sql, params = []) {
      if (sql.startsWith('SELECT DATABASE()')) return [[state.identity]];
      if (sql.includes('FROM information_schema.TABLES')) return [state.tables.filter(t => params.includes(t.name))];
      if (sql.includes('FROM information_schema.COLUMNS')) {
        if (params[0] === history) return [state.ledgerColumns];
        return [state.columns.filter(c => params.includes(c.table))];
      }
      if (sql.startsWith('CREATE TABLE')) {
        state.ddl.push('CREATE HISTORY');
        state.tables.push({ name:history,type:'BASE TABLE',engine:'InnoDB' });
        state.ledgerColumns = makeDb({history:true}).state.ledgerColumns;
        return [emptyResult];
      }
      if (/^ALTER TABLE/.test(sql)) {
        state.ddl.push(sql.includes('client_applications') ? 'ALTER APPLICATIONS' : 'ALTER CLIENT');
        if (options.failSecondAlter && state.ddl.filter(x => x.startsWith('ALTER')).length === 2) { const e = new Error('synthetic DDL failure'); e.code='SYNTHETIC_DDL_FAILURE'; throw e; }
        addReviewedColumns(sql.includes('client_applications') ? 'client_applications' : 'client');
        return [emptyResult];
      }
      throw new Error(`Unexpected synthetic query: ${sql}`);
    },
    async execute(sql, params = []) {
      if (sql.startsWith('SELECT GET_LOCK')) {
        if (options.lockUnavailable) return [[{ acquired:0 }]];
        state.locked=true; return [[{ acquired:1 }]];
      }
      if (sql.startsWith('SELECT RELEASE_LOCK')) { state.locked=false; state.released++; return [[{ released:1 }]]; }
      if (sql.startsWith('SELECT file,checksum')) return historyRecord(sql,params);
      if (sql.startsWith('INSERT INTO') || sql.startsWith('UPDATE')) return historyRecord(sql,params);
      throw new Error(`Unexpected synthetic execute: ${sql}`);
    },
    async commit() { state.commits++; }, async rollback() { state.rollbacks++; }, async end() {},
  };
  return db;
}

const bypassTls = { verifyPeer() {} };

test('contract pins reviewed filename and normalized checksum without changing migration SQL', async () => {
  const { readFile } = await import('node:fs/promises');
  const sql = await readFile(path.join(root,migration009Path),'utf8');
  assert.equal(migration009Filename,'009_client_registration_profile.sql');
  assert.equal(checksum(sql),migration009Checksum);
  assert.equal(migration009Checksum,'2d6b9e6f4b8329d1bcd0816fd5166f2f3b3a1c4d25302d43ccd5b420d0b8e209');
});

test('Phase 2 metadata contract accepts pre-009 and exact post-009 schema', async () => {
  const baseline = await loadPhase2Baseline(root);
  const pre = phase2ExpectedMetadata(baseline,3,false);
  verifyPhase2Metadata(pre,phase2ExpectedMetadataForActual(baseline,3,false,pre));
  const post = phase2ExpectedMetadata(baseline,3,false,true);
  verifyPhase2Metadata(post,phase2ExpectedMetadataForActual(baseline,3,false,post));
  const postWithCanonicalHistory = phase2ExpectedMetadata(baseline,3,false,true,true,'utf8mb4_0900_ai_ci');
  verifyPhase2Metadata(postWithCanonicalHistory,phase2ExpectedMetadataForActual(baseline,3,false,postWithCanonicalHistory));
  const incompatible = structuredClone(post);
  incompatible.columns.find(c=>c.table==='client'&&c.column==='representative_middle_name').type='varchar(159)';
  assert.throws(()=>phase2ExpectedMetadataForActual(baseline,3,false,incompatible),/definition mismatch/);
});

test('preflight and status are read-only and report missing history as unready', async () => {
  for (const command of ['preflight-009','status-009']) {
    const db=makeDb(); const logs=[];
    const report=await inspectMigration009(db,env,command,root,x=>logs.push(x),bypassTls);
    assert.equal(report.migration.schema,'absent'); assert.equal(report.migration.history,'absent');
    assert.equal(report.migration.ready,false);
    assert.equal(report.readOnly,true); assert.deepEqual(db.state.ddl,[]); assert.equal(db.state.locked,false);
  }
});

test('absent history blocks the isolated deployment without creating a ledger', async () => {
  const db=makeDb();
  await assert.rejects(migratePhase2Registration009(db,env,root,()=>{},{...bypassTls,confirmation:migration009Filename}),/history is absent/);
  assert.deepEqual(db.state.ddl,[]);
  assert.equal(db.state.ledger,null);
});

test('simulated deployment with existing history records applying/applied and is idempotent', async () => {
  const db=makeDb({history:true}); const logs=[];
  const first=await migratePhase2Registration009(db,env,root,x=>logs.push(x),{...bypassTls,confirmation:migration009Filename});
  assert.equal(first.alreadyApplied,false); assert.equal(first.migration.schema,'applied'); assert.equal(first.migration.history,'applied');
  assert.deepEqual(db.state.ddl,['ALTER APPLICATIONS','ALTER CLIENT']);
  assert.equal(db.state.ledger.state,'applied'); assert.equal(db.state.released,1);
  const duplicate=await migratePhase2Registration009(db,env,root,x=>logs.push(x),{...bypassTls,confirmation:migration009Filename});
  assert.equal(duplicate.alreadyApplied,true); assert.equal(db.state.ddl.length,2); assert.equal(db.state.released,2);
});

test('wrong target and absent deployment confirmation fail before DDL', async () => {
  const wrong=makeDb({identity:{name:'enterflow_db',version:'8.4.13',serverUuid:'wrong'}});
  await assert.rejects(migratePhase2Registration009(wrong,env,root,()=>{},{...bypassTls,confirmation:migration009Filename}),/identity mismatch/);
  const db=makeDb();
  await assert.rejects(migratePhase2Registration009(db,env,root,()=>{},bypassTls),/confirmation is required/);
  assert.deepEqual(db.state.ddl,[]);
});

test('CLI blocks 009 deployment before connecting and keeps scoped read-only inspection', async () => {
  let connected=0, inspected=0;
  const db=makeDb();
  const deps={
    rethrow:true,
    loadPhase2Env:async()=>({...env,DB_MIGRATION_USER:'synthetic',DB_MIGRATION_PASSWORD:'synthetic',DB_SSL_CA:'synthetic-ca'}),
    env:{}, readFile:async()=> 'synthetic CA', phase2Password:async()=> 'synthetic',
    connectPhase2:async()=>{ connected++; return db; },
    inspectMigration009:async (_db,_env,command)=>{ inspected++; assert.ok(['preflight-009','status-009'].includes(command)); return {migration:{ready:true}}; },
  };
  await assert.rejects(main(['migrate-009','--profile','phase2','--env-file','synthetic'],deps),/deployment is on hold/);
  await assert.rejects(main(['migrate-009','--profile','phase2','--env-file','synthetic','--confirm-migration-009'],deps),/deployment is on hold/);
  assert.equal(connected,0);
  await main(['preflight-009','--profile','phase2','--env-file','synthetic'],deps);
  await main(['status-009','--profile','phase2','--env-file','synthetic'],deps);
  assert.equal(connected,2); assert.equal(inspected,2);
});

test('checksum mismatch fails before target inspection', async () => {
  const temp=await mkdtemp(path.join(os.tmpdir(),'migration009-bad-checksum-'));
  try {
    await mkdir(path.join(temp,'migrations'));
    await writeFile(path.join(temp,migration009Path),'ALTER TABLE client ADD COLUMN unsafe INT NULL;\n');
    const db=makeDb();
    await assert.rejects(inspectMigration009(db,env,'preflight-009',temp,()=>{},bypassTls),/checksum mismatch/);
    assert.equal(db.state.ddl.length,0);
  } finally { await rm(temp,{recursive:true,force:true}); }
});

test('partial schema and incompatible history are refused without DDL', async () => {
  const partial=makeDb({partial:true});
  await assert.rejects(inspectMigration009(partial,env,'status-009',root,()=>{},bypassTls),/partial/);
  for (const state of ['applying','failed']) {
    const db=makeDb({history:true,row:{state}});
    await assert.rejects(inspectMigration009(db,env,'preflight-009',root,()=>{},bypassTls),new RegExp(state));
    assert.equal(db.state.ddl.length,0);
  }
  const wrongChecksum=makeDb({history:true,row:{state:'applied',applied_at:new Date(),checksum:'wrong'}});
  await assert.rejects(inspectMigration009(wrongChecksum,env,'status-009',root,()=>{},bypassTls),/checksum mismatch/);
  const incompleteApplied=makeDb({history:true,row:{state:'applied',applied_at:new Date()}});
  await assert.rejects(inspectMigration009(incompleteApplied,env,'status-009',root,()=>{},bypassTls),/does not match/);
  const incompatibleLedger=makeDb({history:true}); incompatibleLedger.state.ledgerColumns[1].collation='ascii_bin';
  await assert.rejects(inspectMigration009(incompatibleLedger,env,'status-009',root,()=>{},bypassTls),/history column is incompatible/);
});

test('lock contention makes no schema or history changes', async () => {
  const db=makeDb({lockUnavailable:true});
  await assert.rejects(migratePhase2Registration009(db,env,root,()=>{},{...bypassTls,confirmation:migration009Filename}),/lock unavailable/);
  assert.deepEqual(db.state.ddl,[]); assert.equal(db.state.released,0);
});

test('failed partial execution leaves failed marker and blocks automatic retry', async () => {
  const db=makeDb({history:true,failSecondAlter:true});
  await assert.rejects(migratePhase2Registration009(db,env,root,()=>{},{...bypassTls,confirmation:migration009Filename}),/partial DDL may exist/);
  assert.equal(db.state.ledger.state,'failed'); assert.equal(db.state.ddl.filter(x=>x.startsWith('ALTER')).length,2);
  await assert.rejects(migratePhase2Registration009(db,env,root,()=>{},{...bypassTls,confirmation:migration009Filename}),/failed|partial/);
  assert.equal(db.state.ddl.filter(x=>x.startsWith('ALTER')).length,2);
});

test('history without schema and complete schema without history are rejected', async () => {
  const noSchema=makeDb({history:true,row:{state:'applied',applied_at:new Date()}});
  await assert.rejects(inspectMigration009(noSchema,env,'status-009',root,()=>{},bypassTls),/does not match/);
  const db=makeDb();
  // A schema left by an untracked or externally interrupted DDL must not be adopted.
  for (const table of ['client_applications','client']) {
    const specs=migration009Columns.filter(c=>c.table===table);
    const ordered = table === 'client_applications'
      ? ['company_name','company_address','contact_person','representative_first_name','representative_middle_name','representative_last_name']
      : ['contact_person','representative_first_name','representative_middle_name','representative_last_name'];
    for (const [i,column] of ordered.entries()) {
      const spec=specs.find(x=>x.column===column);
      if (spec) db.state.columns.push({table,column,type:spec.type,nullable:'YES',position:i+1,default:null,extra:'',generated:''});
      else db.state.columns.find(x=>x.table===table&&x.column===column).position=i+1;
    }
  }
  await assert.rejects(inspectMigration009(db,env,'status-009',root,()=>{},bypassTls),/without its canonical history/);
});
