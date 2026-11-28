"""Excel export module for academic timetables matching the university grid design.

Generates a production-quality .xlsx workbook using openpyxl:
  Sheet 1 ("Weekly timetable"):
    - Institutional header (navy blue: UNIVERSITY OF ENGINEERING AND TECHNOLOGY, MARDAN)
    - Subheader banner (red: DEPARTMENT OF ... | TIME TABLE - ... - SECTION ...)
    - Column headers: Semester, Day, time intervals (e.g. 08:00 AM - 08:30 AM)
    - Merged Semester column on the left (spanning Monday-Friday)
    - Day column (Monday through Friday)
    - Vertically merged BREAK column (rotated 90 degrees)
    - Color-coded session cells (course, teacher, room, and borrowing notices)
    - Bottom catalog summary table: Subject Code, Subject Name, Semester, Contact Hours, Credit Hours, Course Instructor, Room / Location
  Sheet 2 ("Session details"):
    - Complete tabular list of scheduled sessions with auto-filter
"""
from __future__ import annotations

import io
from collections import defaultdict
from typing import Any, Optional

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

# Standard accessible palette for courses
SUBJECT_PALETTE = [
    {"bg": "DBEAFE", "ink": "1D4ED8"},  # Blue
    {"bg": "DCFCE7", "ink": "15803D"},  # Green
    {"bg": "FEF3C7", "ink": "B45309"},  # Amber
    {"bg": "FCE7F3", "ink": "BE185D"},  # Pink
    {"bg": "EDE9FE", "ink": "6D28D9"},  # Purple
    {"bg": "CFFAFE", "ink": "0E7490"},  # Cyan
    {"bg": "E0F2FE", "ink": "0369A1"},  # Sky
    {"bg": "E2E8F0", "ink": "334155"},  # Slate
]

BORROWED_BG = "FECACA"
BORROWED_INK = "991B1B"
HEADER_BG = "3F3F46"
BREAK_BG = "D1D5DB"
DAY_COL_BG = "D1D5DB"
SEMESTER_COL_BG = "F3F4F6"
INSTITUTION_BG = "003B70"
TITLE_BG = "D71920"

THIN_BORDER = Border(
    left=Side(style="thin", color="B8C0CC"),
    right=Side(style="thin", color="B8C0CC"),
    top=Side(style="thin", color="B8C0CC"),
    bottom=Side(style="thin", color="B8C0CC"),
)


def _get_course_color(course_name: str) -> dict[str, str]:
    hash_val = 0
    for char in course_name:
        hash_val = (hash_val * 31 + ord(char)) & 0xFFFFFFFF
    return SUBJECT_PALETTE[hash_val % len(SUBJECT_PALETTE)]


def _to_minutes(hhmm: str) -> int:
    h, m = map(int, hhmm.split(":"))
    return h * 60 + m


def _to_clock(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    return f"{h:02d}:{m:02d}"


def _display_time(minutes: int) -> str:
    h, m = divmod(minutes, 60)
    period = "PM" if h >= 12 else "AM"
    hour12 = h % 12 or 12
    return f"{hour12:02d}:{m:02d} {period}"


def build_timetable_excel(snapshot: dict[str, Any], sessions: list[dict[str, Any]]) -> bytes:
    """Build a styled openpyxl Workbook from snapshot and sessions, returning raw bytes."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Weekly timetable"
    ws.views.sheetView[0].showGridLines = True
    ws.page_setup.orientation = ws.ORIENTATION_LANDSCAPE
    ws.page_setup.paperSize = ws.PAPERSIZE_A4

    config = snapshot.get("config", {})
    full_names = {name[:3].lower(): name for name in DAY_NAMES}
    days = [full_names.get(str(label).lower(), str(label)) for label in (config.get("working_days") or DAY_NAMES[:5])]
    day_start_str = config.get("day_start_time", "08:00")
    day_end_str = config.get("day_end_time", "17:00")
    break_start_str = config.get("break_start_time", "13:00")
    break_end_str = config.get("break_end_time", "14:00")
    tick_min = int(config.get("tick_minutes", 30))

    grid_start_min = _to_minutes(day_start_str)
    grid_end_min = _to_minutes(day_end_str)
    break_start_min = _to_minutes(break_start_str)
    break_end_min = _to_minutes(break_end_str)

    slots = list(range(grid_start_min, grid_end_min, tick_min))
    slot_count = len(slots)

    # Lookup tables
    departments = {d["id"]: d for d in snapshot.get("departments", [])}
    courses = {c["id"]: c for c in snapshot.get("courses", [])}
    teachers = {t["id"]: t for t in snapshot.get("teachers", [])}
    rooms = {r["id"]: r for r in snapshot.get("rooms", [])}
    batches = {b["id"]: b for b in snapshot.get("batches", [])}
    sections = {s["id"]: s for s in snapshot.get("sections", [])}

    # Group sessions by (department, batch/semester, section)
    groups: dict[str, dict[str, Any]] = {}
    for s in sessions:
        cid = s.get("course")
        course = courses.get(cid, {})
        batch_id = course.get("batch") or s.get("batch")
        batch = batches.get(batch_id, {})
        dept_id = batch.get("dept") or course.get("owner_department", "")
        dept = departments.get(dept_id, {})
        sec_ids = s.get("sections", [])
        sec_names = [sections[sec]["name"] for sec in sec_ids if sec in sections]
        sec_label = ", ".join(sec_names) if sec_names else (s.get("section") or "A")

        key = f"{dept_id}:{batch_id}:{sec_label}"
        if key not in groups:
            sem_name = batch.get("name") or batch.get("semester") or "Semester 1"
            groups[key] = {
                "department": dept.get("name") or dept_id or "Department",
                "department_code": dept.get("code") or dept_id or "DEPT",
                "semester": sem_name,
                "section": sec_label,
                "sessions": [],
            }
        groups[key]["sessions"].append(s)

    # Column dimensions
    ws.column_dimensions["A"].width = 16  # Semester
    ws.column_dimensions["B"].width = 14  # Day
    for idx in range(slot_count):
        col_letter = get_column_letter(3 + idx)
        ws.column_dimensions[col_letter].width = 15

    cursor = 1
    last_col_idx = 2 + slot_count
    last_col_letter = get_column_letter(last_col_idx)

    for group in groups.values():
        dept_name = group["department"]
        sem_name = group["semester"]
        sec_name = group["section"]
        group_sessions = group["sessions"]

        # 1. Institution Banner (Dark Blue)
        ws.merge_cells(start_row=cursor, start_column=1, end_row=cursor, end_column=last_col_idx)
        cell = ws.cell(row=cursor, column=1)
        cell.value = "UNIVERSITY OF ENGINEERING AND TECHNOLOGY, MARDAN"
        cell.font = Font(name="Times New Roman", size=14, bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor=INSTITUTION_BG)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[cursor].height = 25
        cursor += 1

        # 2. Subheader Banner (Dark Red)
        ws.merge_cells(start_row=cursor, start_column=1, end_row=cursor, end_column=last_col_idx)
        cell = ws.cell(row=cursor, column=1)
        cell.value = f"DEPARTMENT OF {dept_name.upper()} | TIME TABLE - {sem_name.upper()} - SECTION {sec_name.upper()}"
        cell.font = Font(name="Times New Roman", size=12, bold=True, color="FFFFFF")
        cell.fill = PatternFill("solid", fgColor=TITLE_BG)
        cell.alignment = Alignment(horizontal="center", vertical="center")
        ws.row_dimensions[cursor].height = 23
        cursor += 1

        # 3. Grid Header Row (Dark Gray)
        header_vals = ["Semester", "Day"] + [f"{_display_time(s)} - {_display_time(s + tick_min)}" for s in slots]
        for c_idx, val in enumerate(header_vals, start=1):
            c = ws.cell(row=cursor, column=c_idx, value=val)
            c.font = Font(name="Times New Roman", size=9, bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor=HEADER_BG)
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            c.border = THIN_BORDER
        ws.row_dimensions[cursor].height = 32
        cursor += 1

        first_day_row = cursor
        # 4. Mon-Fri Grid Rows
        for day_idx, day_name in enumerate(days):
            row_num = first_day_row + day_idx
            ws.row_dimensions[row_num].height = 62

            # Day cell (Col 2)
            day_cell = ws.cell(row=row_num, column=2, value=day_name)
            day_cell.font = Font(name="Times New Roman", size=10, bold=True)
            day_cell.fill = PatternFill("solid", fgColor=DAY_COL_BG)
            day_cell.alignment = Alignment(horizontal="center", vertical="center")
            day_cell.border = THIN_BORDER

            # Initialize empty slot cells with thin border
            for s_idx in range(slot_count):
                cell_slot = ws.cell(row=row_num, column=3 + s_idx)
                cell_slot.border = THIN_BORDER

            # Populate sessions for this day
            day_sessions = [s for s in group_sessions if int(s.get("day", 0)) == day_idx]
            for s in day_sessions:
                start_tick = int(s.get("start_tick", 0))
                length_ticks = int(s.get("length", 1))
                s_min = grid_start_min + start_tick * tick_min
                e_min = s_min + length_ticks * tick_min

                col_start = 3 + (s_min - grid_start_min) // tick_min
                col_end = col_start + max(1, (e_min - s_min) // tick_min) - 1

                if col_end > col_start:
                    ws.merge_cells(start_row=row_num, start_column=col_start, end_row=row_num, end_column=col_end)

                c = courses.get(s.get("course"), {})
                t = teachers.get(s.get("teacher"), {})
                r = rooms.get(s.get("room"), {})

                c_name = c.get("name") or s.get("course") or "Course"
                t_name = t.get("name") or s.get("teacher") or "Teacher"
                r_name = r.get("name") or r.get("code") or s.get("room") or "Room"

                is_borrowed_room = bool(s.get("borrowed"))
                is_cross_teacher = bool(s.get("cross_dept_teacher"))
                is_borrowed = is_borrowed_room or is_cross_teacher

                lines = [c_name]
                if is_cross_teacher:
                    t_dept = departments.get(t.get("home_dept", ""), {}).get("code", "")
                    lines.append(f"Teacher borrowed from {t_dept}" if t_dept else "Teacher borrowed")
                lines.append(t_name)
                lines.append(r_name)
                if is_borrowed_room:
                    r_dept = departments.get(r.get("dept", ""), {}).get("code", "")
                    lines.append(f"Room borrowed from {r_dept}" if r_dept else "Room borrowed")

                cell_target = ws.cell(row=row_num, column=col_start)
                cell_target.value = "\n".join(lines)
                color_info = _get_course_color(c_name)
                cell_target.fill = PatternFill("solid", fgColor=BORROWED_BG if is_borrowed else color_info["bg"])
                cell_target.font = Font(
                    name="Times New Roman",
                    size=9,
                    bold=True,
                    color=BORROWED_INK if is_borrowed else color_info["ink"],
                )
                cell_target.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
                cell_target.border = THIN_BORDER

        # Merge Semester column (Col 1) across all 5 day rows
        ws.merge_cells(start_row=first_day_row, start_column=1, end_row=first_day_row + len(days) - 1, end_column=1)
        sem_cell = ws.cell(row=first_day_row, column=1)
        sem_cell.value = f"{sem_name}\nSection {sec_name}"
        sem_cell.font = Font(name="Times New Roman", size=10, bold=True)
        sem_cell.fill = PatternFill("solid", fgColor=SEMESTER_COL_BG)
        sem_cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        sem_cell.border = THIN_BORDER

        # Merge vertical BREAK column across all 5 day rows
        brk_col_start = 3 + (break_start_min - grid_start_min) // tick_min
        brk_col_end = 3 + (break_end_min - grid_start_min) // tick_min - 1
        if brk_col_end >= brk_col_start:
            ws.merge_cells(start_row=first_day_row, start_column=brk_col_start, end_row=first_day_row + len(days) - 1, end_column=brk_col_end)
            brk_cell = ws.cell(row=first_day_row, column=brk_col_start)
            brk_cell.value = "BREAK"
            brk_cell.font = Font(name="Times New Roman", size=11, bold=True, color="4B5563")
            brk_cell.fill = PatternFill("solid", fgColor=BREAK_BG)
            brk_cell.alignment = Alignment(horizontal="center", vertical="center", text_rotation=90)
            brk_cell.border = THIN_BORDER

        cursor = first_day_row + len(days)

        # 5. Catalog Summary Table below timetable
        catalog_headers = [
            "Subject Code", "Subject Name", "Semester", "Contact Hours",
            "Credit Hours", "Course Instructor", "Room / Location"
        ]
        for c_idx, val in enumerate(catalog_headers, start=1):
            c = ws.cell(row=cursor, column=c_idx, value=val)
            c.font = Font(name="Times New Roman", size=9, bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor=HEADER_BG)
            c.alignment = Alignment(horizontal="center", vertical="center")
            c.border = THIN_BORDER
        ws.row_dimensions[cursor].height = 24
        cursor += 1

        # Unique courses in this group
        seen_courses = set()
        unique_course_sessions = []
        for s in group_sessions:
            cid = s.get("course")
            if cid not in seen_courses:
                seen_courses.add(cid)
                unique_course_sessions.append(s)

        for s in unique_course_sessions:
            c = courses.get(s.get("course"), {})
            t = teachers.get(s.get("teacher"), {})
            r = rooms.get(s.get("room"), {})

            c_code = c.get("code") or "-"
            c_name = c.get("name") or s.get("course") or "-"
            contact_hrs = float(c.get("session_hours", 0) or 0) * float(c.get("sessions_per_week", 0) or 0) or c.get("credit_hours", "-")
            credit_hrs = c.get("credit_hours", "-")
            t_name = t.get("name") or s.get("teacher") or "-"
            r_name = r.get("name") or r.get("code") or s.get("room") or "-"

            is_borrowed = bool(s.get("borrowed") or s.get("cross_dept_teacher"))
            color_info = _get_course_color(c_name)

            row_vals = [c_code, c_name, sem_name, contact_hrs, credit_hrs, t_name, r_name]
            for c_idx, val in enumerate(row_vals, start=1):
                cell_item = ws.cell(row=cursor, column=c_idx, value=val)
                cell_item.font = Font(name="Times New Roman", size=9)
                cell_item.fill = PatternFill("solid", fgColor=BORROWED_BG if is_borrowed else color_info["bg"])
                cell_item.border = THIN_BORDER
                cell_item.alignment = Alignment(vertical="center", wrap_text=True)
            ws.row_dimensions[cursor].height = 22
            cursor += 1

        cursor += 2  # spacing between groups

    # Sheet 2: Session details
    ws2 = wb.create_sheet("Session details")
    ws2.views.sheetView[0].showGridLines = True
    details_headers = [
        "Department", "Semester", "Section", "Day", "Start", "End",
        "Course", "Teacher", "Room", "Room Type"
    ]
    for c_idx, val in enumerate(details_headers, start=1):
        c = ws2.cell(row=1, column=c_idx, value=val)
        c.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="243B66")
        c.alignment = Alignment(horizontal="center", vertical="center")
        c.border = THIN_BORDER
    ws2.row_dimensions[1].height = 24

    sorted_sessions = sorted(
        sessions,
        key=lambda s: (int(s.get("day", 0)), int(s.get("start_tick", 0)), str(s.get("course", "")))
    )

    for r_idx, s in enumerate(sorted_sessions, start=2):
        c = courses.get(s.get("course"), {})
        batch = batches.get(c.get("batch") or s.get("batch"), {})
        dept = departments.get(batch.get("dept") or c.get("owner_department", ""), {})
        t = teachers.get(s.get("teacher"), {})
        r = rooms.get(s.get("room"), {})

        start_tick = int(s.get("start_tick", 0))
        length_ticks = int(s.get("length", 1))
        s_min = grid_start_min + start_tick * tick_min
        e_min = s_min + length_ticks * tick_min
        day_num = int(s.get("day", 0))
        day_label = days[day_num] if 0 <= day_num < len(days) else f"Day {day_num + 1}"

        sec_ids = s.get("sections", [])
        sec_names = [sections[sec]["name"] for sec in sec_ids if sec in sections]
        sec_label = ", ".join(sec_names) if sec_names else (s.get("section") or "A")

        vals = [
            dept.get("name") or "Department",
            batch.get("name") or "Semester",
            sec_label,
            day_label,
            _to_clock(s_min),
            _to_clock(e_min),
            c.get("name") or s.get("course") or "Course",
            t.get("name") or s.get("teacher") or "Teacher",
            r.get("name") or r.get("code") or s.get("room") or "Room",
            r.get("type", "lecture"),
        ]
        for c_idx, val in enumerate(vals, start=1):
            cell_item = ws2.cell(row=r_idx, column=c_idx, value=val)
            cell_item.font = Font(name="Arial", size=10)
            cell_item.border = THIN_BORDER
            cell_item.alignment = Alignment(vertical="center")

    ws2.auto_filter.ref = f"A1:J{max(2, len(sorted_sessions) + 1)}"
    widths = [22, 14, 12, 12, 10, 10, 36, 26, 22, 14]
    for idx, width in enumerate(widths, start=1):
        ws2.column_dimensions[get_column_letter(idx)].width = width

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()
