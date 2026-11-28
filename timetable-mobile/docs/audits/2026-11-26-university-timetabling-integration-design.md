# University timetabling integration design and code audit

Historical working-tree review, 26 November 2026. The platform and mobile app are separate Git repositories. The [institutional integration SRS and deployment assessment](../requirements/university-timetabling-srs.md) records the 28 November recheck. In particular, the job-ownership, capacity and assignment-validation observations below describe the earlier revision.

## What executes today

| Entry point | Path to a result | Existing behavior worth keeping |
| --- | --- | --- |
| Institution web | `frontend/src/components/TimetableGenerator.jsx` builds a catalog snapshot. The FastAPI timetable gateway checks the actor and selected fields against PostgreSQL. The private Python API prepares input, runs preflight, retries CP-SAT, then calls an independent validator. Web submits reviewed rows to the Node management apply route. | Department scope, actual room ownership, approval records, hard-constraint validation, bounded retries, review before apply and transactional replacement. |
| Mobile | `src/screens/GenerateScreen.tsx` consumes a generation allowance, calls the TypeScript search, then saves the returned generation through `WorkspaceProvider`. Native workspaces use user/source-keyed JSON files. The standalone Node server has its own authentication, SQLite data and usage endpoints. | Offline editing, import, preview, exports and a distinct manual workspace are useful for universities onboarding without an existing catalog. |
| Shared rooms today | Web resource-sharing panel → management request route → owner department review → transaction writes the decision, activates a room/department grant on approval, notifies the requester and audits the action. The gateway compares submitted grants with PostgreSQL. Labs are rooms with a lab type. | Reuse this workflow. Existing grants confer eligibility. A separate availability check is needed for the actual slot. |
| Teacher preferences today | Migration 130 stores a start, end and priority on the teacher. Management reads/writes these fields, web maps them to solver input and Python records per-session satisfaction. Mobile has corresponding fields. | Preserve the four existing levels and migrate the single window as a default recurring preference. |

The relevant platform entry points are `backend/api/routers/platform_gateway.py`, `auth-service/src/management.js`, and `timetable/src/timetable/{api,home_priority,solver,validator}.py`. The local launcher `backend/run_unified.py` starts the solver on loopback port 8020 and the gateway on 8000 using the selected Python interpreter. The gateway's default auth upstream is 3005. Local Node services and PostgreSQL are separate prerequisites. Scheduling requires academic IDs and headcounts. Face images, embeddings, FAISS and the OBE agent are outside its data flow.

## Findings, in release order

P0 denotes a blocker before sharing tenant data or enabling institutional publication. P1 denotes a blocker for the corresponding university pilot workflow. P2 denotes a product-quality or scale issue.

| Priority | Observed behavior and source | Consequence and proposed fix |
| --- | --- | --- |
| P0 | The gateway checks module/role on polling. Only the generate branch calls its scope validator. Private `api.py::get_job` looks up a UUID in process memory. The inspected read path has no job-to-tenant or job-to-user comparison. | A result ID is insufficient authorization. Store organization, department scope, principal and manual-workspace owner with every job. Enforce current scope on every read, cancel and export. Gate release with two real tenants. |
| P0 | `management.js` at `/academic/timetable/apply` uses a transaction and organization lock, archives current rows for submitted departments, and checks submitted rows. It accepts a nonempty row list without binding it to a complete, versioned draft. Room eligibility includes the independent condition `r.borrowable`. In contrast, department generation uses explicit room grants. Organization-admin generation permits broader pooling. | A partial or stale submission can request a department-wide replacement. Permission can differ between planning and applying. Publish an immutable validated draft ID, expected revision and exact term/scope. Recheck completeness, current grants and occupancy in the transaction. Adopt one explicit pooling policy across entry points. |
| P0 | Mobile `src/domain/types.ts::canDepartmentUseRoom` accepts a foreign room marked borrowable when its optional list is absent. Mobile visiting-teacher validation uses the teacher's scheduling type. Neither establishes owner consent for this department and term. | Local or legacy workspace flags cannot authorize institutional use. Map them to requests for review. Build the eligible set from current owner grants. Keep visiting-faculty course qualifications distinct from room approval. |
| P1 | Mobile `generator.ts` shuffles equal tasks, ranks up to 80 placements for the current task, and returns the first complete validated arrangement. Teacher priority affects placement cost for a single task. In Python, higher-tier violations carry larger weights, but borrowing and section compactness also affect the objective. Feasibility fallback and decomposition can return a draft before global preference optimization completes. | Two valid drafts can give the scarce slot to different teachers. Adopt a university-approved objective order, report the achieved tier counts and optimization status, and use the same server result for institutional mobile and web. A timeout cannot justify telling a teacher their preference was impossible. |
| P1 | `GenerateScreen.tsx` sends a selected department list to a search that starts from an empty session list. `generator.ts` checks conflicts against placements in this run. Python supports internally blocked sessions during decomposition, but the public `GenerateRequest` has no field for existing published reservations. | A locally viable department plan can collide with another department's existing lab or teacher booking. Build the snapshot on the server with fixed reservations outside the replace scope, then recheck at publication. |
| P1 | Mobile `validation.ts::validateSessions` compares total expected count and checks slots, rooms, teachers and overlaps. Its session loop does not establish the submitted assignment ID or exact occurrence identity. `sanitizeWorkspace` reuses this validator for imported generations. | A draft can pass with changed assignment IDs. Compare a multiset of required offering/section/occurrence IDs, duration and all assigned teachers. Reuse the Python validator's completeness approach on imports, manual edits and publication. |
| P1 | `WorkspaceProvider.tsx` selects organization data for the literal `org_uet_mardan`, imports a bundled institution snapshot, and assigns manual mode to other organizations. `server.js` provisions a reserved institution account. The main platform already has organization membership, departments, entitlements and academic records. | Linking by email or distributing a real institution catalog in a generic client breaks tenant onboarding and data minimization. Use explicit membership and server-owned catalogs. Ship synthetic fixtures only. Import privately under an authorized tenant, with an ID mapping and reconciliation report. |
| P1 | Mobile `validation.ts` restricts semester numbers to 1–14, active days to 1–5, and labs to one three-hour meeting. `capacity.ts` multiplies room hours by five and counts each shared room in each eligible department. | A valid Saturday lab or shorter lab can be rejected, while several departments can all see the same hours available. Store term calendars and meeting patterns per tenant. Compute capacity from compatible, available room intervals, with separate cohort and shared-pool bounds. A positive upper bound is only an estimate. |
| P1 | `api.py` puts jobs in `_JOBS` and schedules in-process background work. Input sizes, retention and attempt budgets already exist. Mobile consumes usage before knowing whether the local run produced a new arrangement. | Process restarts lose work, and repeated requests can spend multiple allowances. Persist jobs and attempts in PostgreSQL, add per-tenant concurrency limits, leases and idempotency, and define charge/refund semantics. |
| P2 | Teacher priority and a single preferred window attach to the teacher. The gateway checks preference shape, while its institutional catalog comparison queries cover fields such as room grants, assignments and semester days. The optimization warning aggregates missed sessions. | A client-supplied preference can diverge from the stored policy. Resolve effective teacher windows, authorized priority, policy version and published history on the server. Expose a reason or an explicit unknown for each missed preference. |

## Target architecture

```mermaid
flowchart LR
  Web[University web app] --> Gateway[Platform API gateway]
  Expo[Expo app] --> Gateway
  Expo --> Local[Private manual workspace and offline preview]
  Gateway --> Identity[Better Auth and academic management]
  Gateway --> Jobs[Scheduling job and snapshot API]
  Identity --> PG[(PostgreSQL)]
  Jobs --> PG
  Worker[Private Python venv worker] -->|lease job and load immutable snapshot| PG
  Worker --> Solver[Preflight and CP-SAT]
  Solver --> Check[Independent draft validator]
  Check -->|store draft and quality report| PG
  Gateway --> Publish[Academic publication transaction]
  Publish -->|verify grants, revisions and bookings| PG
```

Put job handling beside the existing timetable service. Use PostgreSQL as the initial queue so the existing venv deployment can run one additional worker process without introducing a broker. Give it a database role limited to scheduling records. Keep credential verification and entitlement decisions with the existing identity service. Web and Expo submit scope, term, preferences revision and options. The server resolves tenant identity, calendar, offerings, section memberships, approved resources and fixed occupancy. Persist the input and solver/policy versions before solving. Use opaque scoped IDs in the solver. The worker needs no account credentials or teacher contact details.

### How borrowing works

```mermaid
sequenceDiagram
  actor A as Department A admin
  participant S as Scheduling service
  participant G as Grants and notifications
  actor B as Department B admin
  A->>S: Generate for term and department
  S->>S: Try owned and already-approved resources
  S->>G: Record justified shortage and deduplicate eligible requests
  G-->>B: Review specific lab, term and permitted times
  B->>G: Accept or decline
  alt Accepted
    G->>G: Commit scoped grant, audit and notification
    G->>S: Enqueue one fresh snapshot for waiting plan
    S-->>A: Return validated draft or remaining conflicts
    A->>S: Publish reviewed revision
    S->>S: Recheck grants and reserve available slots atomically
  else Declined or expired
    G-->>A: Report decision and remaining alternatives
  end
```

An approval grants permission to compete for a defined room/time range. The reservation happens at publication. The first pilot should require owner approval for departmental borrowing, including when an organization admin generates on behalf of that department. The existing institution-wide pooled mode needs an explicit tenant decision before rollout. If a bounded search times out, show the search outcome and offer review. Automatically sending requests is appropriate only for a demonstrated resource shortage with plausible matching resources. Suppress duplicate requests and stop after a decline unless the plan changes or an admin explicitly reopens it.

### Teacher priority decision

First enforce coverage, authorized resources, no overlap, equipment/capacity, calendar, hard unavailability, staff load, and applicable travel time. Proposed pilot order for remaining feasible plans: minimize missed sessions at maximum, high, medium, then low priority; next minimize borrowing and student gaps; finally vary equivalent drafts. A university that wants home-room use ahead of preferences must select and version that policy. Existing Python behavior differs here. Use staged objectives and record the bound/status of each stage. When time expires, retain the best complete validated draft and disclose unfinished stages. Equal-priority ties should use prior **published** preference outcomes for the term and a stable ID as final tie-break. Regenerating previews must not change future priority.

Two teachers can both teach between 08:00 and 11:00 when they have compatible rooms and distinct cohorts, or their complete sessions fit consecutively. For two three-hour labs requiring the same room on the same morning, give the higher tier the morning if both arrangements meet the hard rules. A low-priority teacher who is **unavailable** in the afternoon has a hard constraint. In that case the high-priority teacher may get the afternoon with a truthful explanation.

## Integration sequence and rollback

1. Establish a baseline in **both** repositories at reviewed revisions. Use two synthetic universities with overlapping human-readable codes. Record current assignments, published sessions and grant history. Do not import live tenant data into test fixtures.
2. Ship scoped job reads, server-built snapshots, a versioned validator and atomic publication behind a per-tenant feature flag. Keep the existing organization lock for the first release. Run two independent database sessions to verify competing publishes and revocation during review.
3. Add bounded grants and link existing request/review notifications to a waiting plan. Backfill existing grants as legacy grants for owner review. Never infer approval from a client-side boolean. Leave existing publications readable during migration.
4. Run the same fixtures through web, mobile preview and server in shadow mode. Compare occurrence coverage, occupancy, grant use and per-tier misses. Different session order alone is immaterial. Pilot one non-UET tenant end to end.
5. Enable Expo institutional catalog, generation and review using the platform identity flow. Keep manual workspaces readable. Import only on explicit selection, with tenant-scoped ID mapping, dry-run diagnostics and deduplicated imports. Reconcile accounts, subscriptions and generation balances before retiring the mobile identity/quota path. Use an explicit account-linking ceremony.
6. Enable publication for pilot tenants only after the SRS acceptance tests pass. Rollback disables the new writer, drains or cancels queued work and retains immutable published revisions, grants and audit records. Restore a previous timetable through a new validated publication, subject to current bookings and approvals.

## Verification and cleanup record

| Check performed on this working tree | Result |
| --- | --- |
| Root venv, `python -m pytest -q -p no:cacheprovider` on `timetable/tests/test_teacher_time_preferences.py`, `test_solution_validator.py`, `test_api_request_limits.py` | 22 passed. The existing contested-window test uses 08:00–09:00. |
| Same interpreter on `backend/tests/test_timetable_gateway_scope.py` | 11 passed. This verifies the covered scope cases. Cross-tenant job polling and live publication still need acceptance tests. |
| Node test runner on the auth and frontend `scheduling-resource-sharing.test.js` files plus `frontend/tests/timetable-department-scope.test.js` | 8 passed. These are source-contract checks. A live approval transaction with two department admins remains a pilot gate. |
| Mobile local TypeScript compiler with `-p tsconfig.tests.json`, then Node test runner on `.test-build/src/domain/__tests__/*.test.js` | Compilation succeeded, 26 tests passed. |
| Mobile experiment using `sampleWorkspace()` | One Monday, 08:00–15:00, 11:00–12:00 break, two three-hour labs, one room, one section, both teachers prefer 08:00–11:00, high assigned first. For seeds 1–20, low got the morning for 8, 9, 10 and 20. Capacity showed 30 home hours for six available hours. Replacing both assignment IDs with an unknown value returned zero session-validation issues. |
| Python experiment using the existing preference fixture with a single lab, two three-hour courses, the same window, teaching day and break, and the fixture's separate cohorts | CP-SAT returned OPTIMAL, high in the morning and low in the afternoon. This is a small controlled observation. A production-size preference guarantee requires the separate scale tests in the SRS. |

The archive at `timetable-mobile/_archive/2026-11-26/` holds the old local prompt and 14 design-reference PNGs under their original relative names. Searches found no runtime references. All 15 file contents were verified by SHA-256 after moving. Restore either item by moving it to its original position in the mobile project root. The archive is Git-ignored and excluded from the container build context. The prompt contains a credential-like value. Keep it private and rotate the credential if it was used. Active fixtures, migrations, institution source records, existing exports, deployment configs, local databases and venvs have distinct uses and were left in place.

No live university database, physical handset, load benchmark or production deployment was exercised in this audit. Solver status terminology follows the [OR-Tools CP-SAT status definitions](https://developers.google.com/optimization/cp/cp_solver).
