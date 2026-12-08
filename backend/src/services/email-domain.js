import { Resolver } from 'node:dns/promises';
import { emailDomainASCII, validEmail } from '../../../src/app/lib/emailSyntax.mjs';

function reserved(domain) {
  const blocked = [
    'example.com', 'example.net', 'example.org',
    'example', 'invalid', 'localhost', 'test',
    'local', 'onion', 'internal', 'home.arpa'
  ];

  return blocked.some(value =>
    domain === value || domain.endsWith('.' + value)
  );
}

const missing = error =>
  ['ENODATA', 'ENOTFOUND'].includes(error?.code);

export function createEmailDomainChecker({
  resolver = new Resolver({ timeout: 1500, tries: 1 }),
  now = Date.now
} = {}) {
  const cache = new Map();
  const pending = new Map();

  async function lookup(domain) {
    let mx;

    try {
      mx = await resolver.resolveMx(domain);
    } catch (error) {
      if (error?.code === 'ENOTFOUND') return 'invalid';
      if (error?.code !== 'ENODATA') return 'unknown';
      mx = [];
    }

    if (mx.length) {
      return mx.some(record =>
        typeof record.exchange === 'string' &&
        record.exchange !== '' &&
        record.exchange !== '.'
      ) ? 'valid' : 'invalid';
    }

    const results = await Promise.allSettled([
      resolver.resolve4(domain),
      resolver.resolve6(domain)
    ]);

    if (results.some(result =>
      result.status === 'fulfilled' &&
      result.value.length > 0
    )) return 'valid';

    if (results.some(result =>
      result.status === 'rejected' &&
      !missing(result.reason)
    )) return 'unknown';

    return 'invalid';
  }

  return async function checkEmailDomain(email) {
    if (!validEmail(email)) return 'invalid';

    const domain = emailDomainASCII(email);

    if (!domain || reserved(domain)) return 'invalid';

    const cached = cache.get(domain);

    if (cached && cached.expires > now()) {
      return cached.status;
    }

    if (pending.has(domain)) return pending.get(domain);

    if (pending.size >= 12) return 'unknown';

    const request = lookup(domain)
      .catch(() => 'unknown')
      .then(status => {
        if (cache.size >= 512) {
          cache.delete(cache.keys().next().value);
        }

        cache.set(domain, {
          status,
          expires: now() + (
            status === 'valid' ? 300000 :
            status === 'invalid' ? 30000 : 5000
          )
        });

        return status;
      })
      .finally(() => pending.delete(domain));

    pending.set(domain, request);

    return request;
  };
}

export const checkEmailDomain = createEmailDomainChecker();
