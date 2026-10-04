"""Home-first draft policy for a trusted, organization-wide resource snapshot.

This is not an authorization boundary. The caller must resolve approved grants
and the complete planning scope from PostgreSQL, never from browser assertions.
"""
from copy import deepcopy
from time import monotonic

from timetable.solver import solve


DECOMPOSE_AFTER_SESSIONS = 200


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

    ordered_departments = sorted(course_departments, key=department_load, reverse=True)
    combined_sessions = []
    for index, department_id in enumerate(ordered_departments):
        elapsed = monotonic() - started
        remaining = budget - elapsed
        departments_left = len(ordered_departments) - index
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
        scoped['config']['time_limit_sec'] = max(0.001, remaining / departments_left)
        result = generate_home_first(scoped)
        if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
            name = department_names.get(department_id, department_id)
            return {
                **result, 'sessions': [], 'phase': 'decomposed',
                'error': f'{name} could not be placed around previously scheduled shared resources. '
                         'Try generation again or review its shared teachers and rooms.',
            }
        combined_sessions.extend(result['sessions'])

    return {
        # Department-level optimality does not prove global optimality for the
        # ordered decomposed plan, even when every subproblem reports OPTIMAL.
        'status': 'FEASIBLE',
        'sessions': combined_sessions,
        'phase': 'decomposed',
        'home_sessions': sum(not session.get('borrowed', False) for session in combined_sessions),
        'wall_time': monotonic() - started,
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
    for section in data['sections']:
        if section['batch_id'] not in indexes['batches']:
            raise ValueError('Section references an unknown batch.')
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
    for course in data['courses']:
        batch = indexes['batches'].get(course['batch'])
        teacher = indexes['teachers'].get(course['teacher'])
        if not batch or not teacher:
            raise ValueError('Every course needs a valid batch and assigned teacher.')
        approved_id = course.get('source_course_id', course['id'])
        if teacher['home_dept'] != batch['dept'] and approved_id not in teacher.get('approved_course_ids', []):
            raise ValueError('Cross-department teacher assignment requires owner approval.')
        session_hours = float(course.get('session_hours') or (3 if course['req_room_type'] == 'lab' else 1.5 if course['credit_hours'] == 3 else course['credit_hours']))
        sessions_per_week = int(course.get('sessions_per_week') or (2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1))
        if session_hours not in (0.5, 1, 1.5, 2, 2.5, 3) or not 1 <= sessions_per_week <= 5:
            raise ValueError('Unsupported session duration or weekly frequency; review before generation.')
        if not any(r['type'] == course['req_room_type'] and
                   (r['dept'] == batch['dept'] or batch['dept'] in r.get('allowed_departments', []))
                   for r in data['rooms']):
            raise ValueError('No owned or explicitly shared room matches a course.')
    if not data['courses']:
        raise ValueError('Assign courses before generating a timetable.')
    data['enforce_ownership'] = True
    return data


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
    if not 0 < budget <= 300:
        raise ValueError('Solver time budget must be between 0 and 300 seconds.')
    if len({batches[course['batch']]['dept'] for course in data['courses']}) > 1 \
            and _estimated_session_count(data) >= DECOMPOSE_AFTER_SESSIONS:
        return _generate_large_organization(data, budget, started)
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
            and batches[course['batch']]['dept'] in room.get('allowed_departments', [])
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
