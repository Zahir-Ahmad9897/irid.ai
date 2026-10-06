"""
HARD test case - not a toy example. Exercises every constraint at near-breaking tightness:
 - 2 departments (CS, EE) x 4 semesters each (8 semesters total)
 - Semesters have DIFFERENT active-day counts (2, 3, 5 days) -> some semesters near-zero slack
 - CS has 2 rooms + 1 lab for 4 semesters -> forces room contention & borrowing
 - EE has only 1 room + 1 lab for 4 semesters -> forces heavier borrowing pressure from CS
 - Cross-department secondary teachers create shared-teacher bottlenecks across depts
 - One teacher is primary AND secondary simultaneously (tests global no-overlap across roles)
 - A semester is pushed right up to its exact slot capacity (zero slack -> must still solve)
 - Mixed session lengths (30/60/90/120 min) forces varied block sizes to interleave tightly
Run: python hard_test_data.py
"""
from solver import TimetableSolver
from excel_export import export_timetable

DEPTS = [{"id": 1, "name": "CS"}, {"id": 2, "name": "EE"}]

# CS semesters 1,3,5,7 ; EE semesters 1,3,5,7 -- deliberately uneven active days
SEMESTERS = [
    {"id": 1, "department_id": 1, "number": 1, "label": "CS-1", "active_days": [0, 1, 2, 3, 4]},  # 5 days, loose
    {"id": 2, "department_id": 1, "number": 3, "label": "CS-3", "active_days": [0, 1, 2]},          # 3 days
    {"id": 3, "department_id": 1, "number": 5, "label": "CS-5", "active_days": [0, 1]},              # 2 days, TIGHT
    {"id": 4, "department_id": 1, "number": 7, "label": "CS-7", "active_days": [0, 1, 2, 3]},        # 4 days
    {"id": 5, "department_id": 2, "number": 1, "label": "EE-1", "active_days": [0, 1, 2, 3, 4]},
    {"id": 6, "department_id": 2, "number": 3, "label": "EE-3", "active_days": [0, 1, 2]},
    {"id": 7, "department_id": 2, "number": 5, "label": "EE-5", "active_days": [0, 1]},              # TIGHT
    {"id": 8, "department_id": 2, "number": 7, "label": "EE-7", "active_days": [0, 1, 2, 3]},
]

# Day: 08:00-16:00 (16 slots/day), break 12:00-12:30 -> usable = 15 slots/day = 7.5h
COURSES = [
    # CS-1 (5 days, loose): baseline load
    {"id": 1, "department_id": 1, "name": "Programming Fundamentals", "session_length_min": 90, "sessions_per_week": 3, "room_type": "room"},
    {"id": 2, "department_id": 1, "name": "Discrete Math", "session_length_min": 60, "sessions_per_week": 3, "room_type": "room"},
    {"id": 3, "department_id": 1, "name": "Programming Lab", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},

    # CS-3 (3 days): moderately tight -> 3 days x 7.5h = 22.5h avail
    {"id": 4, "department_id": 1, "name": "Data Structures", "session_length_min": 90, "sessions_per_week": 3, "room_type": "room"},   # 4.5h
    {"id": 5, "department_id": 1, "name": "DS Lab", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},             # 4h
    {"id": 6, "department_id": 1, "name": "Digital Logic", "session_length_min": 60, "sessions_per_week": 3, "room_type": "room"},      # 3h

    # CS-5 (2 days ONLY -> 2x7.5=15h avail): pushed to near-exact capacity, zero slack
    {"id": 7, "department_id": 1, "name": "Operating Systems", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},  # 3h
    {"id": 8, "department_id": 1, "name": "OS Lab", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},              # 4h
    {"id": 9, "department_id": 1, "name": "Computer Networks", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},  # 3h
    {"id": 10, "department_id": 1, "name": "Networks Lab", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},       # 4h  -> total 14h of 15h avail, 1h slack only

    # CS-7 (4 days)
    {"id": 11, "department_id": 1, "name": "Compiler Construction", "session_length_min": 90, "sessions_per_week": 3, "room_type": "room"},
    {"id": 12, "department_id": 1, "name": "AI Fundamentals", "session_length_min": 60, "sessions_per_week": 2, "room_type": "room"},
    {"id": 13, "department_id": 1, "name": "Signals & Systems for CS", "session_length_min": 60, "sessions_per_week": 2, "room_type": "room"},  # taught by EE secondary teacher

    # EE-1
    {"id": 14, "department_id": 2, "name": "Circuit Analysis I", "session_length_min": 90, "sessions_per_week": 3, "room_type": "room"},
    {"id": 15, "department_id": 2, "name": "Electronics Lab I", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},

    # EE-3
    {"id": 16, "department_id": 2, "name": "Circuit Analysis II", "session_length_min": 90, "sessions_per_week": 3, "room_type": "room"},
    {"id": 17, "department_id": 2, "name": "Electronics Lab II", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},
    {"id": 18, "department_id": 2, "name": "Programming for EE", "session_length_min": 60, "sessions_per_week": 2, "room_type": "room"},  # taught by CS secondary teacher

    # EE-5 (2 days ONLY -> near-exact capacity too, and EE has fewer rooms -> forces borrowing from CS)
    {"id": 19, "department_id": 2, "name": "Electromagnetics", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},   # 3h
    {"id": 20, "department_id": 2, "name": "Power Systems", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},      # 3h
    {"id": 21, "department_id": 2, "name": "Power Lab", "session_length_min": 120, "sessions_per_week": 2, "room_type": "lab"},           # 4h -> total 10h of 15h avail, but only 1 EE room means room contention despite time slack

    # EE-7
    {"id": 22, "department_id": 2, "name": "Control Systems", "session_length_min": 90, "sessions_per_week": 3, "room_type": "room"},
    {"id": 23, "department_id": 2, "name": "Microprocessors", "session_length_min": 60, "sessions_per_week": 2, "room_type": "room"},
]

TEACHERS = [
    {"id": 1, "name": "Dr. Khalid (CS)", "department_id": 1, "max_hours_per_week": 24},
    {"id": 2, "name": "Ms. Ayesha (CS)", "department_id": 1, "max_hours_per_week": 18},
    {"id": 3, "name": "Dr. Hamid (CS)", "department_id": 1, "max_hours_per_week": 18},
    {"id": 4, "name": "Mr. Salman (CS)", "department_id": 1, "max_hours_per_week": 18},
    {"id": 5, "name": "Dr. Nadia (EE)", "department_id": 2, "max_hours_per_week": 24},
    {"id": 6, "name": "Mr. Tariq (EE)", "department_id": 2, "max_hours_per_week": 18},
    {"id": 7, "name": "Ms. Sadia (EE)", "department_id": 2, "max_hours_per_week": 18},
    # Dr. Khalid also teaches EE secondary (Signals for CS is dept 1 course taught in EE... wait, see below)
]

ROOMS = [
    # CS: only 2 rooms + 1 lab for FOUR semesters worth of courses -> real contention
    {"id": 1, "department_id": 1, "name": "CS-Room-A", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 2, "department_id": 1, "name": "CS-Room-B", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 3, "department_id": 1, "name": "CS-Lab-1", "type": "lab", "capacity": 30, "borrowable": False},
    # EE: only 1 room + 1 lab for FOUR semesters -> heavy borrowing forced
    {"id": 4, "department_id": 2, "name": "EE-Room-A", "type": "room", "capacity": 50, "borrowable": True},
    {"id": 5, "department_id": 2, "name": "EE-Lab-1", "type": "lab", "capacity": 25, "borrowable": False},
]

ASSIGNMENTS = [
    # CS-1
    {"teacher_id": 1, "course_id": 1, "semester_id": 1, "role": "primary"},
    {"teacher_id": 2, "course_id": 2, "semester_id": 1, "role": "primary"},
    {"teacher_id": 3, "course_id": 3, "semester_id": 1, "role": "primary"},
    # CS-3
    {"teacher_id": 1, "course_id": 4, "semester_id": 2, "role": "primary"},
    {"teacher_id": 3, "course_id": 5, "semester_id": 2, "role": "primary"},
    {"teacher_id": 4, "course_id": 6, "semester_id": 2, "role": "primary"},
    # CS-5 (tight, zero-slack semester)
    {"teacher_id": 2, "course_id": 7, "semester_id": 3, "role": "primary"},
    {"teacher_id": 3, "course_id": 8, "semester_id": 3, "role": "primary"},
    {"teacher_id": 4, "course_id": 9, "semester_id": 3, "role": "primary"},
    {"teacher_id": 1, "course_id": 10, "semester_id": 3, "role": "primary"},
    # CS-7: Dr. Khalid (CS, primary elsewhere) ALSO teaches EE's course as secondary -> shared-teacher stress test
    {"teacher_id": 4, "course_id": 11, "semester_id": 4, "role": "primary"},
    {"teacher_id": 2, "course_id": 12, "semester_id": 4, "role": "primary"},
    {"teacher_id": 5, "course_id": 13, "semester_id": 4, "role": "secondary"},  # EE teacher -> CS dept course

    # EE-1
    {"teacher_id": 5, "course_id": 14, "semester_id": 5, "role": "primary"},
    {"teacher_id": 6, "course_id": 15, "semester_id": 5, "role": "primary"},
    # EE-3
    {"teacher_id": 5, "course_id": 16, "semester_id": 6, "role": "primary"},
    {"teacher_id": 7, "course_id": 17, "semester_id": 6, "role": "primary"},
    {"teacher_id": 1, "course_id": 18, "semester_id": 6, "role": "secondary"},  # CS teacher -> EE dept course
    # EE-5 (tight, zero-slack, and room-starved -> must borrow from CS)
    {"teacher_id": 6, "course_id": 19, "semester_id": 7, "role": "primary"},
    {"teacher_id": 7, "course_id": 20, "semester_id": 7, "role": "primary"},
    {"teacher_id": 5, "course_id": 21, "semester_id": 7, "role": "primary"},
    # EE-7
    {"teacher_id": 6, "course_id": 22, "semester_id": 8, "role": "primary"},
    {"teacher_id": 7, "course_id": 23, "semester_id": 8, "role": "primary"},
]

SETTINGS = {
    "day_start_min": 8 * 60,
    "day_end_min": 16 * 60,       # 4:00 PM cutoff, as requested
    "break_start_min": 12 * 60,   # 12:00
    "break_duration_min": 60,     # 12:00-1:00 PM, as requested
}

data = {
    "departments": DEPTS, "semesters": SEMESTERS, "courses": COURSES,
    "teachers": TEACHERS, "assignments": ASSIGNMENTS, "rooms": ROOMS, "settings": SETTINGS,
}

if __name__ == "__main__":
    solver = TimetableSolver(data, time_limit_s=60)
    result = solver.solve()
    print("STATUS:", result["status"])
    if result["errors"]:
        for e in result["errors"]:
            print(" -", e)
    else:
        print(f"Scheduled {len(result['sessions'])} sessions across 8 semesters, 2 departments.")
        borrowed = [s for s in result["sessions"] if s["borrowed"]]
        print(f"Sessions using a BORROWED room from another department: {len(borrowed)}")
        for s in borrowed:
            print(f"  BORROWED: {s['course_name']} ({s['semester_label']}) -> {s['room_name']} (home dept: {s['room_dept']})")
        # verify zero-conflict guarantee manually as a sanity cross-check
        def overlap(a, b):
            return a["day"] == b["day"] and a["start_slot"] < b["start_slot"] + b["block_len"] and b["start_slot"] < a["start_slot"] + a["block_len"]
        conflicts = 0
        sess = result["sessions"]
        for i in range(len(sess)):
            for j in range(i + 1, len(sess)):
                a, bb = sess[i], sess[j]
                if overlap(a, bb):
                    if a["teacher_name"] == bb["teacher_name"]:
                        conflicts += 1; print("TEACHER CONFLICT:", a["course_name"], bb["course_name"])
                    if a["room_name"] == bb["room_name"]:
                        conflicts += 1; print("ROOM CONFLICT:", a["course_name"], bb["course_name"])
                    if a["semester_label"] == bb["semester_label"]:
                        conflicts += 1; print("SECTION CONFLICT:", a["course_name"], bb["course_name"])
        print(f"Independent conflict check: {conflicts} conflicts found (must be 0).")
    out = export_timetable(result, "hard_test_timetable.xlsx")
    print("Exported to:", out)