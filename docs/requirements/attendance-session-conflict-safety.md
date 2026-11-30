# Attendance session conflict safety

## FR-ATTEND-START-001: Room-confirmed camera start

Goal: a teacher starts attendance only for an assigned timetable entry and explicitly confirms the actual room and capture source.

Preconditions: the teacher has active attendance access; the timetable entry belongs to that teacher and organization; the occurrence is inside the timetable effective period; the selected room is active in the same organization.

Expected behavior: the teacher-device webcam is the default capture source and requires a successful local preview before session creation; it does not inherit a room camera. Room-camera mode resolves exactly one enabled attendance camera from the confirmed room. The teacher may confirm any active organization room. The active window contains the current organization time, starts no more than five minutes early, ends later than it starts, lasts at most four hours, stays inside institution teaching hours, and does not overlap the configured break. The local class date must be one of the semester's configured active weekdays and remain inside the timetable effective period. Room or time changes require a reason.

A room or time change cannot take a room that the published timetable gives to another course during the requested window on that weekday and date; touching windows are allowed. Before the teacher, room and camera checks run, any session for those resources whose end time has passed is closed through the shared lifecycle path, so a finished class never blocks the next one while the periodic sweep is pending. The 16-class limit counts held classes only; rejected, deleted and cancelled sessions do not consume it, while class numbers stay unique. Calendar dates are compared as `YYYY-MM-DD` text produced by SQL, never as driver `Date` objects.

Failure behavior: missing, ambiguous, archived, cross-organization, already occupied, timetable-reserved, expired, excessively early, or overlong choices fail without creating a session or roster.

Authorization: teacher ownership and organization scope are enforced by the auth service; browser state is not authoritative.

Acceptance and evidence: unit boundary/fuzz tests cover time and camera resolution; namespaced PostgreSQL advisory locks (teacher → offering → room → camera, always in that order) plus partial unique indexes prevent simultaneous active sessions for the same teacher, room, or camera; route insertion, roster snapshot, and audit event share one transaction. `auth-service/tests/attendance-routes.integration.test.js` runs the start/stop routes on PGlite with every migration, including production mode (test mode off).

## FR-ATTEND-RECOG-002: Active-session evidence only

Recognition is accepted only for the owning teacher's active session whose end time has not passed. A session that exists but is no longer live answers `409` with review guidance (never a silent success); the browser capture loop stops and releases the camera on `401/403/404/409`, stops at the class end time, pauses while the tab is hidden, and backs off exponentially (2 s to 15 s) on transient failures. A matched identity must be in the session roster and have an active biometric enrollment. The database serializes recognition with end/review transitions; evidence arriving after expiry or state change must not update attendance. Images remain transient and raw embeddings are never returned.

## FR-ATTEND-LIFECYCLE-003: Scheduled defaults, review, and correction

The teacher start flow defaults to the published occurrence date, time, and
room, with the teacher-device webcam selected. The teacher may choose another
active organization room, an enabled attendance camera attached to that room,
or a valid alternative date/time; changed scheduling data requires a reason.

Only the teacher who started an active class may stop it (co-teachers may still
review and submit). Manual stop, the per-teacher expiry on schedule load, the
15-second background sweep and the pre-start expiry all call one function,
`closeClassSession` in `auth-service/src/attendance-lifecycle.js`, so the draft
is identical whichever runs first. At its configured actual end,
an active session transitions automatically to `review`, releases its camera
and room, and promotes accepted live-match evidence to draft `present` records.
Students without accepted evidence stay `unresolved` (the schema forbids an
unreviewed `absent`); the review screen shows them as an absent draft that the
teacher confirms on submission. Students enrolled after the class started are
added to the review roster as `unresolved`.
Automatic transition never finalizes attendance. The owning teacher reviews all
unresolved records and explicitly submits attendance. First submission opens
one non-renewable 48-hour teacher correction window; after it closes, only the
existing audited administrator-correction hierarchy applies. The independent
gradebook submission window remains 24 hours.

## FR-ATTEND-DISPOSITION-004: Reject or delete complete class attendance

Goal: the owning teacher can reject generated attendance before submission or
delete a submitted class attendance during the existing correction window
without destroying its audit evidence.

Preconditions: rejection requires a teacher-owned session in `review`;
deletion requires a teacher-owned `finalized` session whose fixed
`teacher_editable_until` time is still in the future. Both actions require a
reason of 5 to 2,000 characters and active attendance access.

Expected behavior: after confirming the complete roster, the interface exposes
Submit attendance and Reject attendance. Submission makes the class finalized;
its history row then exposes Review attendance and Delete attendance until the
48-hour deadline. Rejection moves the session to `rejected`. Deletion moves it
to `deleted`, removes it from teacher history and academic attendance totals,
and retains its attendance rows plus actor, time, reason, and audit event.

Failure behavior: cross-tenant, non-owning, wrong-state, expired-window, or
invalid-reason requests fail without changing session or attendance state.

Authorization: teacher ownership, organization scope, lifecycle state, and the
48-hour deadline are enforced transactionally by the auth service; UI controls
are informational and are not an authorization boundary.

Acceptance and evidence: route contract tests assert ownership, state, reason,
audit, history filtering, and the server-side deadline. Migration constraints
make disposition metadata mandatory for rejected and deleted states. Reports
continue to calculate only finalized records.

## Remaining integration verification

`auth-service/tests/attendance-lifecycle.integration.test.js` verifies on PGlite (real PostgreSQL, single connection): unique-index rejection of a second active class per teacher/room, recognition finding no live session after stop, identical manual/automatic drafts, sweep idempotency, the class-limit rule and timetable room conflicts. PGlite has one connection, so these tests prove the guards and the serialized outcomes but not true parallel interleavings; a multi-connection PostgreSQL race test remains open.

## Development flow testing

Outside production, `ATTENDANCE_TEST_MODE=true` temporarily bypasses semester
weekday, timetable-period, break-hour, and 16-class limits so repeated teacher
start/stop/review tests can be performed. It does not bypass authentication,
teacher ownership, room/camera availability, active-session concurrency,
roster scope, liveness, or audit logging. Production always ignores this mode.
Hardening (open-set matching, capture-time edge attribution, explicit test-mode opt-in and more) is tracked in [attendance-auto-hardening.md](attendance-auto-hardening.md).
