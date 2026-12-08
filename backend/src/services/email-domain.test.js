import test from 'node:test';
import assert from 'node:assert/strict';
import { validEmail } from '../../../src/app/lib/emailSyntax.mjs';
import { createEmailDomainChecker } from './email-domain.js';

const valid = [
  'juan@gmail.com',
  'juan.santos@gmail.com',
  'juan+sales@gmail.com',
  'juan_santos@yahoo.com',
  'juan-santos@outlook.com',
  "o'connor@company.com",
  'sales@company.com.ph',
  'admin@mail.company.com',
  'sales@my-company.com',
  'JUAN@GMAIL.COM',
  '123456@gmail.com',
  'sales@company.solutions',
  'user@b\u00fccher.de',
  'a'.repeat(64) + '@gmail.com'
];

const invalid = [
  '', 'juan', 'juan@', '@gmail.com',
  'juan@gmail', 'juan@@gmail.com',
  'juan@.com', '.juan@gmail.com',
  'juan.@gmail.com', 'juan..santos@gmail.com',
  'juan@gmail..com', 'juan@gmail.com.',
  'juan santos@gmail.com',
  'juan@ gmail.com',
  'juan@gmail .com',
  'juan()@gmail.com',
  'juan;@gmail.com',
  'juan@gmail!.com',
  'juan@gmail_com.ph',
  'juan@-gmail.com',
  'juan@gmail-.com',
  'juan\u200b@gmail.com',
  'juan\n@gmail.com',
  'juan\u0000@gmail.com',
  'juan@127.0.0.1',
  'a'.repeat(65) + '@gmail.com',
  'user@' + 'a'.repeat(64) + '.com'
];

for (const email of valid) {
  test('Accept valid syntax: ' + JSON.stringify(email), () => {
    assert.equal(validEmail(email), true);
  });
}

for (const email of invalid) {
  test('Reject invalid syntax: ' + JSON.stringify(email), () => {
    assert.equal(validEmail(email), false);
  });
}

function failure(code) {
  return async () => {
    throw Object.assign(new Error(code), { code });
  };
}

function checker(overrides = {}) {
  return createEmailDomainChecker({
    resolver: {
      resolveMx: failure('ENODATA'),
      resolve4: failure('ENODATA'),
      resolve6: failure('ENODATA'),
      ...overrides
    }
  });
}

test('Reserved domain rejected', async () => {
  const check = checker();

  assert.equal(await check('user@example.com'), 'invalid');
  assert.equal(await check('user@sub.example.com'), 'invalid');
  assert.equal(await check('user@sample.invalid'), 'invalid');
});

test('MX record accepted', async () => {
  const check = checker({
    resolveMx: async () => [
      { priority: 10, exchange: 'mx.company.com' }
    ]
  });

  assert.equal(await check('user@company.com'), 'valid');
});

test('Null MX rejected without address fallback', async () => {
  const check = checker({
    resolveMx: async () => [{ priority: 0, exchange: '.' }],
    resolve4: async () => ['192.0.2.1']
  });

  assert.equal(await check('user@company.com'), 'invalid');
});

test('IPv4 fallback accepted', async () => {
  const check = checker({
    resolve4: async () => ['192.0.2.1']
  });

  assert.equal(await check('user@company.com'), 'valid');
});

test('IPv6 fallback accepted', async () => {
  const check = checker({
    resolve6: async () => ['2001:db8::1']
  });

  assert.equal(await check('user@company.com'), 'valid');
});

test('Nonexistent domain rejected', async () => {
  const check = checker({
    resolveMx: failure('ENOTFOUND')
  });

  assert.equal(await check('user@company.com'), 'invalid');
});

test('No mail routing records rejected', async () => {
  assert.equal(await checker()('user@company.com'), 'invalid');
});

test('Temporary DNS failure is not invalid', async () => {
  const check = checker({
    resolveMx: failure('ETIMEOUT')
  });

  assert.equal(await check('user@company.com'), 'unknown');
});

test('Domain cache reused', async () => {
  let calls = 0;

  const check = checker({
    resolveMx: async () => {
      calls++;
      return [{ priority: 10, exchange: 'mx.company.com' }];
    }
  });

  assert.equal(await check('one@company.com'), 'valid');
  assert.equal(await check('two@company.com'), 'valid');
  assert.equal(calls, 1);
});
