# Attendance session conflict safety

## FR-ATTEND-START-001: Room-confirmed camera start

Goal: a teacher starts attendance only for an assigned timetable entry and explicitly confirms the actual room and capture source.

Preconditions: the teacher has active attendance access; the timetable entry belongs to that teacher and organization; the occurrence is inside the timetable effective period; the selected room is active in the same organization.

Expected behavior: the teacher-device webcam is the default capture source and requires a successful local preview before session creation; it does not inherit a room camera. Room-camera mode resolves exactly one enabled attendance camera from the confirmed room. The teacher may confirm any active organization room. The active window contains the current organization time, starts no more than five minutes early, ends later than it starts, lasts at most four hours, stays inside institution teaching hours, and does not overlap the configured break. The local class date must be one of the semester's configured active weekdays and remain inside the timetable effective period. Room or time changes require a reason.

Failure behavior: missing, ambiguous, archived, cross-organization, already occupied, expired, excessively early, or overlong choices fail without creating a session or roster.

Authorization: teacher ownership and organization scope are enforced by the auth service; browser state is not authoritative.

Acceptance and evidence: unit boundary/fuzz tests cover time and camera resolution; PostgreSQL transaction locks plus partial unique indexes prevent simultaneous active sessions for the same teacher, room, or camera; route insertion, roster snapshot, and audit event share one transaction.

## FR-ATTEND-RECOG-002: Active-session evidence only

Recognition is accepted only for the owning teacher's active session. A matched identity must be in the session roster and have an active biometric enrollment. The database serializes recognition with end/review transitions; evidence arriving after expiry or state change must not update attendance. Images remain transient and raw embeddings are never returned.

## FR-ATTEND-LIFECYCLE-003: Scheduled defaults, review, and correction

The teacher start flow defaults to the published occurrence date, time, and
room, with the teacher-device webcam selected. The teacher may choose another
active organization room, an enabled attendance camera attached to that room,
or a valid alternative date/time; changed scheduling data requires a reason.

The teacher may stop an active class at any time. At its configured actual end,
an active session transitions automatically to `review`, releases its camera
and room, and promotes accepted live-match evidence to draft `present` records.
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

A PostgreSQL concurrency test should race two teachers for one room/camera and race recognition against session end. The schema guards make the forbidden states unreachable, but this repository test pass does not claim a live-database concurrency proof.

## Development flow testing

Outside production, `ATTENDANCE_TEST_MODE=true` temporarily bypasses semester
weekday, timetable-period, break-hour, and 16-class limits so repeated teacher
start/stop/review tests can be performed. It does not bypass authentication,
teacher ownership, room/camera availability, active-session concurrency,
roster scope, liveness, or audit logging. Production always ignores this mode.
