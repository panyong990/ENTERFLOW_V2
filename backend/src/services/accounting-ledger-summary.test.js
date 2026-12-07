import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildLedgerSummary,
  createAccountingDashboardService
} from './accounting-dashboard.service.js';

function invoice(id, status, amount, verifiedAmount, hasPendingProof = 0) {
  return {
    id: String(id),
    status,
    amount,
    verifiedAmount,
    hasPendingProof
  };
}

test('empty eligible dataset returns authoritative zero totals', () => {
  assert.deepEqual(buildLedgerSummary([]), {
    totalInvoices: 0,
    totalBilled: '0.00',
    pendingCollection: '0.00',
    paidAndClosed: '0.00',
    pendingInvoices: 0
  });
});

test('issued partially paid and paid invoices reconcile correctly', () => {
  const result = buildLedgerSummary([
    invoice(1, 'issued', '1000.00', '0.00'),
    invoice(2, 'partially_paid', '2000.00', '750.00'),
    invoice(3, 'paid', '3000.00', '3000.00')
  ]);

  assert.deepEqual(result, {
    totalInvoices: 3,
    totalBilled: '6000.00',
    pendingCollection: '2250.00',
    paidAndClosed: '3000.00',
    pendingInvoices: 2
  });
});

test('draft and cancelled invoices are excluded', () => {
  const result = buildLedgerSummary([
    invoice(1, 'draft', '1000.00', '0.00'),
    invoice(2, 'cancelled', '2000.00', '0.00')
  ]);

  assert.equal(result.totalInvoices, 0);
  assert.equal(result.totalBilled, '0.00');
});

test('paid invoice with pending proof is not settled', () => {
  const result = buildLedgerSummary([
    invoice(1, 'paid', '500.00', '500.00', 1)
  ]);

  assert.equal(result.paidAndClosed, '0.00');
  assert.equal(result.pendingInvoices, 1);
});

test('paid status alone does not establish settlement', () => {
  const result = buildLedgerSummary([
    invoice(1, 'paid', '500.00', '400.00')
  ]);

  assert.equal(result.paidAndClosed, '0.00');
  assert.equal(result.pendingInvoices, 1);
});

test('summary includes more than one hundred invoices', () => {
  const records = Array.from(
    { length: 135 },
    (_, index) => invoice(
      index + 1,
      'issued',
      '100.00',
      '25.00'
    )
  );

  const result = buildLedgerSummary(records);

  assert.equal(result.totalInvoices, 135);
  assert.equal(result.totalBilled, '13500.00');
  assert.equal(result.pendingCollection, '10125.00');
  assert.equal(result.pendingInvoices, 135);
});

test('decimal arithmetic preserves exact cents', () => {
  const result = buildLedgerSummary([
    invoice(1, 'issued', '0.10', '0.00'),
    invoice(2, 'issued', '0.20', '0.00')
  ]);

  assert.equal(result.totalBilled, '0.30');
  assert.equal(result.pendingCollection, '0.30');
});

test('overpayment cannot create negative receivables', () => {
  const result = buildLedgerSummary([
    invoice(1, 'partially_paid', '100.00', '120.00'),
    invoice(2, 'paid', '100.00', '100.01'),
    invoice(3, 'paid', '100.00', '100.00')
  ]);

  assert.equal(result.pendingCollection, '0.00');
  assert.equal(result.pendingInvoices, 2);
  assert.equal(result.paidAndClosed, '100.00');
});

test('duplicate invoice identities are rejected', () => {
  assert.throws(() => buildLedgerSummary([
    invoice(1, 'issued', '100.00', '0.00'),
    invoice(1, 'issued', '100.00', '0.00')
  ]), /duplicate/i);
});

test('unknown proof state cannot produce fabricated settlement', () => {
  assert.throws(() => buildLedgerSummary([
    invoice(1, 'paid', '100.00', '100.00', null)
  ]), /proof state/i);
});

test('unauthorized callers cannot access ledger summary', async () => {
  const service = createAccountingDashboardService({
    db: {
      getConnection() {
        throw Error('Unexpected database access');
      }
    }
  });

  for (const actor of [
    null,
    { accountType: 'employee', roleCode: 'sales', userId: '1' },
    { accountType: 'client', roleCode: 'accounting', userId: '1' }
  ]) {
    const result = await service.ledgerSummary(actor);
    assert.equal(result.success, false);
    assert.equal(result.code, 'FORBIDDEN');
  }
});

test('unexpected query parameters are rejected before database access', async () => {
  const service = createAccountingDashboardService({
    db: {
      getConnection() {
        throw Error('Unexpected database access');
      }
    }
  });

  const result = await service.ledgerSummary({
    accountType: 'employee',
    roleCode: 'accounting',
    userId: '1'
  }, { limit: 100 });

  assert.equal(result.success, false);
  assert.equal(result.code, 'VALIDATION_ERROR');
});
