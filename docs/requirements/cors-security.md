# CORS security requirements

## FR-AUTH-002 — Exact browser origins

- Goal: only explicitly configured browser origins may call the biometric API cross-origin.
- Preconditions: deployment supplies `CORS_ORIGINS` as exact HTTP(S) origins.
- Expected behavior: exact origins receive only the required methods and headers; bearer authorization remains server-verified.
- Failure behavior: empty, wildcard, credential-bearing, path-bearing, or malformed origin configuration prevents startup; unlisted browser origins receive no CORS authorization.
- Credentials: the backend does not accept ambient browser cookies, so credentialed CORS is disabled and the frontend omits cookies from biometric API calls.
- Production: existing startup validation additionally requires explicit HTTPS non-local origins.
