from copy import deepcopy

import pytest

from timetable import home_priority
from timetable.home_priority import generate_home_first, prepare_snapshot


@pytest.fixture
def snapshot():
    return {
        'config': {'tick_minutes': 30, 'day_start_time': '08:00', 'day_end_time': '16:00',
                   'break_start_time': '12:00', 'break_end_time': '13:00',
                   'working_days': ['Mon', 'Tue'], 'min_sessions_per_active_day': 1,
                   'walking_speed_m_per_min': 80, 'max_borrow_distance_m': 1000,
                   'weights': {'teacher_gaps': 2, 'borrowed_room_dist': 1},
                   'time_limit_sec': 30, 'num_workers': 1},
        'departments': [{'id': d, 'x': 0, 'y': 0} for d in ('A', 'B')],
        'teachers': [{'id': 'teacher', 'home_dept': 'A', 'max_daily_ticks': 10}],
        'rooms': [{'id': 'roomA', 'dept': 'A', 'type': 'lecture'},
                  {'id': 'roomB', 'dept': 'B', 'type': 'lecture'}],
        'batches': [{'id': 'batchA', 'dept': 'A'}, {'id': 'batchB', 'dept': 'B'}],
        'sections': [],
        'courses': [{'id': 'courseA', 'batch': 'batchA', 'teacher': 'teacher',
                     'credit_hours': 2, 'req_room_type': 'lecture'}],
    }


def test_home_room_improvement_moves_only_when_compatible_and_free(snapshot):
    data = prepare_snapshot(snapshot)
    borrowed = {
        'course': 'courseA', 'sections': ['batchA:A'], 'occurrence': 0,
        'day': 0, 'start_tick': 0, 'length': 4, 'teacher': 'teacher',
        'room': 'roomB', 'borrowed': True,
    }

    improved = home_priority._prefer_home_rooms(data, [borrowed])

    assert improved[0]['room'] == 'roomA'
    assert improved[0]['borrowed'] is False


def test_home_room_improvement_preserves_an_overlapping_reservation(snapshot):
    data = prepare_snapshot(snapshot)
    borrowed = {
        'course': 'courseA', 'sections': ['batchA:A'], 'occurrence': 0,
        'day': 0, 'start_tick': 0, 'length': 4, 'teacher': 'teacher',
        'room': 'roomB', 'borrowed': True,
    }
    data['blocked_sessions'] = [{
        'day': 0, 'start_tick': 1, 'length': 2, 'teacher': 'other', 'room': 'roomA',
    }]

    improved = home_priority._prefer_home_rooms(data, [borrowed])

    assert improved[0]['room'] == 'roomB'
    assert improved[0]['borrowed'] is True


def add_shared_course(data):
    data['courses'].append({**data['courses'][0], 'id': 'courseB', 'batch': 'batchB'})


def test_defaults_and_no_mutation(snapshot):
    original = deepcopy(snapshot)
    prepared = prepare_snapshot(snapshot)
    assert [s['name'] for s in prepared['sections']] == ['A', 'A']
    assert snapshot == original


def test_unapproved_teacher_rejected(snapshot):
    add_shared_course(snapshot)
    with pytest.raises(ValueError, match='owner approval'):
        generate_home_first(snapshot)


def test_unapproved_room_rejected(snapshot):
    snapshot['rooms'] = [snapshot['rooms'][1]]
    with pytest.raises(ValueError, match='explicitly shared room'):
        generate_home_first(snapshot)


def test_home_room_preferred_even_at_zero_distance(snapshot):
    snapshot['rooms'][1]['allowed_departments'] = ['A']
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['sessions'] and all(s['room'] == 'roomA' for s in result['sessions'])


def test_organization_pool_can_borrow_without_room_grant_but_still_prefers_home(snapshot):
    snapshot['enforce_ownership'] = False
    first = generate_home_first(snapshot)
    assert first['status'] in ('OPTIMAL', 'FEASIBLE')
    assert all(session['room'] == 'roomA' for session in first['sessions'])

    snapshot['rooms'] = [snapshot['rooms'][1]]
    borrowed = generate_home_first(snapshot)
    assert borrowed['status'] in ('OPTIMAL', 'FEASIBLE')
    assert all(session['room'] == 'roomB' and session['borrowed'] for session in borrowed['sessions'])


@pytest.mark.parametrize('feasibility_only', [False, True])
def test_foreign_department_prefers_owner_inactive_friday_for_borrowing(snapshot, feasibility_only):
    snapshot['enforce_ownership'] = False
    snapshot['config'].update({
        'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        'generation_seed': 3,
        'feasibility_only': feasibility_only,
    })
    snapshot['batches'][0]['active_days'] = [0, 1, 2, 3]
    snapshot['batches'][1]['active_days'] = [0, 1, 2, 3, 4]
    snapshot['teachers'].append({'id': 'teacherB', 'home_dept': 'B', 'max_daily_ticks': 10})
    snapshot['sections'] = [
        {'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'},
        {'id': 'sectionB', 'batch_id': 'batchB', 'name': 'A'},
    ]
    snapshot['rooms'] = [{'id': 'roomA', 'dept': 'A', 'type': 'lecture', 'capacity': 60}]
    snapshot['courses'][0].update({'sections': ['sectionA'], 'session_hours': 2, 'sessions_per_week': 1})
    snapshot['courses'].append({
        'id': 'courseB', 'batch': 'batchB', 'teacher': 'teacherB', 'credit_hours': 2,
        'req_room_type': 'lecture', 'session_hours': 2, 'sessions_per_week': 1,
        'sections': ['sectionB'],
    })

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    own = next(session for session in result['sessions'] if session['course'] == 'courseA')
    borrowed = next(session for session in result['sessions'] if session['course'] == 'courseB')
    assert own['room'] == 'roomA' and not own['borrowed']
    assert borrowed['room'] == 'roomA' and borrowed['borrowed']
    assert borrowed['day'] == 4


def test_shared_teacher_does_not_displace_home(snapshot):
    first = generate_home_first(snapshot)
    add_shared_course(snapshot)
    snapshot['teachers'][0]['approved_course_ids'] = ['courseB']
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    own = [s for s in result['sessions'] if s['course'] == 'courseA']
    assert own == first['sessions']
    for a in result['sessions']:
        for b in result['sessions']:
            if a is not b and a['day'] == b['day']:
                assert a['start_tick'] + a['length'] <= b['start_tick'] or b['start_tick'] + b['length'] <= a['start_tick']


def test_infeasible_home_does_not_return_partial_success(snapshot):
    snapshot['teachers'][0]['max_daily_ticks'] = 1
    result = generate_home_first(snapshot)
    assert result['status'] == 'INFEASIBLE'
    assert result['sessions'] == []
    assert result['phase'] == 'home'


def test_unknown_batch_and_duplicate_ids_rejected(snapshot):
    snapshot['courses'][0]['batch'] = 'missing'
    with pytest.raises(ValueError, match='valid batch'):
        prepare_snapshot(snapshot)
    snapshot['courses'].append(snapshot['courses'][0])
    with pytest.raises(ValueError, match='Duplicate'):
        prepare_snapshot(snapshot)


def test_approved_room_is_only_used_in_second_phase(snapshot):
    snapshot['rooms'] = [snapshot['rooms'][1]]
    snapshot['rooms'][0]['allowed_departments'] = ['A']
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['phase'] == 'shared' and result['home_sessions'] == 0
    assert all(s['room'] == 'roomB' and s['borrowed'] for s in result['sessions'])


def test_native_room_overload_falls_back_to_approved_borrowing(snapshot):
    snapshot['config']['working_days'] = ['Mon']
    snapshot['rooms'][1]['allowed_departments'] = ['A']
    snapshot['teachers'].append({'id': 'teacher-2', 'home_dept': 'A', 'max_daily_ticks': 10})
    snapshot['sections'] = [
        {'id': f'section-{index}', 'batch_id': 'batchA', 'name': str(index)}
        for index in range(4)
    ]
    snapshot['courses'][0]['sections'] = [item['id'] for item in snapshot['sections'][:2]]
    snapshot['courses'].append({
        **snapshot['courses'][0], 'id': 'course-2', 'teacher': 'teacher-2',
        'sections': [item['id'] for item in snapshot['sections'][2:]],
    })

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['phase'] == 'shared'
    assert result['home_sessions'] == 0
    assert len(result['sessions']) == 4
    assert any(session['borrowed'] for session in result['sessions'])


def test_partial_home_phase_does_not_apply_completed_timetable_day_density(snapshot):
    snapshot['config'].update({
        'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        'day_end_time': '17:00',
        'break_start_time': '13:00',
        'break_end_time': '14:00',
        'min_sessions_per_active_day': 2,
        'preferred_sessions_per_active_day': 3,
    })
    snapshot['sections'] = [{'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'}]
    snapshot['teachers'].append({'id': 'lab-teacher', 'home_dept': 'A', 'max_daily_ticks': 10})
    snapshot['rooms'][1].update({'type': 'lab', 'allowed_departments': ['A']})
    snapshot['courses'][0].update({
        'session_hours': 1,
        'sessions_per_week': 5,
        'sections': ['sectionA'],
    })
    snapshot['courses'].append({
        'id': 'lab-course', 'batch': 'batchA', 'teacher': 'lab-teacher',
        'credit_hours': 1, 'req_room_type': 'lab', 'session_hours': 3,
        'sessions_per_week': 5, 'sections': ['sectionA'],
    })

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['phase'] == 'shared'
    assert result['home_sessions'] == 5
    assert len(result['sessions']) == 10
    assert {day: sum(item['day'] == day for item in result['sessions']) for day in range(5)} == {
        day: 2 for day in range(5)
    }


def test_incompatible_home_reservations_retry_the_unpinned_global_model(snapshot, monkeypatch):
    add_shared_course(snapshot)
    snapshot['teachers'][0]['approved_course_ids'] = ['courseB']
    calls = []

    def staged_solve(data):
        calls.append({
            'home_only': data.get('home_only', False),
            'pinned': bool(data.get('pinned_sessions')),
        })
        if len(calls) == 1:
            return {'status': 'FEASIBLE', 'sessions': [{
                'course': 'courseA', 'sections': ['batchA:A'], 'occurrence': 0,
                'day': 0, 'start_tick': 0, 'room': 'roomA', 'length': 4,
            }]}
        if len(calls) == 2:
            return {'status': 'INFEASIBLE', 'sessions': []}
        return {'status': 'FEASIBLE', 'sessions': [{'course': 'courseB'}]}

    monkeypatch.setattr(home_priority, 'solve', staged_solve)

    result = generate_home_first(snapshot)

    assert calls == [
        {'home_only': True, 'pinned': False},
        {'home_only': False, 'pinned': True},
        {'home_only': False, 'pinned': False},
    ]
    assert result['status'] == 'FEASIBLE'
    assert result['phase'] == 'shared'
    assert result['home_sessions'] == 0


def test_large_multi_department_generation_reserves_shared_resources_between_subproblems(snapshot, monkeypatch):
    add_shared_course(snapshot)
    snapshot['teachers'][0]['approved_course_ids'] = ['courseB']
    snapshot['config']['generation_attempt'] = home_priority.ORGANIZATION_LEVEL_ATTEMPT
    monkeypatch.setattr(home_priority, 'DECOMPOSE_AFTER_SESSIONS', 1)
    blocked_counts = []

    def department_solve(data):
        blocked_counts.append(len(data.get('blocked_sessions', [])))
        course = data['courses'][0]
        batch = next(item for item in data['batches'] if item['id'] == course['batch'])
        section = next(item for item in data['sections'] if item['batch_id'] == batch['id'])
        room = next(item for item in data['rooms'] if item['dept'] == batch['dept'])
        return {'status': 'OPTIMAL', 'sessions': [{
            'course': course['id'], 'sections': [section['id']], 'occurrence': 0,
            'day': 0, 'start_tick': 0, 'length': 4, 'teacher': course['teacher'],
            'room': room['id'], 'borrowed': False, 'cross_dept_teacher': batch['dept'] != 'A',
        }]}

    monkeypatch.setattr(home_priority, 'solve', department_solve)

    result = generate_home_first(snapshot)

    assert result['status'] == 'FEASIBLE'
    assert result['phase'] == 'decomposed'
    assert len(result['sessions']) == 2
    assert sorted(blocked_counts) == [0, 1]


def test_large_organization_schedules_department_with_no_home_capacity_first(snapshot, monkeypatch):
    snapshot['enforce_ownership'] = False
    snapshot['rooms'] = [{'id': 'labB', 'dept': 'B', 'type': 'lab', 'capacity': 60}]
    snapshot['teachers'].append({'id': 'teacherB', 'home_dept': 'B', 'max_daily_ticks': 10})
    snapshot['sections'] = [
        {'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'},
        {'id': 'sectionB', 'batch_id': 'batchB', 'name': 'A'},
    ]
    snapshot['courses'] = [
        {'id': 'courseA', 'batch': 'batchA', 'teacher': 'teacher', 'credit_hours': 1,
         'req_room_type': 'lab', 'session_hours': 3, 'sessions_per_week': 1, 'sections': ['sectionA']},
        {'id': 'courseB', 'batch': 'batchB', 'teacher': 'teacherB', 'credit_hours': 1,
         'req_room_type': 'lab', 'session_hours': 3, 'sessions_per_week': 1, 'sections': ['sectionB']},
    ]
    snapshot['config']['generation_attempt'] = home_priority.ORGANIZATION_LEVEL_ATTEMPT
    monkeypatch.setattr(home_priority, 'DECOMPOSE_AFTER_SESSIONS', 1)
    order = []

    def department_solve(data):
        course = data['courses'][0]
        batch = next(item for item in data['batches'] if item['id'] == course['batch'])
        order.append(batch['dept'])
        return {'status': 'OPTIMAL', 'sessions': [{
            'course': course['id'], 'sections': course['sections'], 'occurrence': 0,
            'day': len(order) - 1, 'start_tick': 0, 'length': 6,
            'teacher': course['teacher'], 'room': 'labB', 'borrowed': batch['dept'] != 'B',
        }]}

    monkeypatch.setattr(home_priority, 'solve', department_solve)

    result = generate_home_first(snapshot)

    assert result['status'] == 'FEASIBLE'
    assert order == ['A', 'B']


def test_large_organization_first_attempt_uses_semester_decomposition(snapshot, monkeypatch):
    """Measured: semester-at-a-time solved a 378-session organization in 187 s
    where department-at-a-time used 409 s and failed (see ORGANIZATION_LEVEL_ATTEMPT)."""
    snapshot['teachers'].append({'id': 'teacherB', 'home_dept': 'B', 'max_daily_ticks': 10})
    snapshot['sections'].append({'id': 'sectionB', 'batch_id': 'batchB', 'name': 'A'})
    snapshot['courses'].append({
        **snapshot['courses'][0], 'id': 'courseB', 'batch': 'batchB',
        'teacher': 'teacherB', 'sections': ['sectionB'],
    })
    monkeypatch.setattr(home_priority, 'DECOMPOSE_AFTER_SESSIONS', 1)
    observed = []

    def global_batches(data, budget, started):
        observed.append(data['config']['batch_order'])
        return {'status': 'FEASIBLE', 'sessions': [], 'phase': 'decomposed-batches'}

    monkeypatch.setattr(home_priority, '_generate_large_department', global_batches)
    monkeypatch.setattr(home_priority, '_generate_large_organization',
                        lambda data, budget, started: observed.append('department-level') or {
                            'status': 'FEASIBLE', 'sessions': [], 'phase': 'decomposed'})

    for attempt in (1, 2, 3, 4):
        snapshot['config']['generation_attempt'] = attempt
        generate_home_first(snapshot)

    assert observed == ['pressure', 'pressure', 'department-level', 'rotate']


def test_large_organization_retry_switches_to_global_batch_decomposition(snapshot, monkeypatch):
    snapshot['teachers'].append({'id': 'teacherB', 'home_dept': 'B', 'max_daily_ticks': 10})
    snapshot['sections'].append({'id': 'sectionB', 'batch_id': 'batchB', 'name': 'A'})
    snapshot['courses'].append({
        **snapshot['courses'][0], 'id': 'courseB', 'batch': 'batchB',
        'teacher': 'teacherB', 'sections': ['sectionB'],
    })
    snapshot['config'].update({'generation_attempt': 2, 'generation_seed': 19})
    monkeypatch.setattr(home_priority, 'DECOMPOSE_AFTER_SESSIONS', 1)
    observed = {}

    def global_batches(data, budget, started):
        observed['departments'] = {batch['dept'] for batch in data['batches']}
        return {'status': 'FEASIBLE', 'sessions': [], 'phase': 'decomposed-batches'}

    monkeypatch.setattr(home_priority, '_generate_large_department', global_batches)

    result = generate_home_first(snapshot)

    assert result['phase'] == 'decomposed-batches'
    assert observed['departments'] == {'A', 'B'}


def test_large_department_generation_reserves_resources_between_batches(snapshot, monkeypatch):
    second_batch = {'id': 'batchA2', 'dept': 'A'}
    snapshot['batches'].append(second_batch)
    snapshot['teachers'].append({'id': 'teacher2', 'home_dept': 'A', 'max_daily_ticks': 10})
    snapshot['sections'] = [
        {'id': 'sectionA1', 'batch_id': 'batchA', 'name': 'A'},
        {'id': 'sectionA2', 'batch_id': 'batchA2', 'name': 'A'},
    ]
    snapshot['courses'][0]['sections'] = ['sectionA1']
    snapshot['courses'].append({
        **snapshot['courses'][0], 'id': 'courseA2', 'batch': 'batchA2',
        'teacher': 'teacher2', 'sections': ['sectionA2'],
    })
    monkeypatch.setattr(home_priority, 'DECOMPOSE_DEPARTMENT_AFTER_SESSIONS', 1)
    blocked_counts = []
    feasibility_modes = []
    compactness_minima = []

    def batch_solve(data):
        if data.get('pinned_times'):
            return {'status': 'OPTIMAL', 'sessions': data['pinned_times']}
        blocked_counts.append(len(data.get('blocked_sessions', [])))
        feasibility_modes.append(data['config'].get('feasibility_only'))
        compactness_minima.append(data['config'].get('min_sessions_per_active_day'))
        course = data['courses'][0]
        section = data['sections'][0]
        return {'status': 'OPTIMAL', 'sessions': [{
            'course': course['id'], 'sections': [section['id']], 'occurrence': 0,
            'day': len(blocked_counts) - 1, 'start_tick': 0, 'length': 4,
            'teacher': course['teacher'], 'room': 'roomA', 'borrowed': False,
        }]}

    monkeypatch.setattr(home_priority, 'solve', batch_solve)

    result = generate_home_first(snapshot)

    assert result['status'] == 'FEASIBLE'
    assert result['phase'] == 'decomposed-batches'
    assert len(result['sessions']) == 2
    assert blocked_counts == [0, 1]
    assert feasibility_modes == [True, True]
    assert compactness_minima == [1, 1]


def test_large_department_groups_shared_teacher_semesters(snapshot, monkeypatch):
    snapshot['batches'].append({'id': 'batchA2', 'dept': 'A', 'semester': 'Second'})
    snapshot['sections'] = [
        {'id': 'sectionA1', 'batch_id': 'batchA', 'name': 'A'},
        {'id': 'sectionA2', 'batch_id': 'batchA2', 'name': 'A'},
    ]
    snapshot['courses'][0]['sections'] = ['sectionA1']
    snapshot['courses'].append({
        **snapshot['courses'][0], 'id': 'courseA2', 'batch': 'batchA2',
        'sections': ['sectionA2'],
    })
    monkeypatch.setattr(home_priority, 'DECOMPOSE_DEPARTMENT_AFTER_SESSIONS', 1)
    observed_scopes = []

    def repairing_solve(data):
        if data.get('pinned_times'):
            return {'status': 'OPTIMAL', 'sessions': data['pinned_times']}
        batch_ids = {course['batch'] for course in data['courses']}
        observed_scopes.append(batch_ids)
        if batch_ids == {'batchA2'} and data.get('blocked_sessions'):
            return {'status': 'INFEASIBLE', 'sessions': []}
        sessions = []
        for index, course in enumerate(data['courses']):
            sessions.append({
                'course': course['id'], 'sections': course['sections'], 'occurrence': 0,
                'day': index, 'start_tick': 0, 'length': 1,
                'teacher': course['teacher'], 'room': 'roomA', 'borrowed': False,
            })
        return {'status': 'OPTIMAL', 'sessions': sessions}

    monkeypatch.setattr(home_priority, 'solve', repairing_solve)

    result = generate_home_first(snapshot)

    assert result['status'] == 'FEASIBLE'
    assert len(result['sessions']) == 2
    assert {'batchA', 'batchA2'} in observed_scopes


def test_large_department_retry_changes_greedy_batch_order(snapshot, monkeypatch):
    snapshot['batches'].extend([
        {'id': 'batchA2', 'dept': 'A'},
        {'id': 'batchA3', 'dept': 'A'},
    ])
    snapshot['sections'] = [
        {'id': f'section{index}', 'batch_id': batch_id, 'name': 'A'}
        for index, batch_id in enumerate(('batchA', 'batchA2', 'batchA3'), start=1)
    ]
    snapshot['teachers'] = [
        {'id': f'teacher{index}', 'home_dept': 'A', 'max_daily_ticks': 10}
        for index in range(1, 4)
    ]
    snapshot['courses'] = [
        {
            **snapshot['courses'][0], 'id': f'course{index}', 'batch': batch_id,
            'teacher': f'teacher{index}', 'sections': [f'section{index}'],
        }
        for index, batch_id in enumerate(('batchA', 'batchA2', 'batchA3'), start=1)
    ]
    snapshot['config'].update({'generation_attempt': 2, 'generation_seed': 7})
    monkeypatch.setattr(home_priority, 'DECOMPOSE_DEPARTMENT_AFTER_SESSIONS', 1)
    order = []

    def batch_solve(data):
        course = data['courses'][0]
        order.append(course['batch'])
        return {'status': 'OPTIMAL', 'sessions': [{
            'course': course['id'], 'sections': course['sections'], 'occurrence': 0,
            'day': 0, 'start_tick': len(order) - 1, 'length': 1,
            'teacher': course['teacher'], 'room': 'roomA', 'borrowed': False,
        }]}

    monkeypatch.setattr(home_priority, 'solve', batch_solve)

    result = generate_home_first(snapshot)

    assert result['status'] == 'FEASIBLE'
    assert order != ['batchA', 'batchA2', 'batchA3']


def test_software_sized_department_generates_with_batch_fallback(snapshot):
    specs = {
        3: [(3, 'lecture', 't1'), (1, 'lab', 't2'), (3, 'lecture', 't3'),
            (1, 'lab', 't4'), (3, 'lecture', 't5'), (3, 'lecture', 't2'),
            (3, 'lecture', 't6')],
        5: [(3, 'lecture', 't7'), (2, 'lecture', 't8'), (1, 'lab', 't8'),
            (2, 'lecture', 't9'), (1, 'lab', 't9'), (3, 'lecture', 't10'),
            (3, 'lecture', 't11'), (3, 'lecture', 't12')],
        7: [(3, 'lecture', 't5'), (2, 'lecture', 't12'), (2, 'lecture', 't11'),
            (1, 'lab', 't13'), (2, 'lecture', 't5'), (1, 'lab', 't13'),
            (3, 'lecture', 't14')],
    }
    section_codes = {3: ('A', 'B'), 5: ('A', 'B'), 7: ('A',)}
    snapshot['config'].update({
        'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        'day_end_time': '16:00', 'break_start_time': '13:00', 'break_end_time': '14:00',
        'min_sessions_per_active_day': 2, 'preferred_sessions_per_active_day': 3,
        'max_section_idle_minutes': 60, 'time_limit_sec': 60, 'num_workers': 8,
    })
    snapshot['departments'] = [{'id': 'A', 'x': 0, 'y': 0}]
    snapshot['teachers'] = [
        {'id': teacher, 'home_dept': 'A', 'max_daily_ticks': 10}
        for teacher in {item[2] for rows in specs.values() for item in rows}
    ]
    snapshot['rooms'] = [
        *[{'id': f'lecture-{index}', 'dept': 'A', 'type': 'lecture', 'capacity': 60}
          for index in range(5)],
        *[{'id': f'lab-{index}', 'dept': 'A', 'type': 'lab', 'capacity': 30}
          for index in range(4)],
    ]
    snapshot['batches'] = [
        {'id': f'batch-{level}', 'dept': 'A', 'semester': str(level), 'active_days': list(range(5))}
        for level in specs
    ]
    snapshot['sections'] = [
        {'id': f'{level}-{code}', 'batch_id': f'batch-{level}', 'student_count': 1}
        for level, codes in section_codes.items() for code in codes
    ]
    snapshot['courses'] = []
    for level, rows in specs.items():
        for index, (credits, room_type, teacher) in enumerate(rows):
            snapshot['courses'].append({
                'id': f'{level}-{index}', 'batch': f'batch-{level}', 'teacher': teacher,
                'credit_hours': credits, 'req_room_type': room_type,
                'session_hours': 3 if room_type == 'lab' else (1.5 if credits == 3 else credits),
                'sessions_per_week': 1 if room_type == 'lab' else (2 if credits == 3 else 1),
                'sections': [f'{level}-{code}' for code in section_codes[level]],
            })

    result = generate_home_first(snapshot)

    assert result['status'] == 'FEASIBLE'
    assert result['phase'] == 'decomposed-batches'
    assert len(result['sessions']) == 57
    assert result['relaxed_constraints'] == ['section_idle_gap']


def test_explicit_sections_are_preserved(snapshot):
    snapshot['sections'] = [{'id': f'section{x}', 'batch_id': 'batchA', 'name': x} for x in ('A', 'B', 'C')]
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert {tuple(s['sections']) for s in result['sessions']} == {('sectionA',), ('sectionB',), ('sectionC',)}


def test_course_section_routing_and_three_hour_lab(snapshot):
    snapshot['sections'] = [{'id': f'section{x}', 'batch_id': 'batchA', 'name': x} for x in ('A', 'B')]
    snapshot['courses'][0].update({
        'credit_hours': 1,
        'req_room_type': 'lab',
        'sections': ['sectionB'],
    })
    snapshot['rooms'][0]['type'] = 'lab'
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert len(result['sessions']) == 1
    assert result['sessions'][0]['sections'] == ['sectionB']
    assert result['sessions'][0]['length'] == 6


def test_only_labs_use_the_three_hour_contact_block(snapshot):
    snapshot['courses'][0].update({
        'credit_hours': 1,
        'req_room_type': 'lecture',
    })
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert len(result['sessions']) == 1
    assert result['sessions'][0]['length'] == 2


def test_explicit_session_duration_and_frequency_are_scheduled(snapshot):
    snapshot['config']['working_days'] = ['Mon', 'Tue', 'Wed']
    snapshot['batches'][0]['active_days'] = [0, 2]
    snapshot['courses'][0].update({'session_hours': 1.5, 'sessions_per_week': 2})
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert len(result['sessions']) == 2
    assert {session['length'] for session in result['sessions']} == {3}
    assert {session['day'] for session in result['sessions']} == {0, 2}


def test_teacher_meets_the_same_section_only_once_per_day(snapshot):
    snapshot['sections'] = [{'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'}]
    snapshot['courses'][0]['sections'] = ['sectionA']
    snapshot['courses'].append({
        **snapshot['courses'][0],
        'id': 'courseB',
        'sections': ['sectionA'],
    })

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert len(result['sessions']) == 2
    assert len({session['day'] for session in result['sessions']}) == 2


def test_batch_sessions_stay_inside_its_configured_active_days(snapshot):
    snapshot['batches'][0]['active_days'] = [1]
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['sessions']
    assert {session['day'] for session in result['sessions']} == {1}


def test_invalid_batch_active_days_are_rejected(snapshot):
    snapshot['batches'][0]['active_days'] = [0, 0]
    with pytest.raises(ValueError, match='active days'):
        prepare_snapshot(snapshot)


def test_shared_phase_failure_is_not_a_completed_partial_timetable(snapshot):
    snapshot['config']['working_days'] = ['Mon']
    snapshot['teachers'][0]['max_daily_ticks'] = 4
    add_shared_course(snapshot)
    snapshot['teachers'][0]['approved_course_ids'] = ['courseB']
    result = generate_home_first(snapshot)
    assert result['status'] == 'INFEASIBLE' and result['phase'] == 'shared'
    assert result['sessions'] == []


def test_known_room_capacity_is_a_hard_constraint(snapshot):
    snapshot['sections'] = [{'id': 'A', 'batch_id': 'batchA', 'student_count': 40}]
    snapshot['rooms'][0]['capacity'] = 20
    result = generate_home_first(snapshot)
    assert result['status'] == 'INFEASIBLE'


def test_existing_shared_resource_reservations_are_hard_constraints(snapshot):
    snapshot['blocked_sessions'] = [{
        'day': 0, 'start_tick': 0, 'length': 10,
        'teacher': 'teacher', 'room': 'roomA',
    }]

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['sessions'][0]['day'] == 1


def test_existing_teacher_reservation_preserves_cross_department_travel_time(snapshot):
    snapshot['departments'][0].update({'x': 0, 'y': 0})
    snapshot['departments'][1].update({'x': 4800, 'y': 0})
    snapshot['blocked_sessions'] = [{
        'day': 0, 'start_tick': 4, 'length': 2,
        'teacher': 'teacher', 'room': 'roomB',
    }]

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    session = result['sessions'][0]
    if session['day'] == 0:
        assert session['start_tick'] + session['length'] + 2 <= 4 or session['start_tick'] >= 8


@pytest.mark.parametrize('morning_start', ['08:00', '08:30', '09:00', '09:30'])
def test_configurable_morning_start_preserves_break_and_end_of_day(snapshot, morning_start):
    snapshot['config'].update({
        'day_start_time': morning_start,
        'day_end_time': '17:00',
        'break_start_time': '13:00',
        'break_end_time': '14:00',
    })
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    start_minutes = int(morning_start[:2]) * 60 + int(morning_start[3:])
    for session in result['sessions']:
        begins = start_minutes + session['start_tick'] * 30
        ends = begins + session['length'] * 30
        assert ends <= 13 * 60 or begins >= 14 * 60
        assert ends <= 17 * 60


def test_lab_can_use_the_complete_two_to_five_afternoon_block(snapshot):
    snapshot['config'].update({
        'day_end_time': '17:00',
        'break_start_time': '13:00',
        'break_end_time': '14:00',
    })
    snapshot['courses'][0].update({'credit_hours': 1, 'req_room_type': 'lab'})
    snapshot['rooms'][0]['type'] = 'lab'
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['sessions'][0]['length'] == 6


def test_generation_seed_produces_a_different_valid_draft(snapshot):
    snapshot['config'].update({
        'day_end_time': '17:00',
        'break_start_time': '13:00',
        'break_end_time': '14:00',
        'generation_seed': 1,
    })
    first = generate_home_first(snapshot)
    snapshot['config']['generation_seed'] = 2
    second = generate_home_first(snapshot)
    assert first['status'] in ('OPTIMAL', 'FEASIBLE')
    assert second['status'] in ('OPTIMAL', 'FEASIBLE')
    first_placement = [(item['day'], item['start_tick'], item['room']) for item in first['sessions']]
    second_placement = [(item['day'], item['start_tick'], item['room']) for item in second['sessions']]
    assert first_placement != second_placement


def test_section_specific_secondary_course_uses_source_course_approval(snapshot):
    snapshot['teachers'][0]['home_dept'] = 'B'
    snapshot['teachers'][0]['approved_course_ids'] = ['courseA']
    snapshot['courses'][0]['id'] = 'courseA:sectionA'
    snapshot['courses'][0]['source_course_id'] = 'courseA'
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')


def test_every_used_section_day_has_at_least_two_sessions_and_prefers_three(snapshot):
    snapshot['config'].update({
        'min_sessions_per_active_day': 2,
        'preferred_sessions_per_active_day': 3,
    })
    snapshot['sections'] = [{'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'}]
    snapshot['teachers'] = [
        {'id': f'teacher-{index}', 'home_dept': 'A', 'max_daily_ticks': 16}
        for index in range(3)
    ]
    snapshot['courses'] = [
        {
            'id': f'course-{index}', 'batch': 'batchA',
            'teacher': f'teacher-{index % 3}', 'credit_hours': 1,
            'req_room_type': 'lecture', 'sections': ['sectionA'],
        }
        for index in range(6)
    ]

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    per_day = {day: sum(session['day'] == day for session in result['sessions']) for day in (0, 1)}
    assert per_day == {0: 3, 1: 3}


def test_available_weekdays_do_not_require_ten_sessions(snapshot):
    snapshot['config'].update({
        'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        'min_sessions_per_active_day': 2,
        'preferred_sessions_per_active_day': 3,
    })
    snapshot['sections'] = [{'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'}]
    snapshot['teachers'] = [
        {'id': f'teacher-{index}', 'home_dept': 'A', 'max_daily_ticks': 16}
        for index in range(3)
    ]
    snapshot['courses'] = [
        {
            'id': f'course-{index}', 'batch': 'batchA',
            'teacher': f'teacher-{index % 3}', 'credit_hours': 1,
            'req_room_type': 'lecture', 'sections': ['sectionA'],
        }
        for index in range(9)
    ]

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    per_used_day = [
        sum(session['day'] == day for session in result['sessions'])
        for day in range(5)
        if any(session['day'] == day for session in result['sessions'])
    ]
    assert sum(per_used_day) == 9
    assert all(count >= 2 for count in per_used_day)


def test_generation_rejects_a_one_class_active_day(snapshot):
    snapshot['config']['min_sessions_per_active_day'] = 2
    snapshot['config']['constraint_modes'] = {'section_daily_minimum': 'hard'}
    snapshot['sections'] = [{'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'}]
    snapshot['courses'][0].update({'credit_hours': 1, 'sections': ['sectionA']})

    result = generate_home_first(snapshot)

    assert result['status'] == 'INFEASIBLE'
