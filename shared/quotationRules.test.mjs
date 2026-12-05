import test from 'node:test';
import assert from 'node:assert/strict';
import { manilaDate, quotationDaysBetween, quotationExpiry, quotationRevisionState, quotationValidityDate } from './quotationValidity.mjs';
import { quotationMoney, quotationVatLabel } from './quotationPricing.mjs';

test('Manila midnight advances warning and expiration without changing the saved civil date', () => {
  assert.equal(manilaDate(new Date('2026-12-03T15:59:59Z')), '2026-12-03');
  assert.equal(manilaDate(new Date('2026-12-03T16:00:00Z')), '2026-12-04');
  assert.equal(quotationValidityDate('2026-12-29'), '2027-01-01');
  assert.equal(quotationValidityDate('2026-12-04'), '2026-12-07');
  assert.equal(quotationValidityDate('2026-12-04', 14), '2026-12-18');
  assert.equal(quotationValidityDate('2028-02-26'), '2028-02-29');
  assert.equal(quotationDaysBetween('2026-12-04T00:00:00.000Z', '2027-01-03T00:00:00.000Z'), 30);
  assert.equal(quotationValidityDate('2026-12-04', 3.5), undefined);
  assert.equal(quotationValidityDate('2026-12-04', 0), undefined);
  assert.equal(quotationValidityDate('9999-12-31', 1), undefined);
  for (const [day, label] of [['2026-12-30', 'Valid'], ['2026-12-31', 'Expiring Soon'],
    ['2027-01-02', 'Expiring Soon'], ['2027-01-03', 'Expires Today'], ['2027-01-04', 'Expired']]) {
    assert.equal(quotationExpiry('2027-01-03T00:00:00.000Z', day), label);
  }
});

test('revision eligibility follows the exact quotation and its recorded fulfillment', () => {
  const request = { quotationId: '91', status: 'pending' };
  assert.equal(quotationRevisionState([request], '91'), 'requested');
  assert.equal(quotationRevisionState([{ ...request, status: 'approved' }], '91'), 'preparing');
  assert.equal(quotationRevisionState([{ ...request, status: 'approved', fulfilled: true }], '91'), undefined);
  assert.equal(quotationRevisionState([request], '92'), undefined);
});

test('official currency keeps exact decimal strings and VAT wording describes product prices', () => {
  assert.equal(quotationMoney('42457.3040', 4), '₱42,457.3040');
  assert.equal(quotationMoney('9007199254740993.1200'), '₱9,007,199,254,740,993.12');
  assert.equal(quotationMoney('84.925'), '₱84.93');
  assert.equal(quotationVatLabel({ vatType: 'Exclusive', applyVat: true }), 'VAT added to product prices');
  assert.equal(quotationVatLabel({ vatType: 'Inclusive', applyVat: true }), 'VAT included in product prices');
  assert.equal(quotationVatLabel({ vatType: 'Exclusive', applyVat: false }), 'VAT not applied');
});
