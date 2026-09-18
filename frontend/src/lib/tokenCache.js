function expiryMs(token) {
  try {
    const raw = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const part = raw.padEnd(Math.ceil(raw.length / 4) * 4, '=');
    const payload = JSON.parse(globalThis.atob(part));
    return Number(payload.exp) * 1000;
  } catch {
    return 0;
  }
}

export function createTokenCache(fetchToken, now = () => Date.now()) {
  let cached = null;
  let pending = null;
  return {
    async get() {
      if (cached && cached.expiresAt > now() + 30_000) return cached.token;
      if (pending) return pending;
      pending = Promise.resolve(fetchToken())
        .then((token) => {
          const expiresAt = expiryMs(token);
          if (!expiresAt) throw new Error('The API token has no valid expiry.');
          cached = { token, expiresAt };
          return token;
        })
        .finally(() => { pending = null; });
      return pending;
    },
    clear() { cached = null; pending = null; },
  };
}
