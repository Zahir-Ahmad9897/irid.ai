# SaaS readiness fixes

Fixes from the SaaS readiness review of 2026-12-01, in the order they were done.
✅ = implemented and tested, ⏳ = open.

| # | Requirement | Status | Code | Tests |
|---|---|---|---|---|
| 1 | Commercial licence for the face models (`buffalo_l`, `backend/src/config.py:60`) | ⏳ Business decision: confirm the licence with InsightFace or move to models licensed for commercial use | — | — |
| 2 | FR-UI-CRASH-001: a rendering error never blanks the app | ✅ | `frontend/src/components/ErrorBoundary.jsx`, `frontend/src/lib/chunk-error.js`, `App.jsx`, `main.jsx` | `frontend/tests/error-boundary.test.js` |
| 3 | FR-AUTH-LOCKOUT-001: sign-in limited per account, not only per IP | ✅ | `auth-service/src/sign-in-lockout.js`, hooks in `auth.js`, per-IP limit 10 → 100 in `server.js` | `auth-service/tests/sign-in-lockout.test.js` |
| 4 | FR-SAAS-LIMITS-001: `maxUsers` and `maxCourses` enforced | ✅ | migration `144_subscription_seat_course_limits.sql`, `auth-service/src/subscription-limits.js`, checks in `management.js` | `auth-service/tests/subscription-limits.integration.test.js` |
| 5 | FR-TENANT-OFFBOARD-001: a university can be exported and permanently deleted | ✅ | migration `145_organization_offboarding.sql`, `auth-service/src/organization-offboarding.js`, routes in `management.js`, `frontend/src/components/OrganizationDirectory.jsx` | `auth-service/tests/organization-offboarding.integration.test.js`, `frontend/tests/organization-offboarding.test.js` |
| 6 | FR-OPS-OBSERVE-001: request IDs, structured logs and metrics | ✅ (backup drill ⏳) | `auth-service/src/observability.js`, `backend/api/core/observability.py`, wiring in `server.js`, `api/main.py`, gateway | `auth-service/tests/observability.test.js`, `backend/tests/test_observability.py` |
| 7 | FR-BILLING-INVOICE-001: manual invoicing | ✅ | migration `146_manual_invoicing.sql`, `auth-service/src/invoicing.js`, `auth-service/src/invoice-router.js`, `frontend/src/components/InvoiceAdministration.jsx`, `OrganizationBilling.jsx`, `pages/InvoicePage.jsx` | `auth-service/tests/invoicing.test.js`, `auth-service/tests/invoice-router.integration.test.js`, `frontend/tests/invoicing.test.js` |

## FR-UI-CRASH-001 — a page error does not blank the app

- **Goal:** a rendering error in one page leaves the sidebar and header usable.
- **Behaviour:** page routes sit in an error boundary that resets when the user navigates; the root has a last-resort boundary. A failed lazy chunk (new release deployed while the tab was open) offers **Reload**; other errors offer **Try again** and **Go to start page**.
- **Privacy:** error text is not shown and not sent anywhere.

## FR-AUTH-LOCKOUT-001 — sign-in attempts per account

- **Problem:** the only limit was 10 attempts per 15 minutes per IP. A campus shares one IP, so ten typos locked out the whole university, and an attacker rotating IPs was not slowed.
- **Behaviour:** at most 10 password attempts per account per 15 minutes; the 11th returns 429 "Too many sign-in attempts for this account. Wait 15 minutes or reset your password." A successful sign-in clears the counter. The per-IP limit is now 100 per 15 minutes.
- **Security:** the counter applies to any submitted email, so the response does not reveal whether an account exists; emails are stored only as keyed hashes in `auth_rate_limit_counters` (scope `sign-in-account`). Password reset is never blocked. Store errors fail closed.
- **Known trade-off:** someone who knows an email can lock that account for 15 minutes; the person can still reset their password.

## FR-SAAS-LIMITS-001 — user and course limits

- **Problem:** `maxUsers`, `maxCourses` and `maxStorageMb` could be configured on a subscription but nothing checked them.
- **Behaviour:**
  - `maxUsers` counts organization members. Creating a department administrator, teacher, teacher login or student login is refused with 409 and a clear message when the limit is reached; the check runs before any account is created.
  - `maxCourses` counts active (not archived) courses. Creating a course, or restoring an archived one, is refused at the limit; archiving frees a slot.
  - No active limit configured means unlimited. Suspended or expired entitlements do not apply their limits.
- **Race safety:** PostgreSQL triggers on `member` and `courses` enforce the same limits under a per-organization advisory lock, covering every write path including Better Auth invitations.
- **`maxStorageMb`:** reserved. The product stores no tenant files (images are processed transiently), so there is nothing to measure.

## FR-TENANT-OFFBOARD-001 — export and permanent deletion of a university

Policy chosen by the product owner on 2026-12-01: data is kept for 30 days after suspension; the super admin exports first, then confirms by typing the organization name.

- **Export** (`POST /api/management/organizations/:id/export`, super admin, reason 10–500 characters): one JSON file from a consistent snapshot. It has the organization, its users with roles, and every table that holds its data, including tables linked only through parent rows (e.g. attendance records). Face embeddings, passwords, tokens, secrets and camera credentials are never included. Every export is recorded in `platform_organization_lifecycle_audit` with row counts. If the export fails mid-way, the download is cut off so an incomplete file cannot look complete.
- **Permanent deletion** (`POST /api/management/organizations/:id/purge`, super admin): allowed only when the organization has been suspended for at least 30 days, an export was recorded after the suspension, the exact name is typed and a reason is given. The checks are repeated under a row lock.
  1. Stored faces are deleted from Qdrant and the count is re-checked to be zero. If Qdrant is not configured, unreachable or refuses, nothing is deleted.
  2. In one PostgreSQL transaction every tenant row is deleted (tables are retried until RESTRICT foreign keys allow it), then the organization row (through the migration-024 guard), then login accounts that have no other membership. Super admins and accounts used by other universities are kept. If anything fails, the transaction rolls back and no row is deleted.
  3. The deletion is recorded in the platform lifecycle audit, which has no foreign key to the organization and therefore survives as proof.
- **Screen:** Administration → Organizations. A suspended organization shows **Export data** and, after 30 days, **Delete permanently** (before that, the date it becomes available). The delete button stays disabled until the reason and the exact name are entered.
- **Direct `DELETE /organizations/:id`** stays refused and points to this workflow.
- **Known limits:** the export is one JSON file built in memory batches of 5,000 rows per table, which is fine for a university but not for very large tenants; there is no separate approver (one super admin can export and delete); the auth service needs `QDRANT_URL`, `QDRANT_COLLECTION`, `QDRANT_API_KEY` (set automatically by `run_unified.py` and Compose).

## FR-OPS-OBSERVE-001 — monitoring

- **Request IDs:** every response carries `X-Request-Id`. A safe incoming id (8–64 letters, digits, `.`, `_`, `-`) is kept, otherwise a new UUID is made. The backend gateway forwards its id to the auth service, so one request has the same id in both logs.
- **Logs:** one JSON line per request on stdout: time, service, level, request id, method, route *pattern* (e.g. `/api/management/organizations/:organizationId/export`), status, duration. Health and metrics calls are not logged. Errors are logged by type and database error code only. Bodies, query strings, headers, tokens, emails, images, embeddings and error messages are never logged, because database and exception messages can contain personal data. The auth service also logs unhandled promise rejections and uncaught exceptions (then exits, as Node would).
- **Metrics:** `GET /metrics` on the auth service (port 3005) and the backend (port 8000), in Prometheus text format: `ssms_http_requests_total` (method, route pattern, status class), `ssms_http_request_duration_seconds` histogram, `ssms_errors_total`, uptime, and resident memory on the auth service. Unknown paths collapse into `route="unmatched"`, so ids never become labels.
- **Access:** `/metrics` answers only a direct loopback connection without a proxy header, or a request with `Authorization: Bearer $METRICS_TOKEN`; otherwise 404.
- **Still open (operations, not code):** a monitoring server (Prometheus/Grafana or a hosted equivalent) with alerts on 5xx rate, latency and process restarts; log shipping; and the backup restore drill in `docs/operations/backup-recovery.md`, which needs the production database and Qdrant.

## FR-BILLING-INVOICE-001 — manual invoicing

Chosen by the product owner on 2026-12-01: universities are invoiced manually and pay offline; non-payment never suspends access automatically.

- **Lifecycle:** draft → issued → paid, or void with a reason (10–500 characters). Drafts can be edited and are invisible to universities. Issuing assigns the next gap-free number `SSMS-YYYY-NNNN` (per-year counter locked in the same transaction) and freezes the billed content. Paid and void invoices never change.
- **Amounts:** integer minor units (paisa); currency PKR (USD allowed); up to 50 line items; tax in basis points, rounded half up with exact integer arithmetic. The database checks `total = subtotal + tax`.
- **Payments:** the super admin records the date received (not in the future), the method (bank transfer, cheque, cash, online, other) and a reference (required except for cash).
- **Overdue:** an issued invoice past its due date is shown as Overdue. University admins see a warning banner; nothing else changes. The super admin decides whether to suspend.
- **Who sees what:** super admin — all invoices, the full history of each and all actions (Administration → Invoices). University owner/org admin — their own issued, paid and void invoices, read-only (Administration → Billing). Teachers and other roles — nothing. Anyone allowed can open `/billing/invoices/:id` and print or save it as PDF; the app chrome is hidden in print.
- **Integrity:** a trigger freezes issued invoices and forbids deleting invoices or their history; row-level security gives university connections read-only access to their own rows. Every change is recorded in `organization_invoice_events` in the same transaction.
- **Offboarding:** invoices and their history are included in the university export and kept when the university is deleted (financial records).
- **Not included:** online payment gateways, automatic reminders by email, credit notes or partial payments (void and re-issue instead), and multi-currency totals in reports.
