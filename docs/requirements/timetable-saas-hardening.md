# Timetable product: SaaS hardening audit and fixes

**Audit date:** 2026-11-28
**Scope:** timetable solver (`timetable/`), platform gateway (`backend/api/routers/platform_gateway.py`), auth-service workspace routes and policies, frontend timetable screens.
**Method:** code reading across the four services, a cross-service consistency comparison of limits, validation rules and error shapes, and executable tests for every fix. Items marked *open* were not changed in this pass.

## Why this matters

A SaaS tenant enters large amounts of scheduling data, often incrementally and from more than one device, and expects the platform to be consistent: the same rule everywhere, one clear message when something is wrong, and no silent data loss. The findings below are the places where the services disagreed with each other or with that expectation.

## Findings and status

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | P0 | Generation jobs had no owner. Any authenticated timetable user, including a self-signed-up external account, could poll any tenant's job by id and read the full schedule. | **Fixed.** Gateway stamps `x-timetable-owner` (client copies dropped); solver binds jobs to the owner and answers foreign ids with 404. Tests: `backend/tests/test_timetable_gateway_ownership.py`, `timetable/tests/test_api_job_ownership.py`. |
| 2 | P0 | Manual workspace edits lived only in React state until an explicit Save. Refresh, tab close, or the 15-minute inactivity sign-out lost everything. The server also rejected incomplete drafts, so partial work could not be saved at all. | **Fixed.** Browser draft mirror plus debounced autosave to the account; server accepts structurally valid drafts and returns completeness as advisory `validation`; `beforeunload` guard; status announced via live region. |
| 3 | P0 | Workspace saves were last-write-wins with no version check; a failed load left an empty editor that could overwrite the server copy. | **Fixed.** `expectedUpdatedAt` optimistic concurrency with `FOR UPDATE`; 409 returns the live copy and the UI offers "use latest" or "keep mine"; editing is paused when the load fails. |
| 4 | P0 | Preflight rejected any break other than 13:00-14:00 while the workspace policy, the gateway and the institution settings all accepted other windows, so tenants hit a late, contradictory error. | **Fixed.** Preflight validates geometry only; the break is tenant-configurable and checked against saved settings by the gateway. Test: `test_preflight_accepts_a_tenant_configured_break_window`. |
| 5 | P0 | No concurrency cap or per-tenant limit on generation; the browser chose the CP-SAT thread count (up to 64). One account could starve other tenants and the co-located recognition endpoints. | **Fixed.** One active job per owner, `TIMETABLE_MAX_CONCURRENT_JOBS` per process (429 + Retry-After), server-side clamp `TIMETABLE_MAX_SOLVER_WORKERS`, stale-job expiry. |
| 6 | P0 | Four different error shapes reached the browser (`{error:{message}}`, `{detail: string}`, `{detail: [...]}`, plain-text upstream crashes); `academic-api.js` ignored `detail` and showed "Academic request failed." for everything. | **Fixed.** Gateway rewrites non-JSON upstream failures into `{detail}` and maps all transport errors to 503; one shared normalizer (`apiErrorMessage`/`apiError`) used by every client, exposing `status` and `code`. |
| 7 | P1 | Collection limits disagreed: solver 64 batches vs gateway/policy 700 semesters; institution payloads had no gateway limits; the message said only "exceed the subscription limits". | **Fixed.** `TIMETABLE_COLLECTION_LIMITS` applied for every data source with the collection name, count and limit in the message; workspace policy aligned (semesters 64) and tested against the gateway source. |
| 8 | P1 | Preflight messages exposed raw ids and Python lists for missing teachers and unknown sections, and a course on a missing semester crashed preflight with a KeyError that became a generic message. | **Fixed.** Messages name the course and sections, carry `[COURSE]` tags with an action, and broken references are excluded instead of crashing. |
| 9 | P1 | Repair cards were chosen by keyword search over the whole error text, so a teacher message mentioning "reassign a course" also produced course and semester cards. | **Fixed.** Routing uses the leading `[TAG]`; keyword fallback only for untagged text. |
| 10 | P1 | Polling stopped permanently on the first transient error; an expired job (service restart) showed the same error on every reload. | **Fixed.** Up to five consecutive transient failures are tolerated; 404 clears the stale running entry, restores the previous result and explains what happened. |
| 11 | P1 | Every tenant's on-screen grid and Excel export carried one hardcoded university name. | **Fixed.** The institution name comes from the organization membership (system data) or a workspace field (manual data) and is omitted when unknown. |
| 12 | P1 | In manual mode the generator's own day-window inputs could silently diverge from the workspace day settings sent to the solver. | **Fixed.** The workspace is the single editable source; the generator shows the values read-only. |
| 13 | P2 | The loopback-only solver carried a permissive CORS policy with credentials. | **Fixed.** Removed; the gateway owns CORS. |
| 14 | P1 | The in-memory job store is lost on restart and not shared between replicas (`--scale backend=2` gives random 404s). | *Open.* Needs a Postgres/Redis job table with tenant column and TTL, or sticky routing for `/timetable/*`. The client now degrades clearly (finding 10). |
| 15 | P1 | Organization members get a per-user manual workspace with no tenant or department scope; it follows the user across organizations and is not shared with co-admins. | *Open.* Key organization workspaces by `(organization_id, department_id)`; keep `user_id` only for external accounts. |
| 16 | P1 | Cross-department borrowing is request/approve only. A department admin cannot see when a foreign room is actually free, and the owner cannot see that the requested slot is free, which the product owner asked for. | *Open.* Design: `GET /academic/resource-sharing/availability?roomId=` returning weekly occupied intervals from active `timetable_entries` (and pending requests), rendered as a free-slot grid in `ResourceSharingPanel` for both parties, plus a generator hint listing borrowable rooms with free hours when home capacity is short. |
| 17 | P1 | Several provisioning and scheduling mutations have no audit row (organization/department creation, signup approval entitlements, day settings, sections, semester change requests). | *Open.* Add `tenant_audit_events`/platform audit inserts inside the same transactions. |
| 18 | P1 | Better Auth and upstream exception text is forwarded verbatim on some routes (public signup enables email enumeration). | *Open.* Allow-list safe messages, generic text otherwise. |
| 19 | P2 | Subscription `plan` is stored but never enforced; alpha and sigma get identical limits. | *Open.* Map plan to `TIMETABLE_WORKSPACE_LIMITS` tiers. |
| 20 | P2 | Rate limits are per IP and router-wide; a NAT'd campus shares one budget and expensive endpoints (apply, LLM workflows, workspace PUT) have no dedicated limits. | *Open.* Per-user/tenant keyed limiter with a shared store. |
| 21 | P2 | Semester change requests and single timetable-entry creation use check-then-insert without a constraint or lock. | *Open.* Partial unique index and the existing advisory lock. |

## Verification run for this pass

- `timetable`: `pytest tests` (104 passed, includes the new ownership, concurrency, diagnostics and preflight tests).
- `backend`: gateway scope, ownership, cookie-isolation, module-security and API-contract tests.
- `auth-service`: `npm test` (policy draft/strict tests and route source-contract tests added).
- `frontend`: `npm run build`, `npm test` (new `timetable-workspace-persistence.test.js`).

## Assumptions

- The solver remains loopback-only behind the gateway; the owner header is trusted because no other caller can reach port 8020.
- Generated-timetable previews stay in `localStorage` keyed by user id so that they survive sign-out, matching the product owner's request; on shared machines this is the same exposure as any per-user browser storage.
