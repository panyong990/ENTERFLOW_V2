import assert from 'node:assert/strict';
import test from 'node:test';
import { formatInvoiceCents, invoicePaymentSummary } from './invoicePresentation.mjs';

test('issued invoice separates the outstanding and projected balances', () => {
  const invoice = {
    amount: '424603.04', requiredDownpayment: '84920.61', verifiedAmount: '0.00',
    verifiedDownpaymentAmount: '0.00', outstandingAmount: '424603.04'
  };
  assert.deepEqual(invoicePaymentSummary(invoice), {
    total: 42460304n, required: 8492061n, verified: 0n,
    outstandingBalance: 42460304n, afterDeposit: 33968243n
  });
  const partial = invoicePaymentSummary({
    ...invoice, verifiedAmount: '20000.00', verifiedDownpaymentAmount: '20000.00', outstandingAmount: '404603.04'
  });
  assert.equal(partial.outstandingBalance, 40460304n);
  assert.equal(partial.afterDeposit, 33968243n);
  assert.equal(formatInvoiceCents(partial.afterDeposit), '₱339,682.43');
});

test('missing verification data does not become a zero or a projected balance', () => {
  const summary = invoicePaymentSummary({ amount: '10.00', requiredDownpayment: '2.00' });
  assert.equal(summary.verified, undefined);
  assert.equal(summary.outstandingBalance, undefined);
  assert.equal(summary.afterDeposit, undefined);
});
