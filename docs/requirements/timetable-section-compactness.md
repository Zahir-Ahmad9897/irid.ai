# Timetable section compactness

## FR-TIMETABLE-001 — Limit student idle gaps

- **Goal:** Keep each cohort/section's classes compact so students are not scheduled for widely separated classes on the same day.
- **Preconditions:** An authorized organization or department administrator generates a timetable from the institutional catalog.
- **Expected behavior:** Consecutive classes for the same section on the same teaching day have no more than 60 minutes between the earlier class ending and the later class starting. The configured break is part of elapsed idle time. Classes on different days are independent.
- **Failure behavior:** If room, teacher, pinned-session, break, and compactness constraints cannot all be satisfied, generation returns no partial timetable and reports the schedule as infeasible.
- **Authorization:** Existing protected timetable-generation authorization remains authoritative; this constraint introduces no new client authority.
- **Acceptance criteria:** The generated payload declares `max_section_idle_minutes: 60`; the solver enforces it as a hard constraint; automated tests cover a valid compact day and infeasible pinned classes with an excessive gap.
- **Verification evidence:** `timetable/tests/test_section_idle_gap.py` and the timetable/frontend test suites.

### State contract

- **Input:** Valid timetable snapshot plus the maximum section idle duration.
- **Transition:** The solver assigns non-overlapping sessions while ensuring that any same-day pair farther apart than the limit has another class for that section between it.
- **Postcondition:** Sorting a section's classes by start time yields no consecutive idle interval above the configured maximum.
- **Forbidden state:** A feasible result containing a same-section, same-day consecutive gap above the maximum.
