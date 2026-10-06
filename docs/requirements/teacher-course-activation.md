# Teacher course enrollment and semester activation

## FR-TIMETABLE-COURSE-001 — Yearly teacher course enrollment

- **Goal:** An organization or department administrator records every course a teacher may teach during the academic year without forcing that course into the current timetable.
- **Preconditions:** The actor has academic-scheduling access; the teacher and courses belong to the same organization; a primary course belongs to the teacher's home department and a secondary course does not.
- **Expected behavior:** Enrolled courses are retained as teacher-course qualifications and can be activated or deactivated independently.
- **Failure behavior:** Cross-tenant, missing, or invalid primary/secondary selections are rejected atomically.
- **Authorization:** `owner`, `org_admin`, or the assigned `department_admin`; department scope is enforced by the service.
- **Acceptance criteria:** Saving an inactive enrolled course keeps it available in the teacher editor but excludes it from timetable generation.
- **Evidence:** `auth-service/tests/timetable-current-assignments.test.js` and `frontend/tests/scheduling-resource-sharing.test.js`.

## FR-TIMETABLE-COURSE-002 — Active semester course assignment

- **Goal:** An administrator explicitly marks which enrolled teacher courses run in the currently active matching semester.
- **Preconditions:** The course is enrolled for the teacher and an active semester exists in the course department at the course's academic level.
- **Expected behavior:** Activation creates or restores the teacher-course assignment for that exact active semester. Deactivation archives the assignment and any current section binding while retaining yearly enrollment.
- **Failure behavior:** Activating a non-enrolled course, a course without a matching active semester, or an invalid section fails without partial updates.
- **Authorization:** Same as `FR-TIMETABLE-COURSE-001`.
- **Acceptance criteria:** The editor communicates enrolled and active counts separately and exposes an accessible active/inactive control.
- **Evidence:** Catalog contract tests, frontend selector tests, and production frontend build.

## FR-TIMETABLE-COURSE-003 — Active-only timetable input

- **Goal:** Electives and other courses not taught this semester or year must not create missing-teacher conflicts.
- **Preconditions:** At least one department and active semester are selected for generation.
- **Expected behavior:** Only courses with an explicit, current teacher-course-semester assignment enter the solver payload. The generator never falls back to an arbitrary qualified teacher.
- **Failure behavior:** The backend gateway rejects stale or forged course/teacher/semester tuples with `409` and requests a catalog refresh.
- **Authorization:** Timetable module and organization/department scope checks remain authoritative on the backend.
- **Acceptance criteria:** Inactive enrolled courses are absent from readiness counts and solver input; active assignments are revalidated immediately before proxying generation.
- **Evidence:** `backend/tests/test_timetable_gateway_scope.py`, `frontend/tests/timetable-department-scope.test.js`, and `frontend/tests/timetable-diagnostics-actions.test.js`.

## State contract

`not enrolled -> enrolled/inactive -> enrolled/active -> enrolled/inactive`

- Removing enrollment also removes activation.
- Activation implies enrollment and a matching active semester.
- Section assignment implies an active teacher-course-semester assignment.
- Inactive courses must never enter system-data timetable generation.

## FR-ATTENDANCE-ROSTER-001 — Complete roster on class stop

- **Goal:** Stopping a webcam attendance session returns attendance for every student enrolled in the offering, not only recognized faces.
- **Preconditions:** The teacher owns an active class session and its offering has a non-empty synchronized roster.
- **Expected behavior:** Live biometric matches become `present`; every remaining unresolved roster member becomes `absent`; the response includes every student and exact total, present, and absent counts.
- **Failure behavior:** An empty offering roster prevents class start. A non-owner or already-ended session cannot be stopped.
- **Authorization:** Teacher ownership and organization scope are enforced by the auth service; biometric recognition is restricted to session roster identities.
- **Acceptance criteria:** For a 43-student offering, the stop response contains 43 student records and `summary.total === 43`, with `summary.present + summary.absent === 43`.
- **Evidence:** `auth-service/tests/timetable-current-assignments.test.js` and `frontend/tests/teacher-schedule-diagnostics.test.js`.
