import { Resolver } from 'node:dns/promises';
import { mock } from 'node:test';

const { NODE_ENV, INTEGRATION_TEST_RUNTIME, INTEGRATION_TEST_TARGET_VERIFIED, DB_HOST, DB_NAME } = process.env;
if (NODE_ENV !== 'test' || INTEGRATION_TEST_RUNTIME !== '1' || INTEGRATION_TEST_TARGET_VERIFIED !== '1' ||
    DB_HOST !== '127.0.0.1' || !/^enterflow_it_[a-f0-9]{16}$/.test(DB_NAME ?? '')) {
  throw new Error('Disposable DNS fixtures require the isolated AUTH runtime.');
}

// Keep the actual route, DNS policy, and MySQL behavior, with no external DNS.
mock.method(Resolver.prototype, 'resolveMx', async domain => {
  if (domain === 'registration-fixture.enterflow-qa.dev') return [{ exchange: 'mx.fixture.test', priority: 10 }];
  throw Object.assign(new Error('Unrecognized DNS fixture.'), { code: 'ENOTFOUND' });
});
