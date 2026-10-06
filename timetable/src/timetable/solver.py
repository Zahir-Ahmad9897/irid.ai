import json
import sys
import math
import random
from ortools.sat.python import cp_model

LAB_TICKS = 6  # one three-hour lab at 30-minute resolution


def get_dist(d1, d2, depts):
    if d1 == d2:
        return 0
    return math.hypot(depts[d1]['x'] - depts[d2]['x'], depts[d1]['y'] - depts[d2]['y'])


def main():
    if len(sys.argv) < 3:
        print("Usage: python solver.py input.json output.json")
        return

    with open(sys.argv[1]) as f:
        data = json.load(f)

    out = solve(data)
    with open(sys.argv[2], 'w') as f:
        json.dump(out, f, indent=2)
    print(f"Solver Terminated. Status: {out['status']}")


def solve(data):
    """Solve one validated snapshot without mutating process-global argv."""

    config = data['config']
    num_days = len(config['working_days'])
    tick_min = config['tick_minutes']

    def to_ticks(hhmm):
        h, m = map(int, hhmm.split(':'))
        return (h * 60 + m) // tick_min

    day_start = to_ticks(config['day_start_time'])
    day_end   = to_ticks(config['day_end_time'])
    brk_start = to_ticks(config['break_start_time'])
    brk_end   = to_ticks(config['break_end_time'])

    ticks_per_day = day_end - day_start
    # break_ticks expressed relative to day_start, matching global_start's frame
    break_ticks = [brk_start - day_start, brk_end - day_start - 1]

    print("Building mathematical model... (this takes a moment)")

    model = cp_model.CpModel()
    depts = {d['id']: d for d in data['departments']}
    rooms = {r['id']: r for r in data['rooms']}
    batch_home = {b['id']: b['dept'] for b in data['batches']}
    batch_active_days = {b['id']: b.get('active_days', list(range(num_days))) for b in data['batches']}
    section_sizes = {s['id']: s.get('student_count') for s in data['sections']}

    # ------------------------------------------------------------------
    # Sessions
    # ------------------------------------------------------------------
    sessions = []
    sections_by_batch = {}
    for sec in data['sections']:
        sections_by_batch.setdefault(sec['batch_id'], []).append(sec['id'])

    def course_len(c):
        if c.get('session_hours') is not None:
            return int(round(float(c['session_hours']) * 60 / tick_min))
        if c['req_room_type'] == 'lab':
            return LAB_TICKS
        if c['credit_hours'] == 3:
            return 3
        if c['credit_hours'] == 2:
            return 4
        return 2

    sid = 0
    for c in data['courses']:
        c_len = course_len(c)
        num_sess = int(c.get('sessions_per_week') or (2 if c['req_room_type'] != 'lab' and c['credit_hours'] == 3 else 1))
        batch_secs = sections_by_batch.get(c['batch'], [])
        requested_secs = c.get('sections')
        if requested_secs is not None:
            batch_sec_ids = set(batch_secs)
            unknown = set(requested_secs) - batch_sec_ids
            if unknown:
                raise ValueError(
                    f"Course {c['id']} references sections outside its batch: {sorted(unknown)}"
                )
            batch_secs = requested_secs
        sec_groups = [batch_secs] if c.get('is_merged') else [[sec] for sec in batch_secs]

        for s_group in sec_groups:
            c_sessions = []
            for occurrence in range(num_sess):
                sess = {'id': sid, 'c_id': c['id'], 'len': c_len, 'batch': c['batch'],
                        'sections': s_group, 'type': c['req_room_type'], 'teacher': c['teacher'],
                        'occurrence': occurrence}
                sessions.append(sess)
                c_sessions.append(sid)
                sid += 1
            for first in c_sessions:
                sessions[first]['siblings'] = [other for other in c_sessions if other != first]

    def allowed_starts(length):
        valid = []
        for d in range(num_days):
            for t in range(ticks_per_day - length + 1):
                if t + length <= break_ticks[0] or t >= break_ticks[1] + 1:
                    valid.append(d * ticks_per_day + t)
        return valid

    global_start = {}
    day_var = {}
    teacher_sessions = {}
    section_sessions = {}
    variation_penalties = []
    section_compactness_penalties = []
    variation_seed = int(config.get('generation_seed', 0))
    variation_rng = random.Random(variation_seed)

    for s in sessions:
        dom = allowed_starts(s['len'])
        global_start[s['id']] = model.NewIntVarFromDomain(cp_model.Domain.FromValues(dom), f"start_{s['id']}")
        day_var[s['id']] = model.NewIntVar(0, num_days - 1, f"day_{s['id']}")
        model.AddDivisionEquality(day_var[s['id']], global_start[s['id']], ticks_per_day)
        model.AddAllowedAssignments([day_var[s['id']]], [[day] for day in batch_active_days[s['batch']]])
        active_dom = [value for value in dom if value // ticks_per_day in batch_active_days[s['batch']]]
        if active_dom:
            preferred = variation_rng.choice(active_dom)
            distance = model.NewIntVar(0, num_days * ticks_per_day, f"variation_{s['id']}")
            model.AddAbsEquality(distance, global_start[s['id']] - preferred)
            variation_penalties.append(distance)

        teacher_sessions.setdefault(s['teacher'], []).append(s['id'])
        for sec in s['sections']:
            section_sessions.setdefault(sec, []).append(s['id'])

    pins = {(p['course'], tuple(sorted(p['sections'])), p['occurrence']): p
            for p in data.get('pinned_sessions', [])}
    hints = {(p['course'], tuple(sorted(p['sections'])), p['occurrence']): p
             for p in data.get('hint_sessions', [])}
    for s in sessions:
        key = (s['c_id'], tuple(sorted(s['sections'])), s['occurrence'])
        pin = pins.get(key)
        if pin:
            model.Add(global_start[s['id']] == pin['day'] * ticks_per_day + pin['start_tick'])
        hint = hints.get(key)
        if hint:
            model.AddHint(global_start[s['id']], hint['day'] * ticks_per_day + hint['start_tick'])

    # Sibling sessions of the same course must fall on different days
    for s in sessions:
        for sibling in s.get('siblings', []):
            if s['id'] < sibling:
                model.Add(day_var[s['id']] != day_var[sibling])

    # A teacher may meet a given section at most once per day. This prevents
    # consecutive lecture blocks (including different courses) from turning
    # into an unintended two-, three-, or longer-hour teaching session. A lab
    # remains one session whose duration is explicitly three hours.
    teacher_section_sessions = {}
    for s in sessions:
        for sec in s['sections']:
            teacher_section_sessions.setdefault((s['teacher'], sec), []).append(s['id'])
    for (teacher, section), grouped_sessions in teacher_section_sessions.items():
        if len(grouped_sessions) < 2:
            continue
        for day in range(num_days):
            on_day = []
            for session_id in grouped_sessions:
                assigned = model.NewBoolVar(f"teacher_{teacher}_section_{section}_session_{session_id}_day_{day}")
                model.Add(day_var[session_id] == day).OnlyEnforceIf(assigned)
                model.Add(day_var[session_id] != day).OnlyEnforceIf(assigned.Not())
                on_day.append(assigned)
            model.Add(sum(on_day) <= 1)

    # ------------------------------------------------------------------
    # Room allocation & mutual exclusion
    # ------------------------------------------------------------------
    room_alloc = {}
    room_intervals = {r_id: [] for r_id in rooms}
    s_dept_vars = {}  # True if session s is held in a room of department d
    blocked_sessions = data.get('blocked_sessions', [])
    for blocked in blocked_sessions:
        if blocked.get('room') not in room_intervals:
            continue
        start = int(blocked['day']) * ticks_per_day + int(blocked['start_tick'])
        length = int(blocked['length'])
        room_intervals[blocked['room']].append(model.NewFixedSizeIntervalVar(start, length, ''))

    for s in sessions:
        s_home = batch_home[s['batch']]
        sizes = [section_sizes[sec] for sec in s['sections']]
        required_capacity = sum(sizes) if sizes and all(n is not None for n in sizes) else None
        valid_r = [r for r in rooms.values()
                   if r['type'] == s['type']
                   and (required_capacity is None or
                        (r.get('capacity') is not None and r['capacity'] >= required_capacity))
                   and (not data.get('enforce_ownership') or r['dept'] == s_home
                        or s_home in r.get('allowed_departments', []))
                   and (not data.get('home_only') or r['dept'] == s_home)
                   and get_dist(s_home, r['dept'], depts) <= config['max_borrow_distance_m']]

        s_r_vars = []
        for r in valid_r:
            b = model.NewBoolVar(f"r_{s['id']}_{r['id']}")
            room_alloc[s['id'], r['id']] = b
            pin = pins.get((s['c_id'], tuple(sorted(s['sections'])), s['occurrence']))
            if pin:
                model.Add(b == int(pin['room'] == r['id']))
            hint = hints.get((s['c_id'], tuple(sorted(s['sections'])), s['occurrence']))
            if hint:
                model.AddHint(b, int(hint['room'] == r['id']))
            s_r_vars.append(b)
            iv = model.NewOptionalIntervalVar(global_start[s['id']], s['len'],
                                              global_start[s['id']] + s['len'], b, '')
            room_intervals[r['id']].append(iv)
        model.AddExactlyOne(s_r_vars)

        for d in depts:
            s_dept_vars[s['id'], d] = model.NewBoolVar(f"s_{s['id']}_in_{d}")
            dept_r_allocs = [room_alloc[s['id'], r['id']] for r in valid_r if r['dept'] == d]
            if dept_r_allocs:
                model.Add(sum(dept_r_allocs) == s_dept_vars[s['id'], d])
            else:
                model.Add(s_dept_vars[s['id'], d] == 0)

    for r_id, ivs in room_intervals.items():
        if ivs:
            model.AddNoOverlap(ivs)

    # ------------------------------------------------------------------
    # Teacher constraints: no overlap, travel gap, soft idle-gap penalty
    # ------------------------------------------------------------------
    walk_speed = config['walking_speed_m_per_min']

    # (d1, g) -> list of departments d2 that are g ticks of walking away from d1
    gaps = {}
    for d1 in depts:
        for d2 in depts:
            if d1 != d2:
                g = math.ceil(get_dist(d1, d2, depts) / walk_speed / tick_min)
                if g > 0:
                    gaps.setdefault((d1, g), []).append(d2)
    gap_vals = sorted({g for (_, g) in gaps})

    obj_vars, obj_coeffs = [], []
    teacher_gap_weight = config['weights'].get('teacher_gaps', 0)

    for t, t_sess in teacher_sessions.items():
        blocked_for_teacher = [
            blocked for blocked in blocked_sessions
            if blocked.get('teacher') == t and blocked.get('room') in rooms
        ]
        teacher_intervals = [
            model.NewIntervalVar(
                global_start[s], sessions[s]['len'],
                global_start[s] + sessions[s]['len'], ''
            )
            for s in t_sess
        ]
        teacher_intervals.extend(
            model.NewFixedSizeIntervalVar(
                int(blocked['day']) * ticks_per_day + int(blocked['start_tick']),
                int(blocked['length']), ''
            )
            for blocked in blocked_for_teacher
        )
        model.AddNoOverlap(teacher_intervals)
        for session_id in t_sess:
            for blocked in blocked_for_teacher:
                blocked_day = int(blocked['day'])
                blocked_start = blocked_day * ticks_per_day + int(blocked['start_tick'])
                blocked_end = blocked_start + int(blocked['length'])
                same_day = model.NewBoolVar('')
                model.Add(day_var[session_id] == blocked_day).OnlyEnforceIf(same_day)
                model.Add(day_var[session_id] != blocked_day).OnlyEnforceIf(same_day.Not())
                current_first = model.NewBoolVar('')
                for (candidate_session, room_id), allocation in room_alloc.items():
                    if candidate_session != session_id:
                        continue
                    travel_ticks = math.ceil(
                        get_dist(rooms[room_id]['dept'], rooms[blocked['room']]['dept'], depts)
                        / walk_speed / tick_min
                    )
                    model.Add(
                        global_start[session_id] + sessions[session_id]['len'] + travel_ticks <= blocked_start
                    ).OnlyEnforceIf([same_day, current_first, allocation])
                    model.Add(
                        global_start[session_id] >= blocked_end + travel_ticks
                    ).OnlyEnforceIf([same_day, current_first.Not(), allocation])
        if not gap_vals and teacher_gap_weight <= 0:
            continue
        for i in range(len(t_sess)):
            for j in range(i + 1, len(t_sess)):
                s1, s2 = t_sess[i], t_sess[j]
                s1_first = model.NewBoolVar('')
                s2_first = model.NewBoolVar('')
                model.AddExactlyOne([s1_first, s2_first])

                model.Add(global_start[s2] >= global_start[s1] + sessions[s1]['len']).OnlyEnforceIf(s1_first)
                model.Add(global_start[s1] >= global_start[s2] + sessions[s2]['len']).OnlyEnforceIf(s2_first)

                same_day = model.NewBoolVar('')
                model.Add(day_var[s1] == day_var[s2]).OnlyEnforceIf(same_day)
                model.Add(day_var[s1] != day_var[s2]).OnlyEnforceIf(same_day.Not())

                # The optional idle-gap preference is intentionally disabled for
                # large zero-distance snapshots; AddNoOverlap above is the hard
                # correctness rule and avoids a quadratic objective model.
                if teacher_gap_weight > 0:
                    gap_var = model.NewIntVar(0, ticks_per_day, '')
                    model.Add(gap_var >= global_start[s2] - global_start[s1] - sessions[s1]['len']).OnlyEnforceIf([same_day, s1_first])
                    model.Add(gap_var >= global_start[s1] - global_start[s2] - sessions[s2]['len']).OnlyEnforceIf([same_day, s2_first])
                    model.Add(gap_var == 0).OnlyEnforceIf(same_day.Not())
                    obj_vars.append(gap_var)
                    obj_coeffs.append(teacher_gap_weight)

                # Travel gap: one bool per distinct gap value instead of one per dept pair
                need = {}
                for g in gap_vals:
                    need[g] = model.NewBoolVar('')
                    model.Add(global_start[s2] >= global_start[s1] + sessions[s1]['len'] + g).OnlyEnforceIf([need[g], same_day, s1_first])
                    model.Add(global_start[s1] >= global_start[s2] + sessions[s2]['len'] + g).OnlyEnforceIf([need[g], same_day, s2_first])
                for (d1, g), far in gaps.items():
                    model.Add(sum(s_dept_vars[s2, d2] for d2 in far) == 0).OnlyEnforceIf([s_dept_vars[s1, d1], need[g].Not()])

    # ------------------------------------------------------------------
    # Section overlap and useful teaching days. Configured active days are the
    # days on which a section may be scheduled, not days on which attendance is
    # mandatory. Any day the section actually uses must contain at least the
    # configured minimum, avoiding one-class travel days. Three sessions is
    # preferred whenever the weekly load permits it.
    # ------------------------------------------------------------------
    for sec, sec_sess in section_sessions.items():
        sec_ivs = []
        for s in sec_sess:
            sec_ivs.append(model.NewIntervalVar(global_start[s], sessions[s]['len'],
                                                global_start[s] + sessions[s]['len'], ''))
        model.AddNoOverlap(sec_ivs)

        # Keep a student's teaching day compact. If two section sessions are
        # separated by more than the configured limit, another session for the
        # same section must occupy the interval between them. Applying this to
        # every pair means two consecutive classes can never have a larger gap.
        max_idle_minutes = config.get('max_section_idle_minutes')
        max_idle_ticks = (int(max_idle_minutes) // tick_min
                          if max_idle_minutes is not None else num_days * ticks_per_day)

        def equivalent_and(name, literals):
            result = model.NewBoolVar(name)
            model.AddBoolAnd(literals).OnlyEnforceIf(result)
            model.AddBoolOr([literal.Not() for literal in literals] + [result])
            return result

        def same_day_literal(first, second, name):
            result = model.NewBoolVar(name)
            model.Add(day_var[first] == day_var[second]).OnlyEnforceIf(result)
            model.Add(day_var[first] != day_var[second]).OnlyEnforceIf(result.Not())
            return result

        def require_intermediate_if_far(first, second):
            beyond_limit = model.NewBoolVar(f'section_{sec}_{first}_before_{second}_far')
            model.Add(
                global_start[second] >= global_start[first] + sessions[first]['len'] + max_idle_ticks + 1
            ).OnlyEnforceIf(beyond_limit)
            model.Add(
                global_start[second] <= global_start[first] + sessions[first]['len'] + max_idle_ticks
            ).OnlyEnforceIf(beyond_limit.Not())
            same_day = same_day_literal(first, second, f'section_{sec}_{first}_{second}_same_day')
            far_same_day = equivalent_and(
                f'section_{sec}_{first}_{second}_far_same_day', [same_day, beyond_limit]
            )
            intermediates = []
            for middle in sec_sess:
                if middle in (first, second):
                    continue
                middle_same_day = same_day_literal(
                    first, middle, f'section_{sec}_{first}_{middle}_same_day_for_{second}'
                )
                after_first = model.NewBoolVar(f'section_{sec}_{middle}_after_{first}')
                model.Add(
                    global_start[middle] >= global_start[first] + sessions[first]['len']
                ).OnlyEnforceIf(after_first)
                model.Add(
                    global_start[middle] < global_start[first] + sessions[first]['len']
                ).OnlyEnforceIf(after_first.Not())
                before_second = model.NewBoolVar(f'section_{sec}_{middle}_before_{second}')
                model.Add(
                    global_start[middle] + sessions[middle]['len'] <= global_start[second]
                ).OnlyEnforceIf(before_second)
                model.Add(
                    global_start[middle] + sessions[middle]['len'] > global_start[second]
                ).OnlyEnforceIf(before_second.Not())
                intermediates.append(equivalent_and(
                    f'section_{sec}_{middle}_between_{first}_{second}',
                    [middle_same_day, after_first, before_second],
                ))
            if intermediates:
                model.AddBoolOr(intermediates).OnlyEnforceIf(far_same_day)
            else:
                model.Add(far_same_day == 0)

        if max_idle_minutes is not None:
            for first_index in range(len(sec_sess)):
                for second_index in range(first_index + 1, len(sec_sess)):
                    first, second = sec_sess[first_index], sec_sess[second_index]
                    require_intermediate_if_far(first, second)
                    require_intermediate_if_far(second, first)

        active_days = batch_active_days[sessions[sec_sess[0]]['batch']]
        for d in active_days:
            is_on_day = []
            for s in sec_sess:
                b = model.NewBoolVar('')
                model.Add(day_var[s] == d).OnlyEnforceIf(b)
                model.Add(day_var[s] != d).OnlyEnforceIf(b.Not())
                is_on_day.append(b)

            minimum = int(config['min_sessions_per_active_day'])
            day_active = model.NewBoolVar(f"section_{sec}_day_{d}_active")
            model.Add(sum(is_on_day) > 0).OnlyEnforceIf(day_active)
            model.Add(sum(is_on_day) == 0).OnlyEnforceIf(day_active.Not())
            model.Add(sum(is_on_day) >= minimum).OnlyEnforceIf(day_active)
            preferred = int(config.get('preferred_sessions_per_active_day', 3))
            if minimum >= 2 and preferred > minimum:
                shortfall = model.NewIntVar(0, preferred, f"section_{sec}_day_{d}_compactness")
                model.Add(shortfall >= preferred - sum(is_on_day)).OnlyEnforceIf(day_active)
                model.Add(shortfall == 0).OnlyEnforceIf(day_active.Not())
                section_compactness_penalties.append(shortfall)

    # ------------------------------------------------------------------
    # Teacher max daily ticks (hard cap)
    # ------------------------------------------------------------------
    teacher_max = {t['id']: t['max_daily_ticks'] for t in data['teachers']}
    blocked_teacher_ticks = {}
    for blocked in blocked_sessions:
        teacher_id = blocked.get('teacher')
        if teacher_id is not None:
            key = (teacher_id, int(blocked['day']))
            blocked_teacher_ticks[key] = blocked_teacher_ticks.get(key, 0) + int(blocked['length'])
    for t, t_sess in teacher_sessions.items():
        cap = teacher_max.get(t)
        if cap is None:
            continue
        for d in range(num_days):
            day_ticks = []
            for s in t_sess:
                b = model.NewBoolVar('')
                model.Add(day_var[s] == d).OnlyEnforceIf(b)
                model.Add(day_var[s] != d).OnlyEnforceIf(b.Not())
                len_var = model.NewIntVar(0, sessions[s]['len'], '')
                model.Add(len_var == sessions[s]['len']).OnlyEnforceIf(b)
                model.Add(len_var == 0).OnlyEnforceIf(b.Not())
                day_ticks.append(len_var)
            model.Add(sum(day_ticks) + blocked_teacher_ticks.get((t, d), 0) <= cap)

    # ------------------------------------------------------------------
    # Soft goal: borrowed-room distance
    # ------------------------------------------------------------------
    for s in sessions:
        s_home = batch_home[s['batch']]
        for r in rooms.values():
            if r['type'] != s['type']:
                continue
            dist = get_dist(s_home, r['dept'], depts)
            if 0 < dist <= config['max_borrow_distance_m']:
                if (s['id'], r['id']) in room_alloc:
                    obj_vars.append(room_alloc[s['id'], r['id']])
                    obj_coeffs.append(int(dist * config['weights']['borrowed_room_dist']))

    # Lexicographic scalarization: one fewer borrowed room beats every possible
    # travel/idle improvement. Distance zero must not make foreign rooms free.
    max_soft_cost = sum(abs(c) * max(ticks_per_day, 1) for c in obj_coeffs)
    max_variation_cost = len(variation_penalties) * num_days * ticks_per_day
    compactness_weight = max_variation_cost + max_soft_cost + 1
    borrowed = [var for (sid, rid), var in room_alloc.items()
                if rooms[rid]['dept'] != batch_home[sessions[sid]['batch']]]
    if not config.get('feasibility_only', False):
        model.Minimize((max_soft_cost + max_variation_cost + 1) * sum(borrowed)
                       + compactness_weight * sum(section_compactness_penalties)
                       + sum(v * c for v, c in zip(obj_vars, obj_coeffs))
                       + sum(variation_penalties))

    # ------------------------------------------------------------------
    # Solve
    # ------------------------------------------------------------------
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = float(config['time_limit_sec'])
    solver.parameters.num_search_workers = int(config['num_workers'])
    solver.parameters.random_seed = variation_seed
    solver.parameters.randomize_search = True
    solver.parameters.log_search_progress = False

    print(f"Model built! Launching CP-SAT solver for {len(sessions)} unique sessions...")
    status = solver.Solve(model)

    out = {"status": solver.StatusName(status), "sessions": []}
    if status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        out['objective'] = solver.ObjectiveValue()
        out['wall_time'] = solver.WallTime()
        teacher_home = {t['id']: t['home_dept'] for t in data['teachers']}
        for s in sessions:
            gst = solver.Value(global_start[s['id']])
            valid_r = [r for r in rooms.values() if (s['id'], r['id']) in room_alloc]
            rid = next(r['id'] for r in valid_r if solver.Value(room_alloc[s['id'], r['id']]))
            is_borr = rooms[rid]['dept'] != batch_home[s['batch']]
            is_cross = teacher_home[s['teacher']] != batch_home[s['batch']]

            out['sessions'].append({
                'course': s['c_id'], 'sections': s['sections'],
                'day': gst // ticks_per_day, 'start_tick': gst % ticks_per_day, 'length': s['len'],
                'teacher': s['teacher'], 'room': rid, 'borrowed': is_borr, 'cross_dept_teacher': is_cross,
                'occurrence': s['occurrence'],
            })

    return out


if __name__ == '__main__':
    main()
