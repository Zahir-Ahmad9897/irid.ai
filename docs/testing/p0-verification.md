# P0 hardening: implementation and verification

Status: code implemented and locally verified. Production activation and the
live restore drill are pending deployment configuration/access. This report does
not certify that every roadmap item or production integration is complete.

## Scope and root causes

The supplied roadmap mixed stale findings, real launch blockers and later product
features. The user selected P0 work and explicitly approved Resend account email
and Google/Microsoft OIDC account-identity/token exchange.

Implemented changes:

- Migration 134 enables and forces RLS on existing public tenant-keyed tables
  and foreign-key descendants. Restrictive policies cannot be weakened by older
  permissive policies; reference guards reject cross-university associations and
  hide legacy inconsistent links.
- Node and FastAPI derive database scope from authenticated server-side context.
  Scope is transaction-local; helpers join an active transaction, and failed
  rollback destroys a connection instead of returning tenant state to the pool.
- Runtime and trusted control pools are separated. Production rejects owner,
  superuser, BYPASSRLS and inherited privileged runtime roles and missing policy
  coverage. Credential preflight runs before automatic migrations to prevent a
  single-owner deployment being locked out by premature forced-RLS activation.
- Approved email integration supports password reset, verification and invitation
  links, with public recovery pages, session revocation on reset and fixed errors
  that do not log messages, addresses or tokens.
- Operator-reviewed Google Workspace and tenant-specific Microsoft OIDC use PKCE
  and exact issuer/domain/existing-membership checks; provider mutation and
  domain-based account/role provisioning are disabled. TOTP and recovery-code UI
  use Better Auth primitives, with optional server-enforced admin MFA rollout.
- Auth and timetable now expose dependency readiness plus independent liveness.
  Unified startup waits for timetable persistence readiness.
- PostgreSQL-backed auth limits share counters across replicas; expiry takes a
  distributed advisory lock and recovers from failed connection acquisition.
- Express 4 async failures now reach a safe error handler. Invalid OBE reference
  input returns 400; malformed IDs no longer cause unhandled promise rejections.
- Authentication dependencies were aligned to Better Auth 1.7.28 and compatible
  security updates. Both existing auth lockfiles were refreshed.
- The gap analysis now distinguishes closed findings from remaining work. The
  recovery plan correctly backs up PostgreSQL plus Qdrant; SQL metadata cannot
  reconstruct lost embeddings.

Affected invariants: INV-AUTH-001/002, INV-PRIV-001/002, INV-ENROLL-001,
INV-DELETE-001 and INV-AUDIT-001. Recognition model/threshold behavior was not
changed. No production images or embeddings were used in tests.

## Checks actually run

| Check | Result |
| --- | --- |
| `cd auth-service; npm.cmd test` | 181 passed, including the registered management route attack sweep. |
| Final focused auth startup/pool checks after migration-preflight adjustment | 10 passed; `node --check src/server.js` and `node --check src/auth.js` passed. |
| `.venv/Scripts/python.exe -m pytest -q -p no:cacheprovider backend/tests timetable/tests` | 321 passed. Qdrant local-mode payload-index warning only on the final run. |
| Added signed-token MFA revalidation, request-context and permissions checks after final security cleanup | 16 passed, including two new MFA cases with combined admin roles. |
| `.venv/Scripts/python.exe -m compileall -q backend` | Passed. |
| `cd frontend; npm.cmd test` | 161 passed. |
| `cd frontend; npm.cmd run build` | Passed; Vite still reports large chunks. |
| Isolated headless Chrome against built frontend and mocked auth transport | Five account routes rendered; desktop/320-pixel reflow, input labels, keyboard focus, recovery confirmation, password mismatch, reset URL cleanup and SSO error feedback passed. No runtime exceptions observed. Screenshots inspected. |
| Compatible auth dependency updates / npm audit | Zero reported auth-service vulnerabilities. Existing frontend advisories remain; no forced major upgrades were applied. |
| Compose YAML parser | Passed. `docker compose config` / container integration unavailable because Docker is not installed. |
| `git diff --check` and source/diff inspection | Passed. Limited credential-pattern scan found no matches; this was not a full gitleaks audit. |

## Isolation evidence and practical limits

PostgreSQL policy tests use PGlite with explicit non-superuser runtime and table
owner roles. Tests check blank scope, A/B visibility, denied inserts/updates/
deletes, indirect roster ownership, foreign-key association guards, FORCE on the
owner and scope reset after commit. This is database-engine testing, not formal
verification or a production PostgreSQL 16 certification.

The management sweep traverses all **111** registered route/method combinations
as university A using a foreign-university fixture under runtime RLS. Positive
controls prove A can access its own offering; foreign offering reads return 404.
No B marker is exposed, and snapshots of B's direct tenant records remain
unchanged after every attempted mutation. Invalid payloads may return 400, so
this does not replace valid-payload positive fixtures for every domain workflow.
All biometric routes are separately checked for database-scope dependency
coverage; existing synthetic vector and audit isolation suites also passed.

Browser checks used mocked session/recovery responses. They do not prove live
delivery, expiring/single-use reset behavior against a running auth database, an
IdP redirect or a real authenticator challenge. Those remain deployment smoke
tests. Native PostgreSQL load/query-plan measurement remains necessary for the
new reference policies.

## Release gates

1. Provision non-owner runtime and separately protected control credentials, with
   the documented RLS privileges. A managed provider must support the required
   control access; do not disable policies to work around a restricted role.
2. Apply Better Auth schema migrations and application migrations in a rehearsed
   maintenance window; grant runtime permissions and verify the PostgreSQL 16
   staging route/role matrix before production traffic.
3. Configure a verified Resend sender and reviewed institution OIDC credentials.
   Complete email, invitation, session-revocation and MFA smoke tests; revoke old
   admin sessions before enforcing MFA.
4. Enable and verify PostgreSQL PITR and encrypted Qdrant snapshots. Run the
   isolated restore drill and measure the proposed RPO/RTO. Local PostgreSQL
   16.15 was reachable, but its login cannot create an isolated database; no live
   database or biometric data was modified for a restore drill.
5. Keep the patch out of automatic deployment until these prerequisites are
   established. The existing main workflow triggers a Render deployment after CI.

Highest-value next step: configure the existing hosting environment for an
isolated staging rollout and execute the database-role and recovery runbooks.

Related documents:
[requirements](../requirements/multi-university-launch-hardening.md),
[database roles](../operations/tenant-database-roles.md),
[account access](../operations/account-access.md),
[backup/recovery](../operations/backup-recovery.md),
[reviewed gap analysis](../audit/GAP_ANALYSIS.md).
