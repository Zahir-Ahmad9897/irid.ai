# Administrator-managed teacher time preferences

## FR-TIMETABLE-TEACHER-PREF-001 — Configure a preferred teaching window

- **Goal:** An organization administrator, department administrator, or authenticated manual-workspace owner can configure one optional preferred daily teaching window for each teacher while preparing a timetable.
- **Preconditions:** The teacher exists in the selected system catalog or private manual workspace, and the timetable day uses 30-minute boundaries.
- **Expected behavior:** A preference contains a start time, end time, and priority (`low`, `medium`, `high`, or `maximum`). Priority defaults to `low`. Manual preferences are saved with the private workspace; institution preferences are saved on the teacher's scheduling record by an authorized administrator.
- **Failure behavior:** Partial, malformed, out-of-day, or non-30-minute windows are rejected before solving with an actionable error.
- **Authorization:** Teachers cannot configure these values. Existing timetable authorization remains authoritative; department administrators remain limited to their assigned scope.
- **Acceptance criteria:** Both system-data and manual-data generation payloads carry the configured preferences, while generation without preferences remains backward compatible.
- **Verification evidence:** Timetable solver, gateway, workspace-policy, and frontend tests.

## FR-TIMETABLE-TEACHER-PREF-002 — Priority-aware soft scheduling

- **Goal:** Place teachers' sessions inside their preferred windows when the hard timetable constraints permit it.
- **Expected behavior:** A session is satisfied only when its complete duration fits inside the preferred window. The solver minimizes unsatisfied sessions in strict priority order: `maximum`, `high`, `medium`, then `low`. Equal-priority choices use the existing deterministic teacher/session model order and generation seed.
- **Failure behavior:** A preference never causes a conflict or makes an otherwise feasible timetable infeasible. Sessions may be placed outside the window, and the result reports how many configured preferences were not satisfied.
- **Acceptance criteria:** A higher-priority teacher wins a contested preferred slot; hard room, section, teacher, break, travel, and daily-load constraints remain intact; no-preference snapshots preserve existing behavior. Generation first establishes hard feasibility, then optimizes soft preferences within the remaining time. If optimization times out, the valid draft is returned with a warning rather than being misreported as infeasible.
- **Scalability behavior:** Large single-department snapshots may be decomposed by semester in descending load order. Previously placed teacher and room intervals remain hard reservations for later semesters, so decomposition cannot introduce cross-semester resource collisions.

### State contract

- **Input:** Valid scheduling snapshot with zero or more teacher preference windows.
- **Transition:** Hard constraints establish the feasible schedules; lexicographically dominant soft penalties select the schedule with the fewest violations by priority.
- **Postcondition:** Every returned session is conflict-free and declares whether its configured teacher preference was satisfied.
- **Forbidden state:** Rejecting a feasible timetable solely because a soft teacher preference cannot be met.
