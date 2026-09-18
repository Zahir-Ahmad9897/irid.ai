# Modular subscriptions and attendance requirements

## Product modules

- `security`: entrance/exit cameras, liveness-gated recognition, temporary unknown visitor tracking, security logs.
- `attendance_beta`: academic structure, scheduled teacher sessions, classroom cameras, course-scoped recognition, attendance review and finalization.

An organization receives no module implicitly. A `super_admin` may change subscription metadata but cannot read tenant operational data. Every tenant operation requires both membership authorization and an active entitlement.

## Invariants

- **INV-ENT-001:** UI visibility is advisory; every protected operation enforces its entitlement server-side.
- **INV-OWNER-002:** super admins can read organization name, plan, entitlement state, aggregate usage and health only—not people, cameras, recognition events, attendance or tenant audit payloads.
- **INV-GALLERY-002:** recognition selects an organization gallery before any FAISS lookup; legacy/global mappings are never searched for tenant requests.
- **INV-ATT-001:** a teacher can start only their scheduled session; one timetable row resolves course, semester, teacher, room and camera.
- **INV-ATT-002:** room/time overrides apply to one class session and never mutate the timetable row.
- **INV-ATT-003:** changing the actual room resolves the camera from the new room; a room without an enabled attendance camera cannot start automated attendance.
- **INV-ATT-004:** recognition candidates are restricted to active course enrollments for the resolved offering.
- **INV-ATT-005:** ending a class never silently marks an unseen student present. Seen/live/accepted evidence may be proposed present; every unresolved record remains review-required.
- **INV-ATT-006:** finalized attendance is immutable except through an explicit audited correction workflow.
- **INV-AUDIT-002:** timetable, room, time, lifecycle and attendance changes record actor, before/after values, reason, tenant and timestamp.

## Session state machine

`scheduled -> active -> review -> finalized`

Additional terminal transition: `scheduled -> cancelled`.

- Start requires `scheduled`, assigned teacher, active `attendance_beta`, an actual room, and an enabled room camera.
- End requires `active` and moves to `review` after unresolved attendance rows are materialized.
- Review updates allow `present|absent|late|excused` with actor and reason.
- Finalize requires `review` and zero unresolved rows.
- No transition may return a finalized or cancelled session to an earlier state.

## Teacher scheduling

- `FR-ATTEND-TEACHER-001`: Organization admins provision teacher accounts in a home department. A teacher may be assigned offerings owned by any department in the same organization.
- `FR-ATTEND-TEACHER-002`: A teacher schedule contains only offerings joined through that authenticated teacher record.
- `FR-ATTEND-TIMETABLE-001`: A weekly entry binds course, semester, teacher, room, ISO weekday, start/end time, and effective dates. Overlapping entries for either the teacher or room are rejected.
- `FR-ATTEND-SESSION-001`: Start Class resolves the scheduled room and its enabled camera. A different room automatically selects that room's camera.
- `FR-ATTEND-SESSION-002`: Room/time changes affect only the class session, require a reason, and create a tenant audit event; they never update the weekly timetable.

## Acceptance cases

- Cross-tenant IDs always return 404/403 without revealing existence.
- Department admins configure only assigned departments.
- Teachers cannot edit timetables, rooms, cameras, courses or enrollments.
- Teachers cannot start another teacher's class.
- Teacher overrides cannot modify the recurring timetable.
- Disabling `attendance_beta` blocks new starts but preserves historical records.
- Disabling `security` blocks security camera processing and unknown tracking.
- Super-admin usage contains counts only and excludes identity/log contents.

## Camera-purpose isolation

- `FR-CAMERA-001`: Organization admins manage all cameras in their tenant. Department admins manage only cameras assigned to their departments; cross-department identifiers return 404/403.
- `FR-CAMERA-002`: `entrance`, `exit`, and `interior` cameras may produce security known/unknown events but can never produce attendance evidence.
- `FR-CAMERA-003`: `attendance` cameras require a department and classroom and may be resolved only by an active class session.
- `FR-CAMERA-004`: RTSP connection details are encrypted at rest and never returned through ordinary management responses or audit payloads.
- `FR-CAMERA-005`: A classroom session fails closed when its selected room has no enabled attendance-purpose camera.
