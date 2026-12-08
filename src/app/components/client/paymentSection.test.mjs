import test from 'node:test';
import assert from 'node:assert/strict';
import { clientPaymentSection } from './paymentSection.mjs';

const state = (overrides = {}) => ({ requiredDownpaymentAmount: 200, verifiedDownpaymentAmount: 0, remainingInvoiceBalance: 1000, state: 'DOWNPAYMENT_REQUIRED', ...overrides });

test('required or partial verified initial payment remains in Downpayment', () => {
  assert.equal(clientPaymentSection(state()), 'downpayment');
  assert.equal(clientPaymentSection(state({ verifiedDownpaymentAmount: 80, state: 'DOWNPAYMENT_PARTIAL' })), 'downpayment');
});

test('pending or rejected proofs do not satisfy the initial payment; verified total does', () => {
  assert.equal(clientPaymentSection(state({ verifiedDownpaymentAmount: 0 })), 'downpayment');
  assert.equal(clientPaymentSection(state({ verifiedDownpaymentAmount: 200, state: 'BALANCE_PAYMENT_REQUIRED' })), 'cycle');
});

test('zero-required-downpayment invoices with balance enter the active cycle', () => {
  assert.equal(clientPaymentSection(state({ requiredDownpaymentAmount: 0, state: 'FULL_PAYMENT_REQUIRED' })), 'cycle');
});

test('fully paid invoices remain in history', () => {
  assert.equal(clientPaymentSection(state({ remainingInvoiceBalance: 0, state: 'FULLY_PAID' })), 'paid');
});

test('incomplete payment totals remain visible in the review-safe Downpayment section', () => {
  assert.equal(clientPaymentSection(state({ verifiedDownpaymentAmount: Number.NaN })), 'downpayment');
});

test('Real invoice sections follow Accounting activation and pending-proof classification',()=>{
 const verified=state({verifiedDownpaymentAmount:200,state:'BALANCE_PAYMENT_REQUIRED'});
 assert.equal(clientPaymentSection(verified,{ledgerSection:'downpayment'}),'downpayment');
 assert.equal(clientPaymentSection(verified,{ledgerSection:'active-cycle'}),'cycle');
 assert.equal(clientPaymentSection(state({remainingInvoiceBalance:0,state:'FULLY_PAID'}),{ledgerSection:'downpayment'}),'downpayment');
 assert.equal(clientPaymentSection(state(),{ledgerSection:'history'}),'paid');
 assert.equal(clientPaymentSection(verified,{}),'downpayment');
});
