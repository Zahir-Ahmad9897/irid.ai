# Software Requirements Specification — irid.ai Timetable

| Field | Value |
| --- | --- |
| Document | 02 — Software Requirements Specification (SRS) |
| Product | irid.ai Timetable: Expo client (iOS, Android, web) and Node.js account/billing server |
| Version | 2.0 (release 1.1 scope) — supersedes `functional-requirements.md` v1 |
| Date | 2026-11-28 |
| Structure | ISO/IEC/IEEE 29148 outline, tailored |
| Inputs | [01-srs-clarification.md](01-srs-clarification.md) decisions D-01…D-15, assumptions A-nn, constraints C-nn |
| Downstream | [03-software-design-description.md](../design/03-software-design-description.md), [04-ui-design-specification.md](../design/04-ui-design-specification.md), [05-implementation-plan.md](../engineering/05-implementation-plan.md), [06-traceability-matrix.md](../engineering/06-traceability-matrix.md) |

Requirement language: **shall** = mandatory for the release; **should** = expected unless justified; **may** = optional. Priority: **M** must, **S** should, **C** could. Status: **Implemented** (verified in 1.0), **Changed 1.1** (behaviour changed by this release), **New 1.1**, **Deferred** (owner listed in the clarification record).

## 1. Introduction

### 1.1 Purpose

Define the complete, verifiable behaviour of irid.ai Timetable so that design, implementation, testing and documentation can be traced to agreed requirements. The audience is the product owner, developers, testers and reviewers of the repository.

### 1.2 Scope

irid.ai Timetable lets an academic coordinator enter or import an institution's scheduling resources, check readiness and capacity, generate a complete conflict-free weekly timetable on the device, review and correct it one class group and weekday at a time, and export it. Accounts, sessions, generation allowances, subscription billing and an administrator console are provided by the Node.js server in this repository. Scheduling data stays on the device (D-04). The institution platform of irid.ai is an external system (D-01).

### 1.3 Definitions

See the glossary in the clarification record §7. Additional terms: **scope** = the set of departments selected for one generation run; **occurrence** = the n-th weekly meeting of an assignment for one section; **recovery state** = read-only state after a failed workspace load.

### 1.4 References

- Clarification record 01; Software Design Description 03; UI Design Specification 04; Implementation plan 05; Traceability matrix 06.
- `docs/audits/2026-10-16-saas-qa-audit.md`, `docs/audits/2026-11-26-university-timetabling-integration-design.md`, `docs/audits/2026-11-28-generation-case-audit.md`.
- `docs/operations/api-contracts.md` (HTTP interface), `docs/operations/security.md`, `docs/operations/deployment.md`.
- WCAG 2.2 (W3C Recommendation), OWASP ASVS 4.0 (security verification), NIST SP 800-63B (passwords).

## 2. Overall description

### 2.1 Product perspective

```mermaid
flowchart LR
  subgraph Device["Device or browser (per account)"]
    UI[Expo Router screens] --> State[Workspace, auth, subscription, preference providers]
    State --> Domain[Domain: validation, capacity, generator, export models]
    State --> Store[(Account-scoped local workspace store)]
    State --> Export[PDF, Excel, JSON adapters]
  end
  State -->|HTTPS JSON, bearer JWT| API[Node.js server: auth, enrollment, quota, billing, admin]
  API --> DB[(Encrypted SQLite)]
  API --> Stripe[Stripe Checkout, Portal, Webhooks]
  API --> Static[Static web bundle under /timetable]
  Platform[irid.ai institution platform] -. future interface ICD-01 .- API
```

### 2.2 Product functions

1. Account lifecycle and single-organization enrollment (FR-ACC).
2. Account-scoped local workspace with atomic save, backup, recovery, JSON portability (FR-WS).
3. Resource registers with validation, search, pagination and dependency ordering (FR-RES).
4. Versioned Excel import with staged correction (FR-IMP).
5. Readiness, capacity estimate, bounded generation, independent validation, honest diagnostics (FR-GEN).
6. Timetable review, session editing, stale-draft detection, borrowed-resource and room-occupancy visibility (FR-TT).
7. PDF, Excel and JSON export (FR-EXP).
8. Plans, server-authoritative quotas and Stripe billing (FR-SUB); administrator console (FR-ADM).
9. Navigation shell, onboarding, preferences, feedback (FR-NAV); deployment artifacts and CI (FR-DEP).

### 2.3 User classes

| Class | Description | Typical plan / role |
| --- | --- | --- |
| Coordinator | Enters data, generates, reviews, exports. | editor on free or pro |
| Department administrator | Verifies data for one department, reads borrowed-room occupancy. | editor or admin |
| Organization administrator | Provisioned account with the bundled snapshot and the admin console. | admin on enterprise |
| Platform operator | Deploys and monitors the server. | not an app user |

### 2.4 Operating environment

iOS and Android via Expo SDK 54 (React Native 0.81, React 19); web via a static Metro export served from `/timetable` by the Node server, GitHub Pages or any static host; server on Node.js 22 with the SQLite worker; Docker image and nginx reverse proxy (see operations docs). Supported browsers: current Chrome, Edge, Firefox, Safari.

### 2.5 Design and implementation constraints

C-01 to C-09 of the clarification record; TypeScript strict mode; pnpm 12 workspace; no additional runtime dependency without a documented reason.

### 2.6 Assumptions and dependencies

A-01 to A-06 of the clarification record. External dependencies: Stripe API, Expo and React Native toolchain, GitHub Actions for CI and Pages.

## 3. External interface requirements

### 3.1 User interface

Specified in [04-ui-design-specification.md](../design/04-ui-design-specification.md). Binding rules: status is never conveyed by colour alone; every disabled primary action states why and how to proceed; destructive actions require confirmation naming the consequence; all primary touch targets are at least 44×44 dp; the full workflow works at 320 CSS pixels wide.

### 3.2 Software interfaces

| Interface | Direction | Specification |
| --- | --- | --- |
| HTTP JSON API (`/api/*`) | client → server | `docs/operations/api-contracts.md`; bearer JWT; error body `{ code?, message }` |
| Stripe | server ↔ Stripe | Checkout Sessions, Customer Portal, signed webhooks (`docs/operations/subscription.md`) |
| Device storage | client → device | native: app document directory; web: `localStorage` (keys in SDD §6) |
| Files | client ↔ user | JSON backup, `.xlsx` academic workbook v1, PDF, timetable `.xlsx` |
| ICD-01 platform integration | future | `docs/audits/2026-11-26-university-timetabling-integration-design.md` |

### 3.3 Communications

HTTPS only for the API in production; CORS restricted to configured origins; `EXPO_PUBLIC_API_URL` must be an `https://` origin for native builds and for the Pages deployment (FR-DEP-05).

## 4. Functional requirements

Each requirement lists: goal, preconditions, behaviour, failure behaviour, authorization, acceptance criteria, verification.

### 4.1 Accounts and sessions (FR-ACC)

**FR-ACC-01 Registration** — M — Implemented
Goal: a person creates an account with email, password and display name.
Behaviour: the server shall normalize the email, validate format, require a display name of 2–100 characters, enforce the password policy (minimum 12 characters by default, maximum 128 before hashing), refuse the reserved organization email, refuse duplicates, hash with PBKDF2-SHA512 (210 000 iterations), and issue an access/refresh token pair.
Failure: 400 with a specific `code` (`INVALID_EMAIL`, `INVALID_DISPLAY_NAME`, `INVALID_PASSWORD`), 409 for duplicates, 403 for the reserved email.
Authorization: none.
Acceptance: each failure code is produced by a test; a new account starts as `editor` on `free` with zero generations.
Verification: `server/__tests__/authValidation.test.js`, `authHardening.test.js`.

**FR-ACC-02 Sign-in with lockout** — M — Implemented
Behaviour: the server shall rate-limit failed attempts per client and email (5 attempts, then 429 with `Retry-After`), return a uniform 401 for unknown email or wrong password, return 423 `ACCOUNT_LOCKED` for locked accounts before issuing tokens, upgrade legacy hashes on successful login, and record `lastLoginAt`.
Acceptance: locked accounts never receive tokens; the 401 body is identical for both failure causes.
Verification: `rateLimiter.test.js`, `authHardening.test.js`.

**FR-ACC-03 Session refresh and rotation** — M — Implemented
Behaviour: refresh tokens shall be single-use and rotated; reuse of a retired token shall revoke the whole session family; only a SHA-256 digest of refresh tokens is stored; access tokens expire in 15 minutes by default and the client refreshes two minutes early.
Verification: `authTokens.test.js`.

**FR-ACC-04 Sign-out and revocation** — M — Implemented
Behaviour: sign-out shall revoke the server session before clearing device credentials; administrators can revoke all sessions of a user.

**FR-ACC-05 Single-organization enrollment** — M — Implemented
Behaviour: an authenticated account without an organization shall be able to create exactly one organization (name 2–120 characters); the client never sends an organization id; a second enrollment returns 409 `ALREADY_ENROLLED`.

**FR-ACC-06 Account deletion** — S — Implemented
Behaviour: deletion shall require the current password, refuse the reserved organization account (403 `RESERVED_ACCOUNT`), refuse while a paid subscription is active (409 `ACTIVE_SUBSCRIPTION`), and remove sessions, pending checkouts, subscriptions, owned organizations and the user.

**FR-ACC-07 Reserved organization account** — M — Implemented
Behaviour: the server shall provision the organization administrator account only from environment configuration (`UET_MARDAN_EMAIL`, `UET_MARDAN_PASSWORD`), never from client input, and public registration of that email shall be refused.

**FR-ACC-08 Fail-closed client** — M — Implemented
Behaviour: when the API is unreachable or returns an error, the client shall not create a local identity, grant a local plan, or simulate an upgrade; it shall show the server message or a connectivity message and keep the previous authenticated state only while its tokens are valid.

### 4.2 Workspace persistence (FR-WS)

**FR-WS-01 Account-scoped local workspace** — M — Implemented
Goal: every account has its own private workspace per data source on this device.
Behaviour: storage keys/paths shall include the sanitized user id and the data source; the organization source is available only to the provisioned organization account; all other accounts get a manual workspace initialized with their organization name.
Acceptance: two accounts on one device never see each other's data; signing out and back in restores the same workspace (D-04).
Verification: storage adapter tests (`src/storage/__tests__`), provider source-contract test.

**FR-WS-02 Atomic save with backup** — M — Implemented
Behaviour: a save shall write to a temporary location, keep the previous copy as a backup until the new copy is in place, restore the previous copy if the write fails, and stamp `updatedAt`. Plan quotas are checked before writing (FR-SUB-07).
Failure: the previous saved copy remains readable; the user sees an error with the cause.

**FR-WS-03 Load with recovery** — M — Changed 1.1 (D-05)
Behaviour: on load the app shall (a) prefer the primary copy and fall back to the backup; (b) parse and sanitize against schema limits; (c) if the stored timetable fails validation against the stored resources, keep the resources, discard the timetable and arrangement history for that draft, and tell the user "The saved timetable no longer matched the saved data and was removed; resources are intact"; (d) if the resources cannot be read (damaged JSON, unsupported schema, over limit), enter the **recovery state**: the UI shows the reason, saving and generation are disabled, the damaged copy is preserved under a recovery name, and the user may export the damaged copy, retry loading, or reset to an empty/bundled workspace after confirmation.
Failure: under no sequence of load failure followed by edits shall the unreadable stored copy be overwritten without a preserved recovery copy.
Acceptance: an automated test stores an invalid timetable, loads, asserts resources are intact and the timetable is null; another test stores damaged JSON, loads, saves, and asserts the damaged copy still exists under the recovery name and the primary copy was not written while in recovery state.
Verification: `src/storage/__tests__/workspaceStorage.web.test.ts`, `src/domain/__tests__/validation.test.ts` (restore case).

**FR-WS-04 JSON export and import** — M — Implemented
Behaviour: export shall write the full workspace as pretty-printed JSON through the OS share sheet (native) or a download (web); import shall validate against the schema and plan quotas before replacing the in-memory workspace, mark it unsaved, and offer undo. An imported timetable that fails validation shall be rejected with the first issue named (import keeps the strict rule; load uses the lenient rule of FR-WS-03).

**FR-WS-05 One-level undo** — S — Implemented
Behaviour: each workspace update shall keep the previous in-memory state; undo restores it and marks the workspace unsaved.

**FR-WS-06 Data source assignment and snapshot migration** — M — Implemented
Behaviour: the data source is derived from the account, never chosen by the client; a stored organization workspace whose snapshot revision differs from the bundled one shall be migrated once by clearing generated sessions and history while preserving resource edits.

**FR-WS-07 Restore and clear** — M — Implemented
Behaviour: restoring bundled data or clearing the manual workspace shall require confirmation that names the consequence and shall offer undo until saved.

**FR-WS-08 Quota check on save and import** — M — Implemented (client-side; server enforcement deferred QA-011)
Behaviour: save and import shall refuse workspaces that exceed the active plan's quotas with a message naming the limit.

**FR-WS-09 Schema limits** — M — Implemented
Behaviour: parsing shall refuse any collection above the schema limits (C-08) with the limit named.

### 4.3 Resource registers (FR-RES)

**FR-RES-01 Collections and teaching day** — M — Implemented
Behaviour: departments, semesters, sections, courses, teachers, assignments, rooms/labs and the teaching day shall each be creatable, editable and deletable in a dedicated register; the teaching day has start, break start, break duration and end.

**FR-RES-02 Field and reference rules** — M — Changed 1.1 (D-08, D-09)
Behaviour: the validator shall enforce: unique non-empty ids; department code and name; semester with department, number 1–14, unique active weekdays within 1–5; section with semester, code and student count ≥ 1; course with department, code, name, semester number 1–14, type lecture or lab, duration 0.5–3 h in 30-minute steps, 1–5 sessions per week, labs exactly 3 h × 1 (C-06); teacher with department, scheduling type, positive daily limit, and a complete, ordered preference window inside the teaching day; assignment referencing existing teacher, course, semester and (optional) section of that semester, primary assignments home-only at the same level, secondary assignments borrowing a teacher or course, visiting teachers secondary-capable; room with owner, code, name, type, capacity ≥ 1 and valid allow-list; teaching day on 30-minute boundaries with the break strictly inside. **New:** a semester that has assignments for all sections but no sections, or an active semester with sections and courses but no assignments, shall produce a readiness issue naming the semester and department; inactive semesters are excluded from these checks and from generation.
Failure: each issue carries the record kind, id and a message that names the record and the action.
Verification: `validation.test.ts`.

**FR-RES-03 Dependency ordering** — S — Implemented
Behaviour: registers that depend on parents (sections on semesters, assignments on teachers/courses/semesters) shall unlock only after valid parent records are saved; the hub shows counts and issue badges per register.

**FR-RES-04 Search and pagination** — M — Implemented
Behaviour: every register shall provide text search over human-readable fields, pages of 10 summaries, Previous/Next with page status exposed to accessibility services, and one focused editor at a time.

**FR-RES-05 Deletion** — M — Implemented
Behaviour: deleting a record shall remove dependent assignments and sections where applicable, require confirmation naming the cascade, discard the generated draft, and offer undo.

**FR-RES-06 Draft invalidation and stale detection** — M — Changed 1.1 (D-10)
Behaviour: adding or deleting a record shall discard the draft (existing). Editing a record or the teaching day shall keep the draft but the app shall re-validate it against the current workspace on every change; the Timetable and Generate screens shall show the draft's validity state with the first issues and a regenerate action (FR-TT-05).

**FR-RES-07 Global search** — S — Implemented
Behaviour: search across the active workspace from two characters, at most 50 results, each opening its editor.

**FR-RES-08 Inactive semesters** — M — New 1.1 (D-09)
Behaviour: a semester marked inactive shall be excluded from generation tasks, expected sessions, capacity demand and readiness issues about missing sections or assignments; the Generate screen shall state how many semesters in scope are inactive.

### 4.4 Excel import (FR-IMP)

**FR-IMP-01 Versioned template** — M — Implemented
Behaviour: the app shall produce the current workbook template (Instructions, Departments, Semesters, Sections, Courses, Teachers, Rooms, Assignments, Teaching Day) with its version.

**FR-IMP-02 Parse with diagnostics** — M — Implemented
Behaviour: parsing happens on the device; every issue carries sheet, row, field, severity and message; required sheets missing is a blocking issue.

**FR-IMP-03 Staged correction** — M — Implemented
Behaviour: blocking cells can be corrected in the staged copy and are re-validated immediately; the source file is never modified.

**FR-IMP-04 Atomic replacement of the manual workspace** — M — Implemented
Behaviour: import replaces only the manual workspace after confirmation, through the atomic save with backup, clears any generated draft and history, and never touches the organization workspace.

**FR-IMP-05 Plan quota on import** — M — Implemented
Behaviour: the staged workspace is checked against plan quotas before replacement.

### 4.5 Generation (FR-GEN)

**FR-GEN-01 Scope selection** — M — Implemented
Behaviour: one or more departments are selected; the organization source preselects the first department, the manual source preselects all; at least one is required.

**FR-GEN-02 Record readiness gate** — M — Implemented
Behaviour: generation is disabled while the validator reports issues; the first five are shown with the register to open.

**FR-GEN-03 Capacity estimate** — M — Changed 1.1 (D-03, D-12)
Behaviour: for each selected department and room type the app shall show weekly demand (hours), home supply, shared-pool supply and the shortage, where supply counts only the union of active weekdays of the active semesters in that department that need the type, excludes the break, and packs by the smallest session duration in scope; additionally, for each room type, a pooled row shall compare the total demand of all selected departments that may use shared rooms against the combined supply of those shared rooms; and a teacher row shall list teachers whose assigned weekly hours in scope exceed their daily limit multiplied by their available weekdays. Every row shall be labelled an estimate; a shortage blocks generation, a pass does not promise a solution.
Acceptance: tests cover a semester with three active weekdays (supply is three-fifths of the five-day figure), a shared lab counted once across two departments, and a teacher over the weekly limit.
Verification: `capacity.test.ts`.

**FR-GEN-04 Completeness by identity** — M — Changed 1.1 (D-08)
Behaviour: the independent validator shall compute the multiset of required tuples (assignment id, section id, occurrence index, teacher id, course id, duration) for the active semesters in scope and compare it with the delivered sessions; any missing, extra or mismatched tuple is an issue naming the course and section.

**FR-GEN-05 Hard constraints** — M — Implemented
Every accepted draft shall satisfy: sessions only on the semester's active weekdays; inside the teaching day on 30-minute boundaries and not overlapping the break; no teacher, section or room overlap; room type matches course type, capacity ≥ combined section size, and the room is owned or borrowable by the semester's department; visiting teachers are secondary-capable; teacher daily minutes ≤ daily limit; a course meets a section at most once per day; completeness per FR-GEN-04.

**FR-GEN-06 Soft preferences and reporting** — S — Implemented
Behaviour: the search shall prefer home rooms, compact section days and teacher preference windows weighted by priority (low 1, medium 4, high 12, maximum 30), and the result shall report counts of sessions outside preference windows, borrowed rooms and visiting teachers as warnings.

**FR-GEN-07 Novel arrangements** — S — Implemented
Behaviour: each accepted draft receives a canonical fingerprint; up to 5000 fingerprints are remembered per workspace; a new run excludes the current and remembered fingerprints and reports when only already-seen arrangements were found.

**FR-GEN-08 Bounded, responsive search** — M — Changed 1.1 (D-13)
Behaviour: the search shall be bounded by attempts (8, or 24 when exclusions exist), nodes per attempt (120 000) and a wall-clock budget (45 s default); it shall yield to the UI at least every 1500 expanded nodes so progress renders and the app stays responsive; progress shall show attempt, elapsed seconds and budget.
Acceptance: a test shows that a run with a 100 ms budget returns a `search-exhausted` diagnostic quickly; a test shows that an `onProgress`/yield callback fires within one attempt.

**FR-GEN-09 Diagnostics taxonomy** — M — Changed 1.1 (D-02)
Behaviour: every generation failure shall carry a `cause` from {`data`, `capacity`, `search-exhausted`, `quota`, `connectivity`} and a message that names the record (course code, teacher, room, semester) and the corrective action; `search-exhausted` messages shall state that no arrangement was found within the budget and list the three recovery actions of D-02; the screen shall group messages by cause.

**FR-GEN-10 Allowance ordering** — M — Changed 1.1 (D-06)
Behaviour: before searching, the app shall read the remaining allowance and block with a `quota` message if none remains (unlimited plans skip); after a complete, validated, unseen arrangement is found it shall consume one allowance; only after a successful consume shall it save the draft; if the consume call fails, the draft is discarded and a `quota` or `connectivity` message explains that nothing was saved and no allowance was spent.
Acceptance: a source-contract test asserts the call order `getGenerationUsage → generateTimetable → consumeGeneration → save` in the Generate screen.

**FR-GEN-11 No partial results** — M — Implemented
Behaviour: the engine shall never return or save a draft with fewer sessions than required or with any hard-constraint issue.

**FR-GEN-12 Progress and outcome feedback** — M — Implemented
Behaviour: progress is exposed as an accessible progress bar with text; success states the session count and offers the timetable; failure keeps the previous draft and says so.

### 4.6 Timetable review (FR-TT)

**FR-TT-01 Focused agenda** — M — Implemented
Behaviour: the user selects one class group (department · semester · section) and one weekday; only that agenda is rendered chronologically with time rail, type, course, teacher, room and sharing status; empty days have an explicit empty state.

**FR-TT-02 Validated session edit** — M — Implemented
Behaviour: day, start and compatible room can be edited; the edit is applied only if the whole draft passes the validator; otherwise the editor stays open with the first conflict and a recovery hint; an applied edit updates the fingerprint and marks the workspace unsaved.

**FR-TT-03 Delete draft** — M — Implemented
Behaviour: deleting the draft requires confirmation; resources are unaffected.

**FR-TT-04 Borrowed resources marked** — M — Implemented
Behaviour: sessions using a borrowed room or a visiting teacher show a labelled pill and a plain-language note naming the owning department; exports carry the same label.

**FR-TT-05 Stale-draft state** — M — New 1.1 (D-10)
Behaviour: the Timetable screen shall validate the stored draft against the current workspace on every render-affecting change; if issues exist it shall replace "Constraints passed" with a danger pill stating the issue count, list the first three issues, and offer "Generate again"; exports remain available with the warning visible; the Generate screen shall show the same state.

**FR-TT-06 Room occupancy view** — S — New 1.1 (D-12)
Behaviour: the Timetable screen shall offer a second view mode "Rooms" listing, for a selected room and weekday, every session using it across all departments in the draft, with the borrowing department named; the owning department thereby sees which slots are taken and which are free; the view is read-only.

**FR-TT-07 Save state** — M — Implemented
Behaviour: saved/unsaved state is always visible; saving uses FR-WS-02.

### 4.7 Export (FR-EXP)

**FR-EXP-01 Colour PDF** — M — Implemented
Behaviour: one landscape weekly page per class group, consistent course colours, time, course, teacher, room and break labels, borrowed labels; native shares a PDF, web opens print preview.

**FR-EXP-02 Excel timetable** — M — Implemented (pro and enterprise)
Behaviour: an editable workbook with the same content; refused on the free plan with an upgrade message.

**FR-EXP-03 JSON backup** — M — Implemented (FR-WS-04).

**FR-EXP-04 Failure leaves data intact** — M — Implemented
Behaviour: any export failure shall leave the draft and workspace unchanged and show an actionable message.

### 4.8 Subscription and quotas (FR-SUB)

**FR-SUB-01 Plan catalogue** — M — Implemented
Free Starter (0), Pro Department (20/month or 192/year), Mega University (99/month or 990/year); feature lists shall only include features that exist; roadmap items are marked unavailable.

**FR-SUB-02 Server-authoritative generation quota** — M — Implemented
Free: 5 lifetime runs; Pro: 100 per UTC day; Enterprise: unlimited. Only `/api/usage/generation/consume` increments; 403 with `TRIAL_LIMIT_REACHED` or `DAILY_LIMIT_REACHED` when exhausted.

**FR-SUB-03 Checkout** — M — Implemented
Checkout validates plan and interval against server-side price ids, creates a pending record only, never changes the tier.

**FR-SUB-04 Webhook provisioning** — M — Implemented
Signature verified over the raw body; paid, owned, allow-listed checkout grants access once; event ids are retained for idempotency; subscription updates affect only linked subscriptions; trialing keeps entitlement.

**FR-SUB-05 Customer portal** — S — Implemented
Portal sessions are created for accounts with a Stripe customer; the action is hidden otherwise.

**FR-SUB-06 No client-side entitlement** — M — Implemented
The client never fabricates a subscription when the server fails.

**FR-SUB-07 Plan quotas on data** — M — Implemented (client-side)
Free: 5 departments, semesters 1–8, 2 sections per semester, 100 courses, 100 teachers, 100 rooms, 200 assignments. Pro: 20 departments, semesters 1–14, 10 sections, 1000 courses, 200 teachers, 100 rooms, 2000 assignments. Enterprise: unlimited within schema limits (C-08). One table defines both layers (SDD §6.4).

### 4.9 Administration (FR-ADM)

**FR-ADM-01 Overview** — S — Implemented
Totals of users, organizations, active sessions, paid and locked users, plus per-user generation count and session count; readable only by the provisioned enterprise administrator.

**FR-ADM-02 User maintenance** — S — Implemented
Lock/unlock, role (viewer/editor/admin), tier, reset generation usage, revoke sessions; locking revokes sessions; the protected administrator cannot be modified.

**FR-ADM-03 Authorization** — M — Implemented
Admin routes return 401 without a session and 403 (`ADMIN_REQUIRED`) for non-administrators.

### 4.10 Navigation, onboarding and feedback (FR-NAV)

**FR-NAV-01 Deep-linkable routes** — M — Implemented
Landing, contact, welcome, auth, enroll, pricing, search, admin, tabs (workspace, generate, timetable, settings), resource registers and the import flow are routes; unknown resource routes redirect to the workspace; browser Back, Android Back and iOS swipe-back behave predictably without discarding in-memory edits.

**FR-NAV-02 Route guards** — M — Implemented
Tabs require an authenticated viewer; editors and generation require `editor`; Excel import requires a pro editor; guards redirect from an effect, never during render; guards protect the interface only, the server authorizes API calls.

**FR-NAV-03 Onboarding** — S — Implemented
Four slides shown once, skippable, with accessible progress text.

**FR-NAV-04 Preferences** — S — Implemented
System/light/dark theme and haptics persist separately from workspaces.

**FR-NAV-05 Feedback** — M — Implemented
Skeletons during hydration, accessible toasts with optional undo, pull-to-refresh from local storage, keyboard avoidance, an error boundary with retry that never deletes saved data.

**FR-NAV-06 Responsive shell** — M — Implemented
Bottom tabs on phones; a left rail on web at ≥ 1024 px; content width capped at 960 px on wide screens.

### 4.11 Deployment (FR-DEP)

**FR-DEP-01 Static web export** — M — Implemented
`expo export --platform web` produces a static site under base path `/timetable`.

**FR-DEP-02 Combined server** — M — Implemented
The Node server serves the static export with SPA fallback, security headers, CORS for configured origins, and the `/api/*` routes; `/api/health` reports status.

**FR-DEP-03 Container image** — M — Implemented
Multi-stage Node 22 Alpine image, non-root user, only server runtime dependencies, healthcheck on `/api/health`, persistent volume for the database.

**FR-DEP-04 Continuous integration** — M — New 1.1 (D-15)
Every push and pull request shall run typecheck, the test suites and the web export; the Pages deployment shall run only after those checks pass.

**FR-DEP-05 Hosted API requirement** — M — Implemented
The Pages workflow shall fail unless `EXPO_PUBLIC_API_URL` is an `https://` origin; the client shall show an actionable "API not configured" message if a native build lacks it.

## 5. Non-functional requirements

### 5.1 Security (NFR-SEC)

| ID | Requirement | Verification |
| --- | --- | --- |
| NFR-SEC-01 | Protected API routes shall reject requests without a valid, unrevoked session (401) — invariant INV-AUTH-001. | server tests, manual probe |
| NFR-SEC-02 | Roles and tiers are authoritative only on the server; client guards are UX — INV-AUTH-002. | code review, admin route tests |
| NFR-SEC-03 | Production shall require `AUTH_JWT_SECRET` ≥ 32 bytes and `AUTH_DB_ENCRYPTION_KEY`; startup fails otherwise. | `authTokens.test.js`, compose `:?` guards |
| NFR-SEC-04 | Passwords: PBKDF2-SHA512, 210 000 iterations, 128-character maximum; constant-time comparison. | `authHardening.test.js` |
| NFR-SEC-05 | Tokens on web live in memory with `sessionStorage` fallback, never `localStorage`; native uses secure store. | source-contract test |
| NFR-SEC-06 | Security headers (CSP, HSTS, frame-ancestors none, nosniff, referrer policy, permissions policy) on every response from the Node server. | header test |
| NFR-SEC-07 | Request bodies are limited (1 MB JSON) and JSON parse errors return 400. | server test |
| NFR-SEC-08 | No secret or `.env` file is tracked; `.env.example` holds names only. | `git ls-files` check in CI |

### 5.2 Privacy (NFR-PRIV)

| ID | Requirement |
| --- | --- |
| NFR-PRIV-01 | Workspace content (staff names, courses, rooms, timetables) never leaves the device except by explicit export; the API carries only account, session, usage and billing data. |
| NFR-PRIV-02 | Logs on client and server never contain passwords, tokens, workspace content or staff names. |
| NFR-PRIV-03 | The bundled snapshot is visible only to the provisioned organization account and is labelled with its assumptions (D-14). |
| NFR-PRIV-04 | Account deletion removes all server records of the user (FR-ACC-06). |

### 5.3 Accessibility (NFR-A11Y)

| ID | Requirement |
| --- | --- |
| NFR-A11Y-01 | WCAG 2.2 AA contrast for text and interactive states in light and dark themes. |
| NFR-A11Y-02 | Minimum 44×44 dp targets; visible focus on web; full keyboard operation on web. |
| NFR-A11Y-03 | Every status uses text or icon in addition to colour; pills and banners carry text. |
| NFR-A11Y-04 | Progress, saving, errors and toasts are announced to assistive technology (`accessibilityRole`, live regions). |
| NFR-A11Y-05 | Pagination and disabled controls expose their state. |
| NFR-A11Y-06 | Layout reflows at 320 CSS pixels without horizontal scrolling except intentional chip bars. |

### 5.4 Performance (NFR-PERF)

| ID | Requirement | Target |
| --- | --- | --- |
| NFR-PERF-01 | A generation run completes or stops within the wall-clock budget. | ≤ 45 s default, configurable |
| NFR-PERF-02 | The UI thread is yielded at least every 1500 expanded search nodes. | progress visibly updates during an attempt |
| NFR-PERF-03 | Registers mount at most 10 summaries plus one editor. | existing |
| NFR-PERF-04 | Bundled snapshot departments AI, CIVIL, MDSWE and MECH generate within one attempt on a desktop CPU; EE and CS are documented as search-hard cases. | measured in the 2026-11-28 audit |
| NFR-PERF-05 | Server login hashing cost is bounded by the iteration count and rate limiter. | existing |

### 5.5 Reliability (NFR-REL)

| ID | Requirement |
| --- | --- |
| NFR-REL-01 | No save path can leave the stored workspace without either the previous or the new complete copy (FR-WS-02). |
| NFR-REL-02 | No load failure leads to silent overwrite (FR-WS-03). |
| NFR-REL-03 | A failed generation, import or export leaves the previous valid state intact. |
| NFR-REL-04 | The error boundary offers retry and does not clear storage. |
| NFR-REL-05 | The server's SQLite worker uses WAL, synchronous FULL and a busy timeout; backups are atomic (`VACUUM INTO`). |

### 5.6 Maintainability (NFR-MAINT)

| ID | Requirement |
| --- | --- |
| NFR-MAINT-01 | Domain logic (validation, capacity, generation, export models) has no React or platform imports and is unit-tested in Node. |
| NFR-MAINT-02 | Limits and policy constants are defined once and imported everywhere (SDD §6.4). |
| NFR-MAINT-03 | Every requirement maps to a module and a test in the traceability matrix; CI fails on test or type errors. |
| NFR-MAINT-04 | Documentation follows the lifecycle set in `docs/README.md`; each change updates the changelog. |
| NFR-MAINT-05 | Repository hygiene: consistent LF line endings, `.editorconfig`, no generated artifacts or stale status files tracked. |

### 5.7 Portability (NFR-PORT)

| ID | Requirement |
| --- | --- |
| NFR-PORT-01 | One codebase for iOS, Android and web via platform-specific adapter files (`*.web.ts`). |
| NFR-PORT-02 | The web build runs from any static host under `/timetable` with an HTTPS API origin. |
| NFR-PORT-03 | The server runs as a single container with a volume; no OS-specific paths. |

### 5.8 Usability and messaging (NFR-USE)

| ID | Requirement |
| --- | --- |
| NFR-USE-01 | Every blocking message names the resource (course code, teacher, room, semester), the rule and the next action; no "something went wrong" without detail. |
| NFR-USE-02 | Terminology: match the academic vocabulary (department, semester, section, course, teacher, room, lab, teaching day); avoid implementation terms in primary copy. |
| NFR-USE-03 | Disabled primary actions are accompanied by the reason. |
| NFR-USE-04 | The product never implies that a timetable is final or institutionally approved; it is a reviewed draft. |

## 6. Data requirements

### 6.1 Workspace schema (version 1)

Defined in `src/domain/types.ts`: Department, Semester (number, active, activeWeekdays), Section (studentCount), Course (type, sessionHours, sessionsPerWeek), Teacher (schedulingType, preference window and priority, maxDailyHours), Assignment (teacher, course, semester, optional section, role), Room (type, capacity, borrowable, allow-list), DaySettings, GenerationResult (seed, generatedAt, attempts, sessions, warnings, departmentIds, fingerprint), generationSignatures, sourceInfo. Any schema change increments `schemaVersion` and ships a migration (FR-WS-06 pattern).

### 6.2 Limits table (single source of truth)

| Collection | Schema limit (all plans) | Free | Pro | Enterprise |
| --- | ---: | ---: | ---: | ---: |
| Departments | 50 | 5 | 20 | unlimited |
| Semesters | 700 | numbers 1–8, 8 per dept | numbers 1–14, 14 per dept | unlimited |
| Sections | 1400 | 2 per semester | 10 per semester | unlimited |
| Courses | 3000 | 100 | 1000 | unlimited |
| Teachers | 2000 | 100 | 200 | unlimited |
| Rooms and labs | 2000 | 100 | 100 | unlimited |
| Assignments | 10000 | 200 | 2000 | unlimited |
| Arrangement fingerprints | 5000 | 5000 | 5000 | 5000 |
| Generation runs | — | 5 lifetime | 100 per UTC day | unlimited |

### 6.3 Server data

Users (credentials, role, tier, organization, usage counters, lock), refresh sessions (digest, expiry, revocation), organizations, subscriptions, pending checkouts, processed Stripe events; AES-256-GCM encrypted at rest; see `docs/operations/security.md`.

## 7. Verification and acceptance

| Level | Scope | Command |
| --- | --- | --- |
| Static | TypeScript strict | `pnpm run typecheck` |
| Unit | domain, auth, security, subscription, storage adapters | `pnpm test` (compiles to `.test-build`, runs `node --test`) |
| Server | auth, tokens, quota, rate limit, billing, database | `pnpm run test:server` (included in `pnpm test`) |
| Build | web export | `pnpm run build:web` |
| CI | all of the above on push and pull request | `.github/workflows/ci.yml` |
| Manual | device and browser journeys A–D of the UI spec | release checklist in `05-implementation-plan.md` |

Release acceptance for 1.1: every **M** requirement marked Implemented, Changed 1.1 or New 1.1 has passing verification listed in the traceability matrix; every Deferred item has an owner in the clarification record; CI is green on `main`.

## 8. Traceability to v1 identifiers

| v1 (functional-requirements.md) | v2 |
| --- | --- |
| FR-TTM-001 | FR-WS-01, FR-WS-02, FR-WS-03 |
| FR-TTM-002 | FR-WS-04 |
| FR-TTM-003 | FR-RES-01, FR-RES-02 |
| FR-TTM-004 | FR-GEN-02, FR-GEN-03 |
| FR-TTM-005 | FR-GEN-04, FR-GEN-11 |
| FR-TTM-006 | FR-GEN-05 |
| FR-TTM-007 | FR-TT-01, FR-TT-02, FR-TT-03 |
| FR-TTM-008 | FR-EXP-01 |
| FR-TTM-009 | FR-WS-06, NFR-PRIV-03 |
| FR-TTM-010 | FR-NAV-01, FR-RES-03 |
| FR-TTM-011 | FR-GEN-07 |
| FR-TTM-012 | FR-WS-06 |
| FR-TTM-013 | FR-RES-04 |
| FR-TTM-014 | FR-TT-01 |
| FR-TTM-015 | FR-NAV-05, NFR-USE-01…04 |
| FR-TTM-016 | FR-DEP-01, FR-DEP-05 |
| FR-TTM-017 | FR-NAV-01 |
| FR-TTM-018 | FR-NAV-03, FR-NAV-04 |
| FR-TTM-019 | FR-NAV-05 |
| NFR-TTM-001 | NFR-PRIV-01 (generation now needs the quota API, D-06) |
| NFR-TTM-002, 008 | NFR-A11Y-02, NFR-A11Y-03 |
| NFR-TTM-003 | FR-GEN-08, NFR-PERF-01, NFR-PERF-02 |
| NFR-TTM-004 | FR-RES-05 |
| NFR-TTM-005 | NFR-A11Y-06 |
| NFR-TTM-006 | NFR-PRIV-03, A-02 |
| NFR-TTM-007 | NFR-PERF-03 |
| NFR-TTM-009 | superseded by D-06 |
| NFR-TTM-010 | NFR-MAINT-01, UI spec §5 |
| NFR-TTM-011 | NFR-PRIV-01, FR-WS-04 |
