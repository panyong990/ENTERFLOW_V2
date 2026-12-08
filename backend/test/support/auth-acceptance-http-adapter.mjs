// Transport is injected; this module creates no listeners or database connections.
// The caller must first independently verify and bind an isolated runtime.
import assert from 'node:assert/strict';

export function createAuthHttpAdapter({ request, adminSession, observations }) {
  assert.equal(typeof request, 'function');
  assert.ok(adminSession && observations);
  async function call(method, path, { body, session, status = 200 } = {}) {
    const response = await request({ method, path, body, session });
    assert.equal(response.status, status, `${method} ${path} returned an unexpected status`);
    return response;
  }
  const admin = (method, path, body) => call(method, path, { body, session: adminSession });
  const id = value => { assert.match(String(value), /^[1-9]\d*$/); return encodeURIComponent(String(value)); };
  return {
    async register(input) { await call('POST', '/api/auth/register', { body: input, status: 201 }); },
    async findPending(input) {
      let cursor = null; const seen = new Set();
      do {
        const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
        const result = await admin('GET', `/api/client-applications${query}`);
        const data = result.body.data;
        const matches = data.applications.filter(row => row.username === input.username && row.email === input.email);
        if (matches.length) { assert.equal(matches.length, 1); return matches[0]; }
        cursor = data.nextCursor;
        if (cursor) { assert.ok(!seen.has(cursor)); seen.add(cursor); }
      } while (cursor);
      throw new Error('Synthetic pending application not found');
    },
    async review(key) { return (await admin('GET', `/api/client-applications/${id(key)}`)).body.data; },
    async approve(key) { return (await admin('POST', `/api/client-applications/${id(key)}/approve`, {})).body.data; },
    async reject(key) { return (await admin('POST', `/api/client-applications/${id(key)}/reject`, { reason: 'Synthetic rejection' })).body.data; },
    async login(input) { const r = await call('POST', '/api/auth/login', { body: { identifier: input.username, password: input.password, portal: 'client' } }); assert.ok(r.session); return r.session; },
    async assertLoginDenied(input) { await call('POST', '/api/auth/login', { body: { identifier: input.username, password: input.password, portal: 'client' }, status: 401 }); },
    async profile(session) { return (await call('GET', '/api/client/profile', { session })).body.data; },
    async updateProfile(session, body) { return (await call('PATCH', '/api/client/profile', { session, body })).body.data; },
    async clientManagement(key) { return (await admin('GET', `/api/admin/clients/${id(key)}`)).body.data; },
    assertDownstreamReads: observations.assertDownstreamReads,
    assertCrossClientDenied: observations.assertCrossClientDenied,
    assertLegacyCompatibility: observations.assertLegacyCompatibility,
    assertPersistedApplicationAndAccount: observations.assertPersistedApplicationAndAccount
  };
}
