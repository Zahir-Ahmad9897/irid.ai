"""
Real-world extracted test data: CSE (from Fall-2026 SE timetable screenshot) +
EE (from UET Mardan EE Sem-3/5/7 Fall-2026 PDFs).

Only teacher name, course, credit-hour -> session-hour, and course-teacher
assignment were pulled from the source documents. Rooms, active-days and
day-settings are NEW/assumed (not copied from the source layout) so the
solver builds a fresh timetable rather than reproducing the original grid.

Credit-hour -> session convention used (per your stated rule):
  3-credit theory  = 2 sessions x 90 min/week
  2-credit theory  = 1 session  x 120 min/week
  1-credit lab     = 1 session  x 180 min/week
A course listed as "(3+1)" or "(2+1)" is split into two course rows:
one theory (room) + one lab (lab), each can have its own teacher.

ASSUMPTIONS / SIMPLIFICATIONS (flagged, not hidden):
  - Sec A / Sec B were merged into one class per semester (source data shows
    almost identical instructors across sections) -> re-run with sections
    split out if you want the doubled-teacher stress test instead.
  - "Project" (SE-405a) and "FYDP" (EE-7th) were dropped: no fixed
    teacher/room, doesn't fit the session model.
  - Co-taught rows (e.g. FMSE: Zafar Ali Shah/Imran Maqsood) -> first-named
    teacher used as the assigned instructor.
  - Course codes kept where visible in source; a few EE codes were inferred
    from context (marked below) since the PDF only gave title + teacher.
"""

DEPTS = [
    {"id": 1, "name": "CSE"},
    {"id": 2, "name": "EE"},
]

SEMESTERS = [
    {"id": 1, "department_id": 1, "number": 3, "label": "CSE-3", "active_days": [0, 1, 2, 3, 4]},
    {"id": 2, "department_id": 1, "number": 5, "label": "CSE-5", "active_days": [0, 1, 2, 3, 4]},
    {"id": 3, "department_id": 1, "number": 7, "label": "CSE-7", "active_days": [0, 1, 2]},  # 3 active days, as you specified
    {"id": 4, "department_id": 2, "number": 3, "label": "EE-3", "active_days": [0, 1, 2, 3, 4]},
    {"id": 5, "department_id": 2, "number": 5, "label": "EE-5", "active_days": [0, 1, 2, 3, 4]},
    {"id": 6, "department_id": 2, "number": 7, "label": "EE-7", "active_days": [0, 1, 2, 3, 4]},
]

COURSES = [
    # ---- CSE-3 (semester_id=1) ----
    {"id": 1, "department_id": 1, "name": "SE-202 DS&A (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 2, "department_id": 1, "name": "SE-202L DS&A (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 3, "department_id": 1, "name": "SE-304 OS (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 4, "department_id": 1, "name": "SE-304L OS (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 5, "department_id": 1, "name": "BSH-233 Probability & Statistics", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 6, "department_id": 1, "name": "SE-204 Intro to Software Engineering", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 7, "department_id": 1, "name": "BSH-232 Complex Variables & Transforms", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},

    # ---- CSE-5 (semester_id=2) ----
    {"id": 8, "department_id": 1, "name": "SE-312 Design & Analysis of Algorithms", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 9, "department_id": 1, "name": "SE-311 Embedded Systems (Th)", "session_length_min": 120, "sessions_per_week": 1, "room_type": "room"},
    {"id": 10, "department_id": 1, "name": "SE-311L Embedded Systems (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 11, "department_id": 1, "name": "SE-302 Software Design & Architecture (Th)", "session_length_min": 120, "sessions_per_week": 1, "room_type": "room"},
    {"id": 12, "department_id": 1, "name": "SE-302L Software Design & Architecture (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 13, "department_id": 1, "name": "BSH-311 Technical Writing & Presentation Skills", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 14, "department_id": 1, "name": "SE-308 Artificial Intelligence (Elective)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 15, "department_id": 1, "name": "BSH-220 Principles of Management (Elective)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},

    # ---- CSE-7 (semester_id=3) ----
    {"id": 16, "department_id": 1, "name": "SE-406 Formal Methods in SE", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 17, "department_id": 1, "name": "BSH-121 Economics", "session_length_min": 120, "sessions_per_week": 1, "room_type": "room"},
    {"id": 18, "department_id": 1, "name": "SE-412 Deep Learning (Th)", "session_length_min": 120, "sessions_per_week": 1, "room_type": "room"},
    {"id": 19, "department_id": 1, "name": "SE-412L Deep Learning (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 20, "department_id": 1, "name": "SE-417 Intro to Data Analytics (Th)", "session_length_min": 120, "sessions_per_week": 1, "room_type": "room"},
    {"id": 21, "department_id": 1, "name": "SE-417L Intro to Data Analytics (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},

    # ---- EE-3 (semester_id=4) ----
    {"id": 22, "department_id": 2, "name": "BSH-340 Complex Variables & Transforms", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 23, "department_id": 2, "name": "BSH-210 Communication & Presentation Skills", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 24, "department_id": 2, "name": "EE-201 Digital Logic Design (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 25, "department_id": 2, "name": "EE-201L Digital Logic Design (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 26, "department_id": 2, "name": "EE-203 Data Structures & Algorithms (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 27, "department_id": 2, "name": "EE-203L Data Structures & Algorithms (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 28, "department_id": 2, "name": "EE-204 Electrical Network Analysis (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 29, "department_id": 2, "name": "EE-204L Electrical Network Analysis (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},

    # ---- EE-5 (semester_id=5) ----
    {"id": 30, "department_id": 2, "name": "EE-302 Electromagnetic Fields", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 31, "department_id": 2, "name": "EE-304 Linear Control Systems (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 32, "department_id": 2, "name": "EE-304L Linear Control Systems (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 33, "department_id": 2, "name": "EE-303 Communication Systems (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 34, "department_id": 2, "name": "EE-303L Communication Systems (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 35, "department_id": 2, "name": "EE-301 Electrical Machines (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 36, "department_id": 2, "name": "EE-301L Electrical Machines (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 37, "department_id": 2, "name": "ME-305 Engineering Mechanics", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},

    # ---- EE-7 (semester_id=6) ----
    {"id": 38, "department_id": 2, "name": "EE-405 Power Electronics (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 39, "department_id": 2, "name": "EE-405L Power Electronics (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 40, "department_id": 2, "name": "EE-413 DSP (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 41, "department_id": 2, "name": "EE-413L DSP (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 42, "department_id": 2, "name": "EE-407 High Voltage Engineering (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 43, "department_id": 2, "name": "EE-407L High Voltage Engineering (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 44, "department_id": 2, "name": "EE-401 Instrumentation & Measurements (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},
    {"id": 45, "department_id": 2, "name": "EE-401L Instrumentation & Measurements (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},
    {"id": 46, "department_id": 2, "name": "EE-409 Digital Communications (Th)", "session_length_min": 90, "sessions_per_week": 2, "room_type": "room"},  # code inferred
    {"id": 47, "department_id": 2, "name": "EE-409L Digital Communications (Lab)", "session_length_min": 180, "sessions_per_week": 1, "room_type": "lab"},  # code inferred
]

TEACHERS = [
    # CSE
    {"id": 1, "name": "Dr. Sohail Khan", "department_id": 1, "max_hours_per_week": 18},
    {"id": 2, "name": "Engr. Ziaullah", "department_id": 1, "max_hours_per_week": 18},
    {"id": 3, "name": "Dr. Ibrar Ali Shah", "department_id": 1, "max_hours_per_week": 18},
    {"id": 4, "name": "Engr. Farhan", "department_id": 1, "max_hours_per_week": 18},
    {"id": 5, "name": "Dr. Zafar Ali Shah", "department_id": 1, "max_hours_per_week": 18},
    {"id": 6, "name": "Dr. Mushtaq Ahmad", "department_id": 1, "max_hours_per_week": 18},
    {"id": 7, "name": "Dr. Shams ur Rahman", "department_id": 1, "max_hours_per_week": 18},
    {"id": 8, "name": "Engr. Muhammad Ishaq", "department_id": 1, "max_hours_per_week": 18},
    {"id": 9, "name": "Engr. Lubna Gul", "department_id": 1, "max_hours_per_week": 18},
    {"id": 10, "name": "Engr. Farhan Naeem", "department_id": 1, "max_hours_per_week": 18},
    {"id": 11, "name": "Dr. Fahimullah Khan", "department_id": 1, "max_hours_per_week": 18},
    {"id": 12, "name": "Engr. Imran Maqsood", "department_id": 1, "max_hours_per_week": 18},
    {"id": 13, "name": "Engr. Humayun", "department_id": 1, "max_hours_per_week": 18},
    # EE
    {"id": 14, "name": "Dr. Ikram Ullah", "department_id": 2, "max_hours_per_week": 18},
    {"id": 15, "name": "Mr. Salman Nasir", "department_id": 2, "max_hours_per_week": 18},
    {"id": 16, "name": "Engr. Bilal Khan", "department_id": 2, "max_hours_per_week": 18},
    {"id": 17, "name": "Engr. Salman Saleem", "department_id": 2, "max_hours_per_week": 18},
    {"id": 18, "name": "Engr. Mian Amir Ayaz", "department_id": 2, "max_hours_per_week": 18},
    {"id": 19, "name": "Dr. Fazal Muhammad", "department_id": 2, "max_hours_per_week": 18},
    {"id": 20, "name": "Dr. Aimal Daud", "department_id": 2, "max_hours_per_week": 18},
    {"id": 21, "name": "Dr. Haseeb Ahmad Khan", "department_id": 2, "max_hours_per_week": 18},
    {"id": 22, "name": "Engr. Zaid Yousaf", "department_id": 2, "max_hours_per_week": 18},
    {"id": 23, "name": "M. Awais Khan", "department_id": 2, "max_hours_per_week": 18},
    {"id": 24, "name": "Dr. Ajmal Farooq", "department_id": 2, "max_hours_per_week": 18},
    {"id": 25, "name": "Prof. Dr. Imran Khan", "department_id": 2, "max_hours_per_week": 18},
    {"id": 26, "name": "Dr. Gulrukh", "department_id": 2, "max_hours_per_week": 18},
    {"id": 27, "name": "Dr. Shayan Tariq Jan", "department_id": 2, "max_hours_per_week": 18},
    {"id": 28, "name": "Dr. Jawad Ali", "department_id": 2, "max_hours_per_week": 18},
]

ASSIGNMENTS = [
    # CSE-3
    {"teacher_id": 1, "course_id": 1, "semester_id": 1, "role": "primary"},
    {"teacher_id": 2, "course_id": 2, "semester_id": 1, "role": "primary"},
    {"teacher_id": 3, "course_id": 3, "semester_id": 1, "role": "primary"},
    {"teacher_id": 4, "course_id": 4, "semester_id": 1, "role": "primary"},
    {"teacher_id": 5, "course_id": 5, "semester_id": 1, "role": "primary"},
    {"teacher_id": 2, "course_id": 6, "semester_id": 1, "role": "primary"},
    {"teacher_id": 6, "course_id": 7, "semester_id": 1, "role": "primary"},
    # CSE-5
    {"teacher_id": 7, "course_id": 8, "semester_id": 2, "role": "primary"},
    {"teacher_id": 8, "course_id": 9, "semester_id": 2, "role": "primary"},
    {"teacher_id": 8, "course_id": 10, "semester_id": 2, "role": "primary"},
    {"teacher_id": 9, "course_id": 11, "semester_id": 2, "role": "primary"},
    {"teacher_id": 9, "course_id": 12, "semester_id": 2, "role": "primary"},
    {"teacher_id": 10, "course_id": 13, "semester_id": 2, "role": "primary"},
    {"teacher_id": 11, "course_id": 14, "semester_id": 2, "role": "primary"},
    {"teacher_id": 12, "course_id": 15, "semester_id": 2, "role": "primary"},
    # CSE-7
    {"teacher_id": 5, "course_id": 16, "semester_id": 3, "role": "primary"},
    {"teacher_id": 12, "course_id": 17, "semester_id": 3, "role": "primary"},
    {"teacher_id": 11, "course_id": 18, "semester_id": 3, "role": "primary"},
    {"teacher_id": 13, "course_id": 19, "semester_id": 3, "role": "primary"},
    {"teacher_id": 5, "course_id": 20, "semester_id": 3, "role": "primary"},
    {"teacher_id": 13, "course_id": 21, "semester_id": 3, "role": "primary"},
    # EE-3
    {"teacher_id": 14, "course_id": 22, "semester_id": 4, "role": "primary"},
    {"teacher_id": 15, "course_id": 23, "semester_id": 4, "role": "primary"},
    {"teacher_id": 16, "course_id": 24, "semester_id": 4, "role": "primary"},
    {"teacher_id": 17, "course_id": 25, "semester_id": 4, "role": "primary"},
    {"teacher_id": 18, "course_id": 26, "semester_id": 4, "role": "primary"},
    {"teacher_id": 18, "course_id": 27, "semester_id": 4, "role": "primary"},
    {"teacher_id": 19, "course_id": 28, "semester_id": 4, "role": "primary"},
    {"teacher_id": 16, "course_id": 29, "semester_id": 4, "role": "primary"},
    # EE-5
    {"teacher_id": 20, "course_id": 30, "semester_id": 5, "role": "primary"},
    {"teacher_id": 20, "course_id": 31, "semester_id": 5, "role": "primary"},
    {"teacher_id": 20, "course_id": 32, "semester_id": 5, "role": "primary"},
    {"teacher_id": 21, "course_id": 33, "semester_id": 5, "role": "primary"},
    {"teacher_id": 21, "course_id": 34, "semester_id": 5, "role": "primary"},
    {"teacher_id": 22, "course_id": 35, "semester_id": 5, "role": "primary"},
    {"teacher_id": 16, "course_id": 36, "semester_id": 5, "role": "primary"},
    {"teacher_id": 23, "course_id": 37, "semester_id": 5, "role": "primary"},
    # EE-7
    {"teacher_id": 24, "course_id": 38, "semester_id": 6, "role": "primary"},
    {"teacher_id": 24, "course_id": 39, "semester_id": 6, "role": "primary"},
    {"teacher_id": 25, "course_id": 40, "semester_id": 6, "role": "primary"},
    {"teacher_id": 28, "course_id": 41, "semester_id": 6, "role": "primary"},
    {"teacher_id": 26, "course_id": 42, "semester_id": 6, "role": "primary"},
    {"teacher_id": 26, "course_id": 43, "semester_id": 6, "role": "primary"},
    {"teacher_id": 26, "course_id": 44, "semester_id": 6, "role": "primary"},
    {"teacher_id": 27, "course_id": 45, "semester_id": 6, "role": "primary"},
    {"teacher_id": 28, "course_id": 46, "semester_id": 6, "role": "primary"},
    {"teacher_id": 28, "course_id": 47, "semester_id": 6, "role": "primary"},
]

ROOMS = [
    {"id": 1, "department_id": 1, "name": "CSE-Room-1", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 2, "department_id": 1, "name": "CSE-Room-2", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 3, "department_id": 1, "name": "CSE-Room-3", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 4, "department_id": 1, "name": "CSE-Lab-1", "type": "lab", "capacity": 30, "borrowable": False},
    {"id": 5, "department_id": 1, "name": "CSE-Lab-2", "type": "lab", "capacity": 30, "borrowable": False},
    {"id": 6, "department_id": 2, "name": "EE-Room-1", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 7, "department_id": 2, "name": "EE-Room-2", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 8, "department_id": 2, "name": "EE-Room-3", "type": "room", "capacity": 60, "borrowable": True},
    {"id": 9, "department_id": 2, "name": "EE-Lab-1", "type": "lab", "capacity": 30, "borrowable": False},
    {"id": 10, "department_id": 2, "name": "EE-Lab-2", "type": "lab", "capacity": 30, "borrowable": False},
    {"id": 11, "department_id": 2, "name": "EE-Lab-3", "type": "lab", "capacity": 30, "borrowable": False},
]

SETTINGS = {
    "day_start_min": 8 * 60,     # 08:00
    "day_end_min": 17 * 60,      # 17:00
    "break_start_min": 13 * 60,  # 13:00 (matches the "Prayer and Lunch Break" slot in the EE-7 PDF)
    "break_duration_min": 60,
}

data = {
    "DEPTS": DEPTS, "semesters": SEMESTERS, "courses": COURSES,
    "teachers": TEACHERS, "assignments": ASSIGNMENTS, "rooms": ROOMS, "settings": SETTINGS,
}

if __name__ == "__main__":
    from solver import TimetableSolver
    from excel_export import export_timetable

    solver = TimetableSolver(data, time_limit_s=60)
    result = solver.solve()
    print("STATUS:", result["status"])
    if result["errors"]:
        for e in result["errors"]:
            print(" -", e)
    else:
        print(f"Scheduled {len(result['sessions'])} sessions across {len(SEMESTERS)} semesters, {len(DEPTS)} DEPTS.")
        borrowed = [s for s in result["sessions"] if s["borrowed"]]
        print(f"Sessions using a BORROWED room from another department: {len(borrowed)}")
        # independent conflict cross-check
        def overlap(a, b):
            return a["day"] == b["day"] and a["start_slot"] < b["start_slot"] + b["block_len"] and b["start_slot"] < a["start_slot"] + a["block_len"]
        sess = result["sessions"]
        conflicts = 0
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
    out = export_timetable(result, "real_uet_timetable.xlsx")
    print("Exported to:", out)
