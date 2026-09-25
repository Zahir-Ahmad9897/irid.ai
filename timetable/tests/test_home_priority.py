from copy import deepcopy

import pytest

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


def test_explicit_sections_are_preserved(snapshot):
    snapshot['sections'] = [{'id': f'section{x}', 'batch_id': 'batchA', 'name': x} for x in ('A', 'B', 'C')]
    result = generate_home_first(snapshot)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert {tuple(s['sections']) for s in result['sessions']} == {('sectionA',), ('sectionB',), ('sectionC',)}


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
