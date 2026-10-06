# Authentication fail-closed requirement

## FR-AUTH-001 — No runtime authentication bypass

- Goal: every protected API request is authenticated with a signed, unexpired access token and revalidated tenant membership.
- Preconditions: the auth service publishes the configured JWKS and the request supplies a bearer token.
- Expected behavior: missing or malformed credentials return `401`; invalid membership or authorization returns `403`.
- Failure behavior: missing JWKS configuration, unavailable verification infrastructure, or unsafe runtime configuration must fail closed and must never produce a synthetic principal.
- Deployment: `AUTH_DISABLED` is unsupported. Setting it to `true` in development, test, staging, or production causes startup validation to fail.
- Acceptance: source and request-level tests prove that the legacy environment flag cannot create a fallback tenant owner or administrator.
