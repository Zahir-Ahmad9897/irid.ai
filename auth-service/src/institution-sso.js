// Only operator-reviewed Google Workspace / tenant-specific Microsoft OIDC.
// Provider secrets are deployment configuration and never browser input.
import { requiresAdminMfa } from './mfa-policy.js';
export function institutionProviders(environment = process.env) {
  let values;
  try { values = JSON.parse(environment.INSTITUTION_SSO_JSON || '[]'); }
  catch { throw new Error('INSTITUTION_SSO_JSON must be a valid provider array.'); }
  if (!Array.isArray(values) || values.length > 100) throw new Error('Invalid institution SSO configuration.');
  const domains = new Set(); const ids = new Set();
  return values.map((value) => {
    const domain = String(value.domain || '').toLowerCase();
    const issuer = String(value.issuer || '');
    if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(domain)
      || domain.includes('..') || domains.has(domain)
      || !/^[a-zA-Z0-9_-]{1,80}$/.test(value.providerId || '') || ids.has(value.providerId)
      || !value.organizationId || !value.clientId || !value.clientSecret
      || !(issuer === 'https://accounts.google.com'
        || /^https:\/\/login\.microsoftonline\.com\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/v2\.0$/i.test(issuer))) {
      throw new Error('Invalid or duplicate institution SSO connection.');
    }
    domains.add(domain); ids.add(value.providerId);
    return { providerId: value.providerId, domain, organizationId: value.organizationId,
      oidcConfig: { issuer, clientId: value.clientId, clientSecret: value.clientSecret,
        discoveryEndpoint: `${issuer}/.well-known/openid-configuration`, pkce: true, scopes: ['openid', 'email', 'profile'] } };
  });
}

export function institutionUserResolver(providers, environment = process.env) {
  return async (input, context) => {
    const reject = { action: 'reject', code: 'INSTITUTION_ACCESS_DENIED', message: 'Approved institution access is required.' };
    const provider = providers.find((item) => item.providerId === input.providerId);
    const email = String(input.providerUser.email || '').trim().toLowerCase();
    if (!provider || input.providerReference?.source?.type !== 'configured'
      || input.protocol !== 'oidc' || input.accountKey.issuer !== provider.oidcConfig.issuer
      || email.split('@').length !== 2 || email.split('@')[1] !== provider.domain) return reject;
    if (provider.oidcConfig.issuer === 'https://accounts.google.com'
      && input.verifiedIdTokenClaims?.email_verified !== true) return reject;
    const user = await context.database.findOne({ model: 'user', where: [{ field: 'email', value: email }] });
    if (!user || user.banned || user.role === 'super_admin') return reject;
    const member = await context.database.findOne({ model: 'member', where: [
      { field: 'userId', value: user.id }, { field: 'organizationId', value: provider.organizationId },
    ] });
    if (!member) return reject;
    // Better Auth's local TOTP challenge protects password sign-in. For SSO,
    // require assurance from the cryptographically verified IdP token instead.
    const assurance = input.verifiedIdTokenClaims?.amr;
    if (requiresAdminMfa(user, member, environment)
      && !(Array.isArray(assurance) && assurance.includes('mfa'))) return reject;
    return { action: 'link', userId: user.id, profile: 'preserve' };
  };
}
