"""Home-first draft policy for a trusted, organization-wide resource snapshot.

This is not an authorization boundary. The caller must resolve approved grants
and the complete planning scope from PostgreSQL, never from browser assertions.
"""
from collections import Counter
from copy import deepcopy
import math
import os
import random
from time import monotonic

from timetable.solver import improve, solve
from timetable.validator import validate_solution


DECOMPOSE_AFTER_SESSIONS = 200
DECOMPOSE_DEPARTMENT_AFTER_SESSIONS = 40
MAX_EXPANDED_SESSIONS = int(os.getenv('TIMETABLE_MAX_EXPANDED_SESSIONS', '2500'))
MAX_ATTEMPT_BUDGET_SECONDS = 3600
MAX_ROOM_ASSIGNMENT_CANDIDATES = int(os.getenv('TIMETABLE_MAX_ROOM_ASSIGNMENT_CANDIDATES', '250000'))
# Minimum time kept back for every subproblem that has not started yet.
MIN_SUBPROBLEM_SECONDS = 5.0
# Multi-department plans try semester-at-a-time decomposition first; the
# department-at-a-time plan is a later fallback. Measured on a 5-department,
# 18-semester, 378-session organization (2026-11-30, 4-thread laptop, 15-min
# limit): department-level used 409 s and failed on its second department;
# semester-level then produced the complete validated timetable in 187 s.
ORGANIZATION_LEVEL_ATTEMPT = 3
# FR-TIMETABLE-QUALITY-001. After a large organization's complete timetable is
# found, improve it one semester at a time for at most this multiple of the
# time finding it took (0 turns the pass off), always stopping before the
# attempt's time limit.
IMPROVEMENT_TIME_RATIO = max(0.0, float(os.getenv('TIMETABLE_IMPROVEMENT_TIME_RATIO', '1.0')))
MIN_IMPROVEMENT_SECONDS = 3.0
PREFERENCE_RANK = {'low': 0, 'medium': 1, 'high': 2, 'maximum': 3}


def _quality(data, sessions):
    """Soft-goal cost of placed sessions, in the solver's priority order.

    Lower is better: rooms borrowed from other departments, then missing
    classes on short teaching days (below ``preferred_sessions_per_active_day``
    for a section that has any class that day), then missed teacher time
    preferences weighted by priority like the solver's objective.
    """
    preferred = int(data['config'].get('preferred_sessions_per_active_day', 3))
    per_day = Counter((section, session['day']) for session in sessions for section in session['sections'])
    short = sum(max(0, preferred - count) for count in per_day.values()) if preferred > 1 else 0
    teachers = {teacher['id']: teacher for teacher in data['teachers']}
    # One miss at a higher priority outweighs every miss below it.
    base = len(sessions) + 1
    missed = sum(base ** PREFERENCE_RANK.get(teachers.get(session['teacher'], {}).get('preference_priority', 'low'), 0)
                 for session in sessions if session.get('preference_satisfied') is False)
    return (sum(bool(session.get('borrowed')) for session in sessions), short, missed)


def _quality_counts(data, sessions):
    preferred = int(data['config'].get('preferred_sessions_per_active_day', 3))
    per_day = Counter((section, session['day']) for session in sessions for section in session['sections'])
    return {
        'preferences_met': sum(session.get('preference_satisfied') is True for session in sessions),
        'preferences_total': sum(session.get('preference_satisfied') is not None for session in sessions),
        'short_days': sum(count < preferred for count in per_day.values()) if preferred > 1 else 0,
        'borrowed': sum(bool(session.get('borrowed')) for session in sessions),
    }


def _improve_batches(data, batch_ids, scheduled, budget, started):
    """Spend leftover search time improving one semester at a time.

    Every other semester stays fixed, the current placement is the starting
    hint and borrowing may not grow, so a re-solve can only keep or improve the
    semester. A change is kept only when its soft-goal cost strictly falls.
    Returns the (possibly) improved placements and a summary, or None when
    there was no time to try.
    """
    found_after = monotonic() - started
    margin = max(MIN_IMPROVEMENT_SECONDS, 0.05 * budget)
    allowance = min(budget - found_after - margin, found_after * IMPROVEMENT_TIME_RATIO)
    if allowance < MIN_IMPROVEMENT_SECONDS:
        return scheduled, None
    pass_started = monotonic()
    deadline = pass_started + allowance
    improved = dict(scheduled)
    candidates = sorted((batch_id for batch_id in batch_ids if _quality(data, scheduled[batch_id]) > (0, 0, 0)),
                        key=lambda batch_id: _quality(data, scheduled[batch_id]), reverse=True)
    changed = 0
    for index, batch_id in enumerate(candidates):
        share = (deadline - monotonic()) / (len(candidates) - index)  # unused time rolls over
        if share < 1.0:
            break
        scoped = deepcopy(data)
        scoped['batches'] = [batch for batch in data['batches'] if batch['id'] == batch_id]
        scoped['sections'] = [section for section in data['sections'] if section['batch_id'] == batch_id]
        scoped['courses'] = [course for course in data['courses'] if course['batch'] == batch_id]
        scoped['blocked_sessions'] = [
            *data.get('blocked_sessions', []),
            *(session for other in batch_ids if other != batch_id for session in improved[other]),
        ]
        scoped['config']['time_limit_sec'] = share
        # The same rule set the draft was found under (see _generate_large_department).
        if scoped['config'].get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale') != 'hard':
            scoped['config'].pop('max_section_idle_minutes', None)
        result = improve(scoped, improved[batch_id])
        if (result['status'] in ('OPTIMAL', 'FEASIBLE')
                and len(result['sessions']) == len(improved[batch_id])
                and _quality(data, result['sessions']) < _quality(data, improved[batch_id])):
            improved[batch_id] = result['sessions']
            changed += 1
    return improved, {'semesters_considered': len(candidates), 'semesters_improved': changed,
                      'seconds': round(monotonic() - pass_started, 1)}


def _subproblem_limit(remaining, later, share):
    """Time for the next subproblem of a decomposed attempt.

    Subproblems stop at their first feasible draft, so time an easy one does
    not use flows on to the next automatically. A hard subproblem may use
    ``share`` of what is left after a minimum reserve for each later one. The
    former load-proportional slices gave a tight 12-session semester 8.7 s and
    ended the whole attempt as timed out while most of the search time was
    still unused (job of 2026-11-30: 275 s of a 900 s budget).
    """
    reserve = MIN_SUBPROBLEM_SECONDS * later
    if remaining <= reserve:
        return max(1.0, remaining / (later + 1))
    return max(1.0, (remaining - reserve) * share)


def _prefer_home_rooms(data, sessions):
    """Move borrowed sessions home when the fixed timetable safely permits it.

    The decomposed CP-SAT pass already returns a complete hard-valid draft.
    Rebuilding the full 400+ session model only to improve room ownership is
    unnecessarily expensive. This pass is monotonic: it changes only a
    borrowed room, only to a compatible free home room, and only when teacher
    travel gaps remain valid. Therefore it cannot create new time conflicts.
    """
    improved = deepcopy(sessions)
    rooms = {room['id']: room for room in data['rooms']}
    batches = {batch['id']: batch for batch in data['batches']}
    courses = {course['id']: course for course in data['courses']}
    section_sizes = {section['id']: section.get('student_count') for section in data['sections']}
    departments = {department['id']: department for department in data['departments']}
    tick_minutes = int(data['config']['tick_minutes'])
    walking_speed = float(data['config']['walking_speed_m_per_min'])
    fixed = list(data.get('blocked_sessions', []))
    pinned = {
        (item['course'], tuple(sorted(item['sections'])), item['occurrence'])
        for item in data.get('pinned_sessions', [])
    }

    def overlaps(left, right):
        return (int(left['day']) == int(right['day'])
                and int(left['start_tick']) < int(right['start_tick']) + int(right['length'])
                and int(right['start_tick']) < int(left['start_tick']) + int(left['length']))

    def distance(first_department, second_department):
        if first_department == second_department:
            return 0.0
        first = departments[first_department]
        second = departments[second_department]
        return math.hypot(float(first['x']) - float(second['x']), float(first['y']) - float(second['y']))

    def travel_is_valid(index, candidate):
        session = improved[index]
        candidate_department = candidate['dept']
        for other_index, other in enumerate(improved):
            if other_index == index or other.get('teacher') != session.get('teacher') \
                    or int(other['day']) != int(session['day']):
                continue
            other_room = rooms.get(other.get('room'))
            if not other_room:
                continue
            travel_ticks = math.ceil(
                distance(candidate_department, other_room['dept']) / walking_speed / tick_minutes
            )
            if int(session['start_tick']) < int(other['start_tick']):
                if int(session['start_tick']) + int(session['length']) + travel_ticks > int(other['start_tick']):
                    return False
            elif int(other['start_tick']) + int(other['length']) + travel_ticks > int(session['start_tick']):
                return False
        for other in fixed:
            if other.get('teacher') != session.get('teacher') or int(other['day']) != int(session['day']):
                continue
            other_room = rooms.get(other.get('room'))
            if not other_room:
                continue
            travel_ticks = math.ceil(
                distance(candidate_department, other_room['dept']) / walking_speed / tick_minutes
            )
            if int(session['start_tick']) < int(other['start_tick']):
                if int(session['start_tick']) + int(session['length']) + travel_ticks > int(other['start_tick']):
                    return False
            elif int(other['start_tick']) + int(other['length']) + travel_ticks > int(session['start_tick']):
                return False
        return True

    candidates_by_index = []
    for index, session in enumerate(improved):
        course = courses[session['course']]
        home_department = batches[course['batch']]['dept']
        sizes = [section_sizes.get(section) for section in session.get('sections', [])]
        required_capacity = sum(sizes) if sizes and all(size is not None for size in sizes) else None
        candidates = [
            room for room in rooms.values()
            if room['dept'] == home_department and room['type'] == course['req_room_type']
            and (required_capacity is None or
                 (room.get('capacity') is not None and int(room['capacity']) >= required_capacity))
        ]
        candidates_by_index.append((index, candidates))

    # Sessions with fewer home choices and longer durations receive first use
    # of the scarce compatible home slots.
    candidates_by_index.sort(key=lambda item: (len(item[1]), -int(improved[item[0]]['length']), item[0]))
    for index, candidates in candidates_by_index:
        session = improved[index]
        course = courses[session['course']]
        home_department = batches[course['batch']]['dept']
        key = (session['course'], tuple(sorted(session['sections'])), session['occurrence'])
        if key in pinned or rooms[session['room']]['dept'] == home_department:
            continue
        for room in sorted(candidates, key=lambda item: str(item['id'])):
            occupied = any(
                other_index != index and other.get('room') == room['id'] and overlaps(session, other)
                for other_index, other in enumerate(improved)
            ) or any(other.get('room') == room['id'] and overlaps(session, other) for other in fixed)
            if not occupied and travel_is_valid(index, room):
                session['room'] = room['id']
                session['borrowed'] = False
                break
    return improved


def _estimated_session_count(data):
    sections_by_batch = {}
    for section in data['sections']:
        sections_by_batch.setdefault(section['batch_id'], []).append(section['id'])
    total = 0
    for course in data['courses']:
        sections = course.get('sections')
        if sections is None:
            sections = sections_by_batch.get(course['batch'], [])
        groups = 1 if course.get('is_merged') else len(sections)
        frequency = int(course.get('sessions_per_week') or (
            2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1
        ))
        total += groups * frequency
    return total


def _generate_large_organization(data, budget, started):
    batches = {batch['id']: batch for batch in data['batches']}
    sections_by_batch = {}
    for section in data['sections']:
        sections_by_batch.setdefault(section['batch_id'], []).append(section['id'])
    course_departments = {
        batches[course['batch']]['dept'] for course in data['courses']
    }
    department_names = {
        department['id']: department.get('name') or department.get('code') or department['id']
        for department in data['departments']
    }

    def department_load(department_id):
        scoped = deepcopy(data)
        scoped['courses'] = [
            course for course in data['courses']
            if batches[course['batch']]['dept'] == department_id
        ]
        return _estimated_session_count(scoped)

    def department_pressure(department_id):
        batch_ids = {batch['id'] for batch in data['batches'] if batch['dept'] == department_id}
        demand = {'lecture': 0.0, 'lab': 0.0}
        for course in data['courses']:
            if course['batch'] not in batch_ids:
                continue
            section_count = len(course.get('sections') or sections_by_batch.get(course['batch'], []))
            groups = 1 if course.get('is_merged') else section_count
            hours = float(course.get('session_hours') or (3 if course['req_room_type'] == 'lab' else 1.5))
            frequency = int(course.get('sessions_per_week') or (2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1))
            demand[course['req_room_type']] += groups * hours * frequency
        home_counts = {
            room_type: sum(room['dept'] == department_id and room['type'] == room_type for room in data['rooms'])
            for room_type in demand
        }
        pressure = max(
            (hours / home_counts[room_type] if home_counts[room_type] else (10_000 + hours))
            for room_type, hours in demand.items() if hours > 0
        )
        return pressure, department_load(department_id)

    # Departments with no/limited home capacity are placed first so flexible
    # departments cannot consume the shared slots they uniquely depend on.
    ordered_departments = sorted(
        course_departments,
        key=lambda department_id: (
            -department_pressure(department_id)[0],
            -department_pressure(department_id)[1],
            str(department_id),
        ),
    )
    combined_sessions = []
    for index, department_id in enumerate(ordered_departments):
        elapsed = monotonic() - started
        remaining = budget - elapsed
        if remaining <= 0:
            return {
                'status': 'UNKNOWN', 'sessions': [], 'phase': 'decomposed',
                'error': 'Institution-wide generation reached its time limit before every department was scheduled.',
            }
        batch_ids = {
            batch['id'] for batch in data['batches'] if batch['dept'] == department_id
        }
        scoped = deepcopy(data)
        scoped['batches'] = [batch for batch in data['batches'] if batch['id'] in batch_ids]
        scoped['sections'] = [section for section in data['sections'] if section['batch_id'] in batch_ids]
        scoped['courses'] = [course for course in data['courses'] if course['batch'] in batch_ids]
        scoped['blocked_sessions'] = combined_sessions
        # A failed department ends this attempt, so it may use nearly all the
        # time that is left; departments solved early leave theirs to the next.
        scoped['config']['time_limit_sec'] = _subproblem_limit(
            remaining, len(ordered_departments) - index - 1, share=1.0)
        # Keep every semester in a department together so faculty shared
        # across its semesters are scheduled globally. This is still far
        # smaller than the institution-wide model and avoids recursive
        # semester locking inside the department.
        scoped['config']['feasibility_only'] = True
        scoped['config']['first_feasible'] = True
        if scoped['config'].get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale') != 'hard':
            scoped['config'].pop('max_section_idle_minutes', None)
        result = solve(scoped)
        if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
            name = department_names.get(department_id, department_id)
            timed_out = result['status'] == 'UNKNOWN'
            return {
                **result, 'sessions': [], 'phase': 'decomposed',
                # Infeasible with nothing else scheduled: no other order helps.
                'proven_infeasible': result['status'] == 'INFEASIBLE' and not scoped['blocked_sessions'],
                'error': (f'{name} search reached its time limit while fitting around scheduled shared resources.'
                          if timed_out else
                          f'{name} has no feasible placement around scheduled shared resources.'),
                'diagnostics': [
                    {
                        'kind': 'room', 'title': f'Review {name} rooms and labs',
                        'message': 'Add compatible capacity or confirm that room types and capacities match its courses.',
                        'path': '/administration#academic-scheduling', 'editor': 'room',
                    },
                    {
                        'kind': 'teacher', 'title': f'Review {name} teacher assignments',
                        'message': 'Add or reassign qualified teachers when shared faculty are already occupied.',
                        'path': '/administration#academic-scheduling', 'editor': 'teacher',
                    },
                    {
                        'kind': 'semester', 'title': f'Review {name} active teaching days',
                        'message': 'Add active weekdays or extend the institution teaching day when the weekly load is too dense.',
                        'path': '/semester-scheduling',
                    },
                ],
            }
        combined_sessions.extend(result['sessions'])

    combined_sessions = _prefer_home_rooms(data, combined_sessions)
    return {
        # Department-level optimality does not prove global optimality for the
        # ordered decomposed plan, even when every subproblem reports OPTIMAL.
        'status': 'FEASIBLE',
        'sessions': combined_sessions,
        'phase': 'decomposed',
        'home_sessions': sum(not session.get('borrowed', False) for session in combined_sessions),
        'wall_time': monotonic() - started,
        'optimization_status': 'SKIPPED_LARGE_SNAPSHOT',
        'relaxed_constraints': [
            *(['section_idle_gap'] if data['config'].get('max_section_idle_minutes') is not None
               and data['config'].get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale') == 'relax_at_scale'
               else []),
        ],
    }


def _generate_large_department(data, budget, started):
    """Schedule a large organization one batch at a time with bounded repair."""
    def batch_load(batch_id):
        scoped = deepcopy(data)
        scoped['courses'] = [course for course in data['courses'] if course['batch'] == batch_id]
        return _estimated_session_count(scoped)

    available_batch_ids = {course['batch'] for course in data['courses']}
    teacher_batches = {}
    for course in data['courses']:
        teacher_batches.setdefault(course['teacher'], set()).add(course['batch'])

    def teacher_contention(batch_id):
        teachers = {course['teacher'] for course in data['courses'] if course['batch'] == batch_id}
        return sum(len(teacher_batches[teacher]) - 1 for teacher in teachers)

    # "pressure" protects the largest/high-contention batches first with a
    # seeded tie-break; "rotate" deliberately rotates the load order so CP-SAT
    # gets a materially different reservation topology instead of repeating one
    # greedy failure. Without an explicit order the attempt number decides.
    attempt = int(data['config'].get('generation_attempt', 1))
    order = data['config'].get('batch_order') or (
        'pressure' if attempt == 2 else 'rotate' if attempt > 2 else 'load')
    base_order = sorted(available_batch_ids, key=lambda batch_id: (-batch_load(batch_id), str(batch_id)))
    if order == 'pressure':
        variation = random.Random(int(data['config'].get('generation_seed', 0)))
        tie_break = {batch_id: variation.random() for batch_id in sorted(available_batch_ids)}
        batch_ids = sorted(
            available_batch_ids,
            key=lambda batch_id: (-batch_load(batch_id), -teacher_contention(batch_id), tie_break[batch_id]),
        )
    elif order == 'rotate' and len(base_order) > 1:
        seed = int(data['config'].get('generation_seed', 0))
        offset = 1 + (seed % (len(base_order) - 1))
        batch_ids = base_order[offset:] + base_order[:offset]
    else:
        batch_ids = base_order
    combined_sessions = []
    scheduled_order = []
    scheduled_sessions = {}
    course_batches = {course['id']: course['batch'] for course in data['courses']}
    batch_teachers = {
        batch_id: {course['teacher'] for course in data['courses'] if course['batch'] == batch_id}
        for batch_id in batch_ids
    }
    batch_loads = {batch_id: batch_load(batch_id) for batch_id in batch_ids}
    relaxed_constraints = set()
    for index, batch_id in enumerate(batch_ids):
        remaining = budget - (monotonic() - started)
        if remaining <= 0:
            return {
                'status': 'UNKNOWN', 'sessions': [], 'phase': 'decomposed-batches',
                'error': 'Department generation reached its time limit before every semester was scheduled.',
            }
        scoped = deepcopy(data)
        scoped['batches'] = [batch for batch in data['batches'] if batch['id'] == batch_id]
        scoped['sections'] = [section for section in data['sections'] if section['batch_id'] == batch_id]
        scoped['courses'] = [course for course in data['courses'] if course['batch'] == batch_id]
        scoped['blocked_sessions'] = [*data.get('blocked_sessions', []), *combined_sessions]
        # Half of what is left stays available for the bounded repair below;
        # the first semester has nothing earlier to repair against.
        scoped['config']['time_limit_sec'] = _subproblem_limit(
            remaining, len(batch_ids) - index - 1, share=0.5 if scheduled_order else 1.0)
        scoped['config']['feasibility_only'] = True
        scoped['config']['first_feasible'] = True
        idle_mode = scoped['config'].get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale')
        if idle_mode != 'hard':
            scoped['config'].pop('max_section_idle_minutes', None)
        result = solve(scoped)
        alone_infeasible = result['status'] == 'INFEASIBLE' and not scoped['blocked_sessions']
        if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
            shared_teacher_batches = [
                item for item in scheduled_order
                if batch_teachers[item] & batch_teachers[batch_id]
            ]
            # Bound repair size so transitive organization-wide faculty chains
            # do not recreate the full monolithic model.
            repair_previous = shared_teacher_batches[-3:] or scheduled_order[-2:]
            repair_ids = [*repair_previous, batch_id]
            repair_remaining = budget - (monotonic() - started)
            future_ids = batch_ids[index + 1:]
            repair_weight = sum(batch_loads[item] + 5 for item in repair_ids)
            future_weight = sum(batch_loads[item] + 5 for item in future_ids)
            repair_budget = (
                repair_remaining * repair_weight / (repair_weight + future_weight)
                if repair_remaining > 0 and repair_weight + future_weight > 0 else 0
            )
            if repair_previous and repair_budget >= 1.0:
                repair_set = set(repair_ids)
                repair = deepcopy(data)
                repair['batches'] = [item for item in data['batches'] if item['id'] in repair_set]
                repair['sections'] = [item for item in data['sections'] if item['batch_id'] in repair_set]
                repair['courses'] = [item for item in data['courses'] if item['batch'] in repair_set]
                repair['blocked_sessions'] = [
                    *data.get('blocked_sessions', []),
                    *(session for item in scheduled_order if item not in repair_set
                      for session in scheduled_sessions[item]),
                ]
                repair['config']['time_limit_sec'] = repair_budget
                repair['config']['feasibility_only'] = True
                repair['config']['first_feasible'] = True
                repair['config'].pop('max_section_idle_minutes', None)
                repaired = solve(repair)
                if repaired['status'] in ('OPTIMAL', 'FEASIBLE'):
                    by_batch = {item: [] for item in repair_ids}
                    for session in repaired['sessions']:
                        session_batch = course_batches[session['course']]
                        by_batch[session_batch].append(session)
                    for item in repair_previous:
                        scheduled_sessions[item] = by_batch[item]
                    scheduled_order.append(batch_id)
                    scheduled_sessions[batch_id] = by_batch[batch_id]
                    combined_sessions = [
                        session for item in scheduled_order for session in scheduled_sessions[item]
                    ]
                    relaxed_constraints.update(repaired.get('relaxed_constraints', []))
                    continue
                result = repaired
            batch = next(item for item in data['batches'] if item['id'] == batch_id)
            department = next(item for item in data['departments'] if item['id'] == batch['dept'])
            department_name = department.get('name') or department.get('code') or batch['dept']
            target = f"{department_name} {batch.get('semester') or batch_id}"
            timed_out = result['status'] == 'UNKNOWN'
            if alone_infeasible:
                return {
                    **result, 'status': 'INFEASIBLE', 'sessions': [], 'phase': 'decomposed-batches',
                    'proven_infeasible': True,
                    'error': (f'{target} cannot be scheduled even with nothing else in the timetable. '
                              'Review its weekly hours, teachers and active days, or relax a strict rule '
                              'such as the student idle-gap or daily-minimum rule.'),
                }
            return {
                **result, 'sessions': [], 'phase': 'decomposed-batches',
                'error': (
                    f'{target} search reached its time limit while fitting around '
                    'earlier semester reservations; infeasibility was not proven.'
                    if timed_out else
                    f'{target} has no feasible placement around earlier semester '
                    'reservations in this generation order.'
                ),
            }
        scheduled_order.append(batch_id)
        scheduled_sessions[batch_id] = result['sessions']
        combined_sessions.extend(result['sessions'])
        relaxed_constraints.update(result.get('relaxed_constraints', []))

    relaxed = sorted(relaxed_constraints | ({'section_idle_gap'}
        if data['config'].get('max_section_idle_minutes') is not None
        and data['config'].get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale') == 'relax_at_scale'
        else set()))
    draft = _prefer_home_rooms(data, combined_sessions)
    final, quality = draft, None
    # A minimal-change re-solve turns the pass off: soft goals must not move
    # classes that could have stayed where they are (FR-TIMETABLE-STABILITY-001).
    improved, summary = (_improve_batches(data, scheduled_order, scheduled_sessions, budget, started)
                         if data['config'].get('quality_pass', True) else (scheduled_sessions, None))
    if summary:
        quality = {**summary, 'before': _quality_counts(data, draft)}
        candidate = _prefer_home_rooms(data, [session for item in scheduled_order for session in improved[item]])
        # A quality pass must never cost the valid timetable: re-check the whole
        # result and keep the draft if anything fails.
        if summary['semesters_improved'] and not validate_solution(
                data, {'status': 'FEASIBLE', 'sessions': candidate, 'relaxed_constraints': relaxed}):
            final = candidate
        else:
            quality['semesters_improved'] = 0
        quality['after'] = _quality_counts(data, final)

    return {
        'status': 'FEASIBLE', 'sessions': final, 'phase': 'decomposed-batches',
        'home_sessions': sum(not session.get('borrowed', False) for session in final),
        'wall_time': monotonic() - started,
        'optimization_status': 'SEMESTER_IMPROVEMENT' if quality else 'SKIPPED_LARGE_SNAPSHOT',
        'quality': quality,
        'relaxed_constraints': relaxed,
    }


def prepare_snapshot(payload):
    data = deepcopy(payload)
    indexes = {}
    for kind in ('departments', 'teachers', 'rooms', 'batches', 'sections', 'courses'):
        rows = data[kind]
        indexes[kind] = {row['id']: row for row in rows}
        if len(indexes[kind]) != len(rows):
            raise ValueError(f'Duplicate {kind} identifiers.')
    depts = indexes['departments']
    for kind, field in (('teachers', 'home_dept'), ('rooms', 'dept'), ('batches', 'dept')):
        if any(row[field] not in depts for row in data[kind]):
            raise ValueError(f'Unknown owning department in {kind}.')
    tick_minutes = int(data['config']['tick_minutes'])
    day_start = _time_minutes(data['config']['day_start_time'])
    day_end = _time_minutes(data['config']['day_end_time'])
    break_start = _time_minutes(data['config']['break_start_time'])
    break_end = _time_minutes(data['config']['break_end_time'])
    working_days = data['config'].get('working_days')
    if tick_minutes != 30:
        raise ValueError('Timetable generation currently requires 30-minute slots.')
    if not isinstance(working_days, list) or not 1 <= len(working_days) <= 7 \
            or len(set(working_days)) != len(working_days):
        raise ValueError('Working days must contain between one and seven unique day names.')
    if not day_start < break_start < break_end < day_end:
        raise ValueError('Daily times must follow start < break start < break end < end.')
    if any(value % tick_minutes for value in (day_start, day_end, break_start, break_end)):
        raise ValueError('Teaching-day and break times must align with 30-minute slot boundaries.')
    modes = data['config'].get('constraint_modes', {})
    if modes.get('section_daily_minimum', 'soft') not in ('soft', 'hard'):
        raise ValueError('Section daily minimum mode must be soft or hard.')
    if modes.get('section_idle_gap', 'relax_at_scale') not in ('hard', 'relax_at_scale', 'off'):
        raise ValueError('Section idle-gap mode must be hard, relax_at_scale, or off.')
    if float(data['config'].get('walking_speed_m_per_min', 0)) <= 0 \
            or float(data['config'].get('max_borrow_distance_m', -1)) < 0:
        raise ValueError('Walking speed must be positive and borrowing distance cannot be negative.')
    if not 1 <= int(data['config'].get('num_workers', 0)) <= 64:
        raise ValueError('Solver workers must be between 1 and 64.')
    for teacher in data['teachers']:
        if teacher.get('max_daily_ticks') is not None and int(teacher['max_daily_ticks']) <= 0:
            raise ValueError('Every teacher must have a positive daily teaching limit.')
        start = teacher.get('preferred_start_time')
        end = teacher.get('preferred_end_time')
        priority = teacher.get('preference_priority', 'low')
        if bool(start) != bool(end):
            raise ValueError('Teacher preferences require both a start and end time.')
        if priority not in ('low', 'medium', 'high', 'maximum'):
            raise ValueError('Teacher preference priority must be low, medium, high, or maximum.')
        if start:
            start_minutes, end_minutes = _time_minutes(start), _time_minutes(end)
            if not day_start <= start_minutes < end_minutes <= day_end \
                    or start_minutes % tick_minutes or end_minutes % tick_minutes:
                raise ValueError('Teacher preference windows must use timetable boundaries inside the teaching day.')
    for section in data['sections']:
        if section['batch_id'] not in indexes['batches']:
            raise ValueError('Section references an unknown batch.')
        if section.get('student_count') is not None and int(section['student_count']) <= 0:
            raise ValueError('Section student counts must be positive.')
    for batch in data['batches']:
        if not any(s['batch_id'] == batch['id'] for s in data['sections']):
            section_id = f"{batch['id']}:A"
            if section_id in indexes['sections']:
                raise ValueError('Default Section A identifier conflicts with another section.')
            data['sections'].append({'id': section_id, 'batch_id': batch['id'], 'name': 'A'})
    configured_days = len(data['config']['working_days'])
    for batch in data['batches']:
        active_days = batch.get('active_days', list(range(configured_days)))
        if not active_days or len(set(active_days)) != len(active_days) or any(
            not isinstance(day, int) or day < 0 or day >= configured_days for day in active_days
        ):
            raise ValueError('Batch active days must be unique configured weekday indexes.')
        batch['active_days'] = active_days
    # Semester active days restrict students, not the organization's room
    # calendar. Keep the owner's teaching footprint only as a borrowing
    # preference; rooms remain eligible on all configured working days.
    owner_active_days = {
        department_id: sorted({
            day for batch in data['batches'] if batch['dept'] == department_id
            for day in batch['active_days']
        })
        for department_id in depts
    }
    for room in data['rooms']:
        if room.get('type') not in ('lecture', 'lab'):
            raise ValueError('Room type must be lecture or lab.')
        if room.get('capacity') is not None and int(room['capacity']) <= 0:
            raise ValueError('Room capacity must be positive.')
        room.setdefault('owner_active_days', owner_active_days.get(room['dept'], []))
    # The authenticated gateway is authoritative for this flag. Missing values
    # remain restrictive for backward compatibility and direct/manual callers.
    data['enforce_ownership'] = bool(data.get('enforce_ownership', True))
    for course in data['courses']:
        batch = indexes['batches'].get(course['batch'])
        teacher = indexes['teachers'].get(course['teacher'])
        if not batch or not teacher:
            raise ValueError('Every course needs a valid batch and assigned teacher.')
        if course.get('req_room_type') not in ('lecture', 'lab'):
            raise ValueError('Course room type must be lecture or lab.')
        if course.get('sections') is not None and not course['sections']:
            raise ValueError('A course section selection cannot be empty.')
        approved_id = course.get('source_course_id', course['id'])
        if teacher['home_dept'] != batch['dept'] and approved_id not in teacher.get('approved_course_ids', []):
            raise ValueError('Cross-department teacher assignment requires owner approval.')
        session_hours = float(course.get('session_hours') or (3 if course['req_room_type'] == 'lab' else 1.5 if course['credit_hours'] == 3 else course['credit_hours']))
        sessions_per_week = course.get('sessions_per_week', 2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1)
        if session_hours not in (0.5, 1, 1.5, 2, 2.5, 3) or type(sessions_per_week) is not int or not 1 <= sessions_per_week <= 7:
            raise ValueError('Unsupported session duration or weekly frequency; review before generation.')
        if not any(r['type'] == course['req_room_type'] and
                   (not data['enforce_ownership'] or r['dept'] == batch['dept']
                    or batch['dept'] in r.get('allowed_departments', []))
                   for r in data['rooms']):
            if data['enforce_ownership']:
                raise ValueError('No owned or explicitly shared room matches a course.')
            raise ValueError('No organization room matches a course.')
    if not data['courses']:
        raise ValueError('Assign courses before generating a timetable.')
    expanded_sessions = _estimated_session_count(data)
    if expanded_sessions > MAX_EXPANDED_SESSIONS:
        raise ValueError(
            f'Timetable expands to {expanded_sessions} weekly sessions; the service limit is '
            f'{MAX_EXPANDED_SESSIONS}. Split the generation scope or raise the reviewed deployment quota.'
        )
    room_counts = {
        room_type: sum(room['type'] == room_type for room in data['rooms'])
        for room_type in ('lecture', 'lab')
    }
    section_counts = {}
    for section in data['sections']:
        section_counts[section['batch_id']] = section_counts.get(section['batch_id'], 0) + 1
    def course_session_count(course):
        selected_sections = course.get('sections')
        groups = 1 if course.get('is_merged') else (
            len(selected_sections) if selected_sections is not None else section_counts.get(course['batch'], 0)
        )
        frequency = int(course.get('sessions_per_week') or (
            2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1
        ))
        return groups * frequency
    candidate_allocations = sum(
        course_session_count(course) * room_counts[course['req_room_type']]
        for course in data['courses']
    )
    if candidate_allocations > MAX_ROOM_ASSIGNMENT_CANDIDATES:
        raise ValueError(
            f'Timetable creates approximately {candidate_allocations} room assignment choices; the service limit is '
            f'{MAX_ROOM_ASSIGNMENT_CANDIDATES}. Split the scope or raise the reviewed deployment quota.'
        )
    return data


def _time_minutes(value):
    try:
        hour, minute = (int(part) for part in str(value).split(':'))
    except (TypeError, ValueError):
        raise ValueError('Timetable times must use 24-hour HH:MM values.') from None
    if hour not in range(24) or minute not in range(60):
        raise ValueError('Timetable times must use 24-hour HH:MM values.')
    return hour * 60 + minute


def generate_home_first(payload):
    data = prepare_snapshot(payload)
    teachers = {t['id']: t for t in data['teachers']}
    batches = {b['id']: b for b in data['batches']}
    home_courses = [c for c in data['courses']
                    if teachers[c['teacher']]['home_dept'] == batches[c['batch']]['dept']
                    and any(r['dept'] == batches[c['batch']]['dept'] and
                            r['type'] == c['req_room_type'] for r in data['rooms'])]
    started = monotonic()
    budget = float(data['config']['time_limit_sec'])
    # One attempt may receive up to 140/300 of the largest (60-minute) budget.
    if not 0 < budget <= MAX_ATTEMPT_BUDGET_SECONDS:
        raise ValueError(f'Solver time budget must be between 0 and {MAX_ATTEMPT_BUDGET_SECONDS} seconds.')
    if len({batches[course['batch']]['dept'] for course in data['courses']}) > 1 \
            and _estimated_session_count(data) >= DECOMPOSE_AFTER_SESSIONS:
        # Institution-wide semester decomposition first (see
        # ORGANIZATION_LEVEL_ATTEMPT); department-level home-first planning is
        # a fallback with a different reservation structure.
        attempt = int(data['config'].get('generation_attempt', 1))
        if attempt == ORGANIZATION_LEVEL_ATTEMPT:
            return _generate_large_organization(data, budget, started)
        data['config']['batch_order'] = 'pressure' if attempt < ORGANIZATION_LEVEL_ATTEMPT else 'rotate'
        return _generate_large_department(data, budget, started)
    if len({course['batch'] for course in data['courses']}) > 1 \
            and _estimated_session_count(data) >= DECOMPOSE_DEPARTMENT_AFTER_SESSIONS:
        return _generate_large_department(data, budget, started)
    home = deepcopy(data)
    home['home_only'] = True
    home['courses'] = home_courses
    partial_home_model = len(home_courses) != len(data['courses'])
    home['config']['time_limit_sec'] = budget / 3 if partial_home_model else budget
    if partial_home_model:
        # The active-day density policy describes the completed timetable. A
        # home-only subset can legitimately contain fewer than the required
        # sessions per day because shared labs and visiting-teacher courses are
        # added during the second phase.
        home['config']['min_sessions_per_active_day'] = 0
    result = solve(home) if home_courses else {'status': 'OPTIMAL', 'sessions': []}
    if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
        if partial_home_model:
            # Failure of a reduced model does not prove that the complete model
            # is infeasible. Shared rooms may also relieve native room pressure.
            data['config']['time_limit_sec'] = max(0.001, budget - (monotonic() - started))
            fallback = solve(data)
            if fallback['status'] not in ('OPTIMAL', 'FEASIBLE'):
                return {**fallback, 'sessions': [], 'phase': 'shared',
                        'error': 'Owned and approved borrowed resources still cannot fit all sessions. Review semester '
                                 'active days, teacher daily limits, room/lab capacities, and the teaching-day length.'}
            return {**fallback, 'phase': 'shared', 'home_sessions': 0}
        # Native rooms can be insufficient even though approved borrowing makes
        # the complete timetable feasible. Fall back to the full model instead
        # of incorrectly failing the job during the home-only optimization.
        has_approved_borrowing = any(
            room['dept'] != batches[course['batch']]['dept']
            and room['type'] == course['req_room_type']
            and (not data['enforce_ownership']
                 or batches[course['batch']]['dept'] in room.get('allowed_departments', []))
            for course in home_courses for room in data['rooms']
        )
        if not has_approved_borrowing:
            return {**result, 'sessions': [], 'phase': 'home',
                    'error': 'Home-department sessions do not fit. Add active days, extend the teaching day, '
                             'reduce teacher workload, or approve suitable rooms/labs for borrowing.'}
        data['config']['time_limit_sec'] = max(0.001, budget - (monotonic() - started))
        fallback = solve(data)
        if fallback['status'] not in ('OPTIMAL', 'FEASIBLE'):
            return {**fallback, 'sessions': [], 'phase': 'shared',
                    'error': 'Owned and approved borrowed resources still cannot fit all sessions. Review semester '
                             'active days, teacher daily limits, room/lab capacities, and the teaching-day length.'}
        return {**fallback, 'phase': 'shared', 'home_sessions': 0}
    if not partial_home_model:
        return {**result, 'phase': 'home', 'home_sessions': len(result['sessions'])}
    # Re-solve the full snapshot, preserving every first-stage placement exactly.
    data['pinned_sessions'] = result['sessions']
    # Reserve half of the remaining budget for an unpinned global retry. A
    # locally good home placement can block a feasible complete timetable.
    remaining = max(0.002, budget - (monotonic() - started))
    data['config']['time_limit_sec'] = remaining / 2
    final = solve(data)
    if final['status'] not in ('OPTIMAL', 'FEASIBLE'):
        data.pop('pinned_sessions', None)
        data['config']['time_limit_sec'] = max(0.001, budget - (monotonic() - started))
        global_retry = solve(data)
        if global_retry['status'] not in ('OPTIMAL', 'FEASIBLE'):
            return {**global_retry, 'sessions': [], 'phase': 'shared',
                    'error': 'Owned and approved borrowed resources still cannot fit all sessions. Review semester '
                             'active days, teacher daily limits, room/lab capacities, and the teaching-day length.'}
        return {**global_retry, 'phase': 'shared', 'home_sessions': 0}
    return {**final, 'phase': 'shared', 'home_sessions': len(result['sessions'])}
