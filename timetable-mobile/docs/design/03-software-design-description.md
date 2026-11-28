# Software Design Description — irid.ai Timetable

| Field | Value |
| --- | --- |
| Document | 03 — Software Design Description (SDD) |
| Version | 2.0 for release 1.1 |
| Date | 2026-11-28 |
| Inputs | [SRS 2.0](../requirements/02-software-requirements-specification.md), clarification decisions D-01…D-15 |
| Downstream | [04 UI design](04-ui-design-specification.md), [05 implementation plan](../engineering/05-implementation-plan.md), [06 traceability](../engineering/06-traceability-matrix.md) |

Every design element cites the requirement it satisfies. Elements marked **(1.1)** are changed or new in this release; the implementation plan lists them as work items.

## 1. Architectural overview

### 1.1 Layers

```mermaid
flowchart TB
  subgraph Client["Expo client (one codebase; *.web.ts adapters for the browser)"]
    Routes["app/ — Expo Router routes and guards"] --> Screens["src/screens, src/marketing, src/admin, src/subscription — screens"]
    Screens --> Providers["src/state — Workspace, Notification, Preferences; src/auth — AuthProvider; src/subscription — SubscriptionProvider"]
    Providers --> Domain["src/domain — types, validation, capacity, generator, export models, workbook parsing (pure TypeScript, no React)"]
    Providers --> Storage["src/storage — workspace store, preferences, import/export adapters (native + web)"]
    Providers --> Services["src/auth/authService, src/subscription/subscriptionService, src/admin/adminService — HTTP clients"]
    Screens --> Components["src/components — primitives, feedback, navigation, layout; src/theme tokens"]
  end
  Services -->|HTTPS JSON| Server["server.js — request router"]
  Server --> ServerModules["server/ — authTokens, authValidation, generationQuota, rateLimiter, stripeBilling, database + databaseWorker"]
  ServerModules --> SQLite[(SQLite, AES-256-GCM payloads)]
  ServerModules --> Stripe[Stripe]
  Server --> Dist["dist/ — static web export served under /timetable"]
```

Design rules (NFR-MAINT-01): `src/domain` imports nothing from React, Expo or the browser; screens never touch storage directly, they go through providers; platform differences live in `*.web.ts` twins with identical exports.

### 1.2 Runtime topology

| Deployment | Client | Server |
| --- | --- | --- |
| Native app (Expo Go, store builds) | device, `EXPO_PUBLIC_API_URL` baked at build time | any HTTPS origin running `server.js` |
| Combined container | `dist/` served by `server.js` | same process, port 3000, behind nginx (TLS, rate zones) |
| GitHub Pages | static `dist/` | separate HTTPS API origin with CORS for the Pages origin |

## 2. Module design — client

### 2.1 Routes and guards (FR-NAV-01, FR-NAV-02)

`app/_layout.tsx` composes providers in this order: SafeArea → Auth → Subscription → Preferences → Notification → Workspace → ErrorBoundary → Navigator. The navigator renders a `LoadingScreen` until preferences and workspace hydration finish. Tabs (`app/(tabs)/_layout.tsx`) are wrapped in `AuthGuard`; editors and generation add `minimumRole="editor"`; Excel import adds `minimumTier="pro"`. `app/resource/[page].tsx` validates the page name and redirects unknown pages to the workspace.

### 2.2 WorkspaceProvider (FR-WS-*)

State: `workspace`, `savedWorkspace`, `dataSource`, `loading`, `saving`, `refreshing`, `dirty`, `canUndo`, **(1.1)** `loadState: { status: 'ready' | 'recovering'; reason?: string; recoveryKey?: string; notices: string[] }`.

Operations: `update(recipe, description)` keeps one undo level and marks dirty; `save(value?)` checks plan quotas then calls the store; `reload()`; `importJson()`; `exportJson()`; `restoreSource()`; `loadSample()`; **(1.1)** `exportRecoveryCopy()`, `resetAfterLoadFailure()`.

**(1.1) Load algorithm** (FR-WS-03, D-05):

```text
hydrate():
  if no signed-in user: show empty, status ready
  try:
    { workspace, notices } = store.load(source, fallback, ownerKey)   // lenient: invalid draft dropped
    set workspace/saved/dirty=false; loadState = ready + notices
    for each notice: toast(warning)
  catch error:
    recoveryKey = store.quarantine(source, ownerKey)   // preserves damaged copy; may be null when nothing stored
    set workspace = fallback(); loadState = { status: 'recovering', reason, recoveryKey, notices: [] }
    toast(error, 'Saving is disabled until you export, retry or reset.')
save():
  if loadState.status === 'recovering': refuse with the same message (no write)
resetAfterLoadFailure():
  confirm → store.save(fallback(), …) → loadState = ready
exportRecoveryCopy():
  store.exportRecovered(recoveryKey)  // shares/downloads the raw damaged text
```

### 2.3 Workspace store adapters (FR-WS-01…03, FR-WS-09)

`src/storage/workspaceStorage.ts` (native, expo-file-system) and `workspaceStorage.web.ts` (browser `localStorage`) export the same interface:

```ts
interface WorkspaceStore {
  loadWorkspace(source, fallback, ownerKey): Promise<{ workspace: Workspace; notices: string[] }>; // (1.1) shape
  saveWorkspace(workspace, source, ownerKey): Promise<Workspace>;
  quarantineWorkspace(source, ownerKey): Promise<string | null>;        // (1.1)
  readRecoveredWorkspace(recoveryKey): Promise<string | null>;         // (1.1)
  importWorkspace(): Promise<Workspace | null>;
  exportWorkspace(workspace): Promise<void>;
}
```

Key and path scheme: `iridai-timetable-<safeOwner>-<source>` (primary), `…-backup` (previous copy during a save), **(1.1)** `…-recovery-<ISO timestamp>` (quarantined damaged copy). `safeOwner` strips everything except `[A-Za-z0-9_-]`.

Save protocol (FR-WS-02, NFR-REL-01): write temporary → move/keep previous as backup → move temporary into place → delete backup; on failure move backup back. The web adapter writes the backup key before overwriting and restores it on exception.

Load protocol **(1.1)**: parse JSON → `restoreWorkspace()` (lenient sanitizer, §3.3) → organization snapshot migration → return `{ workspace, notices }`. A `SyntaxError` becomes the message "The saved workspace JSON is damaged…"; the provider then quarantines.

Design hook for the deferred server store (D-04): a third implementation of `WorkspaceStore` backed by HTTP can be added without screen changes; `updatedAt` already provides the optimistic-concurrency token.

### 2.4 Screens

| Screen | Module | Responsibilities (SRS) |
| --- | --- | --- |
| Workspace hub and registers | `src/screens/SetupScreen.tsx` | FR-RES-01…05, FR-RES-08 badge, FR-WS-04/07 actions, **(1.1)** recovery banner and actions |
| Generate | `src/screens/GenerateScreen.tsx` | FR-GEN-01…03, 08–12, **(1.1)** quota ordering, cause-grouped diagnostics, inactive-semester note, stale-draft banner |
| Timetable | `src/screens/TimetableScreen.tsx` | FR-TT-01…07, **(1.1)** stale-draft state, room occupancy view |
| Excel import | `src/screens/AcademicImportScreen.tsx` | FR-IMP-01…05 |
| Settings | `src/screens/settings/SettingsScreen.tsx` | FR-NAV-04, FR-WS-04/07, account actions, **(1.1)** recovery actions |
| Auth, Enroll, Pricing, Admin, Landing, Contact, Welcome, Search | respective modules | FR-ACC, FR-SUB, FR-ADM, FR-NAV-03, FR-RES-07 |

### 2.5 Components and tokens

`src/theme.ts` defines adaptive colour tokens (CSS variables on web, `DynamicColorIOS` on iOS, light values on Android), spacing (4/8/16/24/32/48), radius (6/8/12/16/pill) and the type scale (display 28/34, title 18/24, body 15/22, label 13/18, caption 12/16). `src/components/ui.tsx` is a barrel over primitives (Button, Card, Field, Select, StatusPill), feedback (Banner, EmptyState, Toast, Skeleton), navigation (ChipBar, Pagination, SearchField) and layout (PageIntro, SectionTitle). The UI specification documents variants and states.

## 3. Domain design

### 3.1 Types (SRS §6.1)

Unchanged for 1.1 except two additive, optional fields: `Diagnostic.cause?: 'data' | 'capacity' | 'search-exhausted' | 'quota' | 'connectivity'` and `GenerationResult.searchMillis?: number`. Optional fields keep schema version 1 and backwards-compatible JSON.

### 3.2 Scope resolution **(1.1)** (FR-RES-08, FR-GEN-04)

A single helper `scheduledAssignments(workspace, departmentIds?)` returns the assignments whose semester is active and (if given) in the selected departments. It is the only place that decides what is "in scope" and is used by the generator's task builder, the validator's expected-tuple builder, the capacity estimator and the Generate screen's expected-session count. This removes the three divergent copies that existed in 1.0.

### 3.3 Validation

`validateWorkspace(workspace)` (FR-RES-02) keeps the 1.0 field rules and adds **(1.1)**:
- semester has assignments with `sectionId = ''` but no sections → `{ kind: 'semester', cause: 'data', message: 'Semester N of DEPT has course assignments for all sections but no sections. Add a section or mark the semester inactive.' }`;
- active semester with sections and courses at its level but no assignments → warning-level readiness note (not blocking) surfaced on the Generate screen as "N semester(s) in scope have no assignments and will produce no sessions".

`validateSessions(workspace, sessions, departmentIds?)` (FR-GEN-04, FR-GEN-05) **(1.1)** replaces the count comparison by an identity comparison:

```text
required  = multiset of key(assignment.id, sectionId, occurrence) for scheduledAssignments(scope)
            with payload { teacherId, courseId, durationMinutes }
delivered = multiset of key(session.assignmentId, section, occurrence-by-order) …
for each required key not delivered → 'COURSE for section S is missing N of its weekly sessions.'
for each delivered key not required  → 'Session … does not belong to any scheduled assignment in scope.'
for each delivered session whose teacher/course/duration differ from the assignment → '… does not match its assignment (teacher, course or duration changed).'
```

Occurrences are matched by sorting a (assignment, section) group's sessions by day and start, so edits that move a session do not break identity. The pairwise overlap, room, calendar, break, visiting-teacher, daily-limit and once-per-day rules are unchanged.

`sanitizeWorkspace(value)` keeps strict semantics for imports (FR-WS-04). **(1.1)** `restoreWorkspace(value): { workspace, notices }` applies the same structural checks but, when the stored draft fails `validateSessions`, sets `generation = null`, drops only that draft's fingerprint, and returns a notice: "The saved timetable no longer matched the saved data and was removed. Your resources are intact. Generate again when ready." (FR-WS-03).

### 3.4 Capacity estimate **(1.1)** (FR-GEN-03)

```text
for each selected department D, type T in {lecture, lab}:
  demand(D,T)   = Σ sessionHours × sessionsPerWeek × sectionCount over scheduledAssignments(D) with course.type = T
  days(D,T)     = |∪ activeWeekdays of active semesters of D that have such assignments|
  packing       = smallest session duration among those assignments (default 30 min)
  hoursPerRoomDay = floor(morning/packing)·packing + floor(afternoon/packing)·packing  (minutes → hours)
  home(D,T)     = |rooms of D with type T| × hoursPerRoomDay × days(D,T)
  shared(D,T)   = |rooms not of D, type T, usable by D| × hoursPerRoomDay × days(D,T)
  shortage(D,T) = max(0, demand − home − shared)
pooled row per type T (only when ≥ 2 selected departments share a room):
  demandPool(T) = Σ over selected D of max(0, demand(D,T) − home(D,T))   // overflow that needs shared rooms
  supplyPool(T) = Σ over shared rooms R of type T usable by any selected D of hoursPerRoomDay × days(R)
                  where days(R) = |∪ active weekdays of the departments that may use R|
  shortagePool(T) = max(0, demandPool − supplyPool)
teacher rows:
  for each teacher with assignments in scope: weeklyHours = Σ hours; available = maxDailyHours × |∪ active weekdays of the semesters taught|
  shortage = max(0, weeklyHours − available)
```

All rows carry `estimate: true`; the Generate screen labels the section "Capacity estimate" and blocks on any shortage.

### 3.5 Generator **(1.1)** (FR-GEN-06…11)

Algorithm: seeded depth-first search over tasks (one per required tuple), tasks ordered by fewest compatible rooms then longest duration; for each task the candidate list is every (weekday, 30-minute start, compatible room) that passes the hard rules against sessions placed so far, scored by home room (0 / 100), section compactness (gap penalty), teacher preference (priority weight × 10) and a seeded jitter; the best 80 candidates are tried in order. Each attempt uses a fresh seed; a complete attempt is independently validated and fingerprinted; seen fingerprints are rejected.

Changes in 1.1:
- **Cooperative yielding (FR-GEN-08, NFR-PERF-02):** the recursive search becomes `async`; every `YIELD_EVERY_NODES = 1500` expanded nodes it awaits a macrotask (`setTimeout 0`) so the progress bar renders and the UI remains interactive.
- **Wall-clock budget (FR-GEN-08, NFR-PERF-01):** `options.maxMillis` (default 45 000) is checked at every yield and between attempts; exceeding it stops the run with `cause: 'search-exhausted'`.
- **Progress payload:** `onProgress({ attempt, attempts, elapsedMillis, budgetMillis, nodes })`.
- **Diagnostics with cause (FR-GEN-09):** data issues → `data`; no compatible room → `capacity`; search ended without a complete draft → `search-exhausted` with the message: "No complete arrangement was found within N attempts and S seconds; this is not proof that none exists. Try fewer departments in one run, more active weekdays or a longer teaching day, or more compatible rooms or borrowing grants."; the deepest failing task is still named ("COURSE for section S was the hardest to place").
- **Scope (FR-RES-08):** tasks come from `scheduledAssignments`, so inactive semesters are skipped.

Complexity and bounds are unchanged (attempts × 120 000 nodes), so the 1.0 feasibility on the sample and on AI/CIVIL/MDSWE/MECH is preserved; the regression tests pin them.

### 3.6 Generation flow in the screen **(1.1)** (FR-GEN-10)

```mermaid
sequenceDiagram
  participant U as Coordinator
  participant G as GenerateScreen
  participant Q as Quota API
  participant E as Engine
  participant S as WorkspaceProvider
  U->>G: Generate
  G->>Q: GET /api/usage/generation
  alt no allowance left
    G-->>U: quota message, nothing searched
  else
    G->>E: generateTimetable(scope, exclusions, budget, onProgress)
    E-->>G: result or diagnostics
    alt no result
      G-->>U: cause-grouped diagnostics; previous draft kept
    else
      G->>Q: POST /api/usage/generation/consume
      alt consume fails (403 / network)
        G-->>U: "Nothing was saved and no allowance was spent."; result discarded
      else
        G->>S: update + save(draft, fingerprints)
        G-->>U: success, open timetable
      end
    end
  end
```

Trade-off accepted: a client that never calls `consume` could use the local engine for free. This was already true in 1.0 (the engine runs on the device); the server cannot verify a local search, so the ordering change costs no security and removes the user-visible unfairness (D-06).

### 3.7 Stale-draft detection **(1.1)** (FR-RES-06, FR-TT-05)

A memoized selector `draftValidity(workspace) = workspace.generation ? validateSessions(workspace, generation.sessions, generation.departmentIds) : []` is computed in the Timetable and Generate screens from the current workspace, so any edit to resources or the teaching day is reflected immediately. Issues render as a danger pill with the count, the first three messages and a "Generate again" action. Export remains possible; the warning is visible above the export buttons.

### 3.8 Room occupancy view **(1.1)** (FR-TT-06)

`TimetableScreen` gains a view-mode chip bar: "Class groups" (existing) and "Rooms". In Rooms mode the group chips list rooms that appear in the draft (code · owner department), the weekday chips stay, and each session card shows the borrowing class group and a "Borrowed by DEPT" pill when the session's semester department differs from the room owner. Free slots are visible as gaps in the chronological list; the agenda header shows "N of M teaching blocks used".

## 4. Module design — server

### 4.1 Request pipeline

`server.js` creates one HTTP server: OPTIONS preflight with origin allow-list → `/api/health` → everything else inside `database.transaction(db => …)` (snapshot read-modify-write; single-instance constraint, QA-013) → route matching by `pathname` and `method` → static files with SPA fallback under `/timetable`. Every JSON response sets `Cache-Control: no-store` and `X-Content-Type-Options: nosniff`; HTML responses carry the CSP and the other security headers (NFR-SEC-06).

### 4.2 Modules

| Module | Responsibility | Requirements |
| --- | --- | --- |
| `server/authTokens.js` | HS256 JWT issue/verify (issuer, audience, 15-minute expiry), refresh rotation with family revocation, digest-only storage, secret policy | FR-ACC-03, NFR-SEC-03 |
| `server/authValidation.js` | email normalization and validation, display-name and password policy, hashable check | FR-ACC-01 |
| `server/rateLimiter.js` | sliding-window counters keyed by client IP (proxy-aware) and email, pruning and caps | FR-ACC-02, QA-014 |
| `server/generationQuota.js` | tier limits, UTC-day reset for pro, consume/reset | FR-SUB-02 |
| `server/stripeBilling.js` | checkout session creation against allow-listed price ids, webhook signature verification, idempotent provisioning, portal sessions | FR-SUB-03…05 |
| `server/database.js`, `databaseWorker.js` | SQLite in a worker thread, WAL, synchronous FULL, busy timeout, AES-256-GCM record encryption, `VACUUM INTO` backups, 0o700/0o600 permissions | NFR-REL-05, §6.3 |

### 4.3 Route table

Authoritative list in `docs/operations/api-contracts.md`. Summary: `POST /api/auth/register|login|logout|refresh|enroll`, `GET /api/auth/profile`, `DELETE /api/auth/account`, `GET /api/subscription`, `POST /api/subscription/checkout|portal|webhook`, `GET /api/usage/generation`, `POST /api/usage/generation/consume`, `GET /api/admin/overview`, `PATCH /api/admin/users/:id`, `GET /api/health`.

## 5. State machines

### 5.1 Workspace persistence **(1.1)**

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Ready: load ok (notices may be shown)
  Loading --> Ready: invalid draft dropped, resources kept
  Loading --> Recovering: unreadable (quarantined as …-recovery-<ts>)
  Ready --> Editing: update()
  Editing --> Ready: save ok (backup rotated)
  Editing --> Editing: save failed (previous copy intact)
  Editing --> Ready: undo / reload
  Recovering --> Recovering: save refused, export recovery copy, retry fails
  Recovering --> Ready: retry succeeds
  Recovering --> Ready: reset confirmed (fallback saved; recovery copy kept)
```

Forbidden: `Recovering --> write primary copy` without reset confirmation; `Loading --> Ready` with an empty workspace while a stored copy exists.

### 5.2 Generation **(1.1)**

`idle → checkingAllowance → (blocked:quota | searching) → (failed:cause | validated) → consuming → (failed:quota|connectivity, nothing saved | saving) → saved`. Progress events only occur in `searching`. The previous draft is replaced only in `saving`.

### 5.3 Authentication session

`signedOut → authenticating → authenticated(access valid) → refreshing (2 min before expiry) → authenticated | signedOut(refresh rejected)`; `signedOut` clears device credentials after the server revocation call returns or fails.

## 6. Data design

### 6.1 Storage keys and files

| Store | Native path (document directory) | Web key |
| --- | --- | --- |
| Workspace | `iridai-timetable-<owner>-<source>.json` | `iridai-timetable-<owner>-<source>` |
| Save backup | `….json.backup` | `…-backup` |
| Recovery copy **(1.1)** | `….json.recovery-<ts>` | `…-recovery-<ts>` |
| Mode (legacy, unused for routing) | `iridai-timetable-<owner>-mode.json` | `…-mode` |
| Preferences | `preferenceStorage` adapters | same |

### 6.2 Server tables (encrypted payloads)

`users`, `refreshSessions`, `organizations`, `subscriptions`, `pendingCheckouts`, `processedStripeEvents` — see `docs/operations/security.md` for field-level detail and key management.

### 6.3 Snapshot migration

`migrateOrganizationWorkspace(stored, bundled)` compares `sourceInfo.snapshotRevision`; a mismatch clears `generation` and `generationSignatures`, adopts the bundled `sourceInfo` and stamps `updatedAt` (FR-WS-06).

### 6.4 Single source of limits **(1.1)** (NFR-MAINT-02, D-07)

`src/config/constants.ts` holds `DLP_POLICY.MAX_RECORDS` (schema limits) and `TIER_LIMITS` (plan quotas). `sanitizeWorkspace`/`restoreWorkspace` import the schema limits from there instead of a local literal; a test asserts the two tables match the SRS §6.2 values.

## 7. Error handling and messages

| Layer | Pattern |
| --- | --- |
| Domain | returns `Diagnostic[]` (kind, recordId, cause, message); never throws for user data except the sanitizer on structural failure |
| Providers | catch, toast with the message, keep previous state; recovery state for load failures |
| Screens | banners grouped by cause; disabled actions explain why (NFR-USE-03) |
| HTTP clients | surface server `message`; map `Failed to fetch` to a connectivity message; never fabricate state (FR-ACC-08) |
| Server | `{ code?, message }`, correct status codes, `console.error` without credentials or bodies (NFR-PRIV-02) |

Message style (NFR-USE-01): `<record> <rule>. <action>.` — for example "CS-204L for section B is missing 1 of its weekly sessions. Generate again or edit the draft."

## 8. Security design

Threats and controls are detailed in `docs/operations/security.md`. Design-level decisions: fail-closed clients; server-side authority for identity, role, tier and usage; short-lived access tokens with rotated refresh tokens; encrypted-at-rest account database; strict CSP and frame denial; reserved account provisioned from environment only; no workspace content on the server (privacy by architecture).

## 9. Deployment design

Multi-stage Dockerfile: build stage installs the pnpm workspace, exports the web app and deploys only the server package's production dependencies to `/runtime`; runtime stage copies `dist/`, `server.js` and `/runtime` into a non-root image with a healthcheck on `/api/health` and a volume at `/app/server-data`. docker-compose requires `AUTH_JWT_SECRET`, `AUTH_DB_ENCRYPTION_KEY` and `UET_MARDAN_PASSWORD` (`:?` guards). nginx terminates TLS and applies rate zones. GitHub Actions: `ci.yml` **(1.1)** runs typecheck, tests and the web export on every push and pull request; `deploy-pages.yml` additionally verifies the HTTPS API variable and publishes `dist/`.

## 10. Test design

| Suite | Location | Covers |
| --- | --- | --- |
| Domain | `src/domain/__tests__` | validation (incl. identity completeness, inactive semesters, zero-section semester), capacity (active days, pooled rows, teachers), generator (budget, yielding, scope, regression on bundled departments), exports, pagination, workbook |
| Storage **(1.1)** | `src/storage/__tests__` | web adapter: lenient load drops invalid draft, damaged JSON quarantine, save refused semantics are provider-level (source-contract) |
| Screen contracts **(1.1)** | `src/screens/__tests__` | source-contract tests: quota call order, stale-draft banner, room view, recovery actions |
| Auth, security, subscription | existing `__tests__` | RBAC, token decoding, DLP, input validation, plans and quotas |
| Server | `server/__tests__` | tokens, validation, lockout, quota, rate limiter, billing, database |

Compile target for Node tests: `tsconfig.tests.json` includes `src/domain/**`, `src/storage/__tests__/**`, `src/screens/__tests__/**`, and the existing auth/security/subscription tests; `.tsx` files are excluded, so screen tests read source text rather than render.

## 11. Design decisions log

| ID | Decision | Alternatives considered | Rationale |
| --- | --- | --- | --- |
| DD-01 | Lenient restore on load, strict sanitize on import | always strict; always lenient | import is a deliberate act where rejection is informative; load must never lose data (D-05) |
| DD-02 | Quarantine instead of overwrite | overwrite with toast; refuse to start | preserves evidence and user data; app stays usable |
| DD-03 | Consume allowance after success | before search (1.0); reserve/confirm protocol | simplest honest rule; no security regression (§3.6) |
| DD-04 | Async recursion with periodic macrotask yields | web worker; iterative search | works on native and web without worker plumbing; measured overhead small against 120 000-node attempts |
| DD-05 | Identity multiset for completeness | count only (1.0) | detects dropped semesters and tampered drafts |
| DD-06 | Stale draft kept and flagged, not deleted | delete on any edit | keeps user work; makes invalidity visible |
| DD-07 | Room occupancy as a view mode of the Timetable screen | separate route | reuses chips, cards and day selection |
| DD-08 | Keep Mon–Fri and 3-hour labs | configurable calendar | owner decision pending (D-11); documented in UI |
