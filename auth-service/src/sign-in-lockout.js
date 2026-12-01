// FR-AUTH-LOCKOUT-001: limit password sign-in attempts per account, not only
// per IP address. A university campus usually reaches the service through one
// shared IP, so a strict per-IP limit locks out everyone after a few typos,
// while an attacker rotating IPs is not slowed at all. The per-account counter
// applies to any submitted email (known or not), so the response does not
// reveal whether an account exists. A successful sign-in clears the counter;
// password reset is never blocked, so a locked-out person can always recover.

export const ACCOUNT_SIGN_IN_PATH = '/sign-in/email';
export const ACCOUNT_SIGN_IN_LIMIT = 10;
export const ACCOUNT_SIGN_IN_WINDOW_MS = 15 * 60 * 1000;
export const ACCOUNT_LOCKOUT_MESSAGE = 'Too many sign-in attempts for this account. Wait 15 minutes or reset your password.';

export function signInAccountKey(email) {
  const normalized = typeof email === 'string' ? email.trim().toLowerCase() : '';
  return normalized && normalized.length <= 320 ? normalized : null;
}

export function createSignInLockout(store, { limit = ACCOUNT_SIGN_IN_LIMIT, windowMs = ACCOUNT_SIGN_IN_WINDOW_MS } = {}) {
  store.init({ windowMs });
  return {
    /** Counts the attempt; returns false when the account is over its limit. */
    async allow(email) {
      const key = signInAccountKey(email);
      if (!key) return true;
      const { totalHits } = await store.increment(key);
      return totalHits <= limit;
    },
    async succeeded(email) {
      const key = signInAccountKey(email);
      if (key) await store.resetKey(key);
    },
  };
}
