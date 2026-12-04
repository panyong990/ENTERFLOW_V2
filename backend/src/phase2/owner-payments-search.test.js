import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateOwnerPaymentsQuery,
  presentOwnerPaymentReport
} from './owner-analytics-payments.js';

const now = new Date('2026-12-31T12:00:00Z');

const report = {
  overallPosition:{remainingBalance:'1000.00'},
  receivables:{overdue:'500.00'},
  clientAccounts:[
    {clientId:'1',clientName:'Alpha Industries'},
    {clientId:'2',clientName:'Beta Manufacturing'}
  ],
  invoiceRecords:[
    {invoiceId:'1',clientId:'1',clientName:'Alpha Industries',receivableStatus:'overdue'},
    {invoiceId:'2',clientId:'2',clientName:'Beta Manufacturing',receivableStatus:'not_yet_due'},
    {invoiceId:'3',clientId:'1',clientName:'Alpha Industries',receivableStatus:'overdue'}
  ],
  paymentTransactions:[
    {paymentId:'1',invoiceId:'3',clientId:'1',clientName:'Alpha Industries'}
  ]
};

function query(extra={}) {
  return validateOwnerPaymentsQuery({
    month:'2026-12',
    section:'invoices',
    ...extra
  },now);
}

test('client search is case insensitive and trimmed',()=>{
  const result=presentOwnerPaymentReport(
    report,query({search:' ALPHA '})
  );
  assert.equal(result.records.total,2);
  assert.equal(result.records.search,'ALPHA');
});

test('search accepts invoice display references',()=>{
  const result=presentOwnerPaymentReport(
    report,query({search:'INV-003'})
  );
  assert.equal(result.records.total,1);
  assert.equal(result.records.items[0].invoiceId,'3');
});

test('search happens before pagination',()=>{
  const result=presentOwnerPaymentReport(
    report,query({
      search:'Alpha',page:'2',pageSize:'1'
    })
  );
  assert.equal(result.records.total,2);
  assert.equal(result.records.items[0].invoiceId,'3');
});

test('search combines with receivables and client filters',()=>{
  const result=presentOwnerPaymentReport(
    report,query({
      search:'INV-003',
      clientId:'1',
      receivableStatus:'overdue'
    })
  );
  assert.equal(result.records.total,1);
});

test('search leaves company-wide totals unchanged',()=>{
  const result=presentOwnerPaymentReport(
    report,query({search:'Alpha'})
  );
  assert.deepEqual(result.overallPosition,report.overallPosition);
  assert.deepEqual(result.receivables,report.receivables);
});

test('client account search works',()=>{
  const result=presentOwnerPaymentReport(
    report,query({section:'clients',search:'Beta'})
  );
  assert.equal(result.records.total,1);
  assert.equal(result.records.items[0].clientId,'2');
});

test('payment history search works',()=>{
  const result=presentOwnerPaymentReport(
    report,query({section:'payments',search:'INV-003'})
  );
  assert.equal(result.records.total,1);
});

test('invalid search queries are rejected',()=>{
  for(const search of [
    '', '   ', null, 123, ['Alpha'], 'x'.repeat(101)
  ]) {
    assert.equal(query({search}),null);
  }
});

test('no matching records is a valid empty result',()=>{
  const result=presentOwnerPaymentReport(
    report,query({search:'nonexistent'})
  );
  assert.equal(result.records.total,0);
  assert.deepEqual(result.records.items,[]);
});
