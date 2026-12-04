import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateOwnerPaymentsQuery,
  presentOwnerPaymentReport
} from './owner-analytics-payments.js';

const now = new Date('2026-12-31T12:00:00Z');

const rows = [
  {invoiceId:'1',clientId:'1',receivableStatus:'overdue'},
  {invoiceId:'2',clientId:'2',receivableStatus:'not_yet_due'},
  {invoiceId:'3',clientId:'1',receivableStatus:'overdue'},
  {invoiceId:'4',clientId:'2',receivableStatus:'overdue'},
  {invoiceId:'5',clientId:'1',receivableStatus:'awaiting_due_date'},
  {invoiceId:'6',clientId:'1',receivableStatus:'fully_paid'},
  {invoiceId:'7',clientId:'1',receivableStatus:'unverified'}
];

const report = {
  overallPosition:{remainingBalance:'1000.00'},
  receivables:{overdue:'500.00',overdueCount:3},
  clientAccounts:[],
  invoiceRecords:rows,
  paymentTransactions:[]
};

function query(extra={}) {
  return validateOwnerPaymentsQuery({
    month:'2026-12',
    section:'invoices',
    ...extra
  },now);
}

test('all receivables categories are valid invoice filters',()=>{
  for(const status of [
    'overdue','not_yet_due',
    'awaiting_due_date','unverified'
  ]) {
    assert.equal(
      query({receivableStatus:status}).receivableStatus,
      status
    );
  }
});

test('unsupported or malformed filters are rejected',()=>{
  for(const status of [
    '',null,'invalid','fully_paid',['overdue']
  ]) {
    assert.equal(query({receivableStatus:status}),null);
  }
});

test('receivables filters are restricted to invoices',()=>{
  for(const section of ['clients','payments']) {
    assert.equal(query({
      section,receivableStatus:'overdue'
    }),null);
  }
});

test('filtering happens before server pagination',()=>{
  const result = presentOwnerPaymentReport(report,query({
    receivableStatus:'overdue',
    page:'2',
    pageSize:'1'
  }));

  assert.equal(result.records.total,3);
  assert.equal(result.records.items[0].invoiceId,'3');
  assert.equal(result.records.receivableStatus,'overdue');
});

test('receivables filter combines with client filter',()=>{
  const result = presentOwnerPaymentReport(report,query({
    receivableStatus:'overdue',
    clientId:'1'
  }));

  assert.equal(result.records.total,2);
  assert.deepEqual(
    result.records.items.map(row=>row.invoiceId),
    ['1','3']
  );
});

test('company-wide financial totals remain unchanged',()=>{
  const result = presentOwnerPaymentReport(report,query({
    receivableStatus:'overdue',
    clientId:'1'
  }));

  assert.deepEqual(
    result.overallPosition,report.overallPosition
  );

  assert.deepEqual(
    result.receivables,report.receivables
  );
});

test('empty filtered results are valid',()=>{
  const result = presentOwnerPaymentReport(report,query({
    receivableStatus:'overdue',
    clientId:'99'
  }));

  assert.equal(result.records.total,0);
  assert.deepEqual(result.records.items,[]);
});

test('existing requests without filters retain their behavior',()=>{
  const result = presentOwnerPaymentReport(report,query());

  assert.equal(result.records.total,7);

  assert.equal(
    Object.hasOwn(result.records,'receivableStatus'),
    false
  );
});
