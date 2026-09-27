"""
Sample dataset exercising: multi-department, cross-department (secondary) teacher,
room borrowing, lab vs room type, break-avoidance, tight-but-feasible hours.
Run: python sample_data.py
"""
from solver import TimetableSolver
from excel_export import export_timetable

data = {
    "departments": [
        {"id": 1, "name": "Software Engineering"},
        {"id": 2, "name": "Electrical Engineering"},
    ],
    "semesters": [
        {"id": 1, "department_id": 1, "label": "SE-5", "active_days": [0, 1, 2, 3, 4]},
        {"id": 2, "department_id": 2, "label": "EE-3", "active_days": [0, 1, 2]},
    ],
    "courses": [
        # session_length_min = length of ONE session; sessions_per_week = how many per week
        {"id": 1, "department_id": 1, "name": "Data Structures", "session_length_min": 90,
         "sessions_per_week": 3, "room_type": "room"},
        {"id": 2, "department_id": 1, "name": "OS Lab", "session_length_min": 120,
         "sessions_per_week": 2, "room_type": "lab"},
        {"id": 3, "department_id": 2, "name": "Circuit Analysis", "session_length_min": 60,
         "sessions_per_week": 3, "room_type": "room"},
        {"id": 4, "department_id": 1, "name": "Signals for CS", "session_length_min": 60,
         "sessions_per_week": 2, "room_type": "room"},  # taught to EE by SE teacher (secondary)
    ],
    "teachers": [
        {"id": 1, "name": "Dr. Ahmed (SE)", "department_id": 1, "max_hours_per_week": 20},
        {"id": 2, "name": "Ms. Fatima (SE)", "department_id": 1, "max_hours_per_week": 20},
        {"id": 3, "name": "Dr. Bilal (EE)", "department_id": 2, "max_hours_per_week": 20},
    ],
    "assignments": [
        # role: primary = teacher's own department course; secondary = teaching another dept's course
        {"teacher_id": 1, "course_id": 1, "semester_id": 1, "role": "primary"},
        {"teacher_id": 2, "course_id": 2, "semester_id": 1, "role": "primary"},
        {"teacher_id": 3, "course_id": 3, "semester_id": 2, "role": "primary"},
        {"teacher_id": 1, "course_id": 4, "semester_id": 2, "role": "secondary"},  # SE teacher -> EE dept
    ],
    "rooms": [
        {"id": 1, "department_id": 1, "name": "SE-Room-101", "type": "room", "capacity": 60, "borrowable": True},
        {"id": 2, "department_id": 1, "name": "SE-Lab-1", "type": "lab", "capacity": 30, "borrowable": False},
        {"id": 3, "department_id": 2, "name": "EE-Room-201", "type": "room", "capacity": 50, "borrowable": True},
    ],
    "settings": {
        "day_start_min": 8 * 60,    # 08:00
        "day_end_min": 16 * 60,     # 16:00
        "break_start_min": 12 * 60, # 12:00
        "break_duration_min": 30,
    },
}

if __name__ == "__main__":
    solver = TimetableSolver(data, time_limit_s=20)
    result = solver.solve()
    print("STATUS:", result["status"])
    if result["errors"]:
        for e in result["errors"]:
            print(" -", e)
    else:
        print(f"Scheduled {len(result['sessions'])} sessions.")
        for s in result["sessions"]:
            print(f"  {s['course_name']:18s} | {s['semester_label']:6s} | {s['teacher_name']:15s} | "
                  f"{s['room_name']:12s}{' (BORROWED)' if s['borrowed'] else '':12s} | "
                  f"day={s['day']} {s['start_min']//60:02d}:{s['start_min']%60:02d}-{s['end_min']//60:02d}:{s['end_min']%60:02d}")
    out = export_timetable(result, "sample_timetable.xlsx")
    print("Exported to:", out)