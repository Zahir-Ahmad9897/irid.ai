# Automatic attendance hardening

Status: **Implemented except FR-ATTEND-ROSTER-014** (branch `attendance-hardening`, uncommitted). Suites on 2026-11-30: backend 325 passed, auth-service 226 passed, frontend 211 passed, frontend build OK. Builds on
[attendance-session-conflict-safety.md](attendance-session-conflict-safety.md)
and [biometric-recognition-threshold.md](biometric-recognition-threshold.md).

Scope: teacher-device and room-camera (edge) automatic attendance, from class
start through review, correction and reports. Each item records the current
code path it changes so reviewers can trace it. Unless stated otherwise,
authorization is enforced server-side (auth service for sessions, records and
reports; backend for recognition and edge review). The browser is never
authoritative (INV-AUTH-002).

## High severity

### FR-ATTEND-MATCH-001 — Open-set roster matching

- **Goal:** A student who is not on the roster, or who looks like someone else, is never marked present as the closest roster member.
- **Current behavior:** `services/recognition.py` passes `person_ids=roster` into `Recognizer._identify_embedding` (`backend/src/recognizer.py`), and `edge_ingest.py` calls `rank_identities(..., person_ids=roster)`. Vector search is therefore closed-set over the roster, so a non-roster face can clear the threshold as its nearest roster member.
- **Preconditions:** Active session with a roster; organization gallery with active enrollments.
- **Expected behavior:** Identity is decided against the whole organization gallery (department scope still applies to department admins). A mark happens only if all hold: (a) the top identity clears the server threshold; (b) the top identity is on the session roster; (c) the top score beats the runner-up — any identity, roster or not — by at least the configured minimum margin.
- **Failure behavior:** Top identity off-roster, below threshold, or within the margin → no mark. The prediction shows "No match" or "Review required", never the roster member's name.
- **Authorization:** Threshold and margin are server configuration; clients cannot pass either.
- **Acceptance criteria:** Tests cover a non-roster top match with a roster runner-up (no mark), a roster top match within the margin of a non-roster runner-up (no mark), and a clear roster match (mark). Teacher-device and edge paths share the rule. INV-RECOG-001 holds.
- **Verification evidence:** Implemented (2026-11-30). `FaceRecognizer._identify_in_roster` (`backend/src/recognizer.py`) ranks the whole gallery via `rank_identities` and accepts only a roster top identity above threshold with margin `ATTENDANCE_MIN_MARGIN` (default 0.05, `src/config.py`); `edge_ingest.py` ranks without `person_ids` and turns a non-roster known decision into Unknown. Tests: `backend/tests/test_attendance_openset.py` (clear match, visitor nearest own template, look-alike inside margin, below threshold, empty gallery) and `tests/test_edge_ingest.py::test_non_roster_person_is_never_marked_or_named_in_class`, `::test_roster_match_too_close_to_a_non_roster_identity_is_review`. Full backend suite: 323 passed. Not yet measured: false-reject impact of the margin on a real gallery.

### FR-ATTEND-EDGE-002 — Capture-time attribution for edge crops

- **Goal:** Evidence is credited to the class that was running when the frame was captured, not when it arrived.
- **Current behavior:** `repositories/edge.py find_active_session` selects `state='active' AND actual_end>NOW()`; `repositories/attendance.py mark_live_match` sets `first_seen_at=NOW()` and requires the session to be active now.
- **Preconditions:** The edge message passed the freshness check; the device is paired to the camera.
- **Expected behavior:** The session is the one on that camera whose `[actual_start, actual_end + grace]` contains `message.captured_at`; the grace is small and configured (seconds, not minutes). `first_seen_at`/`last_seen_at` use capture time. ~~Grace window~~ not implemented: once the class has ended its draft is built, so a crop captured in class but delivered after the end is ignored (`no_active_session`). Known limitation.
- **Failure behavior:** Captured before start, after end + grace, or for a finalized/rejected/deleted session → ignored with a reason, no mark. A future `captured_at` is rejected by the freshness check.
- **Authorization:** Device authentication and camera binding are unchanged.
- **Acceptance criteria:** Boundary tests at start, end and end + grace; back-to-back classes on one camera attribute each crop to the correct session.
- **Verification evidence:** Implemented (2026-11-30), without the grace window. `find_active_session(camera, org, captured_at)` requires `actual_start <= captured_at < actual_end` on a still-active session; `mark_live_match(..., seen_at)` re-checks the same window under `FOR UPDATE` and sets `first_seen_at=LEAST(...)`/`last_seen_at=GREATEST(...)` from capture time. Tests: `test_edge_ingest.py::test_session_is_chosen_by_capture_time` and the capture time assertion in `::test_attendance_marks_only_after_two_live_crops`. **Gap:** the SQL boundaries are not yet exercised on real PostgreSQL (fakes only).

### FR-ATTEND-EDGE-003 — Edge message idempotency without loss

- **Goal:** Redeliveries never double-count, and a failed processing attempt can be retried.
- **Current behavior:** `edge_ingest.py:121` commits `claim_message` in its own transaction before decoding, embedding and marking. If any later step fails, the retry is answered `duplicate: true` and the evidence is lost.
- **Expected behavior:** Either the claim is released when processing fails, or the claim commits in the same transaction as the outcome (event row / attendance mark). A message is "claimed" only once its outcome is durable.
- **Failure behavior:** A processing error returns a retryable error (5xx) and leaves the message unclaimed. A genuine duplicate after success still returns `duplicate: true` with no side effects.
- **Authorization:** Unchanged (device-authenticated).
- **Acceptance criteria:** A test injects a failure after the claim and shows that a retry of the same `message_id` is processed. A concurrent duplicate test shows a single mark.
- **Verification evidence:** Implemented (2026-11-30) by releasing the claim: `process_crop` wraps processing; any non-`DomainError` or a `DomainError` ≥ 500 calls `repositories/edge.py release_message` and re-raises; 4xx keeps the claim (a malformed crop does not improve on retry). Tests: `test_edge_ingest.py::test_failed_processing_releases_the_claim_so_a_retry_is_processed`, `::test_client_errors_keep_the_claim`, `::test_redelivered_message_is_idempotent`. **Gaps:** no concurrent-duplicate test; a duplicate arriving while the first attempt is still in flight and then fails is answered `duplicate` and lost; a failed attempt's liveness vote stays in the track, but a retry of the same `message_id` is not counted again (`TrackRegistry.first_count`; SQA D1, `test_sqa_attendance_edge.py::test_sqa_defect_retried_message_counts_twice_toward_identity_agreement`). A `final` crop whose embedding duplicates a stored sample (the edge re-sending its best crop) adds no liveness vote or agreement either (`add_sample` returns False; SQA D2, `::test_sqa_defect_resent_identical_final_crop_counts_as_second_agreeing_frame`).

### FR-ATTEND-START-004 — Room camera health at class start

- **Goal:** A teacher is not left running a class whose room camera cannot report.
- **Current behavior:** `POST /teacher/sessions/start` (`auth-service/src/management.js`) picks an enabled attendance camera in the room but does not check that an edge device is paired or online.
- **Preconditions:** Room-camera capture mode is selected.
- **Expected behavior:** Start requires an active (not revoked) edge device paired to the selected camera with a last-seen time within a configured recency window.
- **Failure behavior:** `409` with an actionable message: the camera is offline or unpaired, last seen at a given time; use this device's camera or ask an administrator to check the room device. No session or roster is created.
- **Authorization:** Teacher ownership and organization scope are unchanged.
- **Acceptance criteria:** Route tests cover no device, a revoked device, a stale device (`409`) and a healthy device (`201`). The teacher-device mode is unaffected.
- **Verification evidence:** Implemented. Room-camera start needs an enabled, unrevoked `edge_devices` row seen within `EDGE_DEVICE_ONLINE_WINDOW_MINUTES` (5, `attendance-session-policy.js`); otherwise 409 naming the last-seen time. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations): no/stale device refused, fresh device starts, teacher-device mode unaffected; policy unit tests.

### NFR-ATTEND-RISK-005 — Injected video on teacher-device capture (residual risk)

- **Risk:** Teacher-device capture runs in a browser the teacher controls. A virtual camera or replayed video can pass the temporal liveness check. There is no device or camera attestation, so this cannot be eliminated in the browser.
- **Mitigations in this effort:** multi-frame identity consistency (FR-ATTEND-TRACK-016); reports separate camera evidence from manual presence (FR-ATTEND-REPORT-009); the room camera is preferred and presented as the stronger source where one is healthy (FR-ATTEND-START-004).
- **Not claimed:** device attestation, virtual-camera detection, or spoof-proof teacher capture. Documentation and the UI must not describe teacher-device marks as tamper-proof.
- **Acceptance criteria:** The risk is recorded in this document and in operator-facing help, and the mitigations above are verified individually.
- **Verification evidence:** Partially mitigated. FR-ATTEND-TRACK-016, FR-ATTEND-REPORT-009 and FR-ATTEND-MATCH-001 are implemented and tested; FR-ATTEND-START-004 pending. Operator-facing help text is not yet written. No attestation is claimed.

## Medium severity

### FR-ATTEND-SUMMARY-006 — Summaries exclude rejected and deleted sessions

- **Current behavior:** `attendanceSummary` (`auth-service/src/academic-policy.js`) skips only `cancelled`; rejected and deleted sessions are counted as `pending`.
- **Expected behavior:** `rejected`, `deleted` and `cancelled` sessions contribute nothing to held, pending, present, absent or percentage totals.
- **Acceptance criteria:** Unit tests with mixed states; percentage unchanged by adding rejected or deleted rows.
- **Verification evidence:** Implemented. `EXCLUDED_SESSION_STATES` in `academic-policy.js`; report SQL filters the same states. `auth-service/tests/academic-attendance-report.test.js` tests 1–4 and 7 (PGlite, all migrations): 7/7 pass.

### FR-ATTEND-POLICY-007 — Default minimum attendance is 75%

- **Current behavior:** `DEFAULT_ATTENDANCE_RULES.minimumAttendance` is `5` (`auth-service/src/academic-router.js:33`).
- **Expected behavior:** The default is `75`. Organizations with an explicit saved policy keep their value. Policy validation still bounds the range.
- **Acceptance criteria:** A new organization reports eligibility against 75%; a stored custom value is untouched.
- **Verification evidence:** Implemented. Default 75 in `academic-router.js` and `frontend/src/pages/AcademicWorkspace.jsx`; the report and CSV show the policy source. `academic-attendance-report.test.js` test 6; `academic.integration.test.js` updated to 75. Older docs updated (`docs/attendance-entitlements-requirements.md`, `docs/IMPLEMENTATION_STATUS.md`). Effect: offerings without an approved policy now judge eligibility at 75%.

### FR-ATTEND-OVERRIDE-008 — Reasoned manual overrides with before/after audit

- **Expected behavior:** Any manual change to a record's status (teacher review or correction) requires a server-validated reason. The audit event stores the actor, the reason, and the before and after `status`/`evidence_status`.
- **Failure behavior:** A missing or invalid reason → `400`, no change.
- **Authorization:** Owning teacher within the window, or the administrator hierarchy afterwards.
- **Acceptance criteria:** Route tests reject reasonless overrides; the audit row contains the before and after values.
- **Verification evidence:** Implemented. `attendanceReviewReason()` (server) and `reasonRequiredFor()`/`reviewBlocker()` (`frontend/src/lib/attendanceReview.js`) apply the same rule: a changed status to late/excused, or to present without `live_match`, needs a reason ≤ 500 chars; unchanged (system-drafted) statuses do not. 400 body `{error:{message,studentId,rule}}`. Audit rows store before/after values. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) (#8 tests); `frontend/tests/attendance-review.test.js`.

### FR-ATTEND-REPORT-009 — Reports separate camera and manual presence

- **Expected behavior:** Session, student and course reports show present-by-camera (`evidence_status='live_match'`) and present-by-manual-decision as separate counts. The total is unchanged.
- **Acceptance criteria:** Report contract tests; the UI labels the two counts in text, not by color alone.
- **Verification evidence:** Implemented. Per-student `presentByCamera`/`presentByManual`, offering `evidence` totals and manual share in JSON, CSV and the report table (text labels). `academic-attendance-report.test.js` tests 5 and 7; `frontend/tests/academic-attendance-report.test.js`. Accuracy depends on FR-ATTEND-CORRECT-020.

### FR-ATTEND-EDGE-010 — Edge Review sightings reach the teacher and admin confirmation marks attendance

- **Current behavior:** `review_event` (`backend/api/services/edge_admin.py`) updates the recognition event and audits it but never touches `attendance_records`. Review sightings are invisible to the teacher.
- **Expected behavior:** Review-state sightings for a session appear in the teacher's review screen as "review required" candidates. An admin `confirm`/`reassign` on an event tied to a session in `active` or `review` marks the confirmed roster member present (evidence recorded as reviewed camera evidence) in the same transaction as the audit.
- **Failure behavior:** A confirmed identity that is off-roster, or a session that is finalized/rejected/deleted → the event is resolved, no attendance change, and the response says why.
- **Authorization:** Admin scope as in `department_scope`; teachers see only their own sessions.
- **Verification evidence:** Implemented. Review events carry no person (CHECK in migration 135), so **reassign** names the student and marks attendance (`status='present'`, `evidence_status='uncertain'`, reviewer audited, same transaction); confirm/reject never mark. Migration `142_edge_review_candidate.sql` stores the top roster candidate on attendance Review events (CHECK: Review only; tenant reference guard); it is excluded from the live security feed. Teacher route `GET /attendance/sessions/{id}/camera-sightings` returns name/candidate/time only. Admin review queue shows what the reassign did. Tests: `backend/tests/test_edge_review_attendance.py` (16), `test_edge_ingest.py::test_review_keeps_a_roster_candidate_but_never_broadcasts_it`, `::test_no_candidate_for_non_roster_spoof_or_security_cameras`, `frontend/tests/attendance-camera-review.test.js`, `frontend/tests/edge-review-attendance.test.js`. **Gap:** SQL/RLS verified with fakes only.

### FR-ATTEND-EVIDENCE-011 — `face_unavailable` for students without enrollment

- **Expected behavior:** At roster creation (and for late additions), students with no active biometric enrollment get `evidence_status='face_unavailable'` (already permitted by the migration 005 check) instead of `not_seen`. The review UI tells the teacher that a manual decision is needed.
- **Acceptance criteria:** Roster test with enrolled and unenrolled students.
- **Verification evidence:** Implemented. `ROSTER_EVIDENCE_SQL` (`attendance-lifecycle.js`) seeds `face_unavailable` at start and for late enrollees at close; close promotes only `live_match`. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) #11; lifecycle integration tests.

### FR-ATTEND-START-012 — Class start matches the timetable weekday

- **Current behavior:** Start validates semester active weekdays and the effective period, not the entry's own weekday.
- **Expected behavior:** The local class date's weekday equals the timetable entry's weekday. A different day needs an explicit reschedule reason (same rule as room/time changes) or fails with `409`.
- **Verification evidence:** Implemented. `validateScheduledWeekday` compares ISO weekday (1–7) of the org-local start with `timetable_entries.day_of_week`; 409 outside test mode. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) #12/#13.

### NFR-ATTEND-TESTMODE-013 — Test mode is explicit opt-in

- **Current behavior:** `attendance-session-policy.js` enables test mode whenever the environment is not production and `ATTENDANCE_TEST_MODE !== 'false'`, so it is on by default.
- **Expected behavior:** Enabled only when `ATTENDANCE_TEST_MODE=true` and the environment is not production. It stays ignored in production.
- **Acceptance criteria:** Unit tests for unset, `false`, `true`, and production + `true`.
- **Verification evidence:** Implemented. Test mode only when `ATTENDANCE_TEST_MODE === 'true'` and the runtime is not production. Local `docker-compose.yml` and `.env.example` still opt in explicitly for development. Policy unit tests.

### FR-ATTEND-ROSTER-014 — Roster limited to the entry's section

- **Current behavior:** The roster inserts every non-dropped `course_enrollments` row for the offering.
- **Expected behavior:** When the timetable entry's section can be derived, only students in that section are rostered. Otherwise the offering-wide roster is kept and the session records that it was not section-scoped.
- **Verification evidence:** **Not implemented.** `timetable_entries.section_id` exists, but no table links a student to a section (neither `people` nor `course_enrollments`). Needs a student-section membership column, an admin assignment flow and a backfill; deferred as a schema change.

### NFR-ATTEND-PRIV-015 — Attendance sightings stay out of security logs

- **Current behavior:** `services/recognition.py` calls `insert_log` for every prediction, including attendance sessions, so classroom sightings land in security `system_logs`.
- **Expected behavior:** Attendance-purpose recognition writes only attendance evidence; no `system_logs` row. Security cameras are unchanged.
- **Acceptance criteria:** A test asserts no `insert_log` call on the attendance path.
- **Verification evidence:** Implemented. `recognize_faces` skips `insert_log` when `camera_purpose == 'attendance'`. Test: `test_attendance_openset.py::test_classroom_sightings_stay_out_of_the_security_log`.

### FR-ATTEND-TRACK-016 — Multi-frame identity agreement before marking

- **Expected behavior:** On the teacher-device path, a live track must produce the same accepted identity (FR-ATTEND-MATCH-001) on at least N frames (configured, N ≥ 2) before marking; frames must fall inside a sliding window. The edge path additionally requires N consecutive agreeing decisions on the track; a disagreeing decision resets it.
- **Failure behavior:** Too few agreeing frames → no mark, the track continues.
- **Verification evidence:** Implemented on both paths. Teacher device: `IdentityAgreement` in `api/services/recognition.py` needs `ATTENDANCE_MIN_AGREEING_FRAMES` (default 2) accepted live frames of the same student per stream within `ATTENDANCE_AGREEMENT_WINDOW_SECONDS` (default 20); frames of other students do not reset it (sliding window). Edge: `TrackState.agreeing_person/agreeing_crops`; a different or non-known decision resets. Tests: `test_attendance_openset.py` (one frame no mark, two frames mark, per stream, window expiry) and `test_edge_ingest.py::test_attendance_marks_only_after_two_live_crops`.

### FR-ATTEND-LATE-017 — Automatic lateness from first sighting

- **Expected behavior:** At draft creation, a camera-present student whose `first_seen_at` is later than `actual_start + grace` (organization policy) is drafted as `late`. The teacher can still override with a reason (FR-ATTEND-OVERRIDE-008). Late credit follows `lateCredit`.
- **Verification evidence:** Implemented. At close, `live_match` with `first_seen_at > actual_start + LATE_ARRIVAL_GRACE_MINUTES` (10) is drafted `late`; the teacher can keep it without a reason. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) #8/#17; lifecycle tests. The grace is a constant, not yet organization policy.

## Low severity

### NFR-ATTEND-WORKER-018 — In-process liveness and track state

- **Constraint:** Liveness windows (`stream_key`) and edge `runtime.tracks` live in process memory. With several backend workers, a track's frames can split across processes and never reach a live or fused decision.
- **Expected behavior:** The single-worker requirement is documented in deployment docs and guarded: startup logs a clear warning or refuses to start when configured with more than one worker, unless shared state is introduced.
- **Verification evidence:** Implemented as a guard: `api/core/lifecycle.py` logs an error at startup when `WEB_CONCURRENCY > 1`. It does not refuse to start. Deployment docs not yet updated. No automated test.

### FR-ATTEND-AUDIT-019 — Automatic end is audited as the system

- **Expected behavior:** When the sweep or pre-start expiry calls `closeClassSession`, the audit actor is `system` with a cause (`schedule_end`). A manual stop is attributed to the teacher.
- **Verification evidence:** Implemented. `AUTO_END_CLASS` has `actor_user_id = NULL` and `after_values.system = true`; migration `141_attendance_system_audit_actor.sql` allows a null actor only for system events (CHECK). Lifecycle integration tests.

### FR-ATTEND-CORRECT-020 — Admin correction preserves camera evidence

- **Expected behavior:** An admin correction changes `status` and review metadata but never clears `evidence_status`, `first_seen_at` or `best_similarity`. The audit includes the before values.
- **Verification evidence:** Implemented. Admin correction and correction-request approval keep `evidence_status` and store before-values; teacher review/finalize keep `live_match` and reviewer-confirmed `uncertain` evidence. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) (#20 tests and 'teacher finalize keeps reviewer-confirmed camera evidence').

### FR-ATTEND-CORRECT-021 — Correction requires the attendance module

- **Expected behavior:** Teacher and admin correction routes check that the organization has the attendance module entitled; otherwise `403`.
- **Verification evidence:** Implemented. Session correction was already gated by the router; an explicit check was added, and approving an attendance correction request now needs the attendance module (403 otherwise). `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) #21.

### NFR-ATTEND-TZ-022 — One organization timezone

- **Current behavior:** SQL uses `COALESCE(os.timezone,'Asia/Karachi')` in several places.
- **Expected behavior:** One helper/source resolves the organization timezone for start windows, weekday checks, lateness, sweeps and reports. The fallback is defined once.
- **Verification evidence:** Implemented for attendance. One `DEFAULT_ORGANIZATION_TIMEZONE`; schedule, class start and roster sync use `organization_settings.timezone`. Remaining: the people-directory current-semester query and edge after-hours alerts (`EDGE_SITE_TIMEZONE`) still use other clocks. `auth-service/tests/attendance-hardening.integration.test.js` (PGlite, all migrations) #22.

## Missing features (not in this effort)

- Student self-view of their own attendance.
- Student attendance disputes and their resolution.
- Low-attendance notifications to students and advisors.
- Reminders for unreviewed or unsubmitted class reviews.
- Department-level attendance analytics.
- A configurable per-offering class cap (currently fixed at 16).

## SQA defect fixes (2026-11-30)

Independent SQA tests: `backend/tests/test_sqa_attendance_edge.py`, `auth-service/tests/sqa-attendance-db.test.js`,
`auth-service/tests/sqa-attendance-routes.test.js`, `frontend/tests/sqa-attendance-review.test.js` — all 35 pass.

| # | Defect | Fix |
|---|---|---|
| D1 | Retried edge message counted twice toward agreement/liveness | `TrackRegistry.first_count` per message id |
| D2 | Re-sent identical `final` crop counted as a second frame | `add_sample` returns False for a duplicate; a duplicate `final` is not fresh |
| D3 | Student staying on one track into the next class never marked | `TrackState.session_id` + `bind_session` resets mark, agreement and liveness when the session changes |
| D4 | One identity's many templates hid the runner-up (margin bypass) | `rank_identities` searches the store window (100); a full window with one identity appends the lowest score as a conservative runner-up bound |
| D5 | Per-camera margin 0 bypassed `ATTENDANCE_MIN_MARGIN` | attendance cameras use `max(camera margin, ATTENDANCE_MIN_MARGIN)` |
| D6 | Approving a stale correction request overwrote a later correction | approval returns 409 when the current value differs from `previous_value` (attendance and marks) |
| D7 | Attendance correction request allowed with only the assessments module | each request kind needs its own module (403) |
| D8 | Reviewer-confirmed late sighting recorded `present` | reviewer UPDATE applies the 10-minute grace (`late`); a test keeps it equal to `LATE_ARRIVAL_GRACE_MINUTES` |
| D9 | Exact-margin gap rejected by float rounding | shared `meets_margin` (tolerance 1e-9) in `decide` and `_identify_in_roster` |
| D10 | Config accepted 1 agreeing frame and a negative/NaN margin | startup fails: frames >= 2, margin finite in 0..0.3 |
| D11 | Admin correction reason unbounded | admin correction, request and review reasons limited to 500 |
| D12 | `face_unavailable` described as "not accepted by the camera" | own label: no face enrollment on file |
| D13 | Stop message counted camera-drafted `late` as not accepted | counts students neither camera-accepted nor reviewer-confirmed |
| D14 | Accepted-faces list keyed by display name | keyed by `person_id` (new optional, match-only field on `DetectionPrediction`) |
