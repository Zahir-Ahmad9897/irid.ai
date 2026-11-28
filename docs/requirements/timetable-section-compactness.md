# Timetable section compactness

## FR-TIMETABLE-001 — Limit student idle gaps

- **Goal:** Keep each cohort/section's classes compact so students are not scheduled for widely separated classes on the same day.
- **Preconditions:** An authorized organization or department administrator generates a timetable from the institutional catalog.
- **Expected behavior:** Consecutive classes for the same section on the same teaching day have no more than 60 minutes between the earlier class ending and the later class starting when idle-gap mode is `hard` or the normal `relax_at_scale` model succeeds without relaxation. The configured break is part of elapsed idle time. Classes on different days are independent.
- **Failure behavior:** In `hard` mode, incompatible room, teacher, pinned-session, break, and compactness constraints return no partial timetable. In `relax_at_scale` mode, large decomposed snapshots may omit only the idle-gap target; the returned timetable remains conflict-free and carries an explicit review warning. In `off` mode the target is not evaluated.
- **Authorization:** Existing protected timetable-generation authorization remains authoritative; this constraint introduces no new client authority.
- **Acceptance criteria:** The generated payload declares `max_section_idle_minutes: 60` and an explicit policy mode; automated tests cover a valid compact day, hard-mode infeasibility, and controlled large-snapshot relaxation.
- **Verification evidence:** `timetable/tests/test_section_idle_gap.py` and the timetable/frontend test suites.

### State contract

- **Input:** Valid timetable snapshot plus the maximum section idle duration.
- **Transition:** The solver assigns non-overlapping sessions while ensuring that any same-day pair farther apart than the limit has another class for that section between it.
- **Postcondition:** Without a declared relaxation, sorting a section's classes by start time yields no consecutive idle interval above the configured maximum.
- **Forbidden state:** A result violates the idle-gap target without either enforcing `hard`, declaring `section_idle_gap` relaxation, or selecting `off`.
