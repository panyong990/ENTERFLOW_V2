import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { onlineDumpArgs, mysqlSocketArgs } from './auth-online010.mjs';

export async function runOnline010BinlogAnchor({ cli, containerId, rootPassword, database, admin, runtime, attest }) {
  assert.match(containerId, /^[0-9a-f]{64}$/);
  assert.match(database, /^enterflow_it_[0-9a-f]{16}$/);
  const restored = `${database}_replay`;
  await attest();

  function run(program, args, input) {
    return new Promise((resolve, reject) => {
      const child = spawn(cli, ['--context','desktop-linux','exec','-i','-e','MYSQL_PWD',containerId,program,...args],
        { env: { ...process.env, MYSQL_PWD: rootPassword }, windowsHide:true, timeout:30_000 });
      const chunks = [];
      child.stdout.on('data', chunk => chunks.push(chunk));
      const errors = [];
      child.stderr.on('data', chunk => errors.push(chunk));
      child.on('error', reject);
      child.stdin.on('error', reject);
      child.on('close', code => code === 0 ? resolve(Buffer.concat(chunks)) :
        reject(Error(`Disposable ${program} failed (${code}): ${Buffer.concat([...errors,...chunks]).toString('utf8').slice(0,550)}`)));
      child.stdin.end(input);
    });
  }

  let binlogTool = 'mysqlbinlog';
  const rpmPath = process.env.AUTH_010_MYSQL_CLIENT_RPM;
  if (rpmPath) {
    assert.ok(path.isAbsolute(rpmPath), 'Use an absolute path to the matching Oracle client RPM');
    const packagePath = '/tmp/enterflow-client.rpm';
    const keyPath = process.env.AUTH_010_MYSQL_RPM_KEY;
    if (keyPath) {
      assert.ok(path.isAbsolute(keyPath), 'Use an absolute path to the Oracle RPM signing key');
      await run('sh', ['-c', 'cat > /tmp/enterflow-mysql-rpm.pub'], await readFile(keyPath));
      await run('rpm', ['--import','/tmp/enterflow-mysql-rpm.pub']);
    }
    await run('sh', ['-c', 'cat > /tmp/enterflow-client.rpm'], await readFile(rpmPath));
    const signatures = (await run('rpm', ['-Kv',packagePath])).toString('utf8');
    assert.match(signatures, /Signature.*: OK/i, 'Oracle package signature was not verified by the pinned image');
    const binary = execFileSync('tar', ['-xOf',rpmPath,'./usr/bin/mysqlbinlog'], {maxBuffer:8*1024*1024,windowsHide:true});
    await run('sh', ['-c', 'cat > /tmp/enterflow-mysqlbinlog && chmod 700 /tmp/enterflow-mysqlbinlog'], binary);
    binlogTool = '/tmp/enterflow-mysqlbinlog';
  }
  assert.match((await run(binlogTool,['--version'])).toString('utf8'), /\b8\.4\.13\b/);

  await admin.query(`CREATE TABLE \`${database}\`.replay_probe(id INT PRIMARY KEY) ENGINE=InnoDB`);
  await runtime.query('INSERT INTO replay_probe VALUES (1)');
  let dump;
  let commitsDuringCapture = 0;
  await admin.query('SET SESSION lock_wait_timeout=2');
  await admin.query('LOCK INSTANCE FOR BACKUP');
  try {
    let done = false;
    const capture = run('mysqldump', [...mysqlSocketArgs,...onlineDumpArgs,'--source-data=2',database,'replay_probe'])
      .finally(() => { done = true; });
    async function writeWhileCapturing() {
      for (let id=2; id<=200 && !done; id++) {
        await runtime.execute('INSERT INTO replay_probe VALUES (?)',[id]);
        if (!done) commitsDuringCapture++;
      }
    }
    [dump] = await Promise.all([capture, writeWhileCapturing()]);
  } finally {
    await admin.query('UNLOCK INSTANCE');
  }
  assert.ok(commitsDuringCapture > 0, 'No synthetic commit overlapped capture');
  const anchor = /SOURCE_LOG_FILE='([^']+)',\s*SOURCE_LOG_POS=(\d+)/.exec(dump.toString('utf8'));
  assert.ok(anchor && /^binlog\.\d{6}$/.test(anchor[1]), 'Dump did not include the exact binary log anchor');
  await runtime.query('INSERT INTO replay_probe VALUES (1000)');
  const [[tip]] = await admin.query('SHOW BINARY LOG STATUS');
  assert.equal(tip.File, anchor[1], 'Unexpected isolated log rotation');
  assert.ok(Number(tip.Position) > Number(anchor[2]));
  const [expected] = await runtime.query('SELECT id FROM replay_probe ORDER BY id');
  await runtime.query('INSERT INTO replay_probe VALUES (2000)');
  await attest();
  await admin.query(`CREATE DATABASE \`${restored}\``);
  const mysql = [...mysqlSocketArgs,'--binary-mode','--skip-reconnect',restored];
  await run('mysql', mysql, dump);
  const [before] = await admin.query(`SELECT id FROM \`${restored}\`.replay_probe ORDER BY id`);
  assert.equal(before[0].id,1);
  assert.ok(before.every(row => row.id < 1000));
  const replay = await run(binlogTool, ['--verify-binlog-checksum','--require-row-format',
    `--rewrite-db=${database}->${restored}`,`--database=${restored}`,
    `--start-position=${anchor[2]}`,`--stop-position=${tip.Position}`,`/var/lib/mysql/${anchor[1]}`]);
  await run('mysql', mysql, replay);
  const [after] = await admin.query(`SELECT id FROM \`${restored}\`.replay_probe ORDER BY id`);
  assert.deepEqual(after, expected);
  assert.ok(after.length > before.length);
  console.log(`010_BINLOG_REPLAY_PASS ${commitsDuringCapture} concurrent synthetic commits, exact dump anchor, transaction-boundary replay, later commit excluded`);
}
