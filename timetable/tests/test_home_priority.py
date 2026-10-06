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
    snapshot['sections'] = [{'id': 'sectionA', 'batch_id': 'batchA', 'name': 'A'}]
    snapshot['courses'][0].update({'credit_hours': 1, 'sections': ['sectionA']})

    result = generate_home_first(snapshot)

    assert result['status'] == 'INFEASIBLE'
