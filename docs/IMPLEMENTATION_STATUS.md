# Implementation checkpoint

irid.ai remains the core security and institution management platform. OBE is an optional entitlement alongside security, attendance and assessments.

## GitHub checkpoint workflow

The user authorized remote commits and requested checkpoints approximately every five minutes during active implementation. Publish incremental work on `codex/modular-obe-improvements`; do not imply a checkpoint is a production release. Preserve the upstream history and all unchanged repository assets. The existing main-branch CI can trigger Render deployment.

## Implemented on `codex/modular-obe-improvements`

- Independent academic module entitlements and active institution selection.
- Versioned attendance and assessment policy configuration.
- Optional OBE course files, CLO/PLO mappings, question marks, deterministic attainment, scrutiny, approval/reopening, revisions and exports.
- Tenant-scoped audit access, current membership checks and server-controlled recognition thresholds.
- Manual attendance sessions and session-specific evidence checks.
- Ordered application migrations and academic lifecycle integration tests.
- Roster-restricted attendance recognition and liveness-required configured cameras.
- Teacher webcam/mobile/USB fallback for active classes when no room camera is assigned.
- Stop-class camera cleanup and release: the browser stream stops immediately, the actual end time is recorded, and the room camera can serve another active class while attendance remains in review.
- Teacher scheduling validation with nearest-occurrence date calculation and plain-language date, time, reason, duplicate-session and room-conflict messages.
- Explicit room confirmation and separate room-camera vs teacher-device test capture before class start.
- Immediate browser-camera display with teacher hide/show control, stop-to-editable attendance review, and a non-renewable 48-hour post-submission teacher editing window followed by scoped administrator correction.
- Attendance reporting with a 75% system default (shown as the policy source), versioned organization/department policy override, red/green threshold state, percentage and finalized/present/absent/pending totals.
- Purpose-isolated camera adapters for browser, RTSP, HTTP/MJPEG and vendor SDK sources, with explicit readiness state and immutable SCRFD security vs SCRFD+MiniFASNet attendance profiles.
- Immutable approved OBE roster/attainment evidence with calculation versioning.
- Policy-gradebook isolation and completeness checks before submission.
- Recoverable PostgreSQL/Qdrant biometric deletion operations.
- Subscription tiers, effective dates, audited limits, and identity/camera quota enforcement.
- HTTP security headers, authentication/management rate limits, decoded-pixel limits and expanded CI.
- Governed OBE specialist workflows for evidence, QA, continuous improvement and accreditation readiness, with frozen inputs and mandatory human review.

## Verification at this checkpoint

- Auth service: 32 tests passed, including governed agent state-machine tests and a PGlite PostgreSQL-compatible end-to-end workflow test.
- Backend: 84 tests passed locally; GitHub verification is required for the latest commit.
- The integration database adapter now derives SELECT row counts from returned rows. PGlite affectedRows does not represent SELECT result counts; the prior adapter caused a false missing-offering result.
- Frontend production build passed.
- Python compileall and auth-service syntax checks passed.
- Frontend production build and Python compile checks passed.

PGlite does not replace a full PostgreSQL/Better Auth/Docker integration test. No browser accessibility audit, live camera validation, regulatory certification or production deployment is claimed.

## Next review priorities

1. Run the complete Docker stack with real PostgreSQL, Qdrant, model files and cameras.
2. Perform keyboard, screen-reader, responsive, penetration, load and biometric calibration testing.
3. Implement and hardware-test RTSP, HTTP and vendor-SDK ingestion workers before moving those adapters from `configured` to `ready`.
4. Configure institution-approved privacy/retention and HEC/PEC evidence; obtain legal and academic approval.
5. Add tested backup/restore, monitoring, incident response and staged deployment procedures.

Unrestricted AI-generated academic content is not enabled. The implemented agent workflow is deterministic, evidence-linked and human-reviewed. Institution policy approval, HEC/PEC applicability and biometric model licensing require separate evidence before a pilot.

The OBE specialist workflow now runs in a private FastAPI + LangGraph service using the configured xAI/Grok model. The auth service retains tenant authorization, frozen snapshots, audit and independent human approval. Model failures do not silently fall back or save partial results. The deterministic JavaScript runner remains test-only. Production activation still requires institution approval for external model processing, prompt-injection evaluation, provider-retention review, cost controls and authorized policy retrieval.
