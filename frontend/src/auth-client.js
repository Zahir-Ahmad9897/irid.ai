import { createAuthClient } from 'better-auth/react';
import { adminClient, jwtClient, organizationClient, twoFactorClient } from 'better-auth/client/plugins';
import { ssoClient } from '@better-auth/sso/client';
import { createTokenCache } from './lib/tokenCache.js';

export const authClient = createAuthClient({
  baseURL: import.meta.env.VITE_AUTH_URL || window.location.origin,
  plugins: [adminClient(), organizationClient({ dynamicAccessControl: { enabled: true } }), jwtClient(),
    ssoClient({ domainVerification: { enabled: true } }),
    twoFactorClient({ onTwoFactorRedirect() { window.location.assign('/two-factor'); } })],
});

const apiTokenCache = createTokenCache(async () => {
  const { data, error } = await authClient.token();
  if (error || !data?.token) throw new Error('Your session could not be verified. Please sign in again.');
  return data.token;
});

export function getApiAccessToken() {
  return apiTokenCache.get();
}

export function clearApiAccessToken() {
  apiTokenCache.clear();
}
