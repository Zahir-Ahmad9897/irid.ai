# Requirements clarification record — irid.ai Timetable

| Field | Value |
| --- | --- |
| Document | 01 — Requirements clarification (precedes the SRS) |
| Product | irid.ai Timetable (Expo app for iOS, Android and web, plus its Node.js account/billing server) |
| Repository | `timetable-mobile` (standalone Git repository) |
| Version | 2.0 — supersedes the implicit requirements in `functional-requirements.md` (v1, 2026-10) |
| Date | 2026-11-28 |
| Status | Resolved for release 1.1; items marked **Open** need a product-owner decision |

This record captures what stakeholders asked for, which statements were ambiguous or conflicting, and the decision taken for each. The Software Requirements Specification ([02-software-requirements-specification.md](02-software-requirements-specification.md)) is written only from the resolved statements below. Each decision is numbered `D-nn`, each assumption `A-nn`, each constraint `C-nn`, and the SRS cites them.

## 1. Stakeholder inputs

| Source | Statement (paraphrased) | Clarified meaning |
| --- | --- | --- |
| Product owner, `changes.txt` (2026-11) | "Timetable generation should be more flexible and only give helpful, clear error messages, e.g. active course hours greater than room time slots or teacher time slots. It is a SaaS-level product and people give different levels of data." | Generation input must accept heterogeneous institutional data, and every blocking message must name the bottleneck resource and the corrective action. Messages are a requirement, not a nicety (FR-GEN-09, NFR-USE-01). |
| Product owner, `changes.txt` | "Manually entered data must persist in the user's account across browser refresh and logout." | A signed-in user who returns on the same device and browser profile must find their workspace unchanged. Cross-device synchronization is not claimed (D-04). |
| Product owner, `changes.txt` | "A department admin should see exactly which resources can be borrowed and when (room 3 between 8 and 10); the owning department should see that the slot is taken or free." | Borrowing visibility has two sides: before generation (which rooms are borrowable, how many hours) and after generation (which sessions use a borrowed room, visible from both the borrowing group and the owning room). FR-GEN-03, FR-TT-04, FR-TT-06. |
| Product owner, `changes.txt` | "Resolve all possible conflicts; verify yourself; follow all constraints." | Every accepted timetable passes an independent hard-constraint validator; completeness is checked by identity, not only by count (D-08). |
| Product owner, 2026-11-28 | "Check timetable generation on all possible cases for mobile deployment and also for desktop." | The audit of generation cases is recorded in `docs/audits/2026-11-28-generation-case-audit.md`; its confirmed defects become requirements in this SRS (§4). |
| Product owner, 2026-11-28 | "By the basic principle of software engineering, again create the SRS: clarification, then design, then UI design, then implementation with parallel docs. Clean the repository of irrelevant files and make it professional." | This document set and the repository hygiene work item (`05-implementation-plan.md`, WI-09). |
| Repository instructions (`AGENTS.md` of the parent platform) | Evidence-based verification, requirement identifiers with acceptance criteria, privacy of institutional data, no secrets in Git, no fake metrics. | Adopted as process constraints C-01 to C-04. |
| Prior audits | `QA_SAAS_AUDIT.md` (2026-10-16) and `university-timetabling-architecture.md` (2026-11-26) | Open blockers QA-010 to QA-016 and findings P0–P2 are either addressed by a requirement here or explicitly deferred with an owner (§5). |

## 2. Product scope boundary

| In scope for this SRS | Out of scope (documented interface or future work) |
| --- | --- |
| The Expo client on iOS, Android and web (static export served under `/timetable`). | The irid.ai institution platform (React frontend, FastAPI gateway, Python CP-SAT solver, Better Auth). Integration is described in `docs/audits/2026-11-26-university-timetabling-integration-design.md` and is a future interface (ICD-01). |
| The on-device scheduling engine (bounded depth-first search with an independent validator). | A server-side solver for mobile users. |
| The Node.js server in this repository: accounts, sessions, enrollment, generation quota, Stripe billing, admin console, static hosting. | Email verification, password reset, SSO, organization member management (deferred, §5). |
| Device-local, account-scoped workspace persistence with JSON backup and Excel import. | Server-side workspace storage and cross-device sync (QA-010, deferred with a design hook, D-04). |
| Deployment artifacts: Dockerfile, docker-compose, nginx, GitHub Pages workflow, CI. | Kubernetes, multi-region, managed PostgreSQL. |

**D-01 Scope.** The SRS specifies the standalone product in this repository. The institution platform is an external system. Rationale: separate repositories, separate identity systems, separate solvers; mixing them produced the ambiguity the owner asked to remove. Impact: platform parity items become explicit "parity" requirements with a status rather than silent differences.

## 3. Clarification questions and decisions

### 3.1 Engine capability and honesty of messages

**Q1.** The owner expects messages like "course hours exceed room time slots". The on-device engine is a bounded search; it cannot prove infeasibility. What may the product claim when generation fails?

**D-02.** Failure messages are classified by cause and the class is shown to the user: `data` (a record is invalid or missing), `capacity` (weekly demand exceeds the estimated supply of compatible room hours or teacher hours), `search-exhausted` (no complete arrangement was found within the attempt, node and time budget; this is not proof that none exists), `quota` (the plan's generation allowance is used up), `connectivity` (the allowance could not be checked or recorded). A `search-exhausted` message must say so and suggest the three recovery actions that actually enlarge the search space: fewer departments in one run, more active weekdays or a longer teaching day, more compatible rooms or borrowing grants. Rationale: pretending infeasibility would send coordinators to fix data that is not broken.

**Q2.** Should the capacity check be a hard gate? It currently multiplies room hours by five days and counts a shared room once per department, so it can pass data the search then fails on, and it can fail data that would have fitted when semesters use fewer days.

**D-03.** The capacity check stays a gate for the obvious cases and is labelled an estimate. It must (a) use the union of active weekdays of the active semesters that need the room type, not a fixed five days; (b) show, per selected scope and room type, the home hours, the shared-pool hours and the total demand of every selected department on that pool, so an over-subscribed shared pool is visible; (c) include teacher daily-hour supply versus assigned weekly hours per teacher; (d) never claim that a passing estimate guarantees a solution. SRS FR-GEN-03.

### 3.2 Persistence model

**Q3.** "Persist in the account across refresh and logout" — on the server or on the device?

**D-04.** Release 1.1 keeps device-local, account-scoped storage: one workspace per user id and data source, in app-private storage on native and origin-scoped browser storage on web. Signing out and back in on the same device restores it. The SRS states the limitation (no cross-device sync, browser site-data clearing deletes it) as a user-visible disclosure and keeps JSON backup mandatory. Server-side workspace persistence (QA-010) remains the highest-value deferred item and is given a design hook in the SDD (a versioned `WorkspaceStore` interface) so it can be added without touching screens. **Open for the owner:** whether to fund server-side storage before onboarding a second institution.

**Q4.** What happens when the saved workspace cannot be read (damaged JSON, unsupported schema, a stored timetable that no longer validates)?

**D-05.** Loading must never present an empty workspace as if it were the user's data, and a later save must never overwrite data the app could not read. If only the stored timetable is invalid, the resources are kept, the timetable is discarded and the user is told why. If the resources themselves cannot be read, the app enters a read-only recovery state: saving is disabled, the damaged copy is preserved under a recovery name, and the user may export it, retry, or explicitly reset. Rationale: the 2026-11-28 audit reproduced a data-loss sequence (invalid stored draft → empty workspace shown → next save overwrote the original and deleted the backup).

### 3.3 Quotas, offline use and connectivity

**Q5.** The v1 requirements say generation works offline (NFR-TTM-009), but the QA audit made generation quotas server-counted so clearing browser storage cannot restore free runs. Which wins?

**D-06.** Server-authoritative quotas win; generation therefore requires connectivity to the account server. Editing, review, validation of manual edits, import and export remain fully offline. The allowance is consumed only after a complete, validated, unseen arrangement exists; failed searches are free. Order: read remaining allowance → block early if none → search → consume → save. If consuming fails after a successful search, the result is not saved and the user is told the allowance could not be recorded. Rationale: charging before searching punished users for the engine's own limits (reproduced in the audit).

**Q6.** Two record-limit systems exist: schema limits in the validator (50 departments, 700 semesters, 1400 sections, 3000 courses, 2000 teachers, 10000 assignments, 2000 rooms) and plan quotas (free/pro/enterprise). Are both needed?

**D-07.** Yes, with distinct roles. Schema limits bound what the app will parse at all (denial-of-service and memory protection) and apply to every plan. Plan quotas are business limits enforced on save, import and generation. Both are documented in one table in the SRS so they cannot drift again, and the constants are defined once in code.

### 3.4 Correctness rules

**Q7.** Completeness is currently "generated session count equals expected count". A semester with assignments but no sections contributes zero expected sessions and is silently skipped; a draft whose assignment ids were swapped still passes.

**D-08.** Completeness is checked by identity: the multiset of required `(assignment, section, occurrence)` tuples, with the assignment's teacher, course and duration, must equal the multiset of delivered sessions. A semester that has assignments for "all sections" but no sections is a readiness error with a message naming the semester. SRS FR-GEN-04, FR-RES-02.

**Q8.** The semester `active` flag exists in the data model and UI but the engine ignores it.

**D-09.** An inactive semester is excluded from generation, capacity and completeness, and its sessions are not expected. The readiness screen shows how many semesters are inactive in the selected scope. Rationale: this is the only meaning a coordinator would give the switch.

**Q9.** After generation, editing a record (course hours, room capacity, teacher daily limit, teaching day) leaves the stored draft marked "Constraints passed".

**D-10.** The stored draft is re-validated against the current workspace whenever either changes. An invalid draft is shown with its first issues and a regenerate action; export of an invalid draft is allowed only with the warning visible. Adding or deleting a record continues to discard the draft (existing behaviour).

**Q10.** The platform solver has rules the mobile engine lacks (teacher meets the same section at most once per day; Saturday teaching; labs shorter than three hours).

**D-11.** Recorded as parity differences, not hidden: weekdays Monday–Friday only (C-05), labs are one three-hour meeting (C-06), and the once-per-day rule is applied to a course and section (existing) but not to a teacher and section. The owner decides whether these become configurable per institution; the SRS lists them under "constraints and assumptions" so the UI can state them. **Open for the owner.**

### 3.5 Borrowing and visibility

**Q11.** In one workspace, who authorizes borrowing?

**D-12.** The owning department's room record is the authorization: `borrowable` plus an optional allow-list of department ids. No request/approval workflow exists in the standalone product (the platform has one). The UI must show, before generation, which rooms the selected departments may borrow and how many hours that pool offers, and after generation must mark every borrowed-room and visiting-teacher session, in the borrowing group's agenda and in a per-room occupancy view that the owning department can read. SRS FR-GEN-03, FR-TT-04, FR-TT-06.

### 3.6 Performance and responsiveness

**Q12.** A single search attempt on the bundled Electrical Engineering department took about nine seconds on a desktop CPU and the attempt loop yields to the UI only between attempts, so the screen freezes; with exclusions the loop runs up to 24 attempts.

**D-13.** The engine yields to the event loop at a fixed node interval inside an attempt, and the whole run has a wall-clock budget (default 45 seconds) in addition to attempt and node limits. Progress shows attempt, elapsed time and the budget. A budget stop produces a `search-exhausted` message.

### 3.7 Data protection

**Q13.** The bundled organization snapshot contains the names of real teaching staff of a real university.

**D-14.** The snapshot stays in the product for the provisioned organization account only (existing behaviour), is labelled as a snapshot with its assumptions, and is never shown to other accounts. The SRS adds a privacy requirement that bundled or imported staff names are personal data: they stay on the device, appear in exports only on explicit user action, and never reach the account server or logs. **Open for the owner:** replacing the real snapshot with a synthetic fixture for public builds.

### 3.8 Repository and process

**Q14.** What does "professional repository" mean here?

**D-15.** One documentation set that follows the lifecycle (clarification → SRS → design → UI → implementation plan with traceability → operations → audits), a README that only makes claims the tests back, a changelog, contribution and security policies, CI that runs typecheck, tests and the web build on every push and pull request, consistent line endings and editor settings, no stale progress files, no generated artifacts, and no fabricated authorship or approval stamps in documents.

## 4. Assumptions

| ID | Assumption | Consequence if false |
| --- | --- | --- |
| A-01 | One coordinator edits a given workspace at a time on one device. | Concurrent edits across devices would need the deferred server store (D-04). |
| A-02 | Section enrolment is unknown in the bundled snapshot; 30 students per section is a placeholder shown to the user. | Capacity results for the snapshot are indicative only. |
| A-03 | Teaching days are Monday to Friday with one protected break. | Institutions with Saturday teaching need C-05 lifted. |
| A-04 | The account server is reachable over HTTPS when the user generates. | Generation is blocked with a connectivity message; all other work continues. |
| A-05 | Node.js 22 and pnpm 12 are the only supported toolchain. | CI and Docker pin them; other versions are unsupported. |
| A-06 | Stripe is the only payment provider. | Billing requirements are Stripe-specific. |

## 5. Constraints

| ID | Constraint | Origin |
| --- | --- | --- |
| C-01 | No secret, local database, build output or biometric data is committed. | AGENTS.md, QA audit |
| C-02 | Every requirement has an identifier, acceptance criteria and verification evidence; a feature is not complete because a screen exists. | AGENTS.md |
| C-03 | No fake metrics, fake approvals or fake authorship in documents or UI. | AGENTS.md, D-15 |
| C-04 | Personal data (staff names, emails) never appears in logs or in requests to third parties. | Privacy policy of the platform |
| C-05 | Weekdays are limited to Monday–Friday (`DAYS` constant) in release 1.1. | D-11 |
| C-06 | A lab course is exactly one three-hour meeting per week in release 1.1. | D-11 |
| C-07 | All times are on 30-minute boundaries; the break is 30–180 minutes inside the teaching day. | Existing validator |
| C-08 | Schema limits: 50 departments, 700 semesters, 1400 sections, 3000 courses, 2000 teachers, 10000 assignments, 2000 rooms, 5000 arrangement fingerprints. | D-07 |
| C-09 | The web build is served from the `/timetable` base path. | GitHub Pages and Node server configuration |

## 6. Deferred items with owners

| Item | Source | Decision | Owner action |
| --- | --- | --- | --- |
| Server-side workspace persistence and cross-device sync | QA-010 | Deferred; design hook in SDD §6.2 | Fund before second institution |
| Server-enforced workspace quotas | QA-011 | Depends on the above | Same |
| Email verification and password recovery | QA-012 | Deferred | Required before public sign-up marketing |
| Row-level database operations for multi-instance deployment | QA-013 | Deferred; single instance documented | Required before horizontal scaling |
| Distributed rate limiting and per-route limits | QA-014 | Partially open | Review with deployment topology |
| Dependency advisories in Expo tooling | QA-015 | Monitor via Dependabot; audit in CI on runtime deps | Expo SDK upgrade branch |
| Saturday teaching, short labs, teacher-section once-per-day | D-11 | Open | Product decision |
| Synthetic fixture replacing the real staff snapshot | D-14 | Open | Product decision |
| Platform integration (server-built snapshots, publication transaction) | 2026-11-26 design | Future interface ICD-01 | Platform roadmap |

## 7. Glossary

| Term | Meaning |
| --- | --- |
| Workspace | One institution's scheduling data: departments, semesters, sections, courses, teachers, assignments, rooms, teaching-day settings, plus the current generated draft and arrangement history. |
| Data source | `organization` (bundled snapshot, provisioned account only) or `manual` (user-entered or imported). Each account has exactly one. |
| Assignment | A teacher teaching a course in a semester, for one section or for all sections of that semester. |
| Session | One scheduled meeting: assignment, course, semester, section(s), teacher, room, weekday, start, duration. |
| Draft | The current generated and validated set of sessions; a draft is reviewable, editable and exportable but is never "final". |
| Arrangement fingerprint | A canonical hash of a draft's sessions that ignores ids and order; used to refuse repeats. |
| Readiness | The state in which records validate, the capacity estimate passes, a scope is selected and the plan has allowance. |
| Hard constraint | A rule every accepted draft must satisfy (see SRS FR-GEN-05). |
| Soft preference | A rule the search tries to honour and reports on (teacher windows, home rooms, section compactness). |
| Schema limit | A parsing bound applied to all plans (C-08). |
| Plan quota | A business limit of the subscription tier. |
| Recovery state | Read-only state after a failed load; saving is disabled until the user acts (D-05). |
