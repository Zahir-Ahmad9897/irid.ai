# irid.ai repository audit

**Audit date:** 2026-09-12  
**Scope:** repository source, configuration, documentation, tests, notebook, and static assets  
**Evidence standard:** `IMPLEMENTED` means the code path exists and has relevant verification evidence. Findings record the pre-implementation audit snapshot; the bounded Phase 1 slice completed afterward is recorded below. A rendered UI, live database, camera, and model inference were not available during this audit, so those behaviors are not marked end-to-end verified.

> **Historical snapshot — not the current implementation status.** This audit records
> the repository as it existed on 2026-09-12. Several findings below have since been
> resolved or materially redesigned: identity list/delete methods exist, vectors are
> stored in tenant-filtered Qdrant rather than a FAISS/JSON pair, PostgreSQL/Qdrant
> enrollment and deletion recovery is implemented, public organization signup remains
> banned/pending with suspended entitlements until super-admin review, and recognition
> uses a server-owned threshold. See `docs/IMPLEMENTATION_STATUS.md` and executable tests
> for the current checkpoint. Deployment-specific biometric calibration remains an open
> validation requirement; similarity is not claimed to be a calibrated probability.

## Executive decision

irid.ai is an early-stage three-service biometric identification application, not yet an enterprise platform. Its strongest foundations are the separation of authentication from inference, PostgreSQL-backed auth/operational logs, a browser-side transient image pipeline, an ONNX/FAISS recognition core, and a coherent emerging “Ink & Brass” visual direction. Its most important risks are correctness and evidence integrity, not visual polish.

The first implementation phase must be **P0 correctness and gallery integrity**:

1. restore the broken identity list/delete contract;
2. make FAISS index and name-map persistence crash-resistant and validate their invariant on load;
3. stop fabricating audit entries in the client;
4. repair and expand gallery regression tests;
5. define consistent errors for these operations.

This is deliberately smaller than a PostgreSQL biometric-store migration. PostgreSQL should become the system of record for identity metadata and operation state, but the storage model (vector type, encryption, tenancy, retention, and migration) needs an explicit design before implementation.

### Phase 1 implementation addendum

The first bounded slice is complete:

- `get_identities()` and admin-routed `delete_identity()` now operate on the FAISS/name pair.
- List, recognition, save, and mutation paths enforce vector/name cardinality and dimension checks.
- Mutations are constructed separately and do not replace live in-memory state until validated persistence succeeds.
- Writes use validated temporary files, retain the prior pair as a backup, roll back ordinary replacement failures, and fail closed or recover from a complete backup at startup. A first-write process crash can still require operator recovery; a single atomic generation manifest remains the stronger Phase 2 design.
- Identity deletion removes every target sample while preserving other vector positions.
- The identity page reloads identities and audit rows from the server instead of fabricating a local audit record.
- Regression tests were added for grouping, deletion alignment, failed-persistence memory state, and cardinality mismatch. They are collected but cannot execute in the current local Python environment because OpenCV is not installed.

## 1. Current architecture map

```mermaid
flowchart LR
  U[Operator browser] -->|HTTPS /| FE[React 18 + Vite SPA]
  FE -->|cookie/session requests| NX[Nginx]
  FE -->|Bearer JWT + JSON/base64 or multipart| NX
  NX -->|/api/auth/*| AUTH[Express + Better Auth]
  NX -->|/api/*| API[FastAPI]
  AUTH -->|users, sessions, keys| PG[(PostgreSQL 16)]
  API -->|recognition + audit logs| PG
  API --> REC[FaceRecognizer]
  REC --> DET[InsightFace SCRFD]
  REC --> ONNX[ArcFace ONNX Runtime]
  REC --> IDX[(FAISS index + JSON names)]
  REC -. model download on absence .-> HF[Hugging Face Hub]
```

| Layer | Current implementation | Assessment |
|---|---|---|
| Web UI | React Router pages, AuthContext, shared UI primitives, Tailwind | Functional shell; partial design system and weak automated verification |
| Edge | Nginx serves SPA and proxies auth/API | Simple topology; missing production security/timeout policy |
| Authentication | Better Auth Node service, PostgreSQL adapter, JWT/JWKS plugin | Good direction; missing enterprise lifecycle controls |
| Inference API | FastAPI; synchronous enrollment/recognition; protected routes | Clear boundary; inconsistent schemas/errors and blocking side effects |
| Recognition | SCRFD detection, alignment, ONNX embedding, FAISS inner-product top-1 | Plausible pipeline; uncalibrated threshold and insufficient operational validation |
| Persistence | PostgreSQL for auth/logs; FAISS + JSON for biometrics | Split system of record; non-atomic dual-file persistence |
| Deployment | Docker Compose: pgvector Postgres, auth, API, Nginx frontend | Development deployment, not hardened or orchestrator-ready |
| ML development | 29-cell training/evaluation notebook | Research artifact, not a reproducible production training pipeline |

Primary evidence: `docker-compose.yml`, `frontend/nginx.conf`, `auth-service/src/auth.js`, `backend/api/main.py`, and `backend/src/recognizer.py`.

## 2. Existing feature inventory

| Capability | Status | Evidence and qualification |
|---|---|---|
| Sign up, sign in, sign out, session restore | PARTIAL | Better Auth and React context exist; no browser/integration test |
| Password policy | IMPLEMENTED | Better Auth minimum length is 12 |
| Protected application routes | PARTIAL | Client guard plus FastAPI JWT validation; no full auth contract test |
| User/admin roles | PARTIAL | `user` and `admin`; deletion/audit are server-admin protected, but provisioning/governance is absent |
| Single-image enrollment | PARTIAL | Multipart and transient base64 endpoints; rejects zero/multiple detected faces; no quality/duplicate/idempotency controls |
| Image recognition | PARTIAL | Multipart/base64, boxes, top-1 similarity, threshold decision, logging; no calibration or E2E evidence |
| Live camera recognition | BROKEN | Camera loop exists, but overlapping requests, stale threshold, silent failures, and client reclassification can produce misleading state |
| Bulk enrollment | BROKEN | Sequential queue exists; completion uses stale state and can report false success; it bypasses the base64 resize path |
| Identity directory | BROKEN | UI/API routes exist, but `FaceRecognizer.get_identities()` is absent |
| Identity deletion | BROKEN | UI/API routes exist, but `FaceRecognizer.delete_identity()` is absent |
| Recognition logs | PARTIAL | Stored in PostgreSQL; filters are client-heavy and backend is capped at 500 without real pagination |
| Deletion audit | PARTIAL | PostgreSQL audit table exists; UI inserts a fabricated local actor row after deletion |
| CSV export | PARTIAL | Current client-side result set only; not a complete server export |
| Dashboard | PARTIAL | Navigation and static status cards exist; cards are not backed by health/metrics data |
| Health endpoint | PARTIAL | Reports model path/healthy; does not check database, gallery integrity, or degraded dependencies |
| Image non-persistence v1 flow | IMPLEMENTED | Single enrollment/recognition can resize/re-encode in browser and decode in API; original images are not stored |
| Containerized local stack | IMPLEMENTED | Compose topology resolves; this is not evidence of production readiness |
| Inference benchmark | PARTIAL | Measures embedding extraction on a dummy crop, not end-to-end latency/concurrency |

## 3. Missing and incomplete capabilities

### P0 — critical

- Identity list/delete runtime implementation and regression coverage.
- Atomic, recoverable gallery persistence and an enforced `index.ntotal == len(names)` invariant.
- Authoritative audit behavior; no client-generated security evidence.
- Enrollment consistency across gallery persistence and PostgreSQL logging.
- Explicit failure behavior when the database, JWKS endpoint, model, or gallery is unavailable.
- Secret rotation for any credential that has ever been exposed outside its intended secret store.

### P1 — high impact

- PostgreSQL migrations and a designed identity/biometric schema; current startup DDL is not release management.
- Server-side log pagination, validated filtering/sorting, and stable response envelopes.
- Live recognition backpressure, cancellation, timeout, pause/reconnect, visible failure state, and authoritative threshold semantics.
- Enrollment face-quality checks, duplicate handling, idempotency, and partial-success semantics.
- Rate limiting, security headers, request IDs, structured redacted logs, dependency health, and metrics.
- Email verification, password reset, MFA policy, session revocation, and admin provisioning.
- Contract, integration, E2E, accessibility, and security tests in CI.

### P2 — important

- Organization/tenant boundary and role model beyond user/admin.
- Retention, consent/legal-basis metadata, deletion policy, backup/restore, and incident response.
- Model version/provenance attached to enrollment and recognition events.
- Calibrated operating thresholds with false-accept/false-reject evidence.
- Multi-sample identity lifecycle, merge/archive, source/camera registry, and detailed event inspection.
- Real dashboard metrics and degraded-system states.
- Consistent semantic token usage and removal of undefined Tailwind utilities.

### P3 — polish

- Reduced ornamental glow in the recognition overlay.
- Offline-safe/local typography or explicit third-party font policy.
- Further responsive density tuning, table ergonomics, forced-colors support, and touch-target consistency.

## 4. UX/UI and workflow audit

### Information architecture

- **P1:** “Entities” and “Identity directory/management” describe the same domain inconsistently.
- **P1:** Dashboard status is presented as fact without live backend evidence. A trust-sensitive interface must distinguish measured, stale, degraded, and unavailable state.
- **P2:** Primary workflows are discoverable, but operational priority is unclear: enrollment, uploaded recognition, and live recognition compete as peers without role-based task emphasis.
- **P2:** Audit and recognition logs need separate explanations and shared event-detail conventions.

### Authentication

Happy path exists. Missing states include email verification, password reset, locked/rate-limited account, revoked session, server-enforced idle lock, and recoverable logout during auth outage. Client inactivity is not equivalent to server session expiration.

### Enrollment

The single-image experience supplies upload feedback and rejects no-face/multiple-face results. It does not communicate actual biometric quality, duplicate behavior, model/consent context, or a durable identity identifier. A DB logging failure after gallery save can present a failed request even though the enrollment exists.

### Recognition

The result shows detected faces, boxes, names, and scores. “Confidence” is misleading: the value is cosine-like inner-product similarity, not calibrated probability. Unknown results discard the nearest identity name, which is privacy-conservative, but it prevents safe client-side threshold reinterpretation. Threshold meaning, operating point, and limitations need plain-language disclosure.

### Bulk enrollment

- **P0:** stale React state can report “complete” despite failures.
- **P1:** no cancellation, idempotency, duplicate policy, or authoritative partial-success summary.
- **P1:** original multipart files bypass the standardized resize/base64 v1 flow.
- **P1 accessibility:** a `div role="button"` is focusable but has no Enter/Space handler; row name inputs have no programmatic labels.
- **P2:** invalid files are silently dropped, and “Encoding” conflates client work, upload, inference, and persistence.

### Live recognition

- **P0:** interval work can overlap, return out of order, and overload auth/inference services.
- **P0:** a changed threshold is not used by the active effect until status changes; local recomputation can mark an `Unknown` response as matched.
- **P1:** frame errors are swallowed; the operator cannot distinguish no face from API/auth/network failure.
- **P1:** camera access starts on mount rather than after an explicit contextual action.
- **P1:** no pause, sustained-failure, reconnect, FPS/latency, or overload state.
- **P2:** changing cameras is supported and the video remains visually dominant.

### Identity management

Search, deletion confirmation, role-gated actions, loading, empty, and error views exist at the UI level. The backend contract is broken, so the workflow is not usable. On apparent deletion, the page fabricates actor `you` locally instead of re-fetching an authoritative audit record.

### Logs

Loading, empty, error, search, status filtering, client pagination, and CSV export exist. At scale, loading as many as 500 rows and filtering in the browser is insufficient. There is no server cursor/page metadata, sorting, event details, timezone explanation, or complete export job.

### Design system and responsive behavior

Ink/surface/brass tokens, typography roles, focus styling, reduced-motion handling, skip navigation, a responsive sidebar/drawer, and reusable cards/banners are positive foundations. However, components reference undefined utilities including `accent-cyan`, `accent-violet`, `range-accent`, `border-subtle-light`, `border-subtle-hover`, and glow animations/shadows. The result is silent styling drift. Tables have horizontal overflow but no labeled/focusable scroll region. Static review cannot substitute for viewport and browser inspection.

## 5. Functional requirements

| ID | Requirement and rationale | Acceptance criteria | Components | Status | Verification |
|---|---|---|---|---|---|
| FR-AUTH-001 | Authenticate with Better Auth; avoid custom password/session code | Valid credentials establish session; invalid credentials do not; password hashes/tokens never reach UI logs | auth service, AuthContext | PARTIAL | auth integration + E2E |
| FR-AUTH-002 | Enforce authorization server-side | Every protected API rejects absent/invalid JWT; admin operations reject non-admin | security, API | PARTIAL | API matrix tests |
| FR-AUTH-003 | Support account/session lifecycle | Verify email, reset password, revoke sessions, idle/absolute timeout, clear local state on logout failure | auth, UI | MISSING | E2E/security tests |
| FR-ENR-001 | Enroll exactly one usable face under a validated identity name | no-face/multi-face/invalid image rejected; success returns stable identity/sample metadata | UI, API, recognizer | PARTIAL | unit + integration |
| FR-ENR-002 | Make enrollment atomic/idempotent | a failed request leaves no partial gallery/DB state; retry cannot create an unintended duplicate | recognizer, DB | BROKEN | fault-injection/property tests |
| FR-ENR-003 | Assess enrollment quality and duplicates | measurable quality reasons; configurable duplicate policy; no fake checks | ML service, UI | MISSING | labeled dataset tests |
| FR-IMG-001 | Use bounded transient image transfer for v1 | supported format, byte and dimension limits enforced both sides; image discarded after request | pipeline, schemas, API | PARTIAL | boundary/contract tests |
| FR-REC-001 | Identify faces using an authoritative acceptance rule | each result includes box, similarity, matched status; identity only when rule passes | recognizer, API, UI | PARTIAL | unit/integration |
| FR-REC-002 | Explain similarity honestly | UI calls score similarity unless calibrated; threshold help describes tradeoff | UI/docs | BROKEN | content/UI test |
| FR-LIVE-001 | Provide controlled live recognition | explicit start, pause/stop, selected camera, one in-flight frame, ordered results, visible failures/retry | live UI, API | BROKEN | browser/E2E/load |
| FR-BULK-001 | Process a validated bulk queue | per-item state, cancel/retry, partial summary from authoritative results, bounded concurrency | bulk UI, API | BROKEN | reducer/property/E2E |
| FR-ID-001 | List identities and sample counts | authenticated response matches persistent gallery and has a schema | recognizer, API, UI | BROKEN | unit/contract/E2E |
| FR-ID-002 | Delete identity safely | admin only; all samples removed atomically; authoritative audit written; repeat has defined result | recognizer, API, DB, UI | BROKEN | fault-injection/integration |
| FR-LOG-001 | Query recognition logs at scale | server pagination, validated filters/sort, stable total/cursor, timezone-defined timestamps | DB, API, logs UI | PARTIAL | contract/performance |
| FR-AUD-001 | Preserve trustworthy audit evidence | audit is server-generated, append-only to ordinary users, includes actor/action/target/time/outcome/correlation | API, DB, UI | BROKEN | integration/security |
| FR-DASH-001 | Show only measured operational state | every metric/status has a source, freshness, loading/error/degraded state | API, dashboard | BROKEN | contract/E2E |
| FR-OPS-001 | Expose dependency-aware health | readiness checks DB/model/gallery; liveness does not claim dependencies healthy | API/deploy | PARTIAL | deployment tests |
| FR-EXP-001 | Export the complete authorized query | export honors server filters and is not limited to current client rows | API/UI | MISSING | integration/E2E |
| FR-PRIV-001 | Delete/retain biometric data by policy | identity metadata, embeddings, images, logs and backups have documented retention/deletion behavior | DB/storage/admin | MISSING | policy + deletion tests |

## 6. Non-functional requirements

Targets below are proposed service objectives, not current measurements.

| ID | Measurable target | Current status | Verification |
|---|---|---|---|
| NFR-PERF-001 | p95 non-inference API latency <300 ms at agreed baseline load | UNCERTAIN | load test |
| NFR-PERF-002 | p95 single-image recognition response <1.5 s CPU for bounded image, measured end-to-end | UNCERTAIN | benchmark/load |
| NFR-PERF-003 | UI interaction response <100 ms and no >200 ms avoidable main-thread task | UNCERTAIN | browser profiling |
| NFR-PERF-004 | Live loop permits at most one in-flight inference per client and applies backpressure | BROKEN | E2E/load assertion |
| NFR-PERF-005 | Log queries remain bounded and paged at 1M rows | BROKEN | DB plan/load test |
| NFR-REL-001 | No committed gallery state may have vector/name count mismatch | BROKEN | invariant + fault injection |
| NFR-REL-002 | Enrollment/deletion operations are atomic or explicitly recoverable | BROKEN | transaction/fault tests |
| NFR-REL-003 | Readiness becomes unhealthy for DB/model/gallery dependency failure | MISSING | deployment tests |
| NFR-REL-004 | Async UI operations have timeout, cancellation where useful, and terminal error state | PARTIAL | E2E |
| NFR-SEC-001 | All protected operations validate issuer, audience, signature and expiry | PARTIAL | token-negative tests |
| NFR-SEC-002 | Admin authorization is enforced only by trusted server policy | PARTIAL | access-control matrix |
| NFR-SEC-003 | Per-actor/IP rate limits cover auth, upload, recognition, and admin endpoints | MISSING | security/load test |
| NFR-SEC-004 | Upload validation checks decoded content, dimensions and byte limits; malformed input fails closed | PARTIAL | fuzz/boundary tests |
| NFR-SEC-005 | No default production secrets; secrets never enter source, images, logs, or client bundle | PARTIAL | secret scan/deploy policy |
| NFR-SEC-006 | CSP, HSTS, nosniff, frame and referrer policy are deployment-defined | MISSING | header scan |
| NFR-PRIV-001 | Raw images are transient by default and never logged | PARTIAL | code review/integration |
| NFR-PRIV-002 | Embeddings encrypted/access-controlled at rest with documented retention | MISSING | architecture/control audit |
| NFR-PRIV-003 | Data export/deletion is auditable and includes backups according to policy | MISSING | policy/recovery test |
| NFR-ACC-001 | Target WCAG 2.2 AA: keyboard, labels, focus, contrast, semantics | PARTIAL | axe + manual audit |
| NFR-ACC-002 | All workflows work at 320 CSS px and 200% zoom without loss of function | UNCERTAIN | viewport/manual tests |
| NFR-ACC-003 | Motion respects reduced-motion; state is never conveyed by color alone | PARTIAL | media/manual tests |
| NFR-MAINT-001 | Frontend lint, unit, contract and E2E scripts run in CI | MISSING | CI evidence |
| NFR-MAINT-002 | Schema migrations are versioned and reversible; app instances do not race DDL | MISSING | migration test |
| NFR-MAINT-003 | One documented API contract with typed success/error schemas | PARTIAL | OpenAPI contract test |
| NFR-SCALE-001 | Identity/search architecture has tested capacity and horizontal-write strategy | MISSING | capacity design/load test |
| NFR-SCALE-002 | Bulk work has bounded concurrency, backpressure and resumable item state | BROKEN | load/property test |
| NFR-OBS-001 | Every request has correlation ID, duration, outcome, dependency state, and redacted structured logs | MISSING | observability test |

## 7. Security and privacy audit

### Threat model (STRIDE-oriented)

| Asset/surface | Threat | Category | Existing control | Required mitigation | Residual risk |
|---|---|---|---|---|---|
| Session/JWT | token theft, forged/expired token, replay | Spoofing | Better Auth, JWKS validation, issuer/audience | secure cookies/TLS, negative tests, revocation design, rate limits, key-rotation runbook | browser compromise remains |
| Enrollment | unauthorized or poisoned identity, oversized/decompression-bomb image | Spoofing/Tampering/DoS | JWT, decoded-image check, byte limit | role/policy decision, pixel limit, quality/duplicate checks, idempotency, quotas | adversarial faces/liveness |
| FAISS + names | mismatched/corrupt/tampered files | Tampering/DoS | process lock only | atomic generation/manifest, integrity check, backup/rebuild, single writer or DB source | host/storage compromise |
| Recognition | abusive request volume, misleading match | DoS/Spoofing | threshold and auth | rate limit, bounded concurrency, calibrated policy, anti-spoof/liveness where required | model error/adversarial input |
| Identity deletion | non-admin deletion or partial delete | Elevation/Tampering | server `require_admin` | implement atomic delete, immutable audit, concurrency tests | privileged insider |
| Logs/audit | fabricated, deleted, or sensitive metadata exposed | Repudiation/Disclosure | PostgreSQL and admin audit read | server-only append, retention/RBAC, integrity protection, minimization | DB admin access |
| Secrets/model fetch | leaked secret or substituted artifact | Disclosure/Tampering | env vars, HTTPS provider | secret manager, rotate exposed values, pin/checksum/sign model, egress policy | upstream compromise |

### Findings

- **P0:** split, non-atomic biometric persistence can corrupt identity-to-vector association.
- **P0:** no rate limiting makes auth and CPU-heavy image endpoints practical DoS targets.
- **P1:** permissive CORS methods/headers with credentials increases configuration risk; origin parsing should trim and fail closed.
- **P1:** multipart endpoints preserve a larger/raw alternate upload path, weakening the standardized v1 constraint.
- **P1:** JWT/JWKS network failures are not explicitly mapped to a safe 401/503 boundary.
- **P1:** container services run with broad defaults; default development passwords/secrets and runtime migrations must be rejected in production.
- **P1:** no CSP/security headers and external Google Fonts complicate privacy and a strict CSP.
- **P1:** biometric embeddings, identity metadata, and logs lack a documented classification, retention schedule, encryption/backups policy, and access review.
- **P2:** legacy custom auth code remains in `backend/api/auth.py`; it is unrouted, SQLite-oriented, and incompatible with the current database abstraction. It should be removed after confirming no consumer.
- **P2:** no software composition/secret scanning evidence is present.

## 8. Accessibility audit

Positive static evidence: skip link, route-based document titles, visible focus rules, semantic labels in primary forms, responsive navigation, reduced-motion CSS, Escape/focus restoration in the modal, and non-color status text in major results.

Defects and unverified areas:

| Priority | Finding | Required evidence/fix |
|---|---|---|
| P1 | Bulk drop zone is not keyboard-operable despite `role=button` | native label/button or Enter/Space handler; keyboard test |
| P1 | Bulk name inputs lack accessible labels | visible/programmatic per-file label |
| P1 | Dynamic live failures/results are not announced appropriately | deliberate status/alert live regions without duplicate announcements |
| P2 | Destructive confirmation focuses dialog container, not least-destructive action | manual focus-order test and explicit initial focus |
| P2 | Table overflow regions lack a focusable, named keyboard mechanism | accessible scroll wrapper or responsive table pattern |
| P2 | Some controls are at 24–40 px; AA minimum may pass contextually, but operational touch ergonomics should target 44 px | viewport/touch review |
| P2 | Toast live-region nesting may cause duplicate/noisy announcements; error urgency is undifferentiated | screen-reader test |
| P2 | No forced-colors treatment | Windows High Contrast test |
| P2 | 320 px, zoom/reflow, contrast, landmark structure, and actual modal trap are unverified | axe plus NVDA/VoiceOver/manual matrix |

No claim of WCAG conformance is justified until automated and manual browser tests are executed.

## 9. Performance and scalability audit

- The ONNX session and detector are process-local. Each API replica loads its own model and memory footprint; concurrency control is absent.
- FastAPI handlers call synchronous CPU inference directly. Under load, event-loop/workers, timeouts, queueing, and admission control need deliberate configuration.
- Live clients can overlap calls and fetch a new API token per frame, multiplying auth and inference load.
- `IndexFlatIP` search is exact and simple but scales linearly with all samples; no measured gallery capacity or approximate-index migration threshold exists.
- Enrollment mutates a single process-local index. Multiple replicas would diverge and overwrite shared files; horizontal writes are unsafe.
- Each recognition writes PostgreSQL synchronously, coupling inference availability to logging availability and amplifying live traffic.
- Logs return up to 500 rows with no true pagination; the UI filters/renders locally.
- Browser image resize limits dimensions, but validates bytes before decoding and has no source megapixel guard before canvas allocation.
- The 1254×1254 logo is duplicated; both files are identical (~962 KB). Optimize and keep a single served source where practical.
- The benchmark measures only embedding extraction on a dummy aligned face. Required measurements include detection, alignment, encode/decode, network, auth, DB logging, cold/warm model, memory, concurrency, and gallery size.
- Frontend production build succeeds, but bundle budgets and route-level loading are not defined.

## 10. Frontend/backend API contract audit

| Method/path | Frontend expectation | Backend reality | Result |
|---|---|---|---|
| Better Auth `/api/auth/*` | session/signup/signin/signout/JWT | proxied to auth service | PARTIAL: no E2E contract evidence |
| POST `/api/enroll/base64` | JSON resized image + name | matching schema; JWT required | ALIGNED statically |
| POST `/api/recognize/base64` | JSON resized image + threshold | matching schema; JWT required | ALIGNED statically |
| POST `/api/enroll`, `/api/recognize` | multipart, progress/live blob | supported | ALIGNED but inconsistent with preferred base64 policy |
| GET `/api/identities` | identity list | calls missing recognizer method | BROKEN |
| DELETE `/api/identities/{name}` | deletion response | calls missing method; admin required | BROKEN |
| GET `/api/audit-log` | audit rows | admin-only; client may request based on role | PARTIAL |
| GET `/api/logs` | optional page/pageSize/status/search | backend accepts only status/search and returns max 500 | DRIFT |
| GET `/api/health` | not used for dashboard state | shallow health object | UNDER-SPECIFIED |
| POST `/api/auth/login`, `/signup` from legacy exports | username/password custom API | routes not included in FastAPI | DEAD/BROKEN CLIENT CODE |

Cross-cutting contract gaps: no API versioning, inconsistent untyped errors, incomplete response models for logs/identities/audit/health, no correlation ID, no timeout/cancellation convention, and auth/network errors are conflated in the client.

## 11. Technical-debt inventory

| Priority | Debt | Evidence | Recommendation |
|---|---|---|---|
| P0 | Missing identity methods behind live routes | `backend/api/main.py` vs end of recognizer | implement with invariant tests |
| P0 | Broken test constructor | `gallery_path` no longer exists | isolate dependencies and use temp paths |
| P0 | Non-atomic index/name writes | sequential `faiss.write_index` then JSON write | temp generation + validated commit/recovery |
| P1 | Split write across gallery and DB | enrollment saves before log/audit | operation boundary/outbox or DB system of record |
| P1 | Startup schema creation/migration | application DDL and auth migration at boot | versioned migration job |
| P1 | Obsolete custom auth module and API exports | unrouted backend module; unused frontend functions | remove with contract tests |
| P1 | UI audit fabrication | local actor `you` | re-fetch authoritative server audit |
| P1 | Undefined design tokens | multiple components reference absent Tailwind utilities | token migration + visual regression |
| P1 | Minimal/broken tests | three recognizer tests, no frontend/auth/API tests | test pyramid and CI |
| P1 | Documentation drift | backend README contradicts current endpoints/storage | regenerate from verified architecture/contracts |
| P2 | Broad exception handling and silent live errors | live frame catch; migration fallback | classified errors and observability |
| P2 | Research notebook as implicit provenance | mutable installs/manual cells | lockfile, dataset/model cards, reproducible pipeline |
| P2 | Root runtime containers and oversized runtime image | Dockerfiles | non-root multi-stage hardened images |

## 12. Critical system invariants

| ID | Preconditions and transition | Required postcondition / forbidden state | Verification technique |
|---|---|---|---|
| INV-AUTH-001 | Any protected request with absent, expired, forged, wrong-issuer, or wrong-audience credential | request cannot reach protected side effect | negative integration/property tests |
| INV-AUTH-002 | Authenticated non-admin requests identity deletion/audit | no delete/audit disclosure occurs | access-control matrix |
| INV-GAL-001 | Any committed gallery load/enroll/delete | `index.ntotal == len(names)` and each index maps to the intended identity | runtime assertion + property/fault tests |
| INV-GAL-002 | Enrollment fails at any stage | no partially valid sample is visible; retry has defined duplicate behavior | state-machine fault injection |
| INV-GAL-003 | Identity deletion succeeds | no vector/name for target remains, unrelated mappings are unchanged, one authoritative audit outcome exists | model/property + integration test |
| INV-REC-001 | recognition result is `matched=true` | similarity satisfies the server acceptance rule and returned identity is not `Unknown` | property test + response validation |
| INV-PRIV-001 | ordinary API response/log/trace | raw embedding, password, token, and raw image bytes are absent | schema/log scanning tests |
| INV-AUD-001 | security-relevant mutation occurs | audit actor/outcome comes from server-observed identity/result, never client assertion | integration/security test |
| INV-TEN-001 | future multi-tenant request | actor can read/mutate only its tenant’s authorized biometric data | requires tenancy design/model test |

## 13. Formal-verification candidates

1. **Gallery/enrollment/deletion transition model — highest value.** Model `Idle → Prepared → Persisting → Committed/Aborted/RecoveryNeeded`, index/name generations, DB event state, crash points, and concurrent readers. Use a small TLA+ or Alloy model to find invalid commit orders; enforce in code with design-by-contract and Hypothesis stateful tests. This does not prove filesystem or FAISS correctness.
2. **Authorization policy model.** A small role/resource/action matrix is better served first by exhaustive model-based tests than TLA+. Consider formal policy tooling only after roles, tenants, and ownership are defined.
3. **Bulk queue state machine.** Define `PENDING/VALIDATING/PROCESSING/SUCCEEDED/FAILED/CANCELLED` transitions and completion aggregation. Reducer/property tests provide high value; full formal specification is probably unnecessary.
4. **Session lifecycle.** Model absolute expiry, idle timeout, revocation, refresh, and outage behavior after product policy is specified. Current two-timer behavior is underspecified.

No mathematical verification has been performed. The repository contains no formal specification or model-checker evidence.

## 14. Requirements traceability matrix

| Requirement | Design/implementation location | Required test | Current evidence | Verdict |
|---|---|---|---|---|
| FR-AUTH-001/002 | Better Auth, `api/security.py`, protected routes | auth/API negative matrix | static review; frontend build | PARTIAL |
| FR-AUTH-003 | session policy and account UX | auth lifecycle E2E | no evidence | MISSING |
| FR-ENR-001 | enrollment pages, schemas, recognizer | image boundary + integration | static code; broken unit suite | PARTIAL |
| FR-ENR-002, INV-GAL-002 | recognizer persistence + DB event | crash/fault property tests | write order demonstrates partial state | BROKEN |
| FR-ENR-003 | quality/duplicate service | labeled quality tests | absent | MISSING |
| FR-IMG-001 | `imagePipeline.js`, base64 schemas/decoder | malformed/large/dimension matrix | static alignment only | PARTIAL |
| FR-REC-001, INV-REC-001 | recognizer + recognition UI | threshold property/integration | three intended unit tests, currently not runnable | PARTIAL |
| FR-REC-002 | score labels/help | content + screen-reader test | misleading “confidence” text | BROKEN |
| FR-LIVE-001 | live page/camera hook | browser, race and load tests | static race/stale closure evidence | BROKEN |
| FR-BULK-001 | bulk page/API | queue reducer + E2E | stale completion evidence | BROKEN |
| FR-ID-001/002, INV-GAL-003 | identity routes, recognizer, Entities page | unit/contract/fault E2E | recognizer methods absent | BROKEN |
| FR-LOG-001 | logs DB/API/page | pagination contract/load | hard limit/client filtering | PARTIAL |
| FR-AUD-001, INV-AUD-001 | audit table/API/page | authority/integrity test | client fabricates row | BROKEN |
| FR-DASH-001 | dashboard + future metrics endpoint | data-source/E2E | static cards only | BROKEN |
| FR-OPS-001 | `/health`, deploy healthchecks | dependency failure tests | shallow endpoint | PARTIAL |
| FR-EXP-001 | logs export | full-query export test | current client rows only | MISSING |
| FR-PRIV-001, NFR-PRIV-* | storage/policy/admin | retention/deletion/backup audit | no policy/evidence | MISSING |
| NFR-ACC-* | components/styles/pages | axe + keyboard/SR/reflow | static positives and defects only | PARTIAL |
| NFR-PERF-* | UI/API/model/DB | browser/load/benchmark | narrow embedding benchmark only | UNCERTAIN |
| NFR-REL-* | gallery/DB/deploy | fault/restart/readiness | no fault tests | BROKEN |
| NFR-SEC-* | auth/API/edge/deploy | DAST/access/header/secret checks | partial code controls | PARTIAL |
| NFR-MAINT-* | scripts/migrations/contracts | CI pipeline | build only; no lint/test scripts | MISSING |
| NFR-SCALE-* | FAISS/write topology/bulk | capacity/load/model tests | no evidence | MISSING |
| NFR-OBS-001 | API/auth/deploy logging | correlation/redaction test | absent | MISSING |

## 15. Prioritized implementation roadmap

### Phase 1 — P0 correctness and evidence integrity

- Implement and test identity listing/deletion.
- Enforce gallery cardinality/dimension invariants on load and before commit.
- Introduce crash-resistant gallery snapshots and documented recovery behavior.
- Re-fetch authoritative audit data after mutations.
- Repair the recognizer test harness; add deletion, mismatch, rollback, authorization, and contract regression tests.
- Remove misleading production-ready/status claims while dependencies are not measured.

**Exit gate:** identity list/delete contract passes; simulated save failures do not expose corrupt state; no client-created audit evidence; Python tests execute in the documented environment.

### Phase 2 — persistence and API contract foundation

- Design PostgreSQL identity/sample/operation schema, including pgvector vs FAISS ownership, encryption, stable IDs, model version, timestamps, consent/retention, and tenant readiness.
- Add versioned migrations, consistent schemas/errors, API versioning, idempotency keys, and server pagination.
- Use an operation/outbox or equivalent transaction boundary so biometric and audit state cannot silently diverge.

### Phase 3 — security and account lifecycle

- Rate limits, secure headers/CSP, strict CORS, safe production configuration, non-root containers, secret/model integrity controls.
- Verification/reset/revocation/MFA policy and complete authorization tests.
- Remove legacy auth code after proving it unused.

### Phase 4 — recognition/enrollment operational UX

- Calibrate and explain similarity policy; add quality/duplicate controls.
- Rebuild live loop with explicit consent, one in-flight request, cancellation, pause/reconnect, visible degraded state, and measured latency.
- Implement bulk queue state machine with bounded concurrency and authoritative partial results.

### Phase 5 — trustworthy operations UI

- Real health/metrics dashboard, scalable logs/audit/details/export, consistent identity language.
- Complete semantic token migration; responsive, keyboard, screen-reader, zoom, forced-colors, and visual-regression verification.

### Phase 6 — production verification and deployment

- CI test pyramid, load/capacity tests, SAST/SCA/secret scanning, observability, backups/restore, incident/runbooks, staged Vercel + Railway/AWS/GCP deployment decision.
- Formal/model-based verification for the finalized gallery transaction and authorization state machines.

## Product-owner decisions needed before Phase 2

These do not block Phase 1:

1. Is this single-organization software or a multi-tenant product?
2. Who may enroll identities: every authenticated user, operators, or admins only?
3. What consent/legal basis and retention/deletion rules apply to embeddings and recognition logs?
4. Is live recognition a demonstration, access-control aid, or a safety/security decision system?
5. What false-accept/false-reject operating target and deployment hardware must be supported?

## Verification performed for this audit

- Enumerated and statically inspected repository source, configuration, docs, tests, notebook structure, and assets.
- Confirmed the two logo files are byte-identical; recorded dimensions/size.
- Confirmed the frontend production build succeeds in the current workspace.
- Confirmed Python source compilation succeeds.
- Confirmed Docker Compose configuration resolves.
- Python unit tests were **not** reported as passing: `pytest -q` stops during collection because the local interpreter lacks OpenCV. The obsolete constructor argument discovered by the audit was repaired.
- No browser, camera, live database, real model inference, accessibility scanner, load test, dependency audit, penetration test, or formal model checker was executed.
