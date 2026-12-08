import test from 'node:test';
import assert from 'node:assert/strict';

import {
  availabilityInput,
  checkRegistrationAvailability,
  createRegistrationAvailabilityHandler
} from './registration-availability.js';

function mockDb(conflict = 0) {
  const calls = [];

  return {
    calls,
    async getConnection() {
      return {
        async execute(sql, params) {
          calls.push([sql, params]);
          return [[{ conflict }]];
        },
        release() { calls.push('release'); },
        destroy() { calls.push('destroy'); }
      };
    }
  };
}

function response() {
  return {
    headers: {},
    set(k, v) { this.headers[k] = v; },
    status(n) { this.code = n; return this; },
    json(body) { this.body = body; return this; }
  };
}

test('Individual field validation', () => {
  assert.ok(availabilityInput({
    field: 'companyName', value: 'Sample Company'
  }));

  assert.ok(availabilityInput({
    field: 'username', value: 'sample_user'
  }));

  assert.ok(availabilityInput({
    field: 'email', value: 'sample@example.com'
  }));

  assert.equal(availabilityInput({
    field: 'email', value: 'invalid-email'
  }), null);

  assert.equal(availabilityInput({
    field: 'username', value: ''
  }), null);

  assert.equal(availabilityInput({
    field: 'password', value: 'sample'
  }), null);

  assert.equal(availabilityInput({
    field: 'companyName', value: 'A'.repeat(201)
  }), null);
});

test('Existing company is unavailable', async () => {
  const db = mockDb(1);

  assert.equal(await checkRegistrationAvailability(
    db, { field: 'companyName', value: 'Sample Company' }
  ), false);

  assert.match(db.calls[0][0], /FROM client WHERE company_name = \?/);
  assert.deepEqual(db.calls[0][1], ['Sample Company']);
  assert.equal(db.calls[1], 'release');
});

test('Identity lookup checks accounts and active applications', async () => {
  const db = mockDb(0);

  assert.equal(await checkRegistrationAvailability(
    db, { field: 'email', value: 'sample@example.com' }
  ), true);

  assert.match(db.calls[0][0], /user_account/);
  assert.match(db.calls[0][0], /active_email/);
  assert.match(db.calls[0][0], /active_username/);

  assert.deepEqual(
    db.calls[0][1],
    Array(4).fill('sample@example.com')
  );
});

test('Invalid database result fails safely', async () => {
  const db = mockDb(null);

  await assert.rejects(checkRegistrationAvailability(
    db, { field: 'username', value: 'sample' }
  ));

  assert.equal(db.calls[1], 'destroy');
});

test('Separate availability rate limit', async () => {
  let clock = 0;
  const db = mockDb(1);

  const handler = createRegistrationAvailabilityHandler({
    db, now: () => clock, perIp: 1, total: 2
  });

  const request = {
    ip: 'test',
    body: { field: 'username', value: 'sample_user' }
  };

  const first = response();
  await handler(request, first);

  assert.equal(first.code, 200);
  assert.deepEqual(first.body, {
    success: true, data: { available: false }
  });

  const second = response();
  await handler(request, second);
  assert.equal(second.code, 429);

  clock = 60000;

  const third = response();
  await handler(request, third);
  assert.equal(third.code, 200);
});

test('Database failure does not leak details', async () => {
  const handler = createRegistrationAvailabilityHandler({
    db: {
      async getConnection() {
        throw new Error('Private database information');
      }
    }
  });

  const res = response();

  await handler({
    ip: 'test',
    body: { field: 'username', value: 'sample_user' }
  }, res);

  assert.equal(res.code, 503);
  assert.deepEqual(res.body, {
    success: false,
    message: 'Availability could not be checked.'
  });
});

test('availability limits concurrent work and resumes when an outstanding lookup finishes', async () => {
  const db = mockDb();
  let resolveDomain;
  const domain = new Promise(resolve => { resolveDomain = resolve; });
  const handler = createRegistrationAvailabilityHandler({ db, maxInFlight: 1, verifyEmailDomain: () => domain });
  const first = response();
  const pending = handler({ body: { field: 'email', value: 'sample@example.com' } }, first);
  const request = { body: { field: 'username', value: 'sample_user' } };
  const busy = response();
  await handler(request, busy);
  assert.equal(busy.code, 503);
  assert.deepEqual(db.calls, []);
  resolveDomain('valid');
  await pending;
  assert.equal(first.code, 200);
  const resumed = response();
  await handler(request, resumed);
  assert.equal(resumed.code, 200);
});
