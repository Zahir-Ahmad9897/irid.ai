import json
import math
import sys

LAB_TICKS = 6  # one three-hour lab at 30-minute resolution


def _hours(ticks, tick_minutes):
    """Return a compact, user-facing duration instead of solver ticks."""
    value = ticks * tick_minutes / 60
    return f"{value:g} hour{'s' if value != 1 else ''}"


def preflight(input_file):
    with open(input_file) as f:
        data = json.load(f)

    cfg = data['config']
    errors = []
    warnings = []

    working_days = cfg.get('working_days')
    if not isinstance(working_days, list) or not working_days or len(working_days) > 7             or len(set(working_days)) != len(working_days):
        errors.append('[GLOBAL] Working days must contain between one and seven unique day names. '
                      'Select the institution working days again before generating.')
    try:
        minimum_sessions = int(cfg.get('min_sessions_per_active_day', 1))
        preferred_sessions = int(cfg.get('preferred_sessions_per_active_day', minimum_sessions))
    except (TypeError, ValueError):
        minimum_sessions = 0
        preferred_sessions = -1
    if minimum_sessions < 1 or preferred_sessions < minimum_sessions:
        errors.append('[GLOBAL] Daily section density must use a minimum of at least one session and a preferred '
                      'value no smaller than the minimum. Lower the minimum or raise the preferred sessions per day.')

    # ---- basic reference checks ----
    # Every message names the record instead of exposing identifiers, and
    # courses with broken references are excluded from the capacity analysis so
    # one bad record cannot crash the whole preflight with a KeyError.
    def label(record, fallback='(unnamed)'):
        return record.get('name') or record.get('code') or fallback

    t_ids = {t['id'] for t in data['teachers']}
    batch_ids = {b['id'] for b in data['batches']}
    valid_courses = []
    for c in data['courses']:
        course_name = label(c, '(unnamed course)')
        if c.get('batch') not in batch_ids:
            errors.append(
                f"[COURSE] {course_name} is assigned to a semester that is not active or not selected. "
                "Activate that semester, include its department, or remove the course from this run."
            )
            continue
        if c.get('teacher') not in t_ids:
            errors.append(
                f"[COURSE] {course_name} is assigned to a teacher who is not available in the selected scope. "
                "Assign an available teacher or include the teacher's department."
            )
        valid_courses.append(c)
    data['courses'] = valid_courses

    # ---- time geometry ----
    tick_min = cfg['tick_minutes']

    def to_ticks(hhmm):
        h, m = map(int, hhmm.split(':'))
        return (h * 60 + m) // tick_min

    day_start = to_ticks(cfg['day_start_time'])
    day_end   = to_ticks(cfg['day_end_time'])
    brk_start = to_ticks(cfg['break_start_time'])
    brk_end   = to_ticks(cfg['break_end_time'])

    if tick_min != 30:
        errors.append('[GLOBAL] Timetable generation currently requires 30-minute slots. '
                      'Use times that end in :00 or :30.')
    if 'max_section_idle_minutes' in cfg:
        try:
            max_section_idle_minutes = int(cfg['max_section_idle_minutes'])
        except (TypeError, ValueError):
            max_section_idle_minutes = 0
        if max_section_idle_minutes < tick_min or max_section_idle_minutes % tick_min:
            errors.append('[GLOBAL] Maximum student idle time must be a positive multiple of the timetable slot length. '
                          'Use a value such as 30, 60, or 90 minutes.')
    if not day_start < brk_start < brk_end < day_end:
        errors.append('[GLOBAL] Daily times must follow start < break start < break end < end. '
                      'Correct the teaching day start, break, or end time.')
    # The break is tenant-configurable: any 30-minute aligned window inside the
    # teaching day. The gateway validates it against the saved institution or
    # workspace settings, so preflight only checks the time geometry here.

    morning_block   = brk_start - day_start
    afternoon_block = day_end - brk_end
    num_days = len(working_days) if isinstance(working_days, list) else 0

    # ---- lookups ----
    department_names = {d['id']: d.get('name') or d.get('code') or d['id'] for d in data['departments']}
    batch_dept = {b['id']: b['dept'] for b in data['batches']}
    batch_names = {b['id']: b.get('semester') or b.get('name') or b['id'] for b in data['batches']}
    batch_active_days = {b['id']: b.get('active_days', list(range(num_days))) for b in data['batches']}
    secs_per_batch = {}
    for s in data['sections']:
        secs_per_batch[s['batch_id']] = secs_per_batch.get(s['batch_id'], 0) + 1

    def sess_len(c):
        if c.get('session_hours') is not None:
            return int(round(float(c['session_hours']) * 60 / tick_min))
        if c['req_room_type'] == 'lab':
            return LAB_TICKS
        if c['credit_hours'] == 3:
            return 3
        if c['credit_hours'] == 2:
            return 4
        return 2

    # ---- demand ----
    need = {}   # (dept, room_type) -> ticks
    lens = {}   # room_type -> set of session lengths
    section_need = {}
    section_session_count = {}
    section_names = {s['id']: s.get('name') or s.get('code') or s['id'] for s in data['sections']}
    teacher_need = {}
    teacher_available_days = {}
    teacher_section_sessions = {}
    for c in data['courses']:
        L = sess_len(c)
        n = int(c.get('sessions_per_week') or (2 if c['req_room_type'] != 'lab' and c['credit_hours'] == 3 else 1))
        batch_sections = [s['id'] for s in data['sections'] if s['batch_id'] == c['batch']]
        course_sections = c.get('sections')
        if course_sections is None:
            course_sections = batch_sections
        unknown_sections = set(course_sections) - set(batch_sections)
        if unknown_sections:
            errors.append(
                f"[COURSE] {label(c, '(unnamed course)')} is assigned to section(s) that do not belong to its semester "
                f"({', '.join(section_names.get(section, '(unknown section)') for section in sorted(unknown_sections))}). "
                "Reassign the course to sections of the same semester."
            )
            course_sections = [section for section in course_sections if section in set(batch_sections)]
        secs = 1 if c.get('is_merged') else len(course_sections)
        t = c['req_room_type']

        course_name = c.get('name') or c.get('code') or c['id']
        if L > max(morning_block, afternoon_block):
            errors.append(
                f"[COURSE] {course_name} needs one uninterrupted {_hours(L, tick_min)} session, "
                f"but the longest block before or after the break is "
                f"{_hours(max(morning_block, afternoon_block), tick_min)}. Change the day start/end, "
                "break, or session duration."
            )

        key = (batch_dept[c['batch']], t)
        course_ticks = L * n
        need[key] = need.get(key, 0) + course_ticks * secs
        teacher_need[c['teacher']] = teacher_need.get(c['teacher'], 0) + course_ticks * secs
        teacher_available_days.setdefault(c['teacher'], set()).update(batch_active_days.get(c['batch'], range(num_days)))
        for section_id in course_sections:
            section_need[section_id] = section_need.get(section_id, 0) + course_ticks
            section_session_count[section_id] = section_session_count.get(section_id, 0) + n
            teacher_section_sessions[(c['teacher'], section_id)] = teacher_section_sessions.get((c['teacher'], section_id), 0) + n
        lens.setdefault(t, set()).add(L)

    weekly_ticks = (morning_block + afternoon_block) * num_days
    for section_id, required in sorted(section_need.items()):
        section_batch = next((s['batch_id'] for s in data['sections'] if s['id'] == section_id), None)
        section_weekly_ticks = (morning_block + afternoon_block) * len(batch_active_days.get(section_batch, range(num_days)))
        if required > section_weekly_ticks:
            dept_name = department_names.get(batch_dept.get(section_batch), batch_dept.get(section_batch, 'Unknown department'))
            errors.append(
                f"[SECTION] {dept_name}, {batch_names.get(section_batch, section_batch)}, "
                f"section {section_names.get(section_id, section_id)} needs {_hours(required, tick_min)} per week, "
                f"but its {len(batch_active_days.get(section_batch, range(num_days)))} active day(s) provide only "
                f"{_hours(section_weekly_ticks, tick_min)} around the break. Add active days, extend the teaching day, "
                "or reduce course sessions."
            )
        scheduled_sessions = section_session_count.get(section_id, 0)
        if 0 < scheduled_sessions < minimum_sessions:
            dept_name = department_names.get(batch_dept.get(section_batch), batch_dept.get(section_batch, 'Unknown department'))
            message = (
                f"[SECTION] {dept_name}, {batch_names.get(section_batch, section_batch)}, "
                f"section {section_names.get(section_id, section_id)} has only {scheduled_sessions} weekly session(s), "
                f"but every used teaching day requires at least {minimum_sessions}. Add another weekly session or lower "
                "the minimum sessions-per-day policy."
            )
            if cfg.get('constraint_modes', {}).get('section_daily_minimum', 'soft') == 'hard':
                errors.append(message)
            else:
                warnings.append(message.replace('[SECTION]', '[POLICY]', 1))

    teacher_names = {t['id']: t.get('name', t['id']) for t in data['teachers']}
    teacher_daily_caps = {t['id']: t.get('max_daily_ticks') for t in data['teachers']}
    for teacher_id, required in sorted(teacher_need.items()):
        daily_cap = teacher_daily_caps.get(teacher_id)
        available_day_count = len(teacher_available_days.get(teacher_id, range(num_days)))
        available_week_ticks = (morning_block + afternoon_block) * available_day_count
        usable = min(available_week_ticks, int(daily_cap) * available_day_count) if daily_cap is not None else available_week_ticks
        if required > usable:
            errors.append(
                f"[TEACHER] {teacher_names.get(teacher_id, teacher_id)} is assigned {_hours(required, tick_min)} per week, "
                f"but can teach at most {_hours(usable, tick_min)} under the current daily limit and "
                f"{available_day_count} available day(s). "
                "Reassign one or more courses or increase the teacher's permitted teaching time."
            )

    once_per_day = cfg.get('teacher_once_per_section_per_day', True)
    for (teacher_id, section_id), session_count in sorted(teacher_section_sessions.items() if once_per_day else []):
        section_batch = next((s['batch_id'] for s in data['sections'] if s['id'] == section_id), None)
        active_day_count = len(batch_active_days.get(section_batch, range(num_days)))
        if session_count > active_day_count:
            errors.append(
                f"[TEACHER] {teacher_names.get(teacher_id, teacher_id)} has {session_count} weekly sessions with "
                f"section {section_names.get(section_id, section_id)}, but that section has only {active_day_count} active day(s). "
                "A teacher may meet the same section only once per day; add active days or reassign a course."
            )

    # ---- supply (block-packing aware) ----
    # A room can host floor(block / L) sessions per block; sessions cannot cross the break.
    # Use the worst case over the session lengths present for that room type.
    def usable_per_day(t):
        return min((morning_block // L) * L + (afternoon_block // L) * L for L in lens[t])

    cap = {}
    usable_by_room = {}
    for r in data['rooms']:
        if r['type'] not in lens:
            continue
        k = (r['dept'], r['type'])
        room_capacity = usable_per_day(r['type']) * num_days
        usable_by_room[r['id']] = room_capacity
        cap[k] = cap.get(k, 0) + room_capacity

    departments = {d['id']: d for d in data['departments']}
    max_distance = float(cfg.get('max_borrow_distance_m', float('inf')))

    def room_is_accessible(room, department_id):
        if (data.get('enforce_ownership', True) and room['dept'] != department_id
                and department_id not in room.get('allowed_departments', [])):
            return False
        home = departments.get(department_id, {})
        owner = departments.get(room['dept'], {})
        distance = math.hypot(float(home.get('x', 0)) - float(owner.get('x', 0)),
                              float(home.get('y', 0)) - float(owner.get('y', 0)))
        return distance <= max_distance

    section_sizes = {s['id']: s.get('student_count') for s in data['sections']}
    for c in data['courses']:
        department_id = batch_dept[c['batch']]
        batch_sections = [s['id'] for s in data['sections'] if s['batch_id'] == c['batch']]
        course_sections = c.get('sections') if c.get('sections') is not None else batch_sections
        groups = [course_sections] if c.get('is_merged') else [[section] for section in course_sections]
        for group in groups:
            sizes = [section_sizes.get(section) for section in group]
            required_capacity = sum(sizes) if sizes and all(size is not None for size in sizes) else None
            if required_capacity is None:
                continue
            suitable = [r for r in data['rooms'] if r['type'] == c['req_room_type']
                        and room_is_accessible(r, department_id)
                        and r.get('capacity') is not None and int(r['capacity']) >= required_capacity]
            if not suitable:
                course_name = c.get('name') or c.get('code') or c['id']
                section_label = ', '.join(section_names.get(section, section) for section in group)
                errors.append(
                    f"[ROOM] {course_name}, section {section_label}, has {required_capacity} students, but no owned or "
                    f"approved borrowable {c['req_room_type']} within the distance limit has enough seats. "
                    "Increase room capacity, share a larger room, or reduce the section size."
                )

    # per-department shortfall: warning only (borrowing may fix it)
    for k, req in sorted(need.items()):
        avail = cap.get(k, 0)
        if req > avail:
            department_name = department_names.get(k[0], k[0])
            accessible_rooms = [r for r in data['rooms'] if r['type'] == k[1] and room_is_accessible(r, k[0])]
            reachable = sum(usable_by_room.get(r['id'], 0) for r in accessible_rooms)
            if req > reachable:
                errors.append(
                    f"[ROOM] {department_name} needs {_hours(req, tick_min)} of {k[1]} space per week, "
                    f"but its owned and approved borrowable {k[1]}s provide only {_hours(reachable, tick_min)}. "
                    f"Add or share {k[1]} capacity, extend the day, add active days, or reduce sessions."
                )
            else:
                borrowed = reachable - avail
                borrowing_scope = ('approved departments' if data.get('enforce_ownership', True)
                                   else 'the organization-wide resource pool')
                warnings.append(
                    f"[CAPACITY] {department_name} needs {_hours(req, tick_min)} of {k[1]} space per week; "
                    f"home {k[1]}s provide {_hours(avail, tick_min)}. The generator may borrow up to "
                    f"{_hours(borrowed, tick_min)} from {borrowing_scope}."
                )

    # global shortfall: hard error (borrowing cannot fix it)
    for t in lens:
        total_need = sum(v for (d, tt), v in need.items() if tt == t)
        total_cap  = sum(v for (d, tt), v in cap.items() if tt == t)
        if total_need > total_cap:
            errors.append(
                f"[GLOBAL] All selected departments need {_hours(total_need, tick_min)} of {t} space per week, "
                f"but all available {t}s provide only {_hours(total_cap, tick_min)}, even with borrowing. "
                f"Add {t}s, extend the teaching day, or reduce sessions."
            )
        else:
            print(f"[OK] {t}: demand {_hours(total_need, tick_min)} <= global usable {_hours(total_cap, tick_min)}")

    if errors:
        print("PREFLIGHT FAILED:")
        for e in errors:
            print(e)
        sys.exit(1)
    else:
        for w in warnings:
            print(w)
        print("PREFLIGHT PASSED: Ready to solve.")


if __name__ == '__main__':
    preflight(sys.argv[1])
