from copy import deepcopy

import pytest

from timetable import home_priority
from timetable.home_priority import prepare_snapshot
from timetable.solver import solve
from timetable.validator import validate_solution


def snapshot():
    return {
        'config': {
            'tick_minutes': 30, 'day_start_time': '08:00',
            'break_start_time': '13:00', 'break_end_time': '14:00', 'day_end_time': '17:00',
            'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
            'min_sessions_per_active_day': 2, 'preferred_sessions_per_active_day': 3,
            'constraint_modes': {'section_daily_minimum': 'soft', 'section_idle_gap': 'relax_at_scale'},
            'max_section_idle_minutes': 60,
            'walking_speed_m_per_min': 80, 'max_borrow_distance_m': 1500,
            'time_limit_sec': 10, 'num_workers': 2,
            'weights': {'borrowed_room_dist': 1, 'teacher_gaps': 0},
        },
        'departments': [{'id': 'd', 'x': 0, 'y': 0}],
        'teachers': [{'id': 't', 'home_dept': 'd', 'max_daily_ticks': 10}],
        'rooms': [{'id': 'r', 'dept': 'd', 'type': 'lecture', 'capacity': 40}],
        'batches': [{'id': 'b', 'dept': 'd', 'active_days': [0, 1, 2, 3]}],
        'sections': [{'id': 's', 'batch_id': 'b', 'student_count': 30}],
        'courses': [{
            'id': 'c', 'batch': 'b', 'teacher': 't', 'credit_hours': 3,
            'req_room_type': 'lecture', 'session_hours': 1.5, 'sessions_per_week': 2,
            'sections': ['s'],
        }],
        'enforce_ownership': True,
    }


def solved():
    data = prepare_snapshot(snapshot())
    result = solve(data)
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert validate_solution(data, result) == []
    return data, result


def test_independent_validator_accepts_complete_solver_output():
    solved()


def test_independent_validator_rejects_missing_session():
    data, result = solved()
    result['sessions'].pop()
    assert any('[COMPLETENESS]' in item for item in validate_solution(data, result))


def test_independent_validator_rejects_wrong_room_type_and_capacity():
    data, result = solved()
    data['rooms'][0].update({'type': 'lab', 'capacity': 1})
    violations = validate_solution(data, result)
    assert any('wrong room type' in item for item in violations)
    assert any('exceeds room capacity' in item for item in violations)


def test_independent_validator_rejects_inactive_day_and_collision():
    data, result = solved()
    broken = deepcopy(result)
    broken['sessions'][1]['day'] = 4
    broken['sessions'][1]['start_tick'] = broken['sessions'][0]['start_tick']
    assert any('outside its active weekdays' in item for item in validate_solution(data, broken))


def test_daily_density_is_soft_by_default_but_can_be_hard():
    data, result = solved()
    result['sessions'][0]['day'] = 0
    result['sessions'][1]['day'] = 1
    assert not any('minimum sessions' in item for item in validate_solution(data, result))

    data['config']['constraint_modes']['section_daily_minimum'] = 'hard'
    assert any('minimum sessions' in item for item in validate_solution(data, result))


def test_declared_large_schedule_idle_gap_relaxation_is_not_a_hard_failure():
    data, result = solved()
    first, second = result['sessions']
    first.update({'day': 0, 'start_tick': 0})
    second.update({'day': 0, 'start_tick': 8})

    assert any('maximum idle gap' in item for item in validate_solution(data, result))

    result['relaxed_constraints'] = ['section_idle_gap']
    assert not any('maximum idle gap' in item for item in validate_solution(data, result))


@pytest.mark.parametrize(('mutate', 'message'), [
    (lambda data: data['config'].update({'constraint_modes': {'section_daily_minimum': 'sometimes'}}),
     'daily minimum mode'),
    (lambda data: data['config'].update({'day_end_time': '13:30'}), 'Daily times must follow'),
    (lambda data: data['courses'][0].update({'sections': []}), 'section selection cannot be empty'),
    (lambda data: data['rooms'][0].update({'capacity': 0}), 'capacity must be positive'),
])
def test_snapshot_validation_rejects_unsafe_generalized_configuration(mutate, message):
    data = snapshot()
    mutate(data)
    with pytest.raises(ValueError, match=message):
        prepare_snapshot(data)


def test_expanded_session_quota_is_applied_after_section_expansion(monkeypatch):
    data = snapshot()
    data['sections'].append({'id': 's2', 'batch_id': 'b', 'student_count': 20})
    data['courses'][0].pop('sections')
    monkeypatch.setattr(home_priority, 'MAX_EXPANDED_SESSIONS', 3)

    with pytest.raises(ValueError, match='expands to 4 weekly sessions'):
        prepare_snapshot(data)
