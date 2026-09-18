import { createAuthClient } from 'better-auth/react';
import { adminClient, jwtClient, organizationClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  baseURL: import.meta.env.VITE_AUTH_URL || window.location.origin,
  plugins: [adminClient(), organizationClient({ dynamicAccessControl: { enabled: true } }), jwtClient()],
});

export async function getApiAccessToken() {
  const { data, error } = await authClient.token();
  if (error || !data?.token) throw new Error('Your session could not be verified. Please sign in again.');
  return data.token;
}
