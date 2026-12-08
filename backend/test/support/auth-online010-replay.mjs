import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {open, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {promisify} from 'node:util';
import {shared009Schema} from '../../../database/migration-009-contract.mjs';

const exec = promisify(execFile);
const sha = data => createHash('sha256').update(data).digest('hex');
const sliceName = 'anchored-replay.binlog';
const maxRange = 8 * 1024 * 1024;

async function dockerExec(docker, id, args, options = {}) {
  assert.match(id,/^[a-f0-9]{64}$/);
  try {
    const {stdout} = await exec(docker,['--context','desktop-linux','exec',id,...args],
      {encoding:'buffer',timeout:15_000,maxBuffer:maxRange * 2,windowsHide:true,...options});
    return stdout;
  } catch (error) { throw Error(`Isolated binlog tool or bounded read failed (${error.code ?? 'unknown'})`); }
}

function countApplicationTransactions(bytes, tables) {
  let inTransaction=false, hasRows=false, transactions=0, rowsEvents=0;
  const mapped = new Map(), touched = new Set();
  const allowed = new Set(tables);
  for (let pos=0;pos<bytes.length;) {
    assert.ok(pos+23<=bytes.length,'Truncated binlog event header');
    const type=bytes[pos+4], length=bytes.readUInt32LE(pos+9);
    assert.ok(length>=23 && pos+length<=bytes.length,'Invalid binlog event length');
    const payload=bytes.subarray(pos+19,pos+length-4);
    if (type===33 || type===34) {
      assert.equal(inTransaction,false,'Unexpected GTID inside transaction');
    } else if (type===2) {
      assert.ok(payload.length>=14 && !inTransaction,'Only standalone BEGIN is permitted');
      const statement=13+payload.readUInt16LE(11)+payload[8]+1;
      assert.ok(payload.subarray(statement).equals(Buffer.from('BEGIN')),'Statement event refused');
      inTransaction=true;
    } else if (type===19) {
      assert.ok(inTransaction && payload.length>=12,'Invalid table map');
      const tableAt=10+payload[8];
      assert.ok(tableAt+1<payload.length && payload[tableAt-1]===0,'Invalid table map name');
      const tableEnd=tableAt+1+payload[tableAt];
      assert.ok(tableEnd<payload.length && payload[tableEnd]===0,'Invalid table map terminator');
      const table=payload.toString('ascii',tableAt+1,tableEnd);
      assert.ok(payload.toString('ascii',9,tableAt-1)===shared009Schema && allowed.has(table),
        'Binlog transaction references an out-of-scope schema or table');
      mapped.set(payload.readUIntLE(0,6),table);
    } else if ([30,31,32,39].includes(type)) {
      const table=inTransaction && payload.length>=8 && mapped.get(payload.readUIntLE(0,6));
      assert.ok(table,'Row event missing an allowlisted table map');
      touched.add(table);
      hasRows=true;
      rowsEvents++;
      if (payload.readUInt16LE(6) & 1) mapped.clear();
    } else if (type===16) {
      assert.ok(inTransaction && hasRows,'Unexpected commit event');
      mapped.clear();
      transactions++;
      inTransaction=false;
      hasRows=false;
    } else {
      throw Error(`Unsupported event type ${type} in bounded replay window`);
    }
    pos+=length;
  }
  assert.ok(!inTransaction,'Replay window must end on a committed transaction boundary');
  return {transactions,rowsEvents,tables:[...touched].sort()};
}

// The existing native backup lock excludes DDL and the advisory lock excludes
// migration operators throughout this slice. Retain only this capture's
// application interval plus the format descriptor, never a whole shared log.
export async function saveOnline010ReplaySlice({docker,containerId,dir,logBase,start,end,tables}) {
  assert.ok(start.file===end.file && /^binlog\.\d{6}$/.test(start.file) && logBase==='/var/lib/mysql/binlog',
    'Replay window must be in one pinned log file');
  const from=Number(start.offset), to=Number(end.offset);
  assert.ok(Number.isSafeInteger(from) && Number.isSafeInteger(to) && from>=23 && to>=from &&
    to-from<=maxRange,'Replay window exceeds bounded read scope');
  const file=`${path.posix.dirname(logBase)}/${start.file}`;
  const read = async (offset,size) => {
    const bytes=await dockerExec(docker,containerId,['dd',`if=${file}`,'iflag=skip_bytes,count_bytes',
      `skip=${offset}`,`count=${size}`,'status=none']);
    assert.equal(bytes.length,size,'Short binlog read');
    return bytes;
  };
  const head=await read(0,23);
  assert.equal(head.subarray(0,4).toString('hex'),'fe62696e','Binlog file signature mismatch');
  assert.equal(head[8],15,'Expected binlog format descriptor');
  const prefixLength=4+head.readUInt32LE(13);
  assert.ok(prefixLength>23 && prefixLength<=1024 && from>=prefixLength,'Invalid binlog format descriptor length');
  const format=await read(0,prefixLength);
  const payload=to===from ? Buffer.alloc(0) : await read(from,to-from);
  const counts=countApplicationTransactions(payload,tables);
  const slice=Buffer.concat([format,payload]);
  await writeFile(path.join(dir,sliceName),slice,{mode:0o600,flag:'wx'});
  return {sha256:sha(slice),prefixLength,bytes:payload.length,...counts};
}

export async function replayOnline010Slice({cli,containerId,database,rootPassword,dir,manifest,runMysql}) {
  assert.match(database,/^enterflow_it_[a-f0-9]{16}$/);
  const expected=manifest.binaryLog.replay;
  const sliceFile=path.join(dir,sliceName);
  const slice=await readFile(sliceFile);
  assert.equal(sha(slice),expected.sha256,'Replay slice checksum changed');
  assert.deepEqual(countApplicationTransactions(slice.subarray(expected.prefixLength),manifest.tables),
    {transactions:expected.transactions,rowsEvents:expected.rowsEvents,tables:expected.tables});

  const rpmPath=process.env.AUTH_010_MYSQL_CLIENT_RPM, keyPath=process.env.AUTH_010_MYSQL_RPM_KEY;
  assert.ok(rpmPath && keyPath && path.isAbsolute(rpmPath) && path.isAbsolute(keyPath),'Verified Oracle client RPM and signing key paths required');
  const docker=async (...args)=>exec(cli,['--context','desktop-linux',...args],{timeout:15_000,windowsHide:true});
  await docker('cp',keyPath,`${containerId}:/tmp/enterflow-client.pub`);
  await docker('cp',rpmPath,`${containerId}:/tmp/enterflow-client.rpm`);
  await dockerExec(cli,containerId,['rpm','--import','/tmp/enterflow-client.pub']);
  const signature=await dockerExec(cli,containerId,['rpm','-Kv','/tmp/enterflow-client.rpm']);
  assert.match(signature.toString('utf8'),/Signature.*: OK/i,'Oracle client RPM signature verification failed');
  const toolFile=path.join(dir,'mysqlbinlog-8.4.13');
  const extracted=execFileSync('tar',['-xOf',rpmPath,'./usr/bin/mysqlbinlog'],{maxBuffer:maxRange,windowsHide:true});
  await writeFile(toolFile,extracted,{mode:0o600,flag:'wx'});
  try { await docker('cp',toolFile,`${containerId}:/tmp/enterflow-mysqlbinlog`); }
  finally { const {unlink}=await import('node:fs/promises'); await unlink(toolFile); }
  await dockerExec(cli,containerId,['chmod','700','/tmp/enterflow-mysqlbinlog']);
  const version=await dockerExec(cli,containerId,['/tmp/enterflow-mysqlbinlog','--version']);
  assert.match(version.toString('utf8'),/\b8\.4\.13\b/);
  await docker('cp',sliceFile,`${containerId}:/tmp/enterflow-replay.binlog`);
  const replay=await dockerExec(cli,containerId,['/tmp/enterflow-mysqlbinlog','--verify-binlog-checksum',
    '--require-row-format','--skip-gtids',`--rewrite-db=${shared009Schema}->${database}`,`--database=${database}`,
    `--start-position=${expected.prefixLength}`,'/tmp/enterflow-replay.binlog']);
  const sqlFile=path.join(dir,'verified-replay.sql');
  const handle=await open(sqlFile,'wx+',0o600);
  try { await handle.writeFile(replay); await handle.sync(); } finally { await handle.close(); }
  const input=await open(sqlFile,'r');
  try {
    await runMysql('mysql',['--batch','--binary-mode','--skip-reconnect',database],
      {stdin:input.fd,label:'Disposable anchored binlog replay'});
  } finally { await input.close(); }
  await writeFile(path.join(dir,'replay-verification.json'),JSON.stringify({verifiedAt:new Date().toISOString(),
    snapshot:manifest.binaryLog.exactSnapshotPosition,endpoint:manifest.binaryLog.end,sourceSliceSha256:expected.sha256,
    sqlSha256:sha(replay),transactions:expected.transactions,rowEvents:expected.rowsEvents,tables:expected.tables},null,2),{mode:0o600,flag:'wx'});
  console.log(`ONLINE_REPLAY_PASS: exact checked anchor and endpoint, ${expected.transactions} application transactions applied`);
}
