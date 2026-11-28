from copy import deepcopy

import pytest

from timetable import solver
from timetable.home_priority import generate_home_first, prepare_snapshot


def test_optimization_timeout_returns_the_feasible_draft(monkeypatch):
    calls = []

    def staged_solve(data):
        calls.append(data)
        if data['config'].get('feasibility_only'):
            return {'status': 'OPTIMAL', 'sessions': [{'course': 'safe'}], 'wall_time': 0.01}
        return {'status': 'UNKNOWN', 'sessions': []}

    monkeypatch.setattr(solver, '_solve_once', staged_solve)
    result = solver.solve({'config': {'time_limit_sec': 60}})

    assert result['status'] == 'FEASIBLE'
    assert result['sessions'] == [{'course': 'safe'}]
    assert result['optimization_status'] == 'UNKNOWN'
    assert calls[0]['config']['feasibility_only'] is True
    assert calls[1]['hint_sessions'] == [{'course': 'safe'}]
    assert calls[1]['max_borrowed_sessions'] == 0


def test_quality_optimization_cannot_increase_feasible_draft_borrowing(monkeypatch):
    calls = []

    def staged_solve(data):
        calls.append(data)
        return {
            'status': 'FEASIBLE',
            'sessions': [{'course': 'safe', 'room': 'foreign', 'day': 0, 'borrowed': True}],
        }

    monkeypatch.setattr(solver, '_solve_once', staged_solve)
    solver.solve({
        'config': {'time_limit_sec': 60},
        'rooms': [{'id': 'foreign', 'owner_active_days': [0, 1]}],
    })

    assert calls[1]['max_borrowed_sessions'] == 1
    assert calls[1]['max_owner_active_borrows'] == 1


def preference_snapshot():
    return {
        'config': {
            'tick_minutes': 30, 'day_start_time': '08:00', 'day_end_time': '13:00',
            'break_start_time': '11:00', 'break_end_time': '12:00',
            'working_days': ['Mon'], 'min_sessions_per_active_day': 1,
            'walking_speed_m_per_min': 80, 'max_borrow_distance_m': 1000,
            'weights': {'teacher_gaps': 0, 'borrowed_room_dist': 1},
            'time_limit_sec': 30, 'num_workers': 1, 'generation_seed': 7,
        },
        'departments': [{'id': 'department', 'x': 0, 'y': 0}],
        'teachers': [
            {'id': 'high', 'home_dept': 'department', 'max_daily_ticks': 10,
             'preferred_start_time': '08:00', 'preferred_end_time': '09:00',
             'preference_priority': 'high'},
            {'id': 'low', 'home_dept': 'department', 'max_daily_ticks': 10,
             'preferred_start_time': '08:00', 'preferred_end_time': '09:00',
             'preference_priority': 'low'},
        ],
        'rooms': [{'id': 'room', 'dept': 'department', 'type': 'lecture'}],
        'batches': [{'id': 'batch-high', 'dept': 'department'},
                    {'id': 'batch-low', 'dept': 'department'}],
        'sections': [],
        'courses': [
            {'id': 'course-high', 'batch': 'batch-high', 'teacher': 'high',
             'credit_hours': 1, 'req_room_type': 'lecture', 'sessions_per_week': 1},
            {'id': 'course-low', 'batch': 'batch-low', 'teacher': 'low',
             'credit_hours': 1, 'req_room_type': 'lecture', 'sessions_per_week': 1},
        ],
    }


@pytest.mark.parametrize('frequency', [6, 7])
def test_weekend_university_can_schedule_each_teaching_day(frequency):
    snapshot = preference_snapshot()
    snapshot['config']['working_days'] = list('ABCDEFG')[:frequency]
    snapshot['courses'][0]['sessions_per_week'] = frequency
    result = generate_home_first(snapshot)
    assert len({s['day'] for s in result['sessions'] if s['course'] == 'course-high'}) == frequency


@pytest.mark.parametrize('frequency', [False, 0, 1.5, 8])
def test_invalid_explicit_frequency_is_not_silently_coerced(frequency):
    snapshot = preference_snapshot()
    snapshot['courses'][0]['sessions_per_week'] = frequency
    with pytest.raises(ValueError, match='weekly frequency'):
        prepare_snapshot(snapshot)


def test_higher_priority_teacher_wins_contested_window():
    result = generate_home_first(preference_snapshot())

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    sessions = {session['teacher']: session for session in result['sessions']}
    assert sessions['high']['start_tick'] == 0
    assert sessions['high']['preference_satisfied'] is True
    assert sessions['low']['preference_satisfied'] is False


def test_preferences_are_optional_and_do_not_mutate_input():
    snapshot = preference_snapshot()
    for teacher in snapshot['teachers']:
        teacher.pop('preferred_start_time')
        teacher.pop('preferred_end_time')
        teacher.pop('preference_priority')
    original = deepcopy(snapshot)

    result = generate_home_first(snapshot)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert all(session['preference_satisfied'] is None for session in result['sessions'])
    assert snapshot == original


@pytest.mark.parametrize('change', [
    {'preferred_start_time': '08:15', 'preferred_end_time': '09:00'},
    {'preferred_start_time': '09:00', 'preferred_end_time': '08:00'},
    {'preferred_start_time': '08:00'},
    {'preferred_start_time': '08:00', 'preferred_end_time': '09:00', 'preference_priority': 'urgent'},
])
def test_invalid_teacher_preferences_are_rejected(change):
    snapshot = preference_snapshot()
    snapshot['teachers'][0] = {
        'id': 'high', 'home_dept': 'department', 'max_daily_ticks': 10, **change,
    }

    with pytest.raises(ValueError, match='Teacher preference'):
        prepare_snapshot(snapshot)
