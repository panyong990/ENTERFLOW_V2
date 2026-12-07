import test from 'node:test';
import assert from 'node:assert/strict';
import {notifyProductionEvent} from './production-notifications.js';

const roleIds = {
  owner:'1',
  operations:'2',
  production:'3',
  warehouse:'4'
};

function harness({empty=false,fail=false}={}) {
  const lookups = [];
  const writes = [];

  const connection = {
    async execute(sql,params) {
      if (sql.includes('LOWER(r.role_name)=?')) {
        assert.match(sql,/u.status='active'/);
        assert.match(sql,/NOT EXISTS\(SELECT 1 FROM client_user/);

        const [role] = params;

        assert.ok(Object.hasOwn(roleIds,role));

        lookups.push(role);

        return [empty ? [] : [{id:roleIds[role]}]];
      }

      if (sql.startsWith('INSERT INTO notification')) {
        if (fail) throw new Error('Simulated insert failure');

        writes.push(params);

        return [{
          affectedRows:1,
          insertId:writes.length,
          warningStatus:0
        }];
      }

      throw new Error(`Unexpected SQL: ${sql}`);
    }
  };

  return {connection,lookups,writes};
}

const cases = [
  ['stage_completed',['owner','operations','production']],
  ['all_stages_completed',['owner','operations','production']],
  ['job_order_completed',['owner','operations','warehouse']],
  ['stage_reverted',['owner','operations']],
  ['shortage_reported',['warehouse']],
  ['shortages_resolved',['warehouse','production']]
];

for (const [event,roles] of cases) {
  test(`${event} notifies only intended active recipients`,async () => {
    const h = harness();

    await notifyProductionEvent(
      h.connection,event,'Synthetic JO notification'
    );

    assert.deepEqual(h.lookups,roles);

    assert.deepEqual(
      h.writes.map(row => row[0]),
      roles.map(role => roleIds[role])
    );

    for (const row of h.writes) {
      assert.equal(row[2],'Synthetic JO notification');
      assert.equal(row[3],'production');
    }
  });
}

test('Final inspection does not notify Warehouse of dispatch readiness',async () => {
  const h = harness();

  await notifyProductionEvent(
    h.connection,'all_stages_completed',
    'Awaiting explicit Complete JO'
  );

  assert.ok(!h.lookups.includes('warehouse'));
  assert.ok(h.writes.every(row => row[0] !== roleIds.warehouse));
});

test('shortage resolution excludes its actor while notifying other Warehouse and Production users',async()=>{
  const calls=[];const connection={async execute(sql,params){calls.push({sql,params});
    if(sql.includes('LOWER(r.role_name)=?')) {
      if(params[0]==='warehouse') {assert.match(sql,/u\.user_id<>\?/);assert.deepEqual(params,['warehouse','81']);return [[{id:'82'}]];}
      assert.deepEqual(params,['production']);return [[{id:'83'}]];
    }
    assert.ok(sql.startsWith('INSERT INTO notification'));
    return [{affectedRows:1,insertId:calls.length,warningStatus:0}];
  }};
  await notifyProductionEvent(connection,'shortages_resolved','JO-2026-0008: resolved',{excludeUserId:'81',excludeRole:'warehouse'});
  assert.deepEqual(calls.filter(call=>call.sql.startsWith('INSERT INTO notification')).map(call=>call.params[0]),['82','83']);
});

test('stage progress still reaches other Production users but excludes the initiating account',async()=>{
  const calls=[];const connection={async execute(sql,params){calls.push({sql,params});
    if(sql.includes('LOWER(r.role_name)=?')) {
      if(params[0]==='production') {assert.match(sql,/u\.user_id<>\?/);assert.deepEqual(params,['production','83']);return [[{id:'84'}]];}
      return [[{id:params[0]==='owner'?'1':'2'}]];
    }
    assert.ok(sql.startsWith('INSERT INTO notification'));return [{affectedRows:1,insertId:1,warningStatus:0}];
  }};
  await notifyProductionEvent(connection,'stage_completed','JO-2026-0008: Molding completed.',{excludeUserId:'83',excludeRole:'production'});
  assert.deepEqual(calls.filter(call=>call.sql.startsWith('INSERT INTO notification')).map(call=>call.params[0]),['1','2','84']);
});

test('No active recipients produces no fabricated notification',async () => {
  const h = harness({empty:true});

  await notifyProductionEvent(
    h.connection,'job_order_completed','JO-TEST'
  );

  assert.equal(h.writes.length,0);
});

test('Unknown notification events fail before database access',async () => {
  const h = harness();

  await assert.rejects(async () =>
    notifyProductionEvent(
      h.connection,'unauthorized_event','JO-TEST'
    )
  );

  assert.equal(h.lookups.length,0);
  assert.equal(h.writes.length,0);
});

test('Notification insertion failure is propagated to the transaction',async () => {
  const h = harness({fail:true});

  await assert.rejects(async () =>
    notifyProductionEvent(
      h.connection,'job_order_completed','JO-TEST'
    )
  );

  assert.equal(h.writes.length,0);
});
