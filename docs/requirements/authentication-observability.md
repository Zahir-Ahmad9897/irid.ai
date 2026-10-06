# Authentication observability requirements

## FR-AUTH-004 — Privacy-safe JWT failure diagnostics

- Goal: let operators distinguish token expiry, issuer mismatch, audience mismatch, invalid token structure, configuration failure, and JWKS dependency failure.
- Expected behavior: server logs contain stable reason codes and exception class names where useful; JWKS outages remain controlled `503` responses with `Retry-After`.
- Client behavior: token validation failures remain a generic `401` response so the API does not become a token-validation oracle.
- Privacy: logs never contain bearer tokens, JWT claims, authorization headers, signing keys, or exception messages that may echo untrusted token material.
- Acceptance: issuer and expiry tests assert both the operator reason code and absence of supplied sensitive exception text.

## FR-AUDIT-002 — Crash-recovered deletion attribution

- Goal: every completed biometric identity deletion remains attributable even when a worker finishes an interrupted cross-store operation.
- Expected behavior: normal and recovered deletion completion write `DELETE_IDENTITY` with organization, department, actor, target, reason, and recovery metadata in the same PostgreSQL transaction as archival.
- Acceptance: a recovered deletion cannot become `completed` without its audit event being committed atomically.
