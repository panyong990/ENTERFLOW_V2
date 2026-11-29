import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, actor, result } from '../../test/phase2-service-fixture.mjs';
import { createDocumentWorkflowsService } from './documents.js';

function setup(options = {}) {
  const stored = new Map();
  const storageCalls = [];

  const storage = {
    async put(args) {
      storageCalls.push('put');

      assert.equal(args.mimeType, 'application/pdf');
      assert.equal(args.buffer.subarray(0,5).toString(), '%PDF-');

      if (options.storageFailure) {
        throw new Error('Simulated storage failure');
      }

      stored.set(args.objectKey, args.buffer);
      return {generation:'offline-or-test'};
    },

    async delete(args) {
      storageCalls.push('delete');
      stored.delete(args.objectKey);
    }
  };

  const h = fixture({
    role: options.role || 'accounting',
    failAt: options.failAt,
    commitLost: options.commitLost,

    handler(sql, p, s) {
      if (sql.includes('FROM sales_invoice') &&
          sql.includes('inquiry_id') &&
          !sql.includes('total_amount')) {
        return [{id:'19'}];
      }

      if (sql.includes('FROM sales_invoice WHERE invoice_id=')) {
        return [{
          id:'69',
          amount:'100.00',
          status:options.invoiceStatus || 'paid'
        }];
      }

      if (sql.includes('FROM proof_of_payment WHERE invoice_id=')) {
        return [{
          id:'99',
          status:options.pendingProof ? 'pending' : 'verified'
        }];
      }

      if (sql.includes('FROM payment_transaction t JOIN payment_method')) {
        if (options.noPayments) return [];

        return [
          {
            id:'101',
            amount:'20.00',
            approvalStatus:'approved',
            type:'DOWNPAYMENT',
            datePaid:'2026-11-25',
            method:'Bank Transfer',
            receiptDocumentId:options.existing ? '61' : null
          },
          {
            id:'102',
            amount:options.balance || '80.00',
            approvalStatus:'approved',
            type:'BALANCE',
            datePaid:'2026-11-30',
            method:'Bank Transfer',
            receiptDocumentId:options.conflicting
              ? '62'
              : options.existing ? '61' : null
          }
        ];
      }

      if (sql.includes('FROM document WHERE document_id=') &&
          sql.includes('storage_status')) {
        return options.missingDocument ? [] : [{
          documentId:'61',
          filename:'OR-2026-0069.pdf',
          issuedAt:'2026-11-30T00:00:00Z'
        }];
      }

      if (sql.includes('SELECT company_name companyName FROM client')) {
        return [{companyName:'Offline Test Company'}];
      }

      if (sql.includes('SELECT full_name name FROM user_account')) {
        return options.missingIssuer
          ? []
          : [{name:'Offline Accounting Employee'}];
      }

      if (/^(INSERT INTO document|UPDATE document|UPDATE payment_transaction)/.test(sql)) {
        s.writes.push({sql,params:p});
        return {
          affectedRows:1,
          warningStatus:0,
          insertId:'61'
        };
      }
    }
  });

  if (options.cancelled) {
    h.state.inquiry.status = 'cancelled';
  }

  const documents = createDocumentWorkflowsService({
    db:h.db,
    storage,
    bucketName:'explicit-offline-or-test'
  });

  return {
    ...h,
    stored,
    storageCalls,
    issue:(confirmed=true) => documents.issueOfficialReceipt({
      actor:actor(options.actorRole || 'accounting'),
      invoiceId:'69',
      confirmed
    })
  };
}

test('Issue OR stores PDF and links both approved payments', async () => {
  const h = setup();
  const data = result(await h.issue());

  assert.equal(data.alreadyIssued,false);
  assert.equal(String(data.documentId),'61');
  assert.match(data.reference,/^OR-[0-9]{4}-0069$/);

  assert.equal(h.stored.size,1);
  assert.deepEqual(h.storageCalls,['put']);

  const links = h.wrote('payment_transaction');

  assert.equal(links.length,2);
  assert.equal(String(links[0].params[0]),'61');
  assert.equal(String(links[1].params[0]),'61');

  assert.equal(h.wrote('sales_invoice').length,0);
  assert.equal(h.wrote('delivery').length,0);
  assert.equal(h.wrote('proof_of_payment').length,0);

  assert(h.wrote('audit_event').some(
    row => row.params.includes('payment.official_receipt_issued')
  ));

  assert(h.calls.some(row => row.sql === 'COMMIT'));
});

test('Existing OR is returned without creating another document', async () => {
  const h = setup({existing:true});
  const data = result(await h.issue());

  assert.equal(data.alreadyIssued,true);
  assert.equal(data.documentId,'61');
  assert.equal(h.storageCalls.length,0);
  assert.equal(h.wrote('payment_transaction').length,0);
  assert.equal(h.wrote('audit_event').length,0);
});

test('Explicit confirmation is required', async () => {
  const h = setup();

  result(await h.issue(false),'VALIDATION_ERROR');
  assert.equal(h.storageCalls.length,0);
});

for (const options of [
  {invoiceStatus:'partially_paid'},
  {pendingProof:true},
  {noPayments:true},
  {balance:'79.99'},
  {balance:'80.01'},
  {cancelled:true},
  {missingIssuer:true},
  {existing:true,missingDocument:true}
]) {
  test('Reject invalid issuance state: '+JSON.stringify(options), async () => {
    const h = setup(options);

    result(await h.issue(),'INVALID_STATE');
    assert.equal(h.storageCalls.length,0);
    assert.equal(h.wrote('payment_transaction').length,0);
    h.assertRolledBack();
  });
}

test('Conflicting receipt links are rejected', async () => {
  const h = setup({existing:true,conflicting:true});

  result(await h.issue(),'CONFLICT');
  assert.equal(h.storageCalls.length,0);
  h.assertRolledBack();
});

for (const role of [
  'sales','warehouse','logistics','production','client'
]) {
  test('Unauthorized role cannot issue OR: '+role, async () => {
    const h = setup({role,actorRole:role});

    result(await h.issue(),'FORBIDDEN');
    assert.equal(h.storageCalls.length,0);
    assert.equal(h.wrote('payment_transaction').length,0);
  });
}

test('Claimed Accounting role cannot override actual role', async () => {
  const h = setup({role:'sales',actorRole:'accounting'});

  result(await h.issue(),'FORBIDDEN');
  assert.equal(h.storageCalls.length,0);
});

test('Storage failure rolls back issuance', async () => {
  const h = setup({storageFailure:true});

  assert.equal((await h.issue()).success,false);
  h.assertRolledBack();
  assert.equal(h.stored.size,0);
});

for (const failAt of [
  /^UPDATE document/,
  /^UPDATE payment_transaction/,
  /^INSERT INTO audit_event/
]) {
  test('Rollback compensates stored PDF: '+failAt, async () => {
    const h = setup({failAt});

    assert.equal((await h.issue()).success,false);
    h.assertRolledBack();

    assert.equal(h.stored.size,0);
    assert.deepEqual(h.storageCalls,['put','delete']);
  });
}

test('Uncertain commit preserves stored PDF', async () => {
  const h = setup({commitLost:true});

  result(await h.issue(),'WRITE_OUTCOME_UNKNOWN');

  assert.equal(h.stored.size,1);
  assert.deepEqual(h.storageCalls,['put']);
});
