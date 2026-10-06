"""
Exports solver output to Excel AND provides the same grid structure for HTML rendering.
Layout matches standard university timetable format:
  rows = Semester block (with Mon-Fri sub-rows), columns = time ranges (dynamic, derived
  from actual scheduled session boundaries), BREAK shown as one merged vertical column,
  sessions merged across the time-columns they span, colored by course (plain palette,
  no cross-department color coding).

CROSS-DEPARTMENT LABELING: colour is NOT used to flag cross-department resources
(that was confusing when a course's own palette color happened to be near-identical
to a flag color). Instead, whichever of the three is cross-department gets a plain
text tag appended right in the cell:
  - Course borrowed from another dept -> "[Borrowed course: <dept>]"
  - Teacher from another dept         -> "[Outside teacher]"
  - Room borrowed from another dept   -> "[Borrowed room: <dept>]"
"""
from openpyxl import Workbook
from openpyxl.styles import PatternFill, Font, Alignment, Border, Side
from openpyxl.utils import get_column_letter

DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

PALETTE = [
    "F4B6B6", "F7D9B6", "F7EFAE", "C3EFC0", "B6D7F7",
    "D6BFF7", "F7C0DE", "BFF7D9", "B6EFF7", "E3C6F7",
    "FFD9A0", "C6E2FF",
]

BREAK_FILL = PatternFill("solid", fgColor="000000")
BREAK_FONT = Font(color="FFFFFF", bold=True)
HEADER_FILL = PatternFill("solid", fgColor="000000")
HEADER_FONT = Font(color="FFFFFF", bold=True)
THIN = Side(style="thin", color="666666")
BORDER = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

BORROW_FONT = Font(italic=True, size=9, color="555555")

_course_color_cache = {}


def course_color_hex(course_name):
    if course_name not in _course_color_cache:
        _course_color_cache[course_name] = PALETTE[len(_course_color_cache) % len(PALETTE)]
    return _course_color_cache[course_name]


def session_label_lines(s):
    """Three display lines for a session: course, teacher, room -- each with a
    plain text tag appended if that piece is cross-department for this semester."""
    course_line = s["course_name"]
    if s.get("course_cross_dept"):
        course_line += f" [Borrowed course: {s['department']}]"

    teacher_line = f"{s['teacher_name']} ({s.get('teacher_dept','')})"
    if s.get("teacher_cross_dept"):
        teacher_line += " [Outside teacher]"

    room_line = s["room_name"]
    if s.get("room_cross_dept"):
        room_line += f" [Borrowed room: {s['room_dept']}]"

    return course_line, teacher_line, room_line


def fmt_time(mins):
    h, m = divmod(mins, 60)
    return f"{h:02d}:{m:02d}"


def build_grid(result):
    """Returns {columns: [(start_min,end_min,is_break)], semesters: [{label, days: {day_idx: [sessions]}}]}.
    Columns are a FIXED uniform 30-min grid spanning the configured day_start..day_end,
    with break marked exactly at the configured break_start..break_start+duration.
    This is driven by Day Settings, never inferred from where sessions happened to land."""
    sessions = result["sessions"]
    day_start_slot = result["day_start_slot"]
    day_end_slot = result["day_end_slot"]
    break_slots = result["break_slots"]
    SLOT_MIN = 30

    columns = []
    for slot in range(day_end_slot - day_start_slot):
        start = (day_start_slot + slot) * SLOT_MIN
        end = start + SLOT_MIN
        columns.append((start, end, slot in break_slots))

    # A semester with only one section keeps its plain label (unchanged from
    # before sections existed). A semester with multiple sections gets a
    # separate block per section; a shared/"ALL" session appears in every
    # section block it applies to (it really is attended by all of them).
    label_sections = {}
    for s in sessions:
        label_sections.setdefault(s["semester_label"], set()).update(s.get("sections", ["A"]))

    by_sem = {}
    for s in sessions:
        secs = s.get("sections", ["A"])
        multi = len(label_sections[s["semester_label"]]) > 1
        for sec in secs:
            key = f"{s['semester_label']} (Sec {sec})" if multi else s["semester_label"]
            by_sem.setdefault(key, {"sessions": [], "days": set()})
            by_sem[key]["sessions"].append(s)
            by_sem[key]["days"].add(s["day"])

    semesters = []
    for label, info in sorted(by_sem.items()):
        days_map = {}
        for d in sorted(info["days"]):
            days_map[d] = [s for s in info["sessions"] if s["day"] == d]
        semesters.append({"label": label, "days": days_map})

    return {"columns": columns, "semesters": semesters}


def _col_span(columns, start_min, end_min):
    """Return (first_col_idx, last_col_idx) covering [start_min,end_min)."""
    first = last = None
    for i, (cs, ce, _) in enumerate(columns):
        if cs < end_min and ce > start_min:
            if first is None:
                first = i
            last = i
    return first, last


def export_timetable(result, out_path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Timetable"

    if result["status"] not in ("OK", "FEASIBLE"):
        ws.cell(1, 1, "Timetable could not be generated:").font = Font(bold=True, color="CC0000")
        for i, e in enumerate(result["errors"]):
            ws.cell(2 + i, 1, e)
        ws.column_dimensions["A"].width = 110
        wb.save(out_path)
        return out_path

    grid = build_grid(result)
    columns = grid["columns"]
    n_time_cols = len(columns)

    # 2 fixed columns (Semester, Day/Time) + one per time-range column
    ws.cell(1, 1, "Semester").fill = HEADER_FILL
    ws.cell(1, 1).font = HEADER_FONT
    ws.cell(1, 2, "Day/Time").fill = HEADER_FILL
    ws.cell(1, 2).font = HEADER_FONT
    for i, (cs, ce, is_break) in enumerate(columns):
        c = ws.cell(1, 3 + i, "BREAK" if is_break else f"{fmt_time(cs)}-{fmt_time(ce)}")
        c.fill = HEADER_FILL
        c.font = HEADER_FONT
        c.alignment = Alignment(horizontal="center")
        c.border = BORDER

    row = 2
    for sem in grid["semesters"]:
        top_row = row
        active_days = sorted(sem["days"].keys())
        for day in active_days:
            ws.cell(row, 2, DAY_NAMES[day]).border = BORDER
            placed_cols = set()
            for s in sem["days"][day]:
                first, last = _col_span(columns, s["start_min"], s["end_min"])
                if first is None:
                    continue
                course_line, teacher_line, room_line = session_label_lines(s)
                text = f"{course_line}\n{teacher_line}\n{room_line}"
                cell = ws.cell(row, 3 + first, text)
                cell.fill = PatternFill("solid", fgColor=course_color_hex(s["course_name"]))
                cell.alignment = Alignment(wrap_text=True, vertical="center", horizontal="center")
                cell.border = BORDER
                if last > first:
                    ws.merge_cells(start_row=row, start_column=3 + first, end_row=row, end_column=3 + last)
                for cc in range(first, last + 1):
                    placed_cols.add(cc)
                    ws.cell(row, 3 + cc).border = BORDER
            for i, (cs, ce, is_break) in enumerate(columns):
                if is_break:
                    cell = ws.cell(row, 3 + i)
                    cell.fill = BREAK_FILL
                    cell.border = BORDER
                elif i not in placed_cols:
                    ws.cell(row, 3 + i).border = BORDER
            row += 1
        if row - 1 >= top_row:
            ws.merge_cells(start_row=top_row, start_column=1, end_row=row - 1, end_column=1)
            c = ws.cell(top_row, 1, sem["label"])
            c.alignment = Alignment(vertical="center", horizontal="center")
            c.font = Font(bold=True)
            c.border = BORDER
        # merge BREAK column vertically for this semester's block
        for i, (cs, ce, is_break) in enumerate(columns):
            if is_break and row - 1 >= top_row:
                ws.merge_cells(start_row=top_row, start_column=3 + i, end_row=row - 1, end_column=3 + i)
                cc = ws.cell(top_row, 3 + i, "BREAK")
                cc.fill = BREAK_FILL
                cc.font = BREAK_FONT
                cc.alignment = Alignment(vertical="center", horizontal="center")

    ws.column_dimensions["A"].width = 14
    ws.column_dimensions["B"].width = 8
    for i in range(n_time_cols):
        ws.column_dimensions[get_column_letter(3 + i)].width = 16
    ws.freeze_panes = "C2"

    # --- Summary sheet (kept for record-keeping / filtering) ---
    ws2 = wb.create_sheet("Summary")
    ws2.append(["Course", "Department", "Semester", "Section(s)", "Teacher", "Teacher Dept", "Role",
                "Room", "Room Dept", "Course Borrowed?", "Teacher Outside?", "Room Borrowed?",
                "Day", "Start", "End"])
    for c in range(1, 16):
        cell = ws2.cell(1, c)
        cell.fill = HEADER_FILL
        cell.font = HEADER_FONT
    for s in result["sessions"]:
        ws2.append([s["course_name"], s["department"], s["semester_label"], ",".join(s.get("sections", ["A"])),
                    s["teacher_name"], s.get("teacher_dept", ""), s["role"], s["room_name"], s["room_dept"],
                    "Yes" if s.get("course_cross_dept") else "No",
                    "Yes" if s.get("teacher_cross_dept") else "No",
                    "Yes" if s.get("room_cross_dept") else "No",
                    DAY_NAMES[s["day"]], fmt_time(s["start_min"]), fmt_time(s["end_min"])])
    for i, w in enumerate([22, 14, 10, 10, 18, 14, 10, 12, 14, 12, 12, 12, 6, 8, 8]):
        ws2.column_dimensions[get_column_letter(i + 1)].width = w

    wb.save(out_path)
    return out_path