# Multi-university launch hardening

The 2026-11-28 supplied roadmap is an audit input, not proof that every gap
exists or that every feature is complete. Implement in reviewable phases.

## FR-OPS-001: Dependency readiness

- Goal: stop routing traffic to auth or scheduling when its database is unavailable.
- Preconditions: services are running; scheduling requires its migrated job table.
- Behavior: `/health` and `/health/ready` probe dependencies within bounded DB
  timeouts; return 200 when ready, otherwise 503 with `Retry-After: 5`.
- Failure: return a fixed response without credentials, SQL errors or hostnames.
- Authorization: internal health endpoints expose only boolean readiness.
- Acceptance: database outage and missing queue schema fail readiness;
  `/health/live` remains independent of database availability.
- Evidence: auth `health.test.js`, timetable `test_health.py`.

## FR-OPS-002: Replica-safe class expiry

- Goal: prevent duplicate background expiry sweeps across auth replicas.
- Preconditions: shared PostgreSQL; existing per-session transition locks remain.
- Transition: idle -> connecting -> transaction -> try advisory lock -> sweep
  -> commit -> released. A losing replica rolls back without processing.
- Failure: acquisition/transaction errors release resources and reset the local
  guard; the next interval can retry. No permanently stuck `sweepRunning` state.
- Authorization: internal worker; preserve attributed automatic audit events.
- Acceptance/evidence: competing-lock and acquisition-failure tests in
  `session-expiry-coordination.test.js`, existing lifecycle integration tests.

## FR-AUTH-010: Email account recovery and verification

Status: Resend integration and account pages implemented after explicit provider
authorization. Real delivery requires a verified sender and deployment key;
tests use a fake transport and do not send messages.

- Goal: approved users recover access without an administrator choosing a password.
- Preconditions: configured verified email sender, HTTPS production application URL.
- Behavior: Better Auth issues expiring single-use recovery/verification tokens;
  provider sends text-only links; password reset revokes existing sessions.
  Invitation email links lead to an authenticated invitation acceptance page.
- Failure: generic recovery confirmation prevents account enumeration; delivery
  failures produce a fixed operational message without email bodies or tokens.
- Authorization: Better Auth validates token, invitation recipient and role.
  Existing approval/membership gate must remain in force after recovery.
- Acceptance: no tokens/addresses in logs; provider errors and timeouts handled;
  unconfigured transport cannot pretend a message was delivered.
- Evidence: email transport/callback tests and frontend build/recovery tests.

## FR-AUTH-011: Database tenant isolation rollout

INV-AUTH-001/002 and INV-PRIV-001 apply. Migration 134 enforces direct tenant and
inherited child policies with foreign-key scope checks. Node uses async request
context and transaction-local tenant settings; FastAPI uses an async dependency
that propagates scope to sync database work. Authentication and maintenance use
separate control access. Production startup rejects privileged runtime roles.

Required rollout: inventory direct and indirect tenant tables; separate migration,
tenant runtime, auth bootstrap and maintenance privileges; route trusted tenant
context through every transaction; enable and FORCE policies with both USING and
WITH CHECK; prove missing scope denies access, pooled scopes cannot leak, and A
cannot read/write B through each protected route. Superuser test connections do
not verify RLS. Test owner and non-owner roles on real PostgreSQL before rollout.
Evidence: PGlite tests use non-superuser runtime and owner roles, check all direct
tenant tables for FORCE/ENABLE, indirect roster visibility, cross-tenant links
and transaction scope reset. Backend tests cover async scope propagation and
scope dependency coverage of every biometric route. Full PostgreSQL 16 deployment
and exhaustive per-route A/B fixtures remain launch gates. No formal verification
is claimed.

## FR-OPS-003: Recoverability (deployment work required)

Back up PostgreSQL and Qdrant together with encryption and access controls.
Embeddings live in Qdrant, not PostgreSQL; reconciliation cannot reconstruct
missing embeddings from metadata. Restoring SQL alone is not biometric recovery.
RPO/RTO must be measured in an isolated restore drill before accepting a second
university. Never run destructive restore commands against live volumes.

## FR-AUTH-012: Shared pre-authentication abuse limits

- Goal: one logical counter across auth replicas for each limiter scope/key.
- Preconditions: migration 133 applied and a shared secret on every replica.
- Behavior: PostgreSQL atomic increment and fixed-window expiry; separate auth,
  sign-in, signup and management namespaces. Persist only HMAC hashes of IP keys.
- Failure: database outage rejects requests; no in-memory bypass. Coordinated
  worker removes expired entries in bounded batches.
- Authorization: pre-auth guard; no HTTP counter-reading endpoint.
- Acceptance/evidence: shared increments, scope separation, expiration, decrement
  floor, reset, hashed keys and HTTP failure tests in `rate-limit-store.test.js`.

## FR-AUTH-013: Institution OIDC and administrator two-factor

- Preconditions: operator-reviewed institution provider, existing approved user
  and membership, trusted HTTPS issuer. Google/Microsoft provider integration
  and account-identity/token exchange explicitly authorized by the user.
- Behavior: PKCE OIDC with exact issuer/domain/membership checks. Configured
  providers only; no domain-based account or role provisioning; mutation APIs
  disabled. Authenticator enrollment requires code confirmation. Password sign-in
  challenges use Better Auth TOTP and one-time recovery-code primitives.
- Failure: wrong issuer/domain/membership or missing required IdP MFA assurance
  denies account linking. Unconfigured providers cannot silently establish access.
- Authorization: server-enforced `REQUIRE_ADMIN_MFA=true` blocks un-enrolled admin
  management operations and token issuance. SSO additionally requires verified
  ID-token `amr` array assurance; existing sessions must be revoked during rollout.
- Evidence: resolver and MFA policy tests, frontend build and browser checks with
  a mocked transport. Real email/IdP/authenticator smoke tests require deployment
  configuration. See `docs/operations/account-access.md`.

## Verification limits

The management attack sweep visits all 111 registered route/method combinations
as university A with foreign-university identifiers under a non-superuser RLS
role, checks positive access to A, hides B's data and compares B's stored state
before/after. Invalid payloads can be rejected by validation; this is not an
exhaustive valid-payload fixture for every domain operation. Separate policy,
transaction context, audit and synthetic vector tests cover the data boundaries.
