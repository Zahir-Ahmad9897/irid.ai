import test from 'node:test';
import assert from 'node:assert/strict';
import { institutionProviders, institutionUserResolver } from '../src/institution-sso.js';
import { requiresAdminMfa } from '../src/mfa-policy.js';

const fixture = { providerId: 'university-a', domain: 'example.edu', organizationId: 'org-a', issuer: 'https://accounts.google.com', clientId: 'synthetic-id', clientSecret: 'synthetic-secret' };
const providers = () => institutionProviders({ INSTITUTION_SSO_JSON: JSON.stringify([fixture]) });
const input = () => ({ providerId: fixture.providerId, providerReference: { source: { type: 'configured' } }, protocol: 'oidc', accountKey: { issuer: fixture.issuer, accountId: 'stable-subject' }, providerUser: { email: 'person@example.edu' }, verifiedIdTokenClaims: { email_verified: true } });

test('SSO configuration rejects arbitrary endpoints, malformed issuers and conflicting domains', () => {
  for (const value of [{ ...fixture, issuer: 'http://127.0.0.1' }, { ...fixture, issuer: 'https://attacker.example' }, { ...fixture, domain: '*.example.edu' }]) {
    assert.throws(() => institutionProviders({ INSTITUTION_SSO_JSON: JSON.stringify([value]) }), /Invalid/);
  }
  assert.throws(() => institutionProviders({ INSTITUTION_SSO_JSON: JSON.stringify([fixture, fixture]) }), /duplicate/);
  assert.equal(providers()[0].oidcConfig.pkce, true);
});

test('SSO rejects wrong domains/issuers before looking up accounts', async () => {
  const resolve = institutionUserResolver(providers(), {});
  const database = { findOne: () => assert.fail('must not query an untrusted identity') };
  for (const value of [{ ...input(), providerUser: { email: 'person@other.edu' } }, { ...input(), accountKey: { issuer: 'https://attacker.example' } }]) {
    assert.equal((await resolve(value, { database })).action, 'reject');
  }
});

test('domain match cannot create an account or cross the configured university membership', async () => {
  const calls = [];
  const database = { async findOne(query) {
    calls.push(query);
    return query.model === 'user' ? { id: 'u1', role: 'user' } : null;
  } };
  const resolve = institutionUserResolver(providers(), {});
  assert.equal((await resolve(input(), { database })).action, 'reject');
  assert.deepEqual(calls[1].where, [{ field: 'userId', value: 'u1' }, { field: 'organizationId', value: 'org-a' }]);
  database.findOne = async (query) => query.model === 'user' ? { id: 'u1', role: 'user' } : { role: 'teacher' };
  assert.deepEqual(await resolve(input(), { database }), { action: 'link', userId: 'u1', profile: 'preserve' });
});

test('admin SSO needs IdP MFA assurance when enforcement is active', async () => {
  const database = { findOne: async (query) => query.model === 'user' ? { id: 'u1', role: 'user' } : { role: 'org_admin' } };
  const resolve = institutionUserResolver(providers(), { REQUIRE_ADMIN_MFA: 'true' });
  assert.equal((await resolve(input(), { database })).action, 'reject');
  assert.equal((await resolve({ ...input(), verifiedIdTokenClaims: { email_verified: true, amr: 'notmfa' } }, { database })).action, 'reject');
  const asserted = { ...input(), verifiedIdTokenClaims: { email_verified: true, amr: ['pwd', 'mfa'] } };
  assert.equal((await resolve(asserted, { database })).action, 'link');
  assert.equal(requiresAdminMfa({ role: 'super_admin' }, null, { REQUIRE_ADMIN_MFA: 'true' }), true);
  assert.equal(requiresAdminMfa({}, { role: 'teacher' }, { REQUIRE_ADMIN_MFA: 'true' }), false);
});
