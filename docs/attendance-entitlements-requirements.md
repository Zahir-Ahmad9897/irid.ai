# Modular subscriptions and attendance requirements

## Product modules

- `security`: entrance/exit/interior cameras, SCRFD-based recognition without attendance liveness, temporary unknown visitor tracking, security logs.
- `attendance_beta`: academic structure, scheduled teacher sessions, classroom cameras, course-scoped recognition, attendance review and finalization.

An organization receives no module implicitly. A `super_admin` may change subscription metadata but cannot read tenant operational data. Every tenant operation requires both membership authorization and an active entitlement.

## Invariants

- **INV-ENT-001:** UI visibility is advisory; every protected operation enforces its entitlement server-side.
- **INV-OWNER-002:** super admins can read organization name, plan, entitlement state, aggregate usage and health only—not people, cameras, recognition events, attendance or tenant audit payloads.
- **INV-GALLERY-002:** recognition selects an organization gallery before any FAISS lookup; legacy/global mappings are never searched for tenant requests.
- **INV-ATT-001:** a teacher can start only their scheduled session; one timetable row resolves course, semester, teacher, room and camera.
- **INV-ATT-002:** room/time overrides apply to one class session and never mutate the timetable row.
- **INV-ATT-003:** changing the actual room resolves its camera. If none exists, the active session may use a teacher-authorized browser/mobile/USB fallback; liveness and roster restrictions remain mandatory.
- **INV-ATT-004:** recognition candidates are restricted to active course enrollments for the resolved offering.
- **INV-ATT-005:** ending a class never silently marks an unseen student present. Seen/live/accepted evidence may be proposed present; every unresolved record remains review-required.
- **INV-ATT-006:** finalized attendance is immutable except through an explicit audited correction workflow.
- **INV-AUDIT-002:** timetable, room, time, lifecycle and attendance changes record actor, before/after values, reason, tenant and timestamp.

## Session state machine

`scheduled -> active -> review -> finalized`

Additional terminal transition: `scheduled -> cancelled`.

- Start requires `scheduled`, assigned teacher, active `attendance_beta`, and an actual room. A missing room camera opens the teacher-device fallback instead of weakening attendance controls.
- End requires `active` and moves to `review` after unresolved attendance rows are materialized.
- End immediately stops the teacher-device stream, records the real end time and releases the active room/camera reservation; attendance review does not retain the camera.
- Review updates allow `present|absent|late|excused` with actor and reason.
- Finalize requires `review` and zero unresolved rows.
- No transition may return a finalized or cancelled session to an earlier state.

## Teacher scheduling

- `FR-ATTEND-TEACHER-001`: Organization admins provision teacher accounts in a home department. A teacher may be assigned offerings owned by any department in the same organization.
- `FR-ATTEND-TEACHER-002`: A teacher schedule contains only offerings joined through that authenticated teacher record.
- `FR-ATTEND-TIMETABLE-001`: A weekly entry binds course, semester, teacher, room, ISO weekday, start/end time, and effective dates. Overlapping entries for either the teacher or room are rejected.
- `FR-ATTEND-SESSION-001`: Start Class resolves the scheduled room and its enabled camera. A different room automatically selects that room's camera.
- `FR-ATTEND-SESSION-002`: Room/time changes affect only the class session, require a reason, and create a tenant audit event; they never update the weekly timetable.
- `FR-ATTEND-SESSION-003`: “Schedule next class” selects the nearest future weekly occurrence and resets the form instead of retaining dates from a previous attempt.
- `FR-ATTEND-SESSION-004`: Invalid times, missing change reasons, duplicate sessions and room conflicts return a plain-language corrective action rather than database or API terminology.
- `FR-ATTEND-SESSION-005`: A teacher confirms the physical room, then explicitly chooses its assigned attendance camera or a teacher-device webcam test source. Browser capture opens immediately and may be hidden/reopened without ending class.
- `FR-ATTEND-SESSION-006`: Stop Class releases camera capture and opens the roster for verification. Submission starts one fixed 48-hour teacher editing window; after it closes, only an in-scope administrator may correct attendance with reason, audit and notifications.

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
- `FR-CAMERA-004`: RTSP, HTTP and SDK connection details are encrypted at rest and never returned through ordinary management responses or audit payloads.
- `FR-CAMERA-005`: A classroom without an enabled attendance camera may use only its teacher-owned active-session browser fallback; it still fails closed without PAD or a roster match.
- `FR-CAMERA-006`: Browser sources are immediately testable with webcams, mobile cameras and USB capture devices. Managed RTSP/HTTP/SDK sources remain `configured` until a deployment adapter reports them ready.
- `FR-CAMERA-007`: Security purposes use `scrfd_security`; attendance uses `scrfd_minifasnet`. A client cannot select or downgrade these profiles.

## Attendance reporting policy

- `FR-ATT-POLICY-001`: Until an approved version is assigned, reports use the explicit system default of 75% minimum attendance (FR-ATTEND-POLICY-007) and identify it as a default ("Policy source" in the report and CSV).
- `FR-ATT-POLICY-002`: Organization administrators publish organization policies. Department administrators publish only policies scoped to their assigned department. Policies are immutable versions and cannot be assigned across departments.
- `FR-ATT-REPORT-001`: Each student row shows attendance percentage, finalized classes, present, absent and pending totals. Below-threshold results are red; threshold-meeting results are green; pending evidence remains undecided.
