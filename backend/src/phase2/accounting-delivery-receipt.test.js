import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,actor,result} from '../../test/phase2-service-fixture.mjs';
import {createDocumentWorkflowsService} from './documents.js';
import {createDeliveryOperations} from './logistics.js';

function setup(options = {}) {
  const stored = new Map();
  const storageCalls = [];

  const storage = {
    async put(args) {
      storageCalls.push('put');
      assert.equal(args.mimeType,'application/pdf');
      assert.equal(args.buffer.subarray(0,5).toString(),'%PDF-');

      if (options.storageFailure) {
        throw new Error('Offline storage failure');
      }

      stored.set(args.objectKey,args.buffer);
      return {generation:'offline-1'};
    },

    async delete(args) {
      storageCalls.push('delete');
      stored.delete(args.objectKey);
    }
  };

  const h = fixture({
    role:options.role || 'accounting',
    failAt:options.failAt,
    commitLost:options.commitLost,

    handler(sql,p,s) {
      if (sql.includes('FROM delivery d') &&
          sql.includes('CAST(q.inquiry_id AS CHAR)')) {
        return [{id:'19'}];
      }

      if (sql.includes('FROM delivery d JOIN job_order') &&
          sql.includes('clientAddress')) {
        return [{
          id:'41',
          jobOrderId:'51',
          companyName:'Offline Test Company',
          clientAddress:'Offline Test Address',
          purchaseOrderReference:'PO-001',
          jobOrderReference:'JO-2026-0051',
          deliveryMethodLabel:'Company Vehicle',
          status:options.status || 'pending'
        }];
      }

      if (sql.startsWith('SELECT status FROM delivery')) {
        return [{status:options.status || 'pending'}];
      }

      if (sql.includes('FROM delivery_receipt r') &&
          sql.includes('JOIN document doc')) {
        return options.existing ? [{
          id:'71',
          reference:'DR-2026-0041',
          documentId:'61'
        }] : [];
      }

      if (sql.includes('FROM delivery_receipt WHERE delivery_id=')) {
        return options.existing ? [{
          id:'71',
          reference:'DR-2026-0041',
          documentId:'61',
          generatedAt:'2026-11-30T00:00:00Z'
        }] : [];
      }

      if (sql.includes('FROM waybill WHERE delivery_id=') &&
          sql.includes('printed_at IS NOT NULL')) {
        return options.unprinted ? [] : [{
          waybill_id:'81',
          reference:'WB-0081'
        }];
      }

      if (sql.includes('FROM delivery_item di') &&
          sql.includes('JOIN job_order_item ji')) {
        return options.emptyItems ? [] : [{
          name:'Test Filter',
          partNumber:'TEST-PN',
          quantity:'4',
          lineAmount:'4000.00'
        }];
      }

      if (sql.includes('FROM audit_event') &&
          sql.includes('delivery.handed_off')) {
        return options.handedOff ? [{audit_event_id:'91'}] : [];
      }

      if (sql.includes('FROM user_account u JOIN role r') &&
          sql.includes('LOWER(r.role_name)=?')) {
        return options.logisticsRecipient ? [{id:'9007199254740993'}] : [];
      }

      if (sql.includes('FROM signed_delivery_receipt WHERE')) {
        return options.signed ? [{signed_dr_id:'92'}] : [];
      }

      if (/^(INSERT INTO document|UPDATE document|INSERT INTO delivery_receipt|UPDATE delivery_receipt)/.test(sql)) {
        s.writes.push({sql,params:p});
        return {
          affectedRows:1,
          warningStatus:0,
          insertId:sql.startsWith('INSERT INTO delivery_receipt') ? '71' : (options.existing ? '62' : '61')
        };
      }
    }
  });

  const documents = createDocumentWorkflowsService({
    db:h.db,
    storage,
    bucketName:'explicit-offline-test'
  });

  const delivery = createDeliveryOperations({db:h.db});

  return {
    ...h,
    stored,
    storageCalls,
    generate:() => documents.generateAccountingReceipt({
      actor:actor(options.actorRole || 'accounting'),
      deliveryId:'41'
    }),
    correct:(body={}) => documents.correctAccountingReceipt({
      actor:actor(options.actorRole || 'accounting'),
      deliveryId:'41',
      body:{
        confirmed:true,
        expectedDocumentId:'61',
        reason:'Correct official receipt layout and data',
        ...body
      }
    }),
    handoff:(confirmed=true) => delivery.handoffReceipt(
      actor(options.actorRole || 'accounting'),
      '41',
      {confirmed}
    )
  };
}

const hasAudit = (h,action) =>
  h.wrote('audit_event').some(c => c.params.includes(action));

test('Generate DR stores a real PDF and creates one receipt',async()=>{
  const h=setup();
  result(await h.generate());

  assert.equal(h.stored.size,1);
  assert.equal(h.wrote('delivery_receipt').length,1);
  assert.equal(h.wrote('document').length,2);
  assert.deepEqual(h.storageCalls,['put']);

  const receipt=h.wrote('delivery_receipt')[0];
  assert.equal(receipt.params[0],'41');
  assert.match(receipt.params[1],/^DR-[0-9]{4}-0041$/);
  assert.equal(receipt.params[3],'61');

  assert(hasAudit(h,'delivery_receipt.created'));
  assert(!hasAudit(h,'delivery.handed_off'));
  assert.equal(h.wrote('delivery').length,0);
  assert(h.calls.some(c=>c.sql==='COMMIT'));
});

test('Existing DR is reused without storing another PDF',async()=>{
  const h=setup({existing:true});
  const data=result(await h.generate());
  assert.equal(data.alreadyGenerated,true);
  assert.equal(data.id,'71');
  assert.equal(h.wrote('delivery_receipt').length,0);
  assert.equal(h.storageCalls.length,0);
});

for (const scenario of [
  {unprinted:true},
  {emptyItems:true},
  {status:'cancelled'}
]) {
  test('Generation prerequisite: '+JSON.stringify(scenario),async()=>{
    const h=setup(scenario);
    result(await h.generate(),'INVALID_STATE');
    h.assertRolledBack();
    assert.equal(h.storageCalls.length,0);
  });
}

test('Storage failure rolls back generation',async()=>{
  const h=setup({storageFailure:true});
  const response=await h.generate();
  assert.equal(response.success,false);
  h.assertRolledBack();
  assert.equal(h.stored.size,0);
});

for (const failAt of [
  /^UPDATE document/,
  /^INSERT INTO delivery_receipt/,
  /^INSERT INTO audit_event/
]) {
  test('Generation failure compensates stored object: '+failAt,async()=>{
    const h=setup({failAt});
    const response=await h.generate();
    assert.equal(response.success,false);
    h.assertRolledBack();
    assert.equal(h.stored.size,0);
    assert.deepEqual(h.storageCalls,['put','delete']);
  });
}

test('Unknown generation commit preserves stored object',async()=>{
  const h=setup({commitLost:true});
  result(await h.generate(),'WRITE_OUTCOME_UNKNOWN');
  assert.equal(h.stored.size,1);
  assert.deepEqual(h.storageCalls,['put']);
});

test('Explicit handoff records audit without changing delivery status',async()=>{
  const h=setup({existing:true,logisticsRecipient:true});
  const data=result(await h.handoff());
  assert.equal(data.handedOff,true);
  assert.equal(data.alreadyHandedOff,false);
  assert(hasAudit(h,'delivery.handed_off'));
  assert.equal(h.wrote('delivery').length,0);
  assert.equal(h.wrote('delivery_receipt').length,0);
  assert.equal(h.wrote('notification').length,1);
  assert.deepEqual(h.wrote('notification')[0].params,['9007199254740993','Delivery handed off','Delivery #41: Ready for Logistics dispatch.','delivery']);
  assert.equal(h.storageCalls.length,0);
});

test('Repeated handoff is idempotent',async()=>{
  const h=setup({existing:true,handedOff:true});
  const data=result(await h.handoff());
  assert.equal(data.alreadyHandedOff,true);
  assert.equal(h.wrote('audit_event').length,0);
  assert.equal(h.wrote('notification').length,0);
});

test('Handoff requires explicit confirmation',async()=>{
  const h=setup({existing:true});
  result(await h.handoff(false),'VALIDATION_ERROR');
  h.assertRolledBack();
});

for (const scenario of [
  {existing:false},
  {existing:true,unprinted:true},
  {existing:true,status:'cancelled'}
]) {
  test('Handoff prerequisite: '+JSON.stringify(scenario),async()=>{
    const h=setup(scenario);
    result(await h.handoff(),'INVALID_STATE');
    h.assertRolledBack();
  });
}

test('Handoff audit failure rolls back',async()=>{
  const h=setup({
    existing:true,
    failAt:/^INSERT INTO audit_event/
  });

  assert.equal((await h.handoff()).success,false);
  h.assertRolledBack();
});

for (const role of ['sales','warehouse','logistics','production','client']) {
  test('Unauthorized role cannot generate or hand off: '+role,async()=>{
    const h=setup({actorRole:role,role});
    result(await h.generate(),'FORBIDDEN');
    result(await h.handoff(),'FORBIDDEN');
    assert.equal(h.storageCalls.length,0);
    assert.equal(h.wrote('delivery_receipt').length,0);
    assert.equal(h.wrote('audit_event').length,0);
  });
}


test('Correction preserves receipt identity and creates a new document',async()=>{
  const h=setup({existing:true});
  const data=result(await h.correct());

  assert.equal(data.id,'71');
  assert.equal(data.reference,'DR-2026-0041');
  assert.equal(data.previousDocumentId,'61');
  assert.equal(data.documentId,'62');
  assert.equal(data.corrected,true);

  assert.deepEqual(h.storageCalls,['put']);
  assert.equal(h.wrote('delivery_receipt').length,1);
  assert(h.wrote('delivery_receipt')[0].sql.startsWith('UPDATE'));
  assert(hasAudit(h,'delivery_receipt.document_corrected'));
  assert(!hasAudit(h,'delivery.handed_off'));
  assert.equal(h.wrote('delivery').length,0);
});

for (const scenario of [
  {handedOff:true},
  {signed:true},
  {status:'cancelled'},
  {unprinted:true},
  {emptyItems:true}
]) {
  test('Correction prerequisite: '+JSON.stringify(scenario),async()=>{
    const h=setup({existing:true,...scenario});
    result(await h.correct(),'INVALID_STATE');
    h.assertRolledBack();
    assert.equal(h.storageCalls.length,0);
  });
}

test('Correction requires existing receipt',async()=>{
  const h=setup();
  result(await h.correct(),'NOT_FOUND');
  assert.equal(h.storageCalls.length,0);
});

test('Correction rejects stale document identity',async()=>{
  const h=setup({existing:true});
  result(await h.correct({expectedDocumentId:'99'}),'CONFLICT');
  assert.equal(h.storageCalls.length,0);
});

test('Correction requires explicit confirmation',async()=>{
  const h=setup({existing:true});
  result(await h.correct({confirmed:false}),'VALIDATION_ERROR');
  assert.equal(h.storageCalls.length,0);
});

test('Correction rollback removes only newly staged document',async()=>{
  const h=setup({
    existing:true,
    failAt:/^UPDATE delivery_receipt/
  });

  assert.equal((await h.correct()).success,false);
  h.assertRolledBack();
  assert.deepEqual(h.storageCalls,['put','delete']);
  assert.equal(h.stored.size,0);
});

test('Unknown correction commit preserves staged document',async()=>{
  const h=setup({existing:true,commitLost:true});
  result(await h.correct(),'WRITE_OUTCOME_UNKNOWN');
  assert.deepEqual(h.storageCalls,['put']);
});

for (const role of ['sales','warehouse','logistics','production','client']) {
  test('Unauthorized receipt correction: '+role,async()=>{
    const h=setup({existing:true,actorRole:role,role});
    result(await h.correct(),'FORBIDDEN');
    assert.equal(h.storageCalls.length,0);
  });
}
