# Timetable product requirements

## FR-TIMETABLE-001 — Standalone account and subscription

- Goal: an external client can sign up without joining an organization and use only the timetable product.
- Preconditions: valid name, email, and 12-character password.
- Expected: the account receives an active Alpha test subscription and a private manual workspace; superadmins can change plan or suspend/activate access.
- Failure: duplicate/invalid signup is rejected without an authenticated session.
- Authorization: external clients cannot access institution data or other application modules.
- Acceptance: an active client lands on `/timetable`; suspended clients cannot create sessions or call timetable APIs.

## FR-TIMETABLE-002 — Manual planning catalog

- Goal: a subscribed client can add, edit, delete, scroll, and collapse departments, semesters, courses, teachers, assignments, rooms/labs, and day settings.
- Expected: semesters support numbers 1–14 and explicit Monday–Friday selections; sections belong to a semester; courses retain an owning department and define session hours/frequency/type; teachers retain a home department and primary/secondary capability; rooms define ownership, type, capacity, and borrowing.
- Failure: incomplete, duplicate, invalid, or cross-referenced records are rejected with an actionable message.
- Authorization: the workspace is scoped to the authenticated user.
- Acceptance: a saved workspace reloads unchanged and is the only source used for manual generation.

## FR-TIMETABLE-003 — Institution database mode

- Goal: organization and department admins can generate from the live academic database.
- Expected: the submitted catalog must match authoritative departments, active weekdays, day settings, teacher-course qualifications, and scoped resources.
- Failure: stale or tampered data returns a conflict/forbidden response and tells the operator to refresh.
- Authorization: department admins remain restricted to assigned departments; external clients cannot select this mode.
- Acceptance: changed catalog data invalidates a cached result and the next generation uses the new values.

## FR-TIMETABLE-004 — Solver constraints and output

- Goal: generate a feasible schedule from configured session duration/frequency, semester weekdays, teachers, rooms, and break/day boundaries.
- Expected: primary assignments keep teacher, course, and destination semester in one department. Secondary assignments may borrow a teacher, offer another department's course into the destination semester/section, or do both. Sessions never overlap the break; same-section lecture sessions do not repeat on one day; rooms and secondary teachers may cross departments only when allowed; borrowed resources are visibly identified; results remain editable and exportable to Excel.
- Failure: infeasible input produces a clear error and preserves the input workspace.
- Authorization: generation requires an active timetable entitlement/subscription.
- Acceptance: the asynchronous job survives page navigation/reload, shows a success state, and exposes edit/export actions when complete.
# FR-TIMETABLE-SECTION-DAY-001 — Productive section days

Every configured active weekday for a semester section must contain at least two sessions. The optimizer should prefer three sessions per active day when the weekly load permits it. If the course load cannot satisfy the hard two-session minimum across all configured days, generation must return an actionable infeasibility result instead of a one-class travel day.
