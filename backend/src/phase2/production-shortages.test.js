import test from 'node:test';
import assert from 'node:assert/strict';
import {createProductionJobOrdersService} from './production.js';

const actor = {
  userId:'8',
  roleCode:'production',
  accountType:'employee'
};

const confirmation = {
  confirmedReceived:true,
  reason:'Required materials physically received and checked.'
};

function harness(options = {}) {
  const calls = [];
  const writes = [];
  let commits = 0;
  let rollbacks = 0;

  const db = {
    async getConnection() {
      return {
        async beginTransaction() {},
        async commit() { commits++; },
        async rollback() { rollbacks++; },
        release() {},
        destroy() {},

        async execute(sql,params = []) {
          // Recipient lookup is separate from actor authorization.
          if (sql.includes('LOWER(r.role_name)=?') &&
              sql.includes('NOT EXISTS(SELECT 1 FROM client_user')) {
            if (options.notificationFailure) {
              throw new Error('Simulated notification failure');
            }
            return [[]];
          }
          const query = sql.replace(/\s+/g,' ').trim();
          calls.push({query,params});

          if (query.includes('FROM user_account u JOIN role r')) {
            return [[{
              userId:'8',
              roleCode:'production',
              status:'active',
              mustChangePassword:0,
              clientId:null
            }]];
          }

          if (query.includes('SELECT CAST(q.inquiry_id AS CHAR) id FROM job_order')) {
            return [[{id:'91'}]];
          }

          if (query.includes('FROM inquiry WHERE inquiry_id=')) {
            return [[{
              id:'91',
              status:options.inquiryStatus ?? 'in_production'
            }]];
          }

          if (query.includes('FROM job_order WHERE jo_id=')) {
            return [[{
              status:options.jobStatus ?? 'in_production',
              archived_at:options.archived ?? null,
              completed_at:options.completed ?? null
            }]];
          }

          if (query.includes('SELECT delivery_id FROM delivery')) {
            return [options.delivery ? [{delivery_id:'10'}] : []];
          }

          if (query.includes('WHERE report_id=? AND jo_id=? FOR UPDATE')) {
            if (params.join(',') !== '701,501') return [[]];

            return [[{
              id:'701',
              materialId:'601',
              quantityNeeded:'5.0000',
              status:options.reportStatus ?? 'pending',
              resolvedAt:options.resolvedAt ?? null
            }]];
          }


          if (query.startsWith('SELECT operation_key FROM stock_movement')) {
            assert.deepEqual(params,[
              'shortage-supply:701','501','601'
            ]);

            return [options.unsupplied
              ? []
              : [{operation_key:'shortage-supply:701'}]];
          }

          if (query.startsWith('UPDATE material_shortage_report')) {
            writes.push({query,params});
            return [{
              affectedRows:options.stale ? 0 : 1,
              warningStatus:0
            }];
          }

          if (query.startsWith('SELECT COUNT(*) total FROM material_shortage_report')) {
            return [[{total:options.remaining ?? 0}]];
          }

          if (query.startsWith('INSERT INTO audit_event')) {
            if (options.auditFailure) {
              throw new Error('Simulated audit failure');
            }

            writes.push({query,params});
            return [{affectedRows:1,insertId:901,warningStatus:0}];
          }

          throw new Error('Unexpected SQL: '+query);
        }
      };
    }
  };

  return {
    service:createProductionJobOrdersService({db}),
    calls,writes,
    get commits() { return commits; },
    get rollbacks() { return rollbacks; }
  };
}

test('Last resolved shortage removes the hold with an authenticated audit', async () => {
  const h = harness();

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.success,true);
  assert.equal(result.data.paused,false);
  assert.equal(result.data.unresolvedCount,0);
  assert.equal(h.commits,1);
  assert.equal(h.writes.length,2);

  assert.match(h.writes[0].query,/UPDATE material_shortage_report/);
  assert.match(h.writes[0].query,/UTC_TIMESTAMP/);
  assert.deepEqual(h.writes[0].params,['701','501']);

  const audit = h.writes[1].params;

  assert.equal(audit[0],'8');
  assert.equal(audit[1],'material.shortage_resolved');
  assert.equal(audit[6],confirmation.reason);
});

test('Resolving one shortage does not remove other unresolved holds', async () => {
  const h = harness({remaining:2});

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.success,true);
  assert.equal(result.data.paused,true);
  assert.equal(result.data.unresolvedCount,2);
  assert.equal(h.writes.length,2);
});

test('Confirmation and a nonblank resolution reason are mandatory', async () => {
  for (const body of [
    {},
    {confirmedReceived:false,reason:'Received'},
    {confirmedReceived:true,reason:'  '},
    {confirmedReceived:true,reason:'Received',quantity:100}
  ]) {
    const h = harness();

    const result = await h.service.resolveShortage(
      actor,'501','701',body
    );

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
    assert.equal(h.commits,0);
  }
});

test('A report belonging to another JO cannot be resolved', async () => {
  const h = harness();

  const result = await h.service.resolveShortage(
    actor,'501','999',confirmation
  );

  assert.equal(result.code,'NOT_FOUND');
  assert.equal(h.writes.length,0);
});

test('Terminal, archived, delivered and already resolved records cannot be modified', async () => {
  for (const options of [
    {jobStatus:'ready_for_dispatch'},
    {jobStatus:'cancelled'},
    {archived:'2026-11-28'},
    {completed:'2026-11-28'},
    {delivery:true},
    {reportStatus:'resolved',resolvedAt:'2026-11-28'},
    {inquiryStatus:'ready_for_dispatch'}
  ]) {
    const h = harness(options);

    const result = await h.service.resolveShortage(
      actor,'501','701',confirmation
    );

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
    assert.equal(h.commits,0);
  }
});

test('Read-only roles cannot resolve shortages', async () => {
  for (const roleCode of ['warehouse','sales','operations','owner']) {
    const h = harness();

    const result = await h.service.resolveShortage(
      {...actor,roleCode},'501','701',confirmation
    );

    assert.equal(result.code,'FORBIDDEN');
    assert.equal(h.calls.length,0);
  }
});

test('Audit failure prevents a successful shortage resolution', async () => {
  const h = harness({auditFailure:true});

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.success,false);
  assert.equal(h.commits,0);
  assert.equal(h.rollbacks,1);
});

test('Stale shortage updates are rejected', async () => {
  const h = harness({stale:true});

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.code,'STALE_RECORD');
  assert.equal(h.commits,0);
  assert.equal(h.rollbacks,1);
});

test('Notification failure rolls back final shortage resolution', async () => {
  const h = harness({notificationFailure:true});

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.success,false);
  assert.equal(h.commits,0);
  assert.equal(h.rollbacks,1);
});

test('Partial shortage resolution does not send a resume notification', async () => {
  const h = harness({
    remaining:1,
    notificationFailure:true
  });

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.success,true);
  assert.equal(result.data.paused,true);
  assert.equal(h.commits,1);
});

test('Production cannot resolve an unsupplied shortage', async () => {
  const h = harness({unsupplied:true});

  const result = await h.service.resolveShortage(
    actor,'501','701',confirmation
  );

  assert.equal(result.success,false);
  assert.equal(result.code,'INVALID_STATE');
  assert.equal(h.writes.length,0);
  assert.equal(h.commits,0);
  assert.equal(h.rollbacks,1);
});
