import test from 'node:test';
import assert from 'node:assert/strict';
import { registrationFixture, runAuthAcceptance } from './auth-acceptance-scenarios.mjs';
import { validateRegistration } from '../../src/validation/registration.validation.js';
import { validateAuthTarget } from './auth-acceptance-target.mjs';
import { createAuthHttpAdapter } from './auth-acceptance-http-adapter.mjs';
import { inspectAuthSchema, verifyTriggerOrder } from './auth-schema-review.mjs';
import { prepareAuthSchemaPlan } from './auth-isolated-schema-plan.mjs';
import { verifyIntegrationDatabaseIdentity } from '../../src/config/integration-database-identity.js';
import { createHash } from 'node:crypto';
import { session } from '../../../database/test-fixtures/phase2-double.mjs';

test('isolated AUTH fixtures use the current validation contract and a bounded run identity', () => {
  const fixture = registrationFixture('0123456789abcdef', 'a', 'synthetic-password');
  const result = validateRegistration(fixture);
  assert.equal(result.success, true);
  assert.equal(result.data.contactPerson, 'Synthetic Contacta');
  assert.equal(result.data.representativeMiddleName, null);
  assert.throws(() => registrationFixture('../development', 'a', 'synthetic-password'));
});

test('adapter finds pending application through authenticated admin and rejects unexpected responses', async () => {
  const calls = [];
  const adapter = createAuthHttpAdapter({adminSession:'admin-cookie', observations:{}, request:async req => {
    calls.push(req);
    return {status:200,body:{data:{applications:[{id:'23',username:'fixture',email:'fixture@example.invalid'}],nextCursor:null}}};
  }});
  const row = await adapter.findPending({username:'fixture',email:'fixture@example.invalid'});
  assert.equal(row.id,'23');
  assert.equal(calls[0].session,'admin-cookie');
  await assert.rejects(adapter.register({}), /unexpected status/);
});

test('schema review identifies missing dependencies and trigger ordering groups without executing SQL', () => {
  const report = inspectAuthSchema(Buffer.from('CREATE TABLE `a` (FOREIGN KEY (`x`) REFERENCES `b` (`id`));\nCREATE TRIGGER `x` BEFORE UPDATE ON `a` FOR EACH ROW SET @a=1;\nCREATE TRIGGER `y` BEFORE UPDATE ON `a` FOR EACH ROW SET @a=2;'));
  assert.deepEqual(report.missingForeignKeys,['b']);
  assert.deepEqual(report.multiTriggerGroups,[['a:BEFORE:UPDATE',['x','y']]]);
  assert.equal(report.explicitOrder,false);
  const header = 'EVENT_OBJECT_TABLE\tACTION_TIMING\tEVENT_MANIPULATION\tACTION_ORDER\tTRIGGER_NAME';
  assert.equal(verifyTriggerOrder(report, `${header}\na\tBEFORE\tUPDATE\t1\tx\na\tBEFORE\tUPDATE\t2\ty`),true);
  assert.throws(() => verifyTriggerOrder(report, `${header}\na\tBEFORE\tUPDATE\t2\tx\na\tBEFORE\tUPDATE\t1\ty`));
});

test('scenario cannot proceed without explicitly supplied isolated operations', async () => {
  await assert.rejects(runAuthAcceptance({}, { runId: '0123456789abcdef', password: 'synthetic-password' }), TypeError);
});

test('target preflight rejects development ports, mounts and unverified TLS', async () => {
  const target = {runId:'0123456789abcdef',host:'127.0.0.1',bindHost:'127.0.0.1',port:49152,database:'enterflow_it_0123456789abcdef',uuid:'12345678-1234-4234-8234-123456789abc',containerId:'a'.repeat(64),containerLabel:'enterflow-auth-0123456789abcdef',image:'mysql@sha256:a81d043930e51745522bd5c430961cf8286f0a23f0a9a2a6e0108f7ea71b0902',tmpfs:true,mounts:[],tlsVerified:true,grantsVerified:true};
  assert.equal(validateAuthTarget(target).database, target.database);
  const [[knownTarget]] = await session({}, {}).query('SELECT DATABASE()');
  for (const change of [{port:62286},{port:63306},{uuid:knownTarget.serverUuid},{mounts:[{Type:'volume'}]},{tlsVerified:false},{host:'localhost'},{grantsVerified:false}]) assert.throws(() => validateAuthTarget({...target,...change}));
});

test('schema plan rejects unreviewed input before any initialization', () => {
  assert.throws(() => prepareAuthSchemaPlan(Buffer.from('CREATE TABLE x'),Buffer.from('other')), /changed/);
});

test('integration guard rejects unauthorized, wrong or missing certificate evidence', () => {
  const raw=Buffer.from('synthetic-certificate');
  const runtime={database:{name:'enterflow_it_0123456789abcdef'},integration:{serverUuid:'12345678-1234-4234-8234-123456789abc',certificateSha256:createHash('sha256').update(raw).digest('hex'),sqlMode:['STRICT_TRANS_TABLES']}};
  const row={databaseName:runtime.database.name,serverVersion:'8.4.13',serverUuid:runtime.integration.serverUuid,lowerCaseTableNames:0,timeZone:'+00:00',sqlMode:'STRICT_TRANS_TABLES'};
  assert.equal(verifyIntegrationDatabaseIdentity({runtime,row,authorized:true,certificateRaw:raw}),true);
  for(const input of [{authorized:false,certificateRaw:raw},{authorized:true,certificateRaw:Buffer.from('wrong')},{authorized:true,certificateRaw:undefined}]) assert.throws(()=>verifyIntegrationDatabaseIdentity({runtime,row,...input}));
});
