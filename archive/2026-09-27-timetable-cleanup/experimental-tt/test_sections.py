"""
Minimal test proving the new section-level constraint:
  - Sec A and Sec B of the SAME semester CAN run different classes in parallel
  - A course targeted at a specific section only blocks that section
  - A course with no "section" (defaults to "ALL") is shared -> blocks BOTH
    sections at once (same interval, same room/teacher, attended together)
"""
from solver import TimetableSolver

data = {
    "departments": [{"id": 1, "name": "CSE"}],
    "semesters": [
        {"id": 1, "department_id": 1, "label": "CSE-3", "active_days": [0, 1, 2, 3, 4],
         "sections": ["A", "B"]},
    ],
    "courses": [
        {"id": 1, "department_id": 1, "name": "DSA (Sec A only)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
        {"id": 2, "department_id": 1, "name": "DSA (Sec B only)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
        {"id": 3, "department_id": 1, "name": "Shared Elective (ALL sections)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    ],
    "teachers": [
        {"id": 1, "name": "Teacher-A", "department_id": 1, "max_hours_per_week": 20},
        {"id": 2, "name": "Teacher-B", "department_id": 1, "max_hours_per_week": 20},
        {"id": 3, "name": "Teacher-Shared", "department_id": 1, "max_hours_per_week": 20},
    ],
    "assignments": [
        {"teacher_id": 1, "course_id": 1, "semester_id": 1, "role": "primary", "section": "A"},
        {"teacher_id": 2, "course_id": 2, "semester_id": 1, "role": "primary", "section": "B"},
        {"teacher_id": 3, "course_id": 3, "semester_id": 1, "role": "primary"},  # no "section" -> ALL
    ],
    "rooms": [
        {"id": 1, "department_id": 1, "name": "Room-1", "type": "room", "capacity": 60, "borrowable": True},
        {"id": 2, "department_id": 1, "name": "Room-2", "type": "room", "capacity": 60, "borrowable": True},
        {"id": 3, "department_id": 1, "name": "Room-3", "type": "room", "capacity": 60, "borrowable": True},
    ],
    "settings": {"day_start_min": 8 * 60, "day_end_min": 17 * 60, "break_start_min": 13 * 60, "break_duration_min": 60},
}

solver = TimetableSolver(data, time_limit_s=20)
result = solver.solve()
print("STATUS:", result["status"])
for e in result["errors"]:
    print(" -", e)

if not result["errors"]:
    for s in result["sessions"]:
        print(f"  {s['course_name']:32s} sections={s['sections']} day={s['day']} "
              f"{s['start_min']//60:02d}:{s['start_min']%60:02d}-{s['end_min']//60:02d}:{s['end_min']%60:02d} room={s['room_name']}")

    # manual check: does Sec-A-only course ever overlap the shared ALL course? (it must not)
    # does Sec-A-only course ever overlap Sec-B-only course? (it MAY -- they're different sections)
    def overlap(a, b):
        return a["day"] == b["day"] and a["start_slot"] < b["start_slot"] + b["block_len"] and b["start_slot"] < a["start_slot"] + a["block_len"]

    sess = result["sessions"]
    a_only = [s for s in sess if s["sections"] == ["A"]]
    b_only = [s for s in sess if s["sections"] == ["B"]]
    shared = [s for s in sess if set(s["sections"]) == {"A", "B"}]

    parallel_found = any(overlap(x, y) for x in a_only for y in b_only)
    print(f"\nSec-A-only overlaps Sec-B-only at least once (parallel sections working): {parallel_found}")

    bad = 0
    for x in a_only + b_only:
        for y in shared:
            if overlap(x, y):
                bad += 1
                print("VIOLATION: section class overlaps the shared ALL class:", x["course_name"], y["course_name"])
    print(f"Section-vs-shared-class violations (must be 0): {bad}")

    bad2 = 0
    for i in range(len(a_only)):
        for j in range(i + 1, len(a_only)):
            if overlap(a_only[i], a_only[j]):
                bad2 += 1
    print(f"Sec-A-only self-overlaps (must be 0): {bad2}")
