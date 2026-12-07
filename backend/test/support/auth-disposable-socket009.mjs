import assert from 'node:assert/strict';
import { phase2History, phase2Part1Files } from '../../../database/migration-phase2.mjs';
import { migration009Checksum, migration009Columns, migration009ColumnState, migration009Filename } from '../../../database/migration-009-contract.mjs';

const lock = 'enterflow:phase2:enterflow_phase2_db';

export async function runSocket009Fixture({ database, admin, openSocket, target, run009DisposableSocket, attest, partial }) {
  assert.match(database, /^enterflow_it_[a-f0-9]{16}$/);
  assert.equal(target.schema, database);
  const schema = '`' + database + '`';
  const history = schema + '.`' + phase2History + '`';

  // Reconstruct the pinned fixture only. The full metadata verifier must
  // still pass before the adapter can write. Never use this on an actual DB.
  await attest();
  await admin.query(`DROP TABLE ${schema}.quotation_addon`);
  await admin.query(`ALTER TABLE ${schema}.raw_material DROP INDEX uq_raw_material_item_code, DROP COLUMN item_code`);
  await admin.query(`ALTER TABLE ${schema}.purchase_order MODIFY COLUMN delivery_method_id BIGINT UNSIGNED NOT NULL`);

  const readLedger = async file => {
    const [rows] = await admin.execute(`SELECT file,checksum,state,started_at,applied_at,error_code FROM ${history} WHERE file=?`, [file]);
    assert.ok(rows.length <= 1);
    return rows[0] ?? null;
  };
  const originalRows = () => Promise.all(phase2Part1Files.map(([file]) => readLedger(file)));
  const originals = await originalRows();
  const verifyLedger = async state => {
    const [[{total}]] = await admin.query(`SELECT COUNT(*) AS total FROM ${history}`);
    assert.equal(Number(total), state ? 7 : 6);
    assert.deepEqual(await originalRows(), originals);
    const marker = await readLedger(migration009Filename);
    if (!state) return assert.equal(marker, null);
    assert.equal(marker.state, state);
    assert.equal(marker.checksum, migration009Checksum);
    assert.equal(marker.error_code, null);
    assert.ok(marker.started_at >= originals.at(-1).applied_at);
    if (state === 'applied') assert.ok(marker.applied_at >= marker.started_at);
    else assert.equal(marker.applied_at, null);
    return marker;
  };
  const readColumns = async () => {
    const [rows] = await admin.execute(`SELECT TABLE_NAME AS \`table\`,COLUMN_NAME AS \`column\`,ORDINAL_POSITION AS position,
      COLUMN_TYPE AS type,IS_NULLABLE AS nullable,EXTRA AS extra,GENERATION_EXPRESSION AS \`generated\`
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? AND TABLE_NAME IN ('client','client_applications')`, [database]);
    return rows;
  };
  const run = async (mode, transport = openSocket()) => {
    try {
      await attest();
      return await run009DisposableSocket({transport, target, mode, equivalentDdl: true});
    } finally {
      transport.close();
    }
  };

  const [[{acquired}]] = await admin.execute('SELECT GET_LOCK(?,0) AS acquired', [lock]);
  assert.equal(Number(acquired), 1);
  try {
    await assert.rejects(run('preflight'), /Phase 2 lock unavailable/);
  } finally {
    const [[{released}]] = await admin.execute('SELECT RELEASE_LOCK(?) AS released', [lock]);
    assert.equal(Number(released), 1);
  }
  assert.deepEqual(await run('preflight'), {state:'pending', changed:false, mode:'preflight'});
  await verifyLedger(null);
  assert.equal(migration009ColumnState(await readColumns()), 'absent');
  console.log('SOCKET_009_PASS pinned fixture preflight and competing lock refusal');

  if (!partial) {
    assert.deepEqual(await run('apply'), {state:'applied', changed:true, mode:'apply'});
    assert.equal(migration009ColumnState(await readColumns()), 'applied');
    const applied = await verifyLedger('applied');
    assert.deepEqual(await run('apply'), {state:'applied', changed:false, mode:'apply'});
    assert.deepEqual(await verifyLedger('applied'), applied);
    console.log('SOCKET_009_PASS seven columns, tracked apply and duplicate no-op');
    return;
  }

  const socket = openSocket();
  let secondDdl = false;
  try {
    await socket.query('SET SESSION lock_wait_timeout=1');
    const contested = {
      close: () => socket.close(),
      async query(sql) {
        if (sql.startsWith('ALTER TABLE `client` ')) {
          secondDdl = true;
          const [[{acquired: competitor}]] = await admin.execute('SELECT GET_LOCK(?,0) AS acquired', [lock]);
          assert.equal(Number(competitor), 0);
          await admin.query('START TRANSACTION');
          await admin.query(`SELECT client_id FROM ${schema}.client LIMIT 1`);
        }
        return socket.query(sql);
      },
    };
    await assert.rejects(run('apply', contested), error =>
      /no automatic retry or recovery/.test(error.message) && /Socket SQL execution failed/.test(error.cause?.message));
    assert.equal(secondDdl, true);
  } finally {
    socket.close();
    await admin.query('ROLLBACK');
  }
  const columns = await readColumns();
  assert.deepEqual(migration009Columns.filter(spec => columns.some(row =>
    row.table === spec.table && row.column === spec.column)), migration009Columns.filter(spec => spec.table === 'client_applications'));
  await verifyLedger('applying');
  await assert.rejects(run('apply'), /schema is partial; manual reconciliation required/);
  await verifyLedger('applying');
  console.log('SOCKET_009_PASS second ALTER blocked by real metadata lock, four columns persisted, applying marker retained, retry refused');
}
