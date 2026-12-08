import test from 'node:test';
import assert from 'node:assert/strict';
import { validateRegistration } from './registration.validation.js';

const valid = () => ({ companyName: 'Example Company', companyAddress: 'Unit 2, 10 Main Road, Manila 1000',
  representativeFirstName: 'Test', representativeMiddleName: 'A.', representativeLastName: 'Contact',
  email: 'test@example.invalid', username: 'test.user', password: 'River-Skyline42-Canvas' });

test('new usernames use 3 to 30 ASCII characters and preserve case', () => {
  for (const username of ['ab', 'x'.repeat(31), ' Test ', 'résumé', 'name@example.invalid', 'part\u0000two', 'part\ntwo', 'part\ttwo', 'part\u007ftwo']) {
    const result = validateRegistration({ ...valid(), username });
    assert.equal(result.success, false); assert.ok(result.errors.username);
  }
  for (const username of ['A.1', 'A_User-1', 'X'.repeat(30)]) {
    assert.equal(validateRegistration({ ...valid(), username }).data.username, username);
  }
});

test('trims metadata, lowercases email without locale dependence, and preserves password exactly', () => {
  const password = '  P\u00e4ss\u{1f600} canvas word\n';
  const result = validateRegistration({ companyName: ' Company ', companyAddress: ' 12 Rue de l’Église, Québec ',
    representativeFirstName: ' Jean-Luc ', representativeMiddleName: ' de la ', representativeLastName: 'Fontaine ',
    email: ' \u00c9@EXAMPLE.INVALID ', username: 'Test.User', password, phone: ' (02) 8323-4567 ' });
  assert.deepEqual(result, { success: true, data: { companyName: 'Company', companyAddress: '12 Rue de l’Église, Québec',
    representativeFirstName: 'Jean-Luc', representativeMiddleName: 'de la', representativeLastName: 'Fontaine',
    contactPerson: 'Jean-Luc de la Fontaine', email: '\u00e9@example.invalid', username: 'Test.User', password, phone: '+63283234567' } });
});

for (const field of ['companyName', 'companyAddress', 'representativeFirstName', 'representativeLastName', 'email', 'username', 'password']) {
  test(`${field} is required and must be a string`, () => {
    const missing = valid(); delete missing[field];
    assert.equal(validateRegistration(missing).success, false);
    for (const value of [undefined, null, '', 42, false, [], {}, { toString: () => 'text' }]) {
      const result = validateRegistration({ ...valid(), [field]: value });
      assert.equal(result.success, false); assert.ok(result.errors[field]); assert.equal(result.data, undefined);
    }
  });
}

for (const [field, limit] of [['companyName', 200], ['companyAddress', 255]]) {
  test(`${field} boundaries count Unicode characters rather than UTF-16 units`, () => {
    for (const value of ['a', '\u{1f600}'.repeat(limit), ' ' + 'a'.repeat(limit) + ' ']) {
      const input = { ...valid(), [field]: value };
      assert.equal(validateRegistration(input).success, true);
    }
    for (const value of [' \t\n ', 'a'.repeat(limit + 1), '\u{1f600}'.repeat(limit + 1), '\ud800']) {
      const input = { ...valid(), [field]: value };
      assert.equal(validateRegistration(input).success, false);
    }
  });
}

test('middle name is optional and multi-word international names compose without guessed splitting', () => {
  const { representativeMiddleName: _middle, ...withoutMiddle } = valid();
  const omitted = validateRegistration(withoutMiddle);
  assert.equal(omitted.success, true); assert.equal(omitted.data.representativeMiddleName, null);
  assert.equal(omitted.data.contactPerson, 'Test Contact');
  const optional = validateRegistration({ ...valid(), representativeMiddleName: '  ' });
  assert.equal(optional.data.representativeMiddleName, null);
  const punctuation = validateRegistration({ ...valid(), representativeFirstName: 'Anne-Marie', representativeMiddleName: 'O’Neil', representativeLastName: 'de la Cruz' });
  assert.equal(punctuation.data.contactPerson, 'Anne-Marie O’Neil de la Cruz');
  assert.equal(validateRegistration({ ...valid(), representativeFirstName: 'a'.repeat(160), representativeLastName: 'b' }).success, false);
});

test('representative name fields enforce 35 Unicode code points and reject unrelated characters', () => {
  const astralLetter = '\u{20BB7}';
  for (const field of ['representativeFirstName', 'representativeMiddleName', 'representativeLastName']) {
    const input = { ...valid(), [field]: astralLetter.repeat(35) };
    assert.equal(validateRegistration(input).data[field], input[field]);
    for (const value of [astralLetter.repeat(36), 'Ada7', 'Ada\u0667', 'Ada😀', 'Ada@', '<Ada>', 'Ada\n', 'Ada\u202e', '...']) {
      assert.ok(validateRegistration({ ...input, [field]: value }).errors[field], JSON.stringify(value));
    }
    assert.ok(validateRegistration({ ...input, [field]: ' ' + input[field] }).errors[field]);
  }
});

test('three maximum-length new names compose to 107 characters and name punctuation is allowed', () => {
  const full = { ...valid(), representativeFirstName: '\u{20BB7}'.repeat(35), representativeMiddleName: 'M'.repeat(35), representativeLastName: 'É'.repeat(35) };
  assert.equal([...validateRegistration(full).data.contactPerson].length, 107);
  assert.equal(validateRegistration({ ...valid(), representativeFirstName: 'Jose\u0301', representativeMiddleName: "O’Neil", representativeLastName: 'St. John‐L·l' }).data.contactPerson, 'Jose\u0301 O’Neil St. John‐L·l');
  for (const field of ['representativeFirstName', 'representativeLastName']) {
    assert.match(validateRegistration({ ...valid(), [field]: '\u00a0  ' }).errors[field], /required/);
  }
});

test('email enforces normalized length and practical address syntax without DNS or OTP checks', () => {
  const emailOfLength = length => 'a'.repeat(64) + '@' + ['b'.repeat(63), 'c'.repeat(63), 'd'.repeat(length - 193)].join('.');
  assert.equal(validateRegistration({ ...valid(), email: emailOfLength(254) }).success, true);
  assert.equal(validateRegistration({ ...valid(), email: emailOfLength(255) }).success, false);
  assert.equal(validateRegistration({ ...valid(), email: 'é'.repeat(32) + '@example.invalid' }).success, true);
  assert.equal(validateRegistration({ ...valid(), email: 'é'.repeat(33) + '@example.invalid' }).success, false);
  assert.equal(validateRegistration({ ...valid(), email: '\u{1f600}@example.invalid' }).success, false);
  assert.equal(validateRegistration({ ...valid(), email: 'x@' + 'a'.repeat(64) + '.invalid' }).success, false);
  for (const email of ['test', '@example.invalid', 'x@', 'x@@example.invalid', 'x@example',
    'x y@example.invalid', 'x\n@example.invalid', '.x@example.invalid', 'x.@example.invalid',
    'x..y@example.invalid', 'x@example..invalid', 'x@-example.invalid', 'User <x@example.invalid>']) {
    assert.equal(validateRegistration({ ...valid(), email }).success, false, email);
  }
  assert.equal(validateRegistration({ ...valid(), email: 'caf\u00e9@ex\u00e4mple.invalid' }).success, true);
  // Lowercasing U+0130 expands to two code points; check the normalized limit.
  assert.equal(validateRegistration({ ...valid(), email: '\u0130'.repeat(120) + '@example.invalid' }).success, false);
});

test('new passwords enforce 15 to 1024 code points without trimming and reject common values', () => {
  for (const password of [' one good pass ', '\u{1f600}'.repeat(14) + 'A', '\u{1f600}'.repeat(1023) + 'A']) {
    const result = validateRegistration({ ...valid(), password });
    assert.equal(result.success, true); assert.equal(result.data.password, password);
  }
  for (const password of ['x'.repeat(7), 'x'.repeat(1025), '\u{1f600}'.repeat(14), 'passwordpassword', '\ud800'.repeat(20)]) {
    assert.equal(validateRegistration({ ...valid(), password }).success, false);
  }
});

test('optional phone supports Philippine landlines and mobile numbers', () => {
  for (const phone of [null, '', '   ']) assert.equal(validateRegistration({ ...valid(), phone }).data.phone, null);
  assert.equal(validateRegistration(valid()).data.phone, null);
  assert.equal(validateRegistration({ ...valid(), phone: '0917 555 1212' }).data.phone, '+639175551212');
  assert.equal(validateRegistration({ ...valid(), phone: '(032) 234 5678 x012' }).data.phone, '+63322345678 ext. 012');
  for (const phone of [undefined, 123, {}, [], 'x'.repeat(41), '\ud800']) {
    assert.equal(validateRegistration({ ...valid(), phone }).success, false);
  }
});

test('strict cutover requires a contact number and preserves mobile and landline normalization', () => {
  const structured = { ...valid(), username: 'test.user', industry: 'Manufacturing', companyAddress: 'Unit 2, Alicia, Quezon City, Metro Manila 0123',
    addressComponents: { addressLine1: 'Unit 2', barangay: 'Alicia', cityMunicipality: 'Quezon City', province: 'Metro Manila', postalCode: '0123' } };
  const strict = { requireStructured: true };
  for (const input of [structured, ...[null, '', '   '].map(phone => ({ ...structured, phone }))]) {
    assert.deepEqual(validateRegistration(input, strict).errors, { phone: 'Contact number is required.' });
    assert.equal(validateRegistration(input).data.phone, null);
  }
  assert.equal(validateRegistration({ ...structured, phone: '09171234567' }, strict).data.phone, '+639171234567');
  assert.equal(validateRegistration({ ...structured, phone: '(02) 8323-4567 ext. 012' }, strict).data.phone, '+63283234567 ext. 012');
  assert.match(validateRegistration({ ...structured, phone: '091712345678' }, strict).errors.phone, /valid Philippine/);
});

test('unknown fields and mass-assignment/prototype keys are rejected without reflecting values', () => {
  for (const field of ['status', 'roleCode', 'password_hash', 'pending_email', 'decided_by', 'approved_client_id', 'confirmPassword', 'contactPerson', 'constructor']) {
    const result = validateRegistration({ ...valid(), [field]: 'private-injected-value' });
    assert.equal(result.success, false); assert.ok(!JSON.stringify(result).includes('private-injected-value'));
  }
  assert.equal(validateRegistration(JSON.parse(JSON.stringify(valid()).replace(/}$/, ',"__proto__":{"admin":true}}'))).success, false);
  assert.equal(validateRegistration({ ...valid(), [Symbol('extra')]: true }).success, false);
});

test('requires a plain object with own data properties and never invokes getters', () => {
  for (const input of [null, undefined, [], 'text', 4, true, new Date(), Object.create(valid())]) {
    assert.equal(validateRegistration(input).success, false);
  }
  let read = false;
  const accessor = valid(); Object.defineProperty(accessor, 'email', { get() { read = true; throw new Error('secret'); } });
  assert.equal(validateRegistration(accessor).success, false); assert.equal(read, false);
  assert.equal(validateRegistration(Object.assign(Object.create(null), valid())).success, true);
});

test('validation errors contain no submitted password or other private values', () => {
  const result = validateRegistration({ ...valid(), password: 'SECRET', email: 'private-invalid-address' });
  assert.equal(result.success, false); assert.equal(result.data, undefined);
  assert.ok(!JSON.stringify(result).includes('SECRET')); assert.ok(!JSON.stringify(result).includes('private-invalid-address'));
});
