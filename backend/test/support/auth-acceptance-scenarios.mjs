// Scenario contract only: no connection, schema initialization, or cleanup.
// A future reviewed adapter must supply authenticated API operations and
// independently attested, read-only database observations for an isolated run.
import assert from 'node:assert/strict';

export function registrationFixture(runId, suffix, password) {
  assert.match(runId, /^[a-f0-9]{16}$/);
  assert.match(suffix, /^[a-z0-9]+$/);
  assert.equal(typeof password, 'string');
  assert.ok(password.length >= 8);
  return {
    companyName: `AUTH ${runId} ${suffix}`,
    companyAddress: `Synthetic address ${suffix}`,
    representativeFirstName: 'Synthetic', representativeMiddleName: '',
    representativeLastName: `Contact${suffix}`,
    email: `${runId}-${suffix}@example.invalid`, username: `auth_${runId}_${suffix}`,
    phone: '+630000000000', password
  };
}

// Adapter methods must throw on unexpected HTTP statuses and must never use a
// development database. No adapter or invocation is supplied by this module.
export async function runAuthAcceptance(adapter, { runId, password }) {
  const a = registrationFixture(runId, 'a', password);
  const b = registrationFixture(runId, 'b', password);
  const rejected = registrationFixture(runId, 'rejected', password);
  await adapter.register(a);
  await adapter.register(b);
  await adapter.register(rejected);
  // Public registration deliberately returns status only, never the application ID.
  const submittedA = await adapter.findPending(a);
  const submittedB = await adapter.findPending(b);
  const submittedRejected = await adapter.findPending(rejected);
  await adapter.assertLoginDenied(a);
  const review = await adapter.review(submittedA.id);
  for (const key of ['companyName', 'companyAddress', 'representativeFirstName', 'representativeLastName', 'email', 'username', 'phone']) assert.equal(review[key], a[key]);
  assert.ok(!Object.hasOwn(review, 'passwordHash'));
  const approvedA = await adapter.approve(submittedA.id);
  const approvedB = await adapter.approve(submittedB.id);
  await adapter.reject(submittedRejected.id);
  await adapter.assertLoginDenied(rejected);
  const sessionA = await adapter.login(a);
  const sessionB = await adapter.login(b);
  const profile = await adapter.profile(sessionA);
  assert.equal(profile.companyName, a.companyName);
  assert.equal(profile.addressLine1, a.companyAddress);
  assert.equal(profile.representativeFirstName, a.representativeFirstName);
  assert.equal(profile.representativeLastName, a.representativeLastName);
  await adapter.updateProfile(sessionA, { addressLine1: 'Synthetic updated address', phone: '+630000000001' });
  const reread = await adapter.profile(await adapter.login(a));
  assert.equal(reread.addressLine1, 'Synthetic updated address');
  assert.equal(reread.phone, '+630000000001');
  const directory = await adapter.clientManagement(approvedA.clientId);
  assert.equal(directory.companyName, a.companyName);
  assert.equal(directory.contactPerson, `${a.representativeFirstName} ${a.representativeLastName}`);
  await adapter.assertDownstreamReads(approvedA, a, reread);
  await adapter.assertCrossClientDenied(sessionB, approvedA, sessionA, approvedB);
  await adapter.assertLegacyCompatibility();
  await adapter.assertPersistedApplicationAndAccount(submittedA.id, approvedA, a);
  return { scenarios: 9 };
}
