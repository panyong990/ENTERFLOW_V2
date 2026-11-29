import test from 'node:test';
import assert from 'node:assert/strict';
import {createWarehouseShortageService} from './warehouse-shortages.js';

const actor = {
  userId:'9',
  roleCode:'warehouse',
  accountType:'employee'
};

const confirmation = {confirmedSupply:true};

function harness(options = {}) {
  const calls = [];
  const writes = [];

  let stock = options.stock === undefined
    ? '10.0000'
    : options.stock;

  let supplied = options.supplied ?? false;
  let commits = 0;
  let rollbacks = 0;
  let snapshot;

  const db = {
    async getConnection() {
      return {
        async beginTransaction() {
          snapshot = {stock,supplied};
        },

        async commit() {
          commits++;
        },

        async rollback() {
          rollbacks++;
          if (snapshot) {
            stock = snapshot.stock;
            supplied = snapshot.supplied;
          }
        },

        release() {},
        destroy() {},

        async execute(sql,params = []) {
          const query = sql.replace(/\s+/g,' ').trim();

          calls.push({query,params});

          assert.equal(
            (query.match(/\?/g) || []).length,
            params.length,
            'SQL placeholder mismatch: '+query
          );

          if (query.includes('LOWER(r.role_name)=?') &&
              query.includes('NOT EXISTS(SELECT 1 FROM client_user')) {

            if (options.notificationFailure) {
              throw new Error('Simulated notification failure');
            }

            return [[]];
          }

          if (query.includes('FROM user_account u JOIN role r')) {
            return [[{
              userId:'9',
              roleCode:'warehouse',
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
              completed_at:options.completed ?? null,
              reference:'JO-2026-0002'
            }]];
          }

          if (query.includes('SELECT delivery_id FROM delivery')) {
            return [options.delivery
              ? [{delivery_id:'10'}]
              : []];
          }

          if (query.includes('WHERE report_id=? AND jo_id=? FOR UPDATE')) {
            if (params.join(',') !== '701,501') {
              return [[]];
            }

            return [[{
              materialId:'601',
              quantityNeeded:'4.0000',
              status:options.reportStatus ?? 'pending',
              resolvedAt:options.resolvedAt ?? null
            }]];
          }

          if (query.startsWith('SELECT operation_key FROM stock_movement')) {
            assert.equal(params[0],'shortage-supply:701');

            return [supplied
              ? [{operation_key:params[0]}]
              : []];
          }

          if (query.includes('FROM raw_material WHERE material_id=')) {
            return [options.missingMaterial ? [] : [{
              materialName:'Test material',
              quantity:stock,
              quantityStatus:options.quantityStatus ?? 'verified',
              unitId:'1',
              active:options.active ?? 1
            }]];
          }

          if (query.startsWith('UPDATE raw_material')) {
            writes.push({query,params});

            if (options.stale) {
              return [{affectedRows:0,warningStatus:0}];
            }

            assert.equal(params[1],'601');
            assert.equal(Number(params[2]),Number(stock));
            assert.equal(params[3],'1');

            stock = params[0];

            return [{affectedRows:1,warningStatus:0}];
          }

          if (query.startsWith('INSERT INTO stock_movement')) {
            writes.push({query,params});

            if (options.movementFailure || supplied) {
              throw new Error('Simulated stock movement failure');
            }

            assert.equal(params[0],'601');
            assert.equal(Number(params[3]),-4);
            assert.equal(params[6],'501');
            assert.equal(params[7],'9');
            assert.equal(params[8],'shortage-supply:701');

            supplied = true;

            return [{
              affectedRows:1,
              insertId:801,
              warningStatus:0
            }];
          }

          if (query.startsWith('INSERT INTO audit_event')) {
            if (options.auditFailure) {
              throw new Error('Simulated audit failure');
            }

            writes.push({query,params});

            return [{
              affectedRows:1,
              insertId:901,
              warningStatus:0
            }];
          }

          throw new Error('Unexpected SQL: '+query);
        }
      };
    }
  };

  return {
    service:createWarehouseShortageService({db}),
    calls,writes,
    get stock() { return stock; },
    get supplied() { return supplied; },
    get commits() { return commits; },
    get rollbacks() { return rollbacks; }
  };
}

function supply(h,body=confirmation,who=actor,reportId='701') {
  return h.service.supply(who,'501',reportId,body);
}

test('Warehouse deducts exactly the reported additional quantity', async () => {
  const h = harness();
  const result = await supply(h);

  assert.equal(result.success,true,JSON.stringify(result));
  assert.equal(result.data.status,'supplied');
  assert.equal(Number(h.stock),6);
  assert.equal(h.supplied,true);
  assert.equal(h.commits,1);

  assert.equal(h.writes.filter(w =>
    w.query.startsWith('UPDATE raw_material')).length,1);

  assert.equal(h.writes.filter(w =>
    w.query.startsWith('INSERT INTO stock_movement')).length,1);

  assert.equal(h.writes.some(w =>
    w.query.startsWith('UPDATE material_shortage_report')),false);
});

test('Duplicate fulfillment never deducts twice', async () => {
  const h = harness();

  assert.equal((await supply(h)).success,true);

  const result = await supply(h);

  assert.equal(result.success,true);
  assert.equal(result.data.alreadySupplied,true);
  assert.equal(Number(h.stock),6);

  assert.equal(h.writes.filter(w =>
    w.query.startsWith('UPDATE raw_material')).length,1);
});

test('Exact available quantity can be supplied', async () => {
  const h = harness({stock:'4.0000'});

  assert.equal((await supply(h)).success,true);
  assert.equal(Number(h.stock),0);
});

test('Insufficient or unverified inventory cannot be deducted', async () => {
  for (const options of [
    {stock:'3.9999'},
    {stock:'0.0000'},
    {stock:null},
    {quantityStatus:'unknown'},
    {quantityStatus:'provisional_sample'},
    {active:0},
    {missingMaterial:true}
  ]) {
    const h = harness(options);
    const result = await supply(h);

    assert.equal(result.success,false);
    assert.equal(result.code,'INVENTORY_UNAVAILABLE');
    assert.equal(h.writes.length,0);
    assert.equal(h.commits,0);
  }
});

test('Supply requires explicit confirmation', async () => {
  for (const body of [
    {},
    {confirmedSupply:false},
    {confirmedSupply:true,quantity:100}
  ]) {
    const h = harness();

    assert.equal((await supply(h,body)).success,false);
    assert.equal(h.writes.length,0);
    assert.equal(h.commits,0);
  }
});

test('Non-Warehouse roles cannot supply shortages', async () => {
  for (const roleCode of [
    'sales','production','operations','owner'
  ]) {
    const h = harness();

    const result = await supply(
      h,confirmation,{...actor,roleCode}
    );

    assert.equal(result.code,'FORBIDDEN');
    assert.equal(h.writes.length,0);
  }
});

test('Terminal or archived Job Orders cannot receive supply', async () => {
  for (const options of [
    {jobStatus:'cancelled'},
    {jobStatus:'ready_for_dispatch'},
    {archived:'2026-11-28'},
    {completed:'2026-11-28'},
    {delivery:true},
    {inquiryStatus:'ready_for_dispatch'},
    {reportStatus:'resolved',resolvedAt:'2026-11-28'}
  ]) {
    const h = harness(options);

    assert.equal((await supply(h)).success,false);
    assert.equal(h.writes.length,0);
    assert.equal(h.commits,0);
  }
});

test('Shortage from another Job Order is rejected', async () => {
  const h = harness();

  const result = await supply(h,confirmation,actor,'999');

  assert.equal(result.code,'NOT_FOUND');
  assert.equal(h.writes.length,0);
});

test('Transaction failures restore inventory and fulfillment state', async () => {
  for (const options of [
    {stale:true},
    {movementFailure:true},
    {auditFailure:true},
    {notificationFailure:true}
  ]) {
    const h = harness(options);

    const result = await supply(h);

    assert.equal(result.success,false,JSON.stringify(options));
    assert.equal(Number(h.stock),10);
    assert.equal(h.supplied,false);
    assert.equal(h.commits,0);
    assert.equal(h.rollbacks,1);
  }
});
