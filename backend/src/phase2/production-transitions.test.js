import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProductionJobOrdersService
} from '../services/production-job-orders.service.js';

const names = [
  'Molding',
  'Cutting of Steel Plate',
  'Spotting of Filter Core',
  'Assembling',
  'Inserting of Filter Media',
  'Trimming',
  'Top/Bottom Cap Sealing (Heating)',
  'Gasket / O-Ring Fitting',
  'Quality / Product Inspection'
];

const actor = {
  userId:'8',
  roleCode:'production',
  accountType:'employee'
};

function harness(options = {}) {
  const calls = [];
  const writes = [];
  const lifecycle = [];
  const cursor = options.cursor ?? 0;

  const stages = names.map((label, position) => ({
    id:String(101+position), label, position, active:1,
    latestStageAction:position === cursor
      ? options.latestStageAction ?? null
      : null,
    status:position < cursor
      ? 'completed'
      : position === cursor && options.started
        ? 'in_progress' : 'pending'
  }));

  const job = {
    id:'501',
    status:options.status ?? 'in_production',
    completed_at:null, archived_at:null,
    po_verified:1, specs_verified:1, terms_verified:1,
    deliveryMethodId:'2',
    ...options.job
  };

  const connection = {
    async beginTransaction() { lifecycle.push('begin'); },
    async commit() {
      lifecycle.push('commit');
      if (options.commitFailure) throw new Error('Synthetic commit failure');
    },
    async rollback() { lifecycle.push('rollback'); },
    release() { lifecycle.push('release'); },
    destroy() { lifecycle.push('destroy'); },

    async execute(sql, params = []) {
          // Recipient lookup is separate from actor authorization.
          if (sql.includes('LOWER(r.role_name)=?') &&
              sql.includes('NOT EXISTS(SELECT 1 FROM client_user')) {
            return [[]];
          }
      if(sql.includes('LOWER(r.role_name) IN (')) return [[]];
      const normalized = sql.replace(/\s+/g,' ').trim();
      calls.push({sql:normalized,params});

      if (normalized.startsWith('UPDATE') ||
          normalized.startsWith('INSERT')) {
        writes.push({sql:normalized,params});

        if (
          options.failDeliveryInsert &&
          normalized.startsWith('INSERT INTO delivery ')
        ) {
          throw new Error('Synthetic delivery insert failure');
        }

        if (
          options.failDeliveryItem &&
          normalized.startsWith('INSERT INTO delivery_item ')
        ) {
          throw new Error('Synthetic delivery item failure');
        }

        if (
          options.failDeliveryAudit &&
          normalized.startsWith('INSERT INTO audit_event') &&
          params[1]==='delivery.created'
        ) {
          throw new Error('Synthetic delivery audit failure');
        }

        if ((options.auditFailure ||
            (options.completionAuditFailure &&
             writes.filter(w => w.sql.includes('INSERT INTO audit_event')).length === 2)) &&
            normalized.includes('INSERT INTO audit_event')) {
          throw new Error('Synthetic audit failure');
        }

        return [{affectedRows:1,insertId:'1',warningStatus:0}];
      }

      if (normalized.includes('FROM user_account u JOIN role r')) {
        return [[{
          userId:'8',roleCode:'production',status:'active',
          mustChangePassword:0,clientId:null
        }]];
      }

      if (normalized.includes(
        'SELECT CAST(q.inquiry_id AS CHAR) id FROM job_order'
      )) return [[{id:'91'}]];

      if (normalized.includes('FROM inquiry WHERE inquiry_id=?')) {
        return [[{
          id:'91',
          status:options.inquiryStatus ??
            (job.status === 'prepared' ? 'jo' : 'in_production')
        }]];
      }

      if (normalized.includes('FROM job_order WHERE jo_id=?')) {
        return [[job]];
      }

      if (normalized.includes("q.inquiry_id=? AND j.status<>'cancelled'")) {
        return [options.relatedJobs ?? [{id:'501'}]];
      }

      if (normalized.includes('FROM delivery WHERE jo_id=?')) {
        return [options.delivery ? [{delivery_id:'1'}] : []];
      }

      if (normalized.includes('FROM material_shortage_report WHERE jo_id=?')) {
        return [options.blocked ? [{report_id:'1'}] : []];
      }

      if (normalized.includes('FROM job_order_stage js')) {
        return [options.stages ?? stages];
      }

      if (normalized.includes('FROM job_order_item WHERE jo_id=?')) {
        return [options.noItems ? [] : (
          options.items ?? [{id:'1',quantity:'2'}]
        )];
      }

      if (normalized.includes('FROM delivery_method')) {
        return [options.missingMethod ? [] : [
          {delivery_method_id:'2'}
        ]];
      }

      throw new Error('Unexpected SQL: '+normalized);
    }
  };

  const db = {
    async getConnection() { return connection; }
  };

  return {
    service:createProductionJobOrdersService({db}),
    calls,writes,lifecycle
  };
}

test('starting first stage records real start and moves prepared JO into Production', async () => {
  const h = harness({status:'prepared'});

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'start'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.handover,false);
  assert.equal(h.writes.length,5);
  assert.match(h.writes[0].sql,/started_at=UTC_TIMESTAMP/);
  assert.equal(h.writes[0].params[0],actor.userId);
  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('final stage completes JO and hands it over to Warehouse atomically', async () => {
  const h = harness({cursor:8,started:true});

  const result = await h.service.stage(actor,'501',{
    stageId:'109',action:'complete'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.allStagesCompleted,true);
  assert.equal(result.data.handover,true);
  assert.equal(result.data.status,'ready_for_dispatch');
  assert.equal(h.writes.length,9);
  const handoverAudit=h.writes.find(write=>write.sql.includes('INSERT INTO audit_event')&&write.params[1]==='delivery.created');
  assert.equal(JSON.parse(handoverAudit.params[5]).warehouseHandover,true);

  assert.equal(result.data.status,'ready_for_dispatch');
  assert.equal(h.writes.filter(w => w.sql.startsWith('UPDATE job_order SET') && w.sql.includes('ready_for_dispatch')).length,1);
  assert.equal(h.writes.filter(w => w.sql.startsWith('UPDATE inquiry') && w.sql.includes('ready_for_dispatch')).length,1);
  assert.equal(h.writes.filter(w => w.params[1] === 'production.job_order_completed').length,1);

  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('explicit Complete JO performs atomic handover', async () => {
  const h = harness({cursor:9});

  const result = await h.service.completeJobOrder(actor,'501',{});

  assert.equal(result.success,true);
  assert.equal(result.data.handover,true);
  assert.equal(h.writes.length,6);
  assert.match(h.writes[0].sql,/completed_at=UTC_TIMESTAMP/);
  assert.match(h.writes[0].sql,/ready_for_dispatch/);
  assert.match(h.writes[1].sql,/UPDATE inquiry/);
  assert.equal(h.writes[2].params[1],'production.job_order_completed');
  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('incomplete, held, unverified or empty JOs cannot be handed over', async () => {
  for (const options of [
    {cursor:8},
    {cursor:9,blocked:true},
    {cursor:9,noItems:true},
    {cursor:9,job:{specs_verified:0}},
    {cursor:9,job:{archived_at:'2026-11-28'}},
    {cursor:9,delivery:true},
    {cursor:9,relatedJobs:[{id:'501'},{id:'502'}]}
  ]) {
    const h = harness(options);
    const result = await h.service.completeJobOrder(actor,'501',{});

    assert.equal(result.code,'INVALID_STATE');
    assert.equal(h.writes.length,0);
    assert.deepEqual(h.lifecycle,['begin','rollback','release']);
  }
});

test('invalid stage actions and pending-stage reversion make no business writes', async () => {
  for (const body of [
    {stageId:'105',action:'start'},
    {stageId:'101',action:'complete'},
    {stageId:'101',action:'revert',reason:'Test'},
    {stageId:'101',action:'complete_jo'}
  ]) {
    const h = harness();
    const result = await h.service.stage(actor,'501',body);

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
  }
});

test('unresolved shortage blocks stage progression', async () => {
  const h = harness({blocked:true});

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'start'
  });

  assert.equal(result.code,'INVALID_STATE');
  assert.equal(h.writes.length,0);
});

test('non-Production employee cannot mutate', async () => {
  const h = harness();

  const result = await h.service.stage(
    {...actor,roleCode:'operations'},
    '501',{stageId:'101',action:'start'}
  );

  assert.equal(result.code,'FORBIDDEN');
  assert.equal(h.calls.length,0);
  assert.equal(h.writes.length,0);
});

test('audit failure rolls back stage updates', async () => {
  const h = harness({cursor:8,started:true,auditFailure:true});

  const result = await h.service.stage(actor,'501',{
    stageId:'109',action:'complete'
  });

  assert.equal(result.code,'SERVICE_UNAVAILABLE');
  assert.deepEqual(h.lifecycle,['begin','rollback','release']);
});

test('uncertain commit is not reported as successful handover', async () => {
  const h = harness({cursor:9,commitFailure:true});

  const result = await h.service.completeJobOrder(actor,'501',{});

  assert.equal(result.code,'WRITE_OUTCOME_UNKNOWN');
  assert.ok(h.lifecycle.includes('destroy'));
  assert.ok(!h.lifecycle.includes('release'));
});


test('reversion preserves earlier stages and appends authenticated history', async () => {
  const h = harness({cursor:4,started:true});

  const result = await h.service.stage(actor,'501',{
    stageId:'103',
    action:'revert',
    reason:'  Inspection requires rework  '
  });

  assert.equal(result.success,true);
  assert.deepEqual(result.data.affectedStageIds,['103','104','105']);
  assert.equal(result.data.handover,false);
  assert.equal(h.writes.length,9);

  const updates = h.writes.filter(w =>
    w.sql.startsWith('UPDATE job_order_stage'));

  assert.deepEqual(updates.map(w => w.params[1]),['103','104','105']);

  assert.ok(updates.every(w =>
    w.sql.includes("status='pending'") &&
    w.sql.includes('reverted_count=reverted_count+1')));

  const events = h.writes.filter(w =>
    w.sql.includes('INSERT INTO production_stage_event'));

  assert.equal(events.length,3);

  assert.ok(events.every(w =>
    w.params[1] === 'reverted' &&
    w.params[2] === 'Inspection requires rework' &&
    w.params[3] === actor.userId));

  assert.equal(h.writes.filter(w =>
    w.sql.includes('INSERT INTO audit_event')).length,3);

  assert.ok(h.writes.every(w =>
    !w.sql.startsWith('DELETE') &&
    !w.sql.includes('ready_for_dispatch')));

  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('reversion requires a nonblank reason', async () => {
  for (const reason of [undefined,null,'','   ']) {
    const h = harness({cursor:3});

    const result = await h.service.stage(actor,'501',{
      stageId:'101',action:'revert',reason
    });

    assert.equal(result.code,'VALIDATION_ERROR');
    assert.equal(h.writes.length,0);
  }
});

test('reversion is blocked after handover, delivery or unresolved shortage', async () => {
  for (const options of [
    {cursor:9,status:'ready_for_dispatch'},
    {cursor:4,delivery:true},
    {cursor:4,blocked:true}
  ]) {
    const h = harness(options);

    const result = await h.service.stage(actor,'501',{
      stageId:'101',action:'revert',reason:'Rework'
    });

    assert.equal(result.code,'INVALID_STATE');
    assert.equal(h.writes.length,0);
  }
});

test('reversion audit failure rolls back the transaction', async () => {
  const h = harness({
    cursor:4,
    started:true,
    auditFailure:true
  });

  const result = await h.service.stage(actor,'501',{
    stageId:'103',action:'revert',reason:'Rework'
  });

  assert.equal(result.code,'SERVICE_UNAVAILABLE');
  assert.deepEqual(h.lifecycle,['begin','rollback','release']);
});

test('advance atomically starts and completes the current pending stage', async () => {
  const h = harness({status:'prepared'});

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'advance'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.action,'advance');
  assert.equal(result.data.stageStatus,'completed');
  assert.equal(result.data.status,'in_production');
  assert.equal(result.data.allStagesCompleted,false);
  assert.equal(result.data.handover,false);

  const updates = h.writes.filter(w =>
    w.sql.startsWith('UPDATE job_order_stage'));

  assert.equal(updates.length,2);
  assert.match(updates[0].sql,/status='in_progress'/);
  assert.match(updates[1].sql,/status='completed'/);

  assert.ok(updates.every(w =>
    w.params[0] === actor.userId &&
    w.params[1] === '101' &&
    w.params[2] === '501'));

  const events = h.writes.filter(w =>
    w.sql.includes('INSERT INTO production_stage_event'));

  assert.deepEqual(
    events.map(w=>w.params[1]),
    ['started','completed']
  );

  assert.equal(h.writes.filter(w=>
    w.sql.includes('INSERT INTO audit_event')).length,2);

  assert.equal(h.writes.filter(w=>
    w.sql.startsWith('UPDATE inquiry')).length,1);

  assert.equal(h.writes.filter(w=>
    w.sql.startsWith('UPDATE job_order SET')).length,1);

  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('advance can complete an already started stage', async () => {
  const h = harness({started:true});

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'advance'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.stageStatus,'completed');

  const events = h.writes.filter(w =>
    w.sql.includes('INSERT INTO production_stage_event'));

  assert.deepEqual(events.map(w=>w.params[1]),['completed']);

  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('advance rejects future stages, repeated completions and blocked jobs', async () => {
  for (const [options,stageId] of [
    [{},'102'],
    [{cursor:1},'101'],
    [{blocked:true},'101'],
    [{delivery:true},'101'],
    [{status:'ready_for_dispatch',cursor:9},'109']
  ]) {
    const h = harness(options);

    const result = await h.service.stage(actor,'501',{
      stageId,action:'advance'
    });

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
  }
});

test('advance preserves Production role authorization', async () => {
  const h = harness();

  const result = await h.service.stage(
    {...actor,roleCode:'operations'},
    '501',{stageId:'101',action:'advance'}
  );

  assert.equal(result.code,'FORBIDDEN');
  assert.equal(h.writes.length,0);
});

test('second transition failure rolls back atomic advance', async () => {
  const h = harness({
    status:'prepared',
    completionAuditFailure:true
  });

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'advance'
  });

  assert.equal(result.code,'SERVICE_UNAVAILABLE');

  assert.deepEqual(h.lifecycle,[
    'begin','rollback','release'
  ]);
});

test('advance final pending stage automatically hands JO to Warehouse', async () => {
  const h = harness({cursor:8});

  const result = await h.service.stage(actor,'501',{
    stageId:'109',action:'advance'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.stageStatus,'completed');
  assert.equal(result.data.allStagesCompleted,true);
  assert.equal(result.data.handover,true);

  assert.equal(result.data.status,'ready_for_dispatch');
  assert.equal(h.writes.filter(w => w.sql.startsWith('UPDATE job_order SET') && w.sql.includes('ready_for_dispatch')).length,1);
  assert.equal(h.writes.filter(w => w.sql.startsWith('UPDATE inquiry') && w.sql.includes('ready_for_dispatch')).length,1);
  assert.equal(h.writes.filter(w => w.params[1] === 'production.job_order_completed').length,1);

  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});


test('completion notes persist through both existing stage completion actions', async () => {
  for (const [options, action] of [[{status:'prepared'},'advance'],[{started:true},'complete']]) {
    const h = harness(options);
    const result = await h.service.stage(actor,'501',{
      stageId:'101',action,reason:'Measurements verified.'
    });
    assert.equal(result.success,true);
    const completed = h.writes.filter(w => w.sql.includes('INSERT INTO production_stage_event') && w.params[1] === 'completed');
    assert.equal(completed.length,1);
    assert.equal(completed[0].params[2],'Measurements verified.');
    assert.equal(result.data.handover,false);
  }
});


test('automatic handoff preserves existing completion eligibility', async () => {
  for (const options of [
    {blocked:true},
    {noItems:true},
    {job:{po_verified:0}},
    {job:{specs_verified:0}},
    {job:{terms_verified:0}},
    {job:{archived_at:'2026-11-28'}},
    {delivery:true},
    {relatedJobs:[{id:'501'},{id:'502'}]}
  ]) {
    const h = harness({cursor:8,...options});
    const result = await h.service.stage(actor,'501',{
      stageId:'109',action:'advance'
    });
    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
    assert.deepEqual(h.lifecycle,['begin','rollback','release']);
  }
});

test('automatic handoff audit failure rolls back final completion', async () => {
  const h = harness({
    cursor:8,started:true,completionAuditFailure:true
  });
  const result = await h.service.stage(actor,'501',{
    stageId:'109',action:'complete'
  });
  assert.equal(result.code,'SERVICE_UNAVAILABLE');
  assert.deepEqual(h.lifecycle,['begin','rollback','release']);
});

test('already handed over JO cannot repeat automatic handoff', async () => {
  const h = harness({cursor:9,status:'ready_for_dispatch'});
  const result = await h.service.stage(actor,'501',{
    stageId:'109',action:'advance'
  });
  assert.equal(result.success,false);
  assert.equal(h.writes.length,0);
});

test('final stage notes survive automatic handoff', async () => {
  const h = harness({cursor:8,started:true});
  const result = await h.service.stage(actor,'501',{
    stageId:'109',action:'complete',
    reason:'Final quality inspection passed.'
  });
  assert.equal(result.success,true);
  assert.equal(result.data.handover,true);
  const events=h.writes.filter(w=>
    w.sql.includes('INSERT INTO production_stage_event'));
  assert.equal(events.length,1);
  assert.equal(events[0].params[2],'Final quality inspection passed.');
});



test('final Production stage supplies the unchanged Warehouse shipment queue', async ()=>{
  for(const [options,action] of [
    [{cursor:8},'advance'],
    [{cursor:8,started:true},'complete']
  ]){
    const h=harness({
      ...options,
      items:[
        {id:'71',quantity:'2'},
        {id:'72',quantity:'4'}
      ]
    });

    const result=await h.service.stage(actor,'501',{
      stageId:'109',action
    });

    assert.equal(result.success,true);
    assert.equal(result.data.handover,true);
    assert.equal(result.data.status,'ready_for_dispatch');

    const deliveries=h.writes.filter(w=>
      w.sql.startsWith('INSERT INTO delivery ')
    );

    assert.equal(deliveries.length,1);
    assert.match(deliveries[0].sql,/VALUES \(\?,\?,'pending'\)/);
    assert.deepEqual(deliveries[0].params,['501','2']);

    const items=h.writes.filter(w=>
      w.sql.startsWith('INSERT INTO delivery_item ')
    );

    assert.deepEqual(items.map(w=>w.params),[
      ['1','71',2],
      ['1','72',4]
    ]);

    const audit=h.writes.filter(w=>
      w.sql.startsWith('INSERT INTO audit_event') &&
      w.params[1]==='delivery.created'
    );

    assert.equal(audit.length,1);
    assert.equal(audit[0].params[0],actor.userId);

    assert.equal(h.writes.filter(w=>
      w.sql.startsWith('INSERT INTO waybill ')
    ).length,0);

    assert.deepEqual(h.lifecycle,['begin','commit','release']);
  }
});

test('ordinary stage completion creates no delivery or delivery items',async()=>{
  const h=harness();

  const result=await h.service.stage(actor,'501',{
    stageId:'101',action:'advance'
  });

  assert.equal(result.success,true);

  assert.equal(h.writes.filter(w=>
    /^INSERT INTO delivery(?: |_) /i.test(w.sql)
  ).length,0);

  assert.equal(h.writes.some(w=>
    w.sql.startsWith('INSERT INTO delivery')
  ),false);
});

test('missing delivery method or invalid quantities prevents incomplete handoff',async()=>{
  for(const options of [
    {missingMethod:true},
    {job:{deliveryMethodId:null}},
    {items:[{id:'71',quantity:'0'}]},
    {items:[{id:'71',quantity:'2.5'}]},
    {items:[{id:'71',quantity:'2'},{id:'71',quantity:'4'}]}
  ]){
    const h=harness({cursor:8,...options});

    const result=await h.service.stage(actor,'501',{
      stageId:'109',action:'advance'
    });

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
    assert.deepEqual(h.lifecycle,['begin','rollback','release']);
  }
});

test('delivery failures roll back final stage and JO handoff together',async()=>{
  for(const option of [
    'failDeliveryInsert',
    'failDeliveryItem',
    'failDeliveryAudit'
  ]){
    const h=harness({cursor:8,[option]:true});

    const result=await h.service.stage(actor,'501',{
      stageId:'109',action:'advance'
    });

    assert.equal(result.success,false);
    assert.deepEqual(h.lifecycle,['begin','rollback','release']);
  }
});

test('existing active delivery prevents duplicate Production handoff',async()=>{
  const h=harness({cursor:8,delivery:true});

  const result=await h.service.stage(actor,'501',{
    stageId:'109',action:'advance'
  });

  assert.equal(result.code,'INVALID_STATE');
  assert.equal(h.writes.length,0);
});


test('manual hold records notes and actor without resetting timestamps', async () => {
  const h = harness({started:true,latestStageAction:'started'});

  const result = await h.service.stage(actor,'501',{
    stageId:'101',
    action:'hold',
    holdReason:'end_of_workday',
    reason:'Continue tomorrow morning.'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.manualHold,true);
  assert.equal(result.data.stageStatus,'in_progress');
  assert.equal(result.data.handover,false);

  assert.equal(h.writes.length,2);

  assert.match(h.writes[0].sql,/production_stage_event/);
  assert.deepEqual(h.writes[0].params,[
    '101','held',
    'end_of_workday: Continue tomorrow morning.',
    actor.userId
  ]);

  assert.ok(h.writes.every(w=>!w.sql.startsWith('UPDATE')));
  assert.deepEqual(h.lifecycle,['begin','commit','release']);
});

test('manual resume preserves original stage timestamps', async () => {
  const h = harness({started:true,latestStageAction:'held'});

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'resume'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.manualHold,false);
  assert.equal(result.data.stageStatus,'in_progress');

  assert.deepEqual(h.writes[0].params,[
    '101','resumed',null,actor.userId
  ]);

  assert.ok(h.writes.every(w=>!w.sql.startsWith('UPDATE')));
});

test('hold requires an approved reason and nonblank notes', async () => {
  for(const body of [
    {},
    {holdReason:'unknown',reason:'Notes'},
    {holdReason:'end_of_workday',reason:''},
    {holdReason:'end_of_workday',reason:'   '}
  ]) {
    const h = harness({started:true});

    const result = await h.service.stage(actor,'501',{
      stageId:'101',action:'hold',...body
    });

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
  }
});

test('manual hold blocks duplicate hold and ordinary stage transitions', async () => {
  for(const action of ['hold','start','complete','advance','revert']) {
    const h = harness({
      cursor:2,
      started:true,
      latestStageAction:'held'
    });

    const result = await h.service.stage(actor,'501',{
      stageId:action === 'revert' ? '101' : '103',
      action,
      reason:'Test notes',
      ...(action === 'hold'
        ? {holdReason:'other'}
        : {})
    });

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
  }
});

test('resume is blocked while material shortage remains unresolved', async () => {
  const h = harness({
    started:true,
    blocked:true,
    latestStageAction:'held'
  });

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'resume'
  });

  assert.equal(result.code,'INVALID_STATE');
  assert.equal(h.writes.length,0);
});

test('pending and noncurrent stages cannot be manually held', async () => {
  for(const [options,stageId] of [
    [{},'101'],
    [{started:true},'102'],
    [{cursor:2,started:true},'101']
  ]) {
    const h = harness(options);

    const result = await h.service.stage(actor,'501',{
      stageId,action:'hold',
      holdReason:'other',
      reason:'Test notes'
    });

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
  }
});

test('resume requires an existing hold on the current stage', async () => {
  for(const options of [
    {started:true,latestStageAction:'started'},
    {started:true,latestStageAction:'resumed'},
    {}
  ]) {
    const h = harness(options);

    const result = await h.service.stage(actor,'501',{
      stageId:'101',action:'resume'
    });

    assert.equal(result.success,false);
    assert.equal(h.writes.length,0);
  }
});

test('a resumed stage can be held again', async () => {
  const h = harness({
    started:true,
    latestStageAction:'resumed'
  });

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'hold',
    holdReason:'scheduled_break',
    reason:'Scheduled lunch break.'
  });

  assert.equal(result.success,true);
  assert.equal(result.data.manualHold,true);
});

test('hold audit failure rolls back the transaction', async () => {
  const h = harness({
    started:true,
    auditFailure:true
  });

  const result = await h.service.stage(actor,'501',{
    stageId:'101',action:'hold',
    holdReason:'other',
    reason:'Test notes'
  });

  assert.equal(result.success,false);
  assert.deepEqual(h.lifecycle,['begin','rollback','release']);
});

test('hold and resume do not widen role authorization', async () => {
  for(const action of ['hold','resume']) {
    const h = harness({started:true});

    const result = await h.service.stage(
      {...actor,roleCode:'owner'},
      '501',{
        stageId:'101',action,
        ...(action === 'hold'
          ? {holdReason:'other',reason:'Test'}
          : {})
      }
    );

    assert.equal(result.code,'FORBIDDEN');
    assert.equal(h.writes.length,0);
  }
});
