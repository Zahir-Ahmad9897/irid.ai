"""
Minimal functional UI (Flask, in-memory store) for manual data entry.
Add/Edit/Delete for: Departments, Semesters, Courses, Teachers, Assignments, Rooms, Settings.
Generate button runs solver + exports Excel for download.
Run: python app.py   then open http://localhost:5000
"""
import json
import os
from flask import Flask, request, redirect, url_for, send_file
from solver import TimetableSolver
from excel_export import export_timetable

app = Flask(__name__)

DB_FILE = "db.json"

DEFAULT_DB = {
    "departments": [], "semesters": [], "courses": [], "teachers": [],
    "assignments": [], "rooms": [], "room_borrows": [],
    "settings": {"day_start_min": 480, "day_end_min": 960, "break_start_min": 720, "break_duration_min": 30},
    "_next_id": {"departments": 1, "semesters": 1, "courses": 1, "teachers": 1, "rooms": 1, "room_borrows": 1},
}


def load_db():
    if os.path.exists(DB_FILE):
        with open(DB_FILE, "r") as f:
            return json.load(f)
    return json.loads(json.dumps(DEFAULT_DB))  # deep copy


def save_db():
    with open(DB_FILE, "w") as f:
        json.dump(DB, f, indent=2)

DB = load_db()
DB.setdefault("room_borrows", [])
DB["_next_id"].setdefault("room_borrows", 1)



@app.after_request
def persist_db(response):
    if request.method == "POST":
        save_db()
    return response

LAST_RESULT = {}

BASE = """<html><head><title>Timetable Generator</title>
<style>
body{{font-family:Arial;margin:0;background:#f4f5f7}}
nav{{background:#222;padding:10px}} nav a{{color:#fff;margin-right:16px;text-decoration:none;font-size:14px}}
.wrap{{padding:20px;max-width:1100px}}
table{{border-collapse:collapse;width:100%;background:#fff;margin-bottom:20px}}
th,td{{border:1px solid #ddd;padding:6px 8px;font-size:13px}}
th{{background:#333;color:#fff;text-align:left}}
form.inline{{display:inline}}
.card{{background:#fff;padding:16px;border-radius:6px;margin-bottom:20px;box-shadow:0 1px 3px rgba(0,0,0,.1)}}
input,select{{padding:5px;margin:3px 0;width:100%;box-sizing:border-box}}
label{{font-size:12px;color:#555;font-weight:bold;display:block;margin-top:6px}}
button{{background:#2d6cdf;color:#fff;border:0;padding:7px 14px;border-radius:4px;cursor:pointer;font-size:13px}}
button.del{{background:#d9534f}}
.grid{{display:grid;grid-template-columns:1fr 1fr;gap:20px}}
.msg{{background:#fff3cd;padding:10px;border-radius:4px;margin-bottom:14px}}
.tbl-wrap{{max-height:320px;overflow-y:auto;border:1px solid #ddd;border-radius:4px}}
.tbl-wrap table{{margin-bottom:0}}
.tbl-wrap th{{position:sticky;top:0;z-index:1}}
details.card summary{{cursor:pointer;font-weight:bold;font-size:16px;list-style:none;display:flex;justify-content:space-between}}
details.card summary::-webkit-details-marker{{display:none}}
details.card summary::after{{content:'\\25BC';font-size:11px;color:#888;margin-left:8px}}
details.card[open] summary::after{{content:'\\25B2'}}
.edit-row td{{background:#f8f9fb;padding:6px 8px}}
.edit-row form{{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:0}}
.edit-row input,.edit-row select{{width:auto;padding:3px 5px;margin:0}}
.empty-hint{{background:#fff3cd;padding:10px;border-radius:4px;font-size:13px}}
</style></head><body>
<nav>
<a href="/">Departments</a><a href="/courses">Courses</a><a href="/teachers">Teachers</a>
<a href="/assignments">Course-Teacher Assign</a><a href="/rooms">Rooms/Labs</a>
<a href="/settings">Day Settings</a><a href="/generate">Generate Timetable</a>
<a href="/timetable-view">View Timetable</a>
<a href="/seed-hard-test" style="color:#ffcc66">Load Hard Test Data</a>
</nav><div class="wrap">{body}</div></body></html>"""


def render(body):
    return BASE.format(body=body)


def next_id(kind):
    i = DB["_next_id"][kind]
    DB["_next_id"][kind] += 1
    return i


def dept_options(selected=None):
    return "".join(f'<option value="{d["id"]}" {"selected" if selected==d["id"] else ""}>{d["name"]}</option>' for d in DB["departments"])


def dept_name(did):
    d = next((d for d in DB["departments"] if d["id"] == did), None)
    return d["name"] if d else "?"


def sem_sections(sem):
    """A semester with no 'sections' key (or an empty one) is a single unnamed
    section -> treated as ['A'] everywhere else, but shown as 'Single section'
    in the UI rather than a literal 'A' (there's nothing to disambiguate yet)."""
    return sem.get("sections") or []


# ---------------- Departments + Semesters ----------------
@app.route("/seed-hard-test")
def seed_hard_test():
    import hard_test_data as h
    DB["departments"] = [dict(x) for x in h.DEPTS]
    DB["semesters"] = [dict(x) for x in h.SEMESTERS]
    DB["courses"] = [dict(x) for x in h.COURSES]
    DB["teachers"] = [dict(x) for x in h.TEACHERS]
    DB["assignments"] = [dict(x) for x in h.ASSIGNMENTS]
    DB["rooms"] = [dict(x) for x in h.ROOMS]
    DB["settings"] = dict(h.SETTINGS)
    DB["room_borrows"] = []
    DB["_next_id"] = {
        "departments": max(d["id"] for d in DB["departments"]) + 1,
        "semesters": max(s["id"] for s in DB["semesters"]) + 1,
        "courses": max(c["id"] for c in DB["courses"]) + 1,
        "teachers": max(t["id"] for t in DB["teachers"]) + 1,
        "rooms": max(r["id"] for r in DB["rooms"]) + 1,
    }
    save_db()
    return redirect(url_for("departments"))


@app.route("/", methods=["GET", "POST"])
def departments():
    if request.method == "POST":
        if request.form.get("action") == "add_dept":
            DB["departments"].append({"id": next_id("departments"), "name": request.form["name"]})
        elif request.form.get("action") == "del_dept":
            did = int(request.form["id"])
            DB["departments"] = [d for d in DB["departments"] if d["id"] != did]
            DB["semesters"] = [s for s in DB["semesters"] if s["department_id"] != did]
        elif request.form.get("action") == "add_sem":
            dept_id = int(request.form["department_id"])
            sem_numbers = [int(x) for x in request.form.getlist("semester_numbers")]
            existing = {s["number"] for s in DB["semesters"] if s["department_id"] == dept_id}
            for num in sem_numbers:
                if num in existing:
                    continue  # already active for this department, skip duplicate
                DB["semesters"].append({
                    "id": next_id("semesters"), "department_id": dept_id,
                    "number": num, "label": f"Sem-{num}", "active_days": [],  # set separately, per semester
                })
        elif request.form.get("action") == "del_sem":
            sid = int(request.form["id"])
            DB["semesters"] = [s for s in DB["semesters"] if s["id"] != sid]
        elif request.form.get("action") == "edit_sem":
            sid = int(request.form["id"])
            days = [int(x) for x in request.form.getlist("active_days")]
            sec_raw = request.form.get("sections", "")
            sec_names = [x.strip().upper() for x in sec_raw.split(",") if x.strip()]
            for s in DB["semesters"]:
                if s["id"] == sid:
                    s["active_days"] = days
                    if len(sec_names) >= 2:
                        s["sections"] = sec_names
                    else:
                        s.pop("sections", None)  # 0 or 1 name given -> single unnamed section
        return redirect(url_for("departments"))

    rows_d = "".join(f"<tr><td>{d['id']}</td><td>{d['name']}</td><td>"
                      f'<form class="inline" method=post><input type=hidden name=action value=del_dept>'
                      f'<input type=hidden name=id value={d["id"]}><button class="del">Delete</button></form></td></tr>'
                      for d in DB["departments"])
    DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]

    def day_checkboxes(name, checked=()):
        return "".join(f'<label style="display:inline-block;width:auto;margin-right:8px">'
                        f'<input type=checkbox name={name} value={i} {"checked" if i in checked else ""}> {n}</label>'
                        for i, n in enumerate(DAY_NAMES))

    sem_num_checks = "".join(f'<label style="display:inline-block;width:auto;margin-right:8px">'
                              f'<input type=checkbox name=semester_numbers value={n}> {n}</label>'
                              for n in range(1, 15))

    rows_s = ""
    for s in DB["semesters"]:
        dn = dept_name(s["department_id"])
        has_days = bool(s["active_days"])
        secs = sem_sections(s)
        active_txt = ",".join(DAY_NAMES[i] for i in s["active_days"]) if has_days else '<span style="color:#c00">not set yet</span>'
        sections_txt = ("Sections: " + ", ".join(secs)) if secs else '<span style="color:#888">single section</span>'
        rows_s += (
            f"<tr><td>{s['id']}</td><td>{dn}</td><td>Semester {s['number']}</td>"
            f"<td>{active_txt}</td><td>{sections_txt}</td><td>"
            f'<form class="inline" method=post><input type=hidden name=action value=del_sem>'
            f'<input type=hidden name=id value={s["id"]}><button class="del">Delete</button></form>'
            f'</td></tr>'
            f'<tr><td></td><td colspan=5 style="background:{"#fff8e1" if not has_days else "#fff"}">'
            f'<form method=post style="margin:4px 0"><input type=hidden name=action value=edit_sem>'
            f'<input type=hidden name=id value={s["id"]}>'
            f'<span style="font-size:11px;color:#666">{"Set" if not has_days else "Edit"} active days for Semester {s["number"]} ({dn}):</span> '
            f'{day_checkboxes("active_days", checked=set(s["active_days"]))}'
            f'<span style="font-size:11px;color:#666;margin-left:14px">Sections (comma-separated, e.g. A,B &mdash; leave blank if this semester isn\'t split into sections):</span> '
            f'<input name=sections value="{",".join(secs)}" style="width:140px;display:inline-block">'
            f'<button style="margin-left:6px">Save</button></form></td></tr>'
        )

    body = f"""
    <div class="grid">
      <div class="card"><h3>Step 1: Departments</h3>
        <form method=post><input type=hidden name=action value=add_dept>
          <label>Department Name</label><input name=name required>
          <button>Add Department</button></form>
        <div class="tbl-wrap" style="margin-top:10px"><table><tr><th>ID</th><th>Name</th><th></th></tr>{rows_d}</table></div>
      </div>
      <div class="card"><h3>Step 2: Activate Semesters (1-14) for a Department</h3>
        <form method=post><input type=hidden name=action value=add_sem>
          <label>Department</label><select name=department_id>{dept_options()}</select>
          <label>Check the semesters currently active for this department</label>{sem_num_checks}
          <button>Activate Selected Semesters</button></form>
        <p style="font-size:12px;color:#666">Step 3: after activating, set each semester's own active days/week individually in the table below &mdash; they don't have to match each other (e.g. Semester 7 = 3 days, Semester 1 = 5 days). Optionally split a semester into named sections (e.g. A,B) if it has parallel batches &mdash; a class assigned to the semester with no specific section is shared/attended by all of them together.</p>
        <div class="tbl-wrap"><table><tr><th>ID</th><th>Dept</th><th>Semester</th><th>Active Days</th><th>Sections</th><th></th></tr>{rows_s}</table></div>
      </div>
    </div>"""
    return render(body)


# ---------------- Courses ----------------
@app.route("/courses", methods=["GET", "POST"])
def courses():
    if request.method == "POST":
        if request.form.get("action") == "add":
            DB["courses"].append({
                "id": next_id("courses"), "department_id": int(request.form["department_id"]),
                "name": request.form["name"], "session_length_min": int(request.form["session_length_min"]),
                "sessions_per_week": int(request.form["sessions_per_week"]),
                "room_type": request.form["room_type"],
            })
        elif request.form.get("action") == "del":
            cid = int(request.form["id"])
            DB["courses"] = [c for c in DB["courses"] if c["id"] != cid]
            DB["assignments"] = [a for a in DB["assignments"] if a["course_id"] != cid]
        elif request.form.get("action") == "edit":
            cid = int(request.form["id"])
            for c in DB["courses"]:
                if c["id"] == cid:
                    c["department_id"] = int(request.form["department_id"])
                    c["name"] = request.form["name"]
                    c["session_length_min"] = int(request.form["session_length_min"])
                    c["sessions_per_week"] = int(request.form["sessions_per_week"])
                    c["room_type"] = request.form["room_type"]
        return redirect(url_for("courses"))

    if not DB["departments"]:
        return render('<div class="empty-hint">Add at least one Department first before adding courses. <a href="/">Go to Departments</a></div>')

    rows = ""
    for c in DB["courses"]:
        dept_name = next(d["name"] for d in DB["departments"] if d["id"] == c["department_id"])
        rows += (f"<tr><td>{c['id']}</td><td>{dept_name}</td><td>{c['name']}</td>"
                 f"<td>{c['session_length_min']}min x{c['sessions_per_week']}/wk</td><td>{c['room_type']}</td><td>"
                 f'<form class="inline" method=post><input type=hidden name=action value=del>'
                 f'<input type=hidden name=id value={c["id"]}><button class="del">Delete</button></form></td></tr>')
        rows += (f'<tr class="edit-row"><td></td><td colspan=5>'
                 f'<form method=post><input type=hidden name=action value=edit><input type=hidden name=id value={c["id"]}>'
                 f'<select name=department_id>{dept_options(selected=c["department_id"])}</select>'
                 f'<input name=name value="{c["name"]}" style="width:160px">'
                 f'<input name=session_length_min type=number step=30 value={c["session_length_min"]} style="width:80px" title="Session length (min)">'
                 f'<input name=sessions_per_week type=number value={c["sessions_per_week"]} style="width:60px" title="Sessions/week">'
                 f'<select name=room_type><option value=room {"selected" if c["room_type"]=="room" else ""}>Classroom</option>'
                 f'<option value=lab {"selected" if c["room_type"]=="lab" else ""}>Lab</option></select>'
                 f'<button style="padding:3px 10px">Save</button></form></td></tr>')

    body = f"""<div class="card"><h3>Courses</h3>
      <form method=post><input type=hidden name=action value=add>
        <label>Department</label><select name=department_id>{dept_options()}</select>
        <label>Course Name</label><input name=name required>
        <label>Session Length (minutes, multiples of 30)</label><input name=session_length_min type=number step=30 value=60 required>
        <label>Sessions per Week</label><input name=sessions_per_week type=number value=1 required>
        <label>Room Type Required</label><select name=room_type><option value=room>Classroom</option><option value=lab>Lab</option></select>
        <button>Add Course</button></form></div>
      <details class="card" open><summary>Registered Courses ({len(DB["courses"])})</summary>
      <div class="tbl-wrap" style="margin-top:10px"><table><tr><th>ID</th><th>Dept</th><th>Name</th><th>Length</th><th>Type</th><th></th></tr>{rows}</table></div>
      </details>"""
    return render(body)


# ---------------- Teachers ----------------
@app.route("/teachers", methods=["GET", "POST"])
def teachers():
    if request.method == "POST":
        if request.form.get("action") == "add":
            DB["teachers"].append({
                "id": next_id("teachers"), "name": request.form["name"],
                "department_id": int(request.form["department_id"]),
                "max_hours_per_week": int(request.form["max_hours_per_week"]),
            })
        elif request.form.get("action") == "del":
            tid = int(request.form["id"])
            DB["teachers"] = [t for t in DB["teachers"] if t["id"] != tid]
            DB["assignments"] = [a for a in DB["assignments"] if a["teacher_id"] != tid]
        elif request.form.get("action") == "edit":
            tid = int(request.form["id"])
            for t in DB["teachers"]:
                if t["id"] == tid:
                    t["name"] = request.form["name"]
                    t["department_id"] = int(request.form["department_id"])
                    t["max_hours_per_week"] = int(request.form["max_hours_per_week"])
        return redirect(url_for("teachers"))

    if not DB["departments"]:
        return render('<div class="empty-hint">Add at least one Department first before adding teachers. <a href="/">Go to Departments</a></div>')

    rows = ""
    for t in DB["teachers"]:
        dept_name = next(d["name"] for d in DB["departments"] if d["id"] == t["department_id"])
        rows += (f"<tr><td>{t['id']}</td><td>{t['name']}</td><td>{dept_name}</td><td>{t['max_hours_per_week']}</td><td>"
                 f'<form class="inline" method=post><input type=hidden name=action value=del>'
                 f'<input type=hidden name=id value={t["id"]}><button class="del">Delete</button></form></td></tr>')
        rows += (f'<tr class="edit-row"><td></td><td colspan=4>'
                 f'<form method=post><input type=hidden name=action value=edit><input type=hidden name=id value={t["id"]}>'
                 f'<input name=name value="{t["name"]}" style="width:160px">'
                 f'<select name=department_id>{dept_options(selected=t["department_id"])}</select>'
                 f'<input name=max_hours_per_week type=number value={t["max_hours_per_week"]} style="width:80px" title="Max hrs/wk">'
                 f'<button style="padding:3px 10px">Save</button></form></td></tr>')

    body = f"""<div class="card"><h3>Teachers</h3>
      <form method=post><input type=hidden name=action value=add>
        <label>Name</label><input name=name required>
        <label>Home Department</label><select name=department_id>{dept_options()}</select>
        <label>Max Hours/Week</label><input name=max_hours_per_week type=number value=18 required>
        <button>Add Teacher</button></form></div>
      <details class="card" open><summary>Registered Teachers ({len(DB["teachers"])})</summary>
      <div class="tbl-wrap" style="margin-top:10px"><table><tr><th>ID</th><th>Name</th><th>Dept</th><th>Max Hrs/Wk</th><th></th></tr>{rows}</table></div>
      </details>"""
    return render(body)


# ---------------- Assignments (Course <-> Teacher <-> Semester) ----------------
@app.route("/assignments", methods=["GET", "POST"])
def assignments():
    if request.method == "POST":
        if request.form.get("action") == "add":
            course_ids = [int(x) for x in request.form.getlist("course_ids")]
            if not course_ids:
                return render('<div class="msg" style="background:#f8d7da">Error: Check at least one course. <a href="/assignments">Go back</a></div>')
            teacher_id = int(request.form["teacher_id"])
            semester_id = int(request.form["semester_id"])
            section = (request.form.get("section") or "ALL").strip().upper()
            teacher = next(t for t in DB["teachers"] if t["id"] == teacher_id)
            sem = next(s for s in DB["semesters"] if s["id"] == semester_id)
            secs = sem_sections(sem)
            if secs and section != "ALL" and section not in secs:
                return render(f'<div class="msg" style="background:#f8d7da">Error: "{section}" is not one of this '
                               f'semester\'s sections ({", ".join(secs)}). <a href="/assignments">Go back</a></div>')
            if not secs:
                section = "ALL"  # this semester isn't split into sections -> only one meaningful target

            errors = []
            added = 0
            tally = {"primary": 0, "secondary": 0}
            for course_id in course_ids:
                course = next(c for c in DB["courses"] if c["id"] == course_id)
                dup = any(a["teacher_id"] == teacher_id and a["course_id"] == course_id
                          and a["semester_id"] == semester_id and a.get("section", "ALL") == section
                          for a in DB["assignments"])
                if dup:
                    errors.append(f"Skipped '{course['name']}': already assigned to this teacher for this semester/section.")
                    continue
                # Two independent borrowing axes, auto-detected from the department chain
                # (teacher's home dept -> course's owning dept -> the semester's own dept):
                teacher_borrowed = teacher["department_id"] != course["department_id"]
                course_borrowed = course["department_id"] != sem["department_id"]
                if not teacher_borrowed and not course_borrowed:
                    role, note = "primary", "Primary"
                else:
                    role = "secondary"
                    parts = []
                    if teacher_borrowed:
                        parts.append(f"teacher called in from {dept_name(teacher['department_id'])}")
                    if course_borrowed:
                        parts.append(f"course borrowed from {dept_name(course['department_id'])}")
                    note = "Secondary \u2014 " + "; ".join(parts)
                rec = {"teacher_id": teacher_id, "course_id": course_id, "semester_id": semester_id,
                       "role": role, "note": note}
                if section != "ALL":
                    rec["section"] = section
                DB["assignments"].append(rec)
                added += 1
                tally[role] += 1
            summary = f"{tally['primary']} Primary, {tally['secondary']} Secondary" if added else ""
            msg = f'<div class="msg">Added {added} assignment(s){" (" + summary + ")" if summary else ""}.' + ("".join(f"<br>{e}" for e in errors))
            if added:
                msg += (f' <form method=post style="display:inline"><input type=hidden name=action value=undo_batch>'
                        f'<input type=hidden name=count value={added}>'
                        f'<button type=submit style="background:#d9534f;margin-left:10px">Undo this batch</button></form>')
            msg += ' <a href="/assignments">Back</a></div>'
            return render(msg)
        elif request.form.get("action") == "undo_batch":
            count = int(request.form["count"])
            del DB["assignments"][-count:]
            return render(f'<div class="msg">Undone: removed the last {count} assignment(s). <a href="/assignments">Back</a></div>')
        elif request.form.get("action") == "del":
            idx = int(request.form["idx"])
            del DB["assignments"][idx]
        return redirect(url_for("assignments"))

    if not DB["teachers"] or not DB["courses"] or not DB["semesters"]:
        missing = [n for n, v in [("Departments", DB["departments"]), ("Semesters", DB["semesters"]),
                                   ("Courses", DB["courses"]), ("Teachers", DB["teachers"])] if not v]
        return render(f'<div class="empty-hint">Add {", ".join(missing)} first before creating assignments.</div>')

    # Teacher and semester pickers are org-wide and always labeled with their department,
    # so it's clear at a glance which department a teacher belongs to and which department
    # owns the semester a course is being delivered to.
    t_opts = "".join(f'<option value="{t["id"]}" data-dept="{t["department_id"]}">{t["name"]} ({dept_name(t["department_id"])})</option>' for t in DB["teachers"])
    s_opts = "".join(f'<option value="{s["id"]}" data-dept="{s["department_id"]}">{s["label"]} ({dept_name(s["department_id"])})</option>' for s in DB["semesters"])

    # Course checklist: every course in the org, every time -- no dept/role filtering.
    # Whether an assignment ends up Primary or Secondary (and which kind of borrowing)
    # is computed automatically from teacher-dept / course-dept / semester-dept, not
    # picked manually, so there's nothing here for the user to get wrong.
    course_rows = ""
    for c in sorted(DB["courses"], key=lambda c: (dept_name(c["department_id"]), c["name"])):
        course_rows += (f'<label style="display:block;width:auto;font-weight:normal;margin:2px 0">'
                         f'<input type=checkbox name=course_ids value="{c["id"]}" style="width:auto;margin-right:6px">'
                         f'{c["name"]} <span style="color:#888">&mdash; {dept_name(c["department_id"])}</span></label>')

    rows = ""
    for i, a in enumerate(DB["assignments"]):
        t = next(t for t in DB["teachers"] if t["id"] == a["teacher_id"])
        c = next(c for c in DB["courses"] if c["id"] == a["course_id"])
        s = next(s for s in DB["semesters"] if s["id"] == a["semester_id"])
        sec = a.get("section", "ALL")
        sec_txt = "All / Shared" if sec == "ALL" else f"Sec {sec}"
        note = a.get("note") or ("Secondary" if a["role"] == "secondary" else "Primary")
        badge = "#d9534f" if a["role"] == "secondary" else "#2d6cdf"
        rows += (f"<tr><td>{t['name']}<br><span style='color:#888;font-size:11px'>{dept_name(t['department_id'])}</span></td>"
                 f"<td>{c['name']}<br><span style='color:#888;font-size:11px'>{dept_name(c['department_id'])}</span></td>"
                 f"<td>{s['label']}<br><span style='color:#888;font-size:11px'>{dept_name(s['department_id'])}</span></td>"
                 f"<td>{sec_txt}</td>"
                 f"<td><span style='background:{badge};color:#fff;padding:2px 6px;border-radius:3px;font-size:11px;white-space:nowrap'>{note}</span></td><td>"
                 f'<form class="inline" method=post><input type=hidden name=action value=del>'
                 f'<input type=hidden name=idx value={i}><button class="del">Delete</button></form></td></tr>')

    sem_sections_json = json.dumps({s["id"]: sem_sections(s) for s in DB["semesters"]})

    body = f"""<div class="card"><h3>Course &harr; Teacher Assignment</h3>
      <p style="font-size:12px;color:#666">Pick any teacher, any semester (and section, if that semester has them), then check any course(s) in the org to assign &mdash; teacher and course can be from any department. Whether the result is <b>Primary</b> or <b>Secondary</b> is worked out automatically by comparing the teacher's home department, the course's owning department, and the semester's department:</p>
      <ul style="font-size:12px;color:#666;margin-top:-4px">
        <li><b>Primary</b> &mdash; teacher, course and semester are all the same department (the normal case).</li>
        <li><b>Secondary &mdash; teacher called in from X</b> &mdash; the course belongs to this semester's own department, but the teacher assigned to it is from department X (e.g. CSE's Teacher A is called in to teach an EE course to an EE semester).</li>
        <li><b>Secondary &mdash; course borrowed from Y</b> &mdash; the semester's own department is offering a course that institutionally belongs to department Y (e.g. CSE offers EE's "Embedded Systems" to its own semester).</li>
        <li>Both can apply to the same assignment at once.</li>
      </ul>
      <form method=post><input type=hidden name=action value=add>
        <label>Teacher (all departments)</label><select name=teacher_id id=teacher_sel>{t_opts}</select>
        <label>Semester (all departments)</label><select name=semester_id id=semester_sel onchange="updateSections()">{s_opts}</select>
        <label>Section</label>
        <select name=section id=section_sel></select>
        <label>Courses (all departments &mdash; check all that apply)</label>
        <div style="margin-bottom:4px">
          <a href="#" onclick="setAll(true);return false" style="font-size:12px;margin-right:10px">Select all</a>
          <a href="#" onclick="setAll(false);return false" style="font-size:12px">Clear selection</a>
        </div>
        <div id=course_box style="border:1px solid #ccc;border-radius:4px;padding:8px;max-height:220px;overflow-y:auto">{course_rows}</div>
        <button style="margin-top:8px">Add Selected Assignments</button></form></div>
      <details class="card" open><summary>Current Assignments ({len(DB["assignments"])})</summary>
      <div class="tbl-wrap" style="margin-top:10px"><table><tr><th>Teacher</th><th>Course</th><th>Semester</th><th>Section</th><th>Type</th><th></th></tr>{rows}</table></div>
      </details>
    <script>
    const SEM_SECTIONS = {sem_sections_json};
    function updateSections() {{
      const semSel = document.getElementById('semester_sel');
      const box = document.getElementById('section_sel');
      const secs = SEM_SECTIONS[semSel.value] || [];
      box.innerHTML = '';
      const allOpt = document.createElement('option');
      allOpt.value = 'ALL';
      allOpt.textContent = secs.length ? 'All Sections (shared class)' : 'Single section (this semester has none defined)';
      box.appendChild(allOpt);
      for (const name of secs) {{
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = 'Section ' + name + ' only';
        box.appendChild(opt);
      }}
    }}
    document.addEventListener('DOMContentLoaded', updateSections);
    function setAll(checked) {{
      document.querySelectorAll('#course_box input[type=checkbox]').forEach(cb => cb.checked = checked);
    }}
    </script>"""
    return render(body)


# ---------------- Rooms ----------------
# ---------------- Rooms ----------------
@app.route("/rooms", methods=["GET", "POST"])
def rooms():
    if request.method == "POST":
        action = request.form.get("action")
        if action == "add_own":
            DB["rooms"].append({
                "id": next_id("rooms"), "department_id": int(request.form["department_id"]),
                "name": request.form["name"], "type": request.form["type"],
                "capacity": int(request.form["capacity"]),
                "borrowable": request.form.get("borrowable") == "on",
            })
        elif action == "add_borrow":
            target_dept = int(request.form["target_department_id"])
            src_room_id = int(request.form["source_room_id"])
            src_room = next((r for r in DB["rooms"] if r["id"] == src_room_id), None)
            if src_room and src_room["department_id"] != target_dept:
                dup = any(b["department_id"] == target_dept and b["room_id"] == src_room_id
                          for b in DB["room_borrows"])
                if not dup:
                    DB["room_borrows"].append({
                        "id": next_id("room_borrows"), "department_id": target_dept, "room_id": src_room_id,
                    })
        elif action == "del":
            rid = int(request.form["id"])
            DB["rooms"] = [r for r in DB["rooms"] if r["id"] != rid]
            DB["room_borrows"] = [b for b in DB["room_borrows"] if b["room_id"] != rid]  # cascade
        elif action == "del_borrow":
            bid = int(request.form["id"])
            DB["room_borrows"] = [b for b in DB["room_borrows"] if b["id"] != bid]
        elif action == "edit":
            rid = int(request.form["id"])
            for r in DB["rooms"]:
                if r["id"] == rid:
                    r["department_id"] = int(request.form["department_id"])
                    r["name"] = request.form["name"]
                    r["type"] = request.form["type"]
                    r["capacity"] = int(request.form["capacity"])
                    r["borrowable"] = request.form.get("borrowable") == "on"
        return redirect(url_for("rooms"))

    if not DB["departments"]:
        return render('<div class="empty-hint">Add at least one Department first before adding rooms. <a href="/">Go to Departments</a></div>')

    rows = ""
    for r in DB["rooms"]:
        rows += (f"<tr><td>{r['id']}</td><td>{dept_name(r['department_id'])}</td><td>{r['name']}</td><td>{r['type']}</td>"
                 f"<td>{r['capacity']}</td><td>{'Yes' if r['borrowable'] else 'No'}</td><td>"
                 f'<form class="inline" method=post><input type=hidden name=action value=del>'
                 f'<input type=hidden name=id value={r["id"]}><button class="del">Delete</button></form></td></tr>')
        rows += (f'<tr class="edit-row"><td></td><td colspan=6>'
                 f'<form method=post><input type=hidden name=action value=edit><input type=hidden name=id value={r["id"]}>'
                 f'<select name=department_id>{dept_options(selected=r["department_id"])}</select>'
                 f'<input name=name value="{r["name"]}" style="width:140px">'
                 f'<select name=type><option value=room {"selected" if r["type"]=="room" else ""}>Classroom</option>'
                 f'<option value=lab {"selected" if r["type"]=="lab" else ""}>Lab</option></select>'
                 f'<input name=capacity type=number value={r["capacity"]} style="width:70px">'
                 f'<label style="width:auto;display:inline-flex;align-items:center;gap:4px;font-weight:normal">'
                 f'<input type=checkbox name=borrowable {"checked" if r["borrowable"] else ""} style="width:auto"> Borrowable by any dept</label>'
                 f'<button style="padding:3px 10px">Save</button></form></td></tr>')

    borrow_rows = ""
    for b in DB["room_borrows"]:
        src = next((r for r in DB["rooms"] if r["id"] == b["room_id"]), None)
        if not src:
            continue
        borrow_rows += (f"<tr><td>{dept_name(b['department_id'])}</td>"
                         f"<td>{src['name']} <span style='color:#888'>({dept_name(src['department_id'])}, {src['type']})</span></td><td>"
                         f'<form class="inline" method=post><input type=hidden name=action value=del_borrow>'
                         f'<input type=hidden name=id value={b["id"]}><button class="del">Remove</button></form></td></tr>')

    rooms_by_dept_json = json.dumps({
        d["id"]: [{"id": r["id"], "label": f"{r['name']} ({r['type']}, cap {r['capacity']})"}
                   for r in DB["rooms"] if r["department_id"] == d["id"]]
        for d in DB["departments"]
    })

    body = f"""<div class="card"><h3>Rooms / Labs</h3>
      <p style="font-size:12px;color:#666">Register a room your department owns, or add borrowed access to a room another department already owns.</p>
      <div class="grid">
        <form method=post><input type=hidden name=action value=add_own>
          <h4 style="margin:4px 0">Add Own Room</h4>
          <label>Department (owner)</label><select name=department_id>{dept_options()}</select>
          <label>Room/Lab Name</label><input name=name required>
          <label>Type</label><select name=type><option value=room>Classroom</option><option value=lab>Lab</option></select>
          <label>Capacity</label><input name=capacity type=number value=40 required>
          <label style="display:flex;align-items:center;gap:6px;font-weight:normal"><input type=checkbox name=borrowable style="width:auto"> Allow ANY department to borrow this when short on rooms</label>
          <button>Add Room</button></form>
        <form method=post>
          <input type=hidden name=action value=add_borrow>
          <h4 style="margin:4px 0">Borrow a Room from Another Department</h4>
          <label>For Department (will use it)</label><select name=target_department_id>{dept_options()}</select>
          <label>From Department (owns it)</label>
          <select name=source_department_id id=source_dept_sel onchange="updateRoomOptions()">{dept_options()}</select>
          <label>Room</label><select name=source_room_id id=source_room_sel></select>
          <button>Add Borrowed Access</button></form>
      </div>
      <details class="card" open><summary>Registered Rooms ({len(DB["rooms"])})</summary>
      <div class="tbl-wrap" style="margin-top:10px"><table><tr><th>ID</th><th>Dept</th><th>Name</th><th>Type</th><th>Cap</th><th>Borrowable</th><th></th></tr>{rows}</table></div>
      </details>
      <details class="card"><summary>Borrowed Room Access ({len(DB["room_borrows"])})</summary>
      <div class="tbl-wrap" style="margin-top:10px"><table><tr><th>Borrowing Dept</th><th>Room</th><th></th></tr>{borrow_rows}</table></div>
      </details>
      <script>
      const ROOMS_BY_DEPT = {rooms_by_dept_json};
      function updateRoomOptions() {{
        const deptSel = document.getElementById('source_dept_sel');
        const box = document.getElementById('source_room_sel');
        const rooms = ROOMS_BY_DEPT[deptSel.value] || [];
        box.innerHTML = '';
        for (const r of rooms) {{
          const opt = document.createElement('option');
          opt.value = r.id; opt.textContent = r.label;
          box.appendChild(opt);
        }}
      }}
      document.addEventListener('DOMContentLoaded', updateRoomOptions);
      </script>"""
    return render(body)


# ---------------- Settings ----------------
@app.route("/settings", methods=["GET", "POST"])
def settings():
    if request.method == "POST":
        DB["settings"] = {
            "day_start_min": int(request.form["start_h"]) * 60 + int(request.form["start_m"]),
            "day_end_min": int(request.form["end_h"]) * 60 + int(request.form["end_m"]),
            "break_start_min": int(request.form["break_h"]) * 60 + int(request.form["break_m"]),
            "break_duration_min": int(request.form["break_dur"]),
        }
        return redirect(url_for("settings"))
    s = DB["settings"]
    def hm(mins): return divmod(mins, 60)
    sh, sm = hm(s["day_start_min"]); eh, em = hm(s["day_end_min"]); bh, bm = hm(s["break_start_min"])
    body = f"""<div class="card"><h3>Day Settings (applies university-wide)</h3>
      <form method=post>
        <label>Day Start (H / M)</label><input name=start_h type=number value={sh} style="width:70px;display:inline-block">
        <input name=start_m type=number value={sm} style="width:70px;display:inline-block">
        <label>Day End (H / M)</label><input name=end_h type=number value={eh} style="width:70px;display:inline-block">
        <input name=end_m type=number value={em} style="width:70px;display:inline-block">
        <label>Break Start (H / M)</label><input name=break_h type=number value={bh} style="width:70px;display:inline-block">
        <input name=break_m type=number value={bm} style="width:70px;display:inline-block">
        <label>Break Duration (minutes)</label><input name=break_dur type=number value={s['break_duration_min']}>
        <button>Save Settings</button></form>
    </div>"""
    return render(body)


# ---------------- Generate ----------------
@app.route("/timetable-view")
def timetable_view():
    result = LAST_RESULT.get("result")
    if not result or result["status"] not in ("OK", "FEASIBLE"):
        return render('<div class="msg">No timetable generated yet. Go to <a href="/generate">Generate</a> first.</div>')
    from excel_export import build_grid, course_color_hex, fmt_time
    grid = build_grid(result)
    columns = grid["columns"]

    html = ['<div class="card"><h3>Generated Timetable</h3>',
            '<div style="overflow-x:auto"><table style="border-collapse:collapse;width:100%">',
            '<tr style="background:#000;color:#fff">',
            '<th style="padding:6px;border:1px solid #666">Semester</th>',
            '<th style="padding:6px;border:1px solid #666">Day/Time</th>']
    for cs, ce, is_break in columns:
        label = "BREAK" if is_break else f"{fmt_time(cs)}-{fmt_time(ce)}"
        html.append(f'<th style="padding:6px;border:1px solid #666;font-size:11px">{label}</th>')
    html.append('</tr>')

    for sem in grid["semesters"]:
        active_days = sorted(sem["days"].keys())
        for idx, day in enumerate(active_days):
            html.append('<tr>')
            if idx == 0:
                html.append(f'<td rowspan={len(active_days)} style="padding:6px;border:1px solid #666;'
                             f'font-weight:bold;text-align:center;vertical-align:middle">{sem["label"]}</td>')
            html.append(f'<td style="padding:6px;border:1px solid #666;font-weight:bold">{DAY_NAMES[day]}</td>')
            col_i = 0
            while col_i < len(columns):
                cs, ce, is_break = columns[col_i]
                if is_break:
                    if idx == 0:
                        html.append(f'<td rowspan={len(active_days)} style="padding:6px;border:1px solid #666;'
                                     f'background:#000;color:#fff;text-align:center;font-weight:bold;vertical-align:middle">BREAK</td>')
                    col_i += 1
                    continue
                sess = next((s for s in sem["days"][day]
                             if s["start_min"] <= cs and s["end_min"] > cs), None)
                if sess:
                    span = 0
                    j = col_i
                    while j < len(columns) and not columns[j][2] and columns[j][0] < sess["end_min"]:
                        span += 1
                        j += 1
                    color = course_color_hex(sess["course_name"])
                    course_txt = sess["course_name"] + (
                        f' <span style="color:#a15c00">[Borrowed course: {sess["department"]}]</span>'
                        if sess.get("course_cross_dept") else "")
                    teacher_txt = sess["teacher_name"] + f' ({sess.get("teacher_dept","")})' + (
                        ' <span style="color:#b00020">[Outside teacher]</span>'
                        if sess.get("teacher_cross_dept") else "")
                    room_txt = sess["room_name"] + (
                        f' <span style="color:#6a1b9a">[Borrowed room: {sess["room_dept"]}]</span>'
                        if sess.get("room_cross_dept") else "")
                    html.append(f'<td colspan={span} style="padding:6px;border:1px solid #666;'
                                 f'background:#{color};text-align:center;font-size:12px">'
                                 f'{course_txt}<br>'
                                 f'<span style="font-size:10px">{teacher_txt}</span><br>'
                                 f'<span style="font-size:10px">{room_txt}</span></td>')
                    col_i = j
                else:
                    html.append('<td style="padding:6px;border:1px solid #666"></td>')
                    col_i += 1
            html.append('</tr>')

    html.append('</table></div></div>')
    return render("".join(html))


DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


@app.route("/generate", methods=["GET", "POST"])
def generate():
    msg = ""
    if request.method == "POST":
        solver = TimetableSolver(DB, time_limit_s=30)
        result = solver.solve()
        LAST_RESULT["result"] = result
        if result["status"] in ("OK", "FEASIBLE"):
            export_timetable(result, "timetable_out.xlsx")
            msg = (f'<div class="msg">Success: {len(result["sessions"])} sessions scheduled. '
                   f'<a href="/download">Download Excel</a> &nbsp;|&nbsp; '
                   f'<a href="/timetable-view">View Timetable</a></div>')
        else:
            export_timetable(result, "timetable_out.xlsx")
            msg = '<div class="msg" style="background:#f8d7da">Infeasible:<br>' + "<br>".join(result["errors"]) + '</div>'
    body = f"""<div class="card"><h3>Generate Timetable</h3>
      {msg}
      <form method=post><button>Run Solver &amp; Generate</button></form>
      <p style="font-size:12px;color:#666">Runs CP-SAT over all departments jointly (required, since teachers/rooms are shared across departments).</p>
    </div>"""
    return render(body)


@app.route("/download")
def download():
    return send_file("timetable_out.xlsx", as_attachment=True, download_name="timetable.xlsx")


if __name__ == "__main__":
    app.run(debug=True, port=5000)