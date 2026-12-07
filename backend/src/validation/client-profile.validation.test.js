import test from 'node:test';
import assert from 'node:assert/strict';
import { validateClientProfileUpdate } from './client-profile.validation.js';

test('client profile updates accept only explicit editable fields and normalize cleared values', () => {
  assert.deepEqual(validateClientProfileUpdate({ industry: '  Manufacturing  ', addressLine2: '', phone: null }), {
    success: true,
    data: { industry: 'Manufacturing', addressLine2: null, phone: null },
  });
});

test('client profile updates preserve partial field sets', () => {
  assert.deepEqual(validateClientProfileUpdate({ cityProvince: 'Laguna' }), {
    success: true,
    data: { cityProvince: 'Laguna' },
  });
});

test('client profile updates reject protected, unknown and empty fields', () => {
  for (const input of [
    { contactPerson: 'Changed Name' },
    { companyName: 'Changed Company' },
    { username: 'changed' },
    { email: 'new@example.invalid' },
    { clientId: '99' },
    {},
  ]) assert.equal(validateClientProfileUpdate(input).success, false);
});

test('client profile updates reject invalid values and field lengths', () => {
  for (const input of [
    { industry: 12 },
    { industry: 'x'.repeat(121) },
    { addressLine1: 'x'.repeat(256) },
    { addressLine2: 'x'.repeat(256) },
    { cityProvince: 'x'.repeat(161) },
    { postalCode: 'x'.repeat(21) },
    { phone: 'x'.repeat(41) },
    { phone: '\ud800' },
  ]) assert.equal(validateClientProfileUpdate(input).success, false);
});

test('delivery preference accepts only nullable decimal-string BIGINT IDs',()=>{
 for(const value of [null,'1','18446744073709551615'])assert.equal(validateClientProfileUpdate({preferredDeliveryMethodId:value}).success,true);
 for(const value of [1,'0','01',' 1 ','18446744073709551616',"1 OR 1=1",{},undefined])assert.equal(validateClientProfileUpdate({preferredDeliveryMethodId:value}).success,false);
});
