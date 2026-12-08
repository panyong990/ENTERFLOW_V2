import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePhase2Quotation } from './phase2-quotation.validation.js';

const draft = () => ({
  status: 'draft', intent: 'save_draft', baseQuotationId: '301',
  issuedOn: '2026-11-28', validUntil: '2099-12-31', paymentTermCode: 'NET15',
  timeOfDelivery: '14 days', placeOfDelivery: 'Client site', downpaymentPercent: 20,
  vatType: 'Exclusive', vatRate: '12.0000', discountPercent: '0.0000',
  includeLabor: true, applyMarkup: true, applyVat: true,
  costing: [{ orderItemId: '11', uomId: '1', laborCost: '5.0000', markupPercent: '10.0000',
    materials: [{ rawMaterialId: '61', uomId: '2', qtyPerFilter: '0.1250' }] }]
});

test('saved draft contract retains configured units and explicit fractional quantities', () => {
  const input = draft();
  const result = validatePhase2Quotation(input);
  assert.equal(result.success, true);
  assert.deepEqual(result.data.costing, input.costing);
  assert.equal(result.data.baseQuotationId, '301');
  assert.equal(result.data.status, 'draft');
  assert.equal(Object.hasOwn(result.data, 'intent'), false);
});

test('destination is resolved by the writer and legacy supplied values still have format limits', () => {
  const input = draft();
  delete input.placeOfDelivery;
  assert.equal(validatePhase2Quotation(input).success, true);
  for (const placeOfDelivery of [null, 12, ' ', 'a'.repeat(2001)]) {
    assert.ok(validatePhase2Quotation({...input,placeOfDelivery}).errors.placeOfDelivery);
  }
});

test('custom validity requires a supported positive integer and matching end date', () => {
  const custom = draft();
  custom.validityDays = 14;
  custom.validUntil = '2026-12-12';
  assert.equal(validatePhase2Quotation(custom).success, true);
  for (const validityDays of ['', 0, -1, 1.5, '14', Number.MAX_SAFE_INTEGER, NaN]) {
    const invalid = { ...custom, validityDays };
    const result = validatePhase2Quotation(invalid);
    assert.equal(result.success, false);
    assert.ok(result.errors.validityDays);
  }
});

for (const [name, mutate, field] of [
  ['missing line unit', b => { delete b.costing[0].uomId; }, 'costing[0].uomId'],
  ['numeric unit ID', b => { b.costing[0].uomId = 1; }, 'costing[0].uomId'],
  ['invalid material unit', b => { b.costing[0].materials[0].uomId = 'pcs'; }, 'costing[0].materials[0].uomId'],
  ['missing quantity', b => { delete b.costing[0].materials[0].qtyPerFilter; }, 'costing[0].materials[0].qtyPerFilter'],
  ['zero quantity', b => { b.costing[0].materials[0].qtyPerFilter = '0'; }, 'costing[0].materials[0].qtyPerFilter'],
  ['excess quantity precision', b => { b.costing[0].materials[0].qtyPerFilter = '0.12345'; }, 'costing[0].materials[0].qtyPerFilter'],
  ['missing materials', b => { b.costing[0].materials = []; }, 'costing[0].materials'],
  ['duplicate materials', b => { b.costing[0].materials.push({...b.costing[0].materials[0]}); }, 'costing[0].materials[1].rawMaterialId'],
  ['date format', b => { b.validUntil = '2099-12-31T00:00:00Z'; }, 'validUntil'],
  ['boolean type', b => { b.includeLabor = 1; }, 'includeLabor'],
  ['display reference as internal ID', b => { b.baseQuotationId = 'INQ-001'; }, 'baseQuotationId'],
  ['draft/send mismatch', b => { b.intent = 'send_to_client'; }, 'intent']
]) {
  test(`rejected ${name} reports only a safe field path and contract`, () => {
    const input = draft();
    mutate(input);
    const result = validatePhase2Quotation(input);
    assert.equal(result.success, false);
    assert.equal(result.code, 'VALIDATION_ERROR');
    assert.deepEqual(Object.keys(result.errors), ['body', field]);
    assert.equal(typeof result.errors[field], 'string');
  });
}

test('rejected field values and unexpected field names are never reflected', () => {
  const input = draft();
  input.costing[0].materials[0].qtyPerFilter = 'PRIVATE_QUOTATION_VALUE';
  assert(!JSON.stringify(validatePhase2Quotation(input)).includes('PRIVATE_QUOTATION_VALUE'));
  input.PRIVATE_UNEXPECTED_FIELD = 'PRIVATE_CONTENT';
  const result = validatePhase2Quotation(input);
  assert.deepEqual(Object.keys(result.errors), ['body']);
  assert(!JSON.stringify(result).includes('PRIVATE_'));
});
