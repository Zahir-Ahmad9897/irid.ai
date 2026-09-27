"""
University Timetable Solver - Google OR-Tools CP-SAT
Timeline model: flattened (day * slots_per_day + slot), 30-min slots.

SECTIONS: a semester can be split into named sections, e.g.
  {"id": 1, ..., "sections": ["A", "B"]}
An assignment can target one section (a section-specific class, e.g. a
split lab group) or all sections at once (a shared/combined lecture):
  {"teacher_id": 1, "course_id": 5, "semester_id": 1, "role": "primary",
   "section": "A"}          # only Section A attends
  {"teacher_id": 2, "course_id": 6, "semester_id": 1, "role": "primary"}
                              # "section" omitted -> defaults to "ALL":
                              # every section attends this one together
Backward compatible: a semester with no "sections" key behaves as a
single section ["A"], and every existing assignment (no "section" key)
defaults to "ALL" -> identical behavior to before this change.

ROOM BORROWING: two independent mechanisms, both honored when picking
candidate rooms for a course:
  - room["borrowable"] = True  -> ANY department may use this room.
  - data["room_borrows"] = [{"department_id": X, "room_id": Y}, ...]
    -> department X specifically may use room Y (an org_admin-created
    explicit link, e.g. from the Rooms page's "Borrow" form), even if
    that room isn't globally borrowable.

Hard constraints:
  - No-overlap is enforced per (semester, section), not just per semester
    -> no section can have two classes at once, and sections of the same
    semester CAN legitimately run in parallel.
  - No-overlap per teacher (across all their assignments, any department).
  - No-overlap per room (only one class in a room at a time).
  - MIN-2-SESSIONS-PER-DAY: every one of a section's active days must
    end up with at least 2 sessions scheduled on it -- a day can never be
    left with just a single lonely class (or zero, since the day is
    "active"). Checked with a necessary pre-solve capacity check (total
    session instances for that section >= 2 x its active-day count) and
    then enforced as a real hard constraint during solving.

DIAGNOSTICS: if the real solve comes back infeasible, solve() re-runs a
few short probe solves, each relaxing exactly one hard-constraint
category (room no-overlap, teacher no-overlap, or the min-2/day rule).
Whichever probe(s) become feasible are reported as likely bottlenecks,
so the error message points at "room", "teacher", or "schedule shape"
instead of just saying "infeasible".
"""
from ortools.sat.python import cp_model
from collections import defaultdict

SLOT_MIN = 30


def minutes_to_slots(m):
    return m // SLOT_MIN


def sections_of(sem):
    return sem.get("sections") or ["A"]


class TimetableSolver:
    def __init__(self, data, time_limit_s=30):
        self.d = data
        self.time_limit_s = time_limit_s
        self.day_start = minutes_to_slots(data["settings"]["day_start_min"])
        self.day_end = minutes_to_slots(data["settings"]["day_end_min"])
        self.break_start = minutes_to_slots(data["settings"]["break_start_min"])
        self.break_len = minutes_to_slots(data["settings"]["break_duration_min"])
        self.slots_per_day = self.day_end - self.day_start
        self.break_slots = set(range(self.break_start - self.day_start,
                                      self.break_start - self.day_start + self.break_len))
        self.errors = []
        self._validate()

    # ---------- Pre-solve validation (fail fast, human-readable) ----------
    def _validate(self):
        d = self.d
        usable = self.slots_per_day - self.break_len
        for sem in d["semesters"]:
            secs = sections_of(sem)
            req_by_section = {s: 0 for s in secs}
            count_by_section = {s: 0 for s in secs}
            for a in d["assignments"]:
                if a["semester_id"] != sem["id"]:
                    continue
                c = next(c for c in d["courses"] if c["id"] == a["course_id"])
                block = minutes_to_slots(c["session_length_min"]) * c["sessions_per_week"]
                target = a.get("section", "ALL")
                if target == "ALL":
                    for s in secs:
                        req_by_section[s] += block
                        count_by_section[s] += c["sessions_per_week"]
                elif target in req_by_section:
                    req_by_section[target] += block
                    count_by_section[target] += c["sessions_per_week"]
                else:
                    self.errors.append(
                        f"INFEASIBLE(pre-check): Assignment (course_id={a['course_id']}) targets "
                        f"section '{target}' but semester '{sem['label']}' only has sections {secs}."
                    )
            avail = len(sem["active_days"]) * usable
            for sec, req in req_by_section.items():
                if req > avail:
                    self.errors.append(
                        f"INFEASIBLE(pre-check): Semester '{sem['label']}' Section {sec} needs {req} slots "
                        f"({req*SLOT_MIN} min) but only {avail} slots available "
                        f"({len(sem['active_days'])} active days x {usable} usable slots/day)."
                    )
            # Every active day needs >=2 session instances on it -> a NECESSARY (not
            # sufficient) check: the section simply can't have enough classes to go around.
            min_needed = 2 * len(sem["active_days"])
            for sec, n in count_by_section.items():
                if n < min_needed:
                    self.errors.append(
                        f"INFEASIBLE(pre-check): Semester '{sem['label']}' Section {sec} has only {n} "
                        f"session(s)/week but needs at least {min_needed} ({len(sem['active_days'])} active "
                        f"days x 2, so every active day can have >=2 sessions). Add more courses/sessions "
                        f"to this semester or reduce its active days."
                    )
            for a in d["assignments"]:
                if a["semester_id"] != sem["id"]:
                    continue
                c = next(c for c in d["courses"] if c["id"] == a["course_id"])
                if c["sessions_per_week"] > len(sem["active_days"]):
                    self.errors.append(
                        f"INFEASIBLE(pre-check): Course '{c['name']}' needs "
                        f"{c['sessions_per_week']} sessions/week but semester "
                        f"'{sem['label']}' has only {len(sem['active_days'])} active days "
                        f"(same-day repeats not enabled)."
                    )

        # Max teacher hours/week check (across ALL their assignments, primary+secondary, all depts/sections)
        teacher_minutes = defaultdict(int)
        for a in d["assignments"]:
            c = next(c for c in d["courses"] if c["id"] == a["course_id"])
            teacher_minutes[a["teacher_id"]] += c["session_length_min"] * c["sessions_per_week"]
        for t in d["teachers"]:
            required = teacher_minutes.get(t["id"], 0)
            cap = t.get("max_hours_per_week", 999) * 60
            if required > cap:
                self.errors.append(
                    f"INFEASIBLE(pre-check): Teacher '{t['name']}' is assigned "
                    f"{required/60:.1f}h/week of courses but their max is {t.get('max_hours_per_week')}h/week. "
                    f"Reduce their course load or raise their max hours."
                )

        # Duplicate (teacher, course, semester, section) assignment check
        seen = set()
        for a in d["assignments"]:
            key = (a["teacher_id"], a["course_id"], a["semester_id"], a.get("section", "ALL"))
            if key in seen:
                self.errors.append(
                    f"INFEASIBLE(pre-check): Duplicate assignment detected (teacher_id={a['teacher_id']}, "
                    f"course_id={a['course_id']}, semester_id={a['semester_id']}, section={a.get('section','ALL')})."
                )
            seen.add(key)

    def _valid_slots(self, block_len):
        """Valid slot-in-day start offsets for a block of this length, avoiding the
        break. Day-independent: every active day shares the same start/end/break
        window, so this only needs to be computed once per block length."""
        vals = []
        for s in range(0, self.slots_per_day - block_len + 1):
            span = set(range(s, s + block_len))
            if span & self.break_slots:
                continue
            vals.append(s)
        return vals

    # ---------------------------- Build & solve ----------------------------
    def _build(self, skip_room_overlap=False, skip_teacher_overlap=False, skip_min2=False, record_errors=True):
        """Construct a fresh CP-SAT model. Any of the three hard-constraint categories
        can be left out -- used both for the real solve (all False) and, if that's
        infeasible, for quick diagnostic re-solves that each relax exactly one
        category to see whether it alone explains the infeasibility."""
        d = self.d
        model = cp_model.CpModel()
        sem_by_id = {s["id"]: s for s in d["semesters"]}
        course_by_id = {c["id"]: c for c in d["courses"]}

        teacher_intervals = defaultdict(list)
        section_intervals = defaultdict(list)
        room_intervals = defaultdict(list)
        borrow_bools = []
        session_records = []

        sid_counter = 0
        for a in d["assignments"]:
            course = course_by_id[a["course_id"]]
            sem = sem_by_id[a["semester_id"]]
            secs = sections_of(sem)
            target = a.get("section", "ALL")
            target_secs = secs if target == "ALL" else [target]

            block_len = minutes_to_slots(course["session_length_min"])
            valid_slots = self._valid_slots(block_len)
            if not valid_slots or not sem["active_days"]:
                if record_errors:
                    self.errors.append(
                        f"INFEASIBLE: No valid slot fits course '{course['name']}' "
                        f"(length {course['session_length_min']}min) around the break/day window."
                    )
                continue

            # candidate rooms: own department first, then any room this department
            # can use -- either because its owner marked it globally borrowable,
            # or because an org_admin explicitly linked this department to that
            # specific room via the Rooms page's "Borrow" form.
            own_rooms = [r for r in d["rooms"]
                         if r["department_id"] == course["department_id"]
                         and r["type"] == course["room_type"]]
            explicit_borrow_ids = {rb["room_id"] for rb in d.get("room_borrows", [])
                                    if rb["department_id"] == course["department_id"]}
            other_rooms = [r for r in d["rooms"]
                           if r["department_id"] != course["department_id"]
                           and r["type"] == course["room_type"]
                           and (r.get("borrowable") or r["id"] in explicit_borrow_ids)]
            candidates = own_rooms + other_rooms
            if not candidates:
                if record_errors:
                    self.errors.append(
                        f"INFEASIBLE: No room of type '{course['room_type']}' available "
                        f"(own or borrowable) for course '{course['name']}'."
                    )
                continue

            for inst in range(course["sessions_per_week"]):
                sid_counter += 1
                sid = sid_counter
                day = model.NewIntVar(0, 6, f"day_{sid}")
                model.AddAllowedAssignments([day], [(dv,) for dv in sem["active_days"]])
                slot_in_day = model.NewIntVar(0, self.slots_per_day - block_len, f"slotday_{sid}")
                model.AddAllowedAssignments([slot_in_day], [(sv,) for sv in valid_slots])
                start = model.NewIntVar(0, self.slots_per_day * 7, f"start_{sid}")
                model.Add(start == day * self.slots_per_day + slot_in_day)
                end = model.NewIntVar(0, self.slots_per_day * 7 + block_len, f"end_{sid}")
                model.Add(end == start + block_len)
                interval = model.NewIntervalVar(start, block_len, end, f"iv_{sid}")

                teacher_intervals[a["teacher_id"]].append(interval)
                for sec in target_secs:
                    section_intervals[(sem["id"], sec)].append(interval)

                room_bools = {}
                for r in candidates:
                    b = model.NewBoolVar(f"s{sid}_r{r['id']}")
                    room_bools[r["id"]] = b
                    opt_iv = model.NewOptionalIntervalVar(start, block_len, end, b, f"opt_{sid}_{r['id']}")
                    room_intervals[r["id"]].append(opt_iv)
                model.AddExactlyOne(room_bools.values())

                # soft: penalize borrowing from other departments
                for r in other_rooms:
                    borrow_bools.append(room_bools[r["id"]])

                session_records.append({
                    "sid": sid, "course": course, "semester": sem,
                    "teacher_id": a["teacher_id"], "role": a["role"],
                    "sections": target_secs,
                    "start_var": start, "day_var": day, "room_bools": room_bools,
                })

        if not skip_teacher_overlap:
            for t_id, ivs in teacher_intervals.items():
                model.AddNoOverlap(ivs)
        # Section no-overlap always stays on -- a section literally can't be in two
        # places at once, so relaxing it for diagnosis wouldn't tell us anything.
        for key, ivs in section_intervals.items():
            model.AddNoOverlap(ivs)
        if not skip_room_overlap:
            for room_id, ivs in room_intervals.items():
                model.AddNoOverlap(ivs)

        if not skip_min2:
            # MIN-2-SESSIONS-PER-DAY: for every (semester, section), every one of its
            # active days must end up with >=2 sessions on it -- reify "is this session
            # on day X" once per session/day, then sum per (semester, section, day).
            section_day_bools = defaultdict(lambda: defaultdict(list))
            for rec in session_records:
                sem_id = rec["semester"]["id"]
                for day_val in rec["semester"]["active_days"]:
                    b = model.NewBoolVar(f"onday_{rec['sid']}_{day_val}")
                    model.Add(rec["day_var"] == day_val).OnlyEnforceIf(b)
                    model.Add(rec["day_var"] != day_val).OnlyEnforceIf(b.Not())
                    for sec in rec["sections"]:
                        section_day_bools[(sem_id, sec)][day_val].append(b)
            for (sem_id, sec), day_map in section_day_bools.items():
                for day_val, bools in day_map.items():
                    model.Add(sum(bools) >= 2)

        if borrow_bools:
            model.Minimize(sum(borrow_bools))

        return model, session_records

    def _diagnose(self):
        """Best-effort explanation for an infeasible solve: relax one hard-constraint
        category at a time and re-solve with a short time budget. Whichever relaxation
        turns the problem feasible is reported as the likely bottleneck. This is a
        diagnostic hint, not a formal proof -- but it tells you where to look first."""
        probe_time = max(5, min(10, self.time_limit_s))
        trials = [
            (dict(skip_room_overlap=True),
             "ROOM: not enough room/lab capacity to fit everything without clashes. "
             "Add more rooms of the contended type, mark more rooms borrowable, or add "
             "an explicit room-borrow link between the departments involved."),
            (dict(skip_teacher_overlap=True),
             "TEACHER: one or more teachers are overloaded or double-booked across their "
             "assignments. Reduce their course load, raise their max hours/week, or move "
             "some of their (especially secondary) courses to a different teacher."),
            (dict(skip_min2=True),
             "SCHEDULE SHAPE: the 'every active day needs >=2 sessions' rule can't be met "
             "alongside everything else. Add more sessions/week to the tight semester-"
             "section, reduce its active days, or ease this rule for it."),
        ]
        hints = []
        for kwargs, msg in trials:
            model, _ = self._build(record_errors=False, **kwargs)
            solver = cp_model.CpSolver()
            solver.parameters.max_time_in_seconds = probe_time
            solver.parameters.num_search_workers = 8
            status = solver.Solve(model)
            if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
                hints.append(msg)
        if not hints:
            hints.append(
                "COMBINATION: no single relaxed check above fixed it on its own -- the "
                "bottleneck is likely a mix (e.g. tight rooms AND tight teachers on the "
                "same semester/section at once). Try loosening the tightest semester's "
                "active-day count or course load first, then re-run."
            )
        return hints

    def solve(self):
        if self.errors:
            return {"status": "INFEASIBLE", "errors": self.errors, "sessions": []}

        d = self.d
        room_by_id = {r["id"]: r for r in d["rooms"]}
        dept_by_id = {x["id"]: x for x in d["departments"]}

        model, session_records = self._build()
        if self.errors:
            return {"status": "INFEASIBLE", "errors": self.errors, "sessions": []}

        solver = cp_model.CpSolver()
        solver.parameters.max_time_in_seconds = self.time_limit_s
        solver.parameters.num_search_workers = 8
        status = solver.Solve(model)

        if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            hints = self._diagnose()
            return {"status": "INFEASIBLE",
                    "errors": ["Solver found no feasible schedule under given constraints."] + hints,
                    "sessions": []}

        out = []
        for rec in session_records:
            start_val = solver.Value(rec["start_var"])
            day = solver.Value(rec["day_var"])
            slot_in_day = start_val % self.slots_per_day
            chosen_room = next(rid for rid, b in rec["room_bools"].items() if solver.Value(b) == 1)
            room = room_by_id[chosen_room]
            teacher = next(t for t in d["teachers"] if t["id"] == rec["teacher_id"])
            out.append({
                "course_name": rec["course"]["name"],
                "department": dept_by_id[rec["course"]["department_id"]]["name"],
                "semester_label": rec["semester"]["label"],
                "sections": rec["sections"],
                "teacher_name": teacher["name"],
                "teacher_dept": dept_by_id[teacher["department_id"]]["name"],
                "role": rec["role"],
                "room_name": room["name"],
                "room_dept": dept_by_id[room["department_id"]]["name"],
                "borrowed": room["department_id"] != rec["course"]["department_id"],
                # Cross-department flags, all measured against the SEMESTER's own
                # department (the "home" context this class is delivered in) --
                # these drive the colour-coding on the timetable.
                "course_cross_dept": rec["course"]["department_id"] != rec["semester"]["department_id"],
                "teacher_cross_dept": teacher["department_id"] != rec["semester"]["department_id"],
                "room_cross_dept": room["department_id"] != rec["semester"]["department_id"],
                "day": day,
                "start_slot": slot_in_day,
                "block_len": minutes_to_slots(rec["course"]["session_length_min"]),
                "start_min": self.day_start * SLOT_MIN + slot_in_day * SLOT_MIN,
                "end_min": self.day_start * SLOT_MIN + (slot_in_day + minutes_to_slots(rec["course"]["session_length_min"])) * SLOT_MIN,
            })

        return {
            "status": "OK" if status == cp_model.OPTIMAL else "FEASIBLE",
            "errors": [],
            "sessions": out,
            "day_start_slot": self.day_start,
            "day_end_slot": self.day_end,
            "break_slots": self.break_slots,
            "slots_per_day": self.slots_per_day,
        }