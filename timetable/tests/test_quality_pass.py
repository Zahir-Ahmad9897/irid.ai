"""FR-TIMETABLE-QUALITY-001: leftover search time improves a large timetable.

After a large organization's complete timetable is found semester by
semester, the remaining time re-solves one semester at a time against the
others, starting from the current placement. A change is kept only when it is
strictly better, borrowing never grows, the whole result is re-validated, and
the pass ends before the attempt's time limit.
"""
from copy import deepcopy
from time import monotonic

import pytest

from timetable import api, home_priority
from timetable.home_priority import prepare_snapshot
from timetable.validator import validate_solution

TEN_AM = 4  # 30-minute ticks from 08:00


def snapshot():
    teachers = [{'id': f't{index}', 'home_dept': 'dept', 'max_daily_ticks': 10,
                 'preferred_start_time': '08:00', 'preferred_end_time': '09:00',
                 'preference_priority': 'high'} for index in (1, 2)]
    return {
        'config': {
            'tick_minutes': 30, 'day_start_time': '08:00', 'day_end_time': '13:00',
            'break_start_time': '11:00', 'break_end_time': '12:00',
            'working_days': ['Mon'], 'min_sessions_per_active_day': 1,
            'walking_speed_m_per_min': 80, 'max_borrow_distance_m': 1000,
            'weights': {'teacher_gaps': 0, 'borrowed_room_dist': 1},
            'time_limit_sec': 30, 'num_workers': 1, 'generation_seed': 3,
        },
        'departments': [{'id': 'dept', 'x': 0, 'y': 0}],
        'teachers': teachers,
        'rooms': [{'id': f'room{index}', 'dept': 'dept', 'type': 'lecture'} for index in (1, 2)],
        'batches': [{'id': f'b{index}', 'dept': 'dept'} for index in (1, 2)],
        'sections': [],
        'courses': [{'id': f'c{index}', 'batch': f'b{index}', 'teacher': f't{index}', 'credit_hours': 1,
                     'req_room_type': 'lecture', 'sessions_per_week': 1} for index in (1, 2)],
    }


def draft_at_ten(monkeypatch):
    """A valid draft whose every session misses its teacher's 08:00-09:00 window."""
    data = prepare_snapshot(snapshot())
    monkeypatch.setattr(home_priority, 'IMPROVEMENT_TIME_RATIO', 0.0)
    found = home_priority._generate_large_department(deepcopy(data), 30, monotonic())
    assert found['status'] == 'FEASIBLE' and found['quality'] is None
    late = [{**session, 'start_tick': TEN_AM, 'preference_satisfied': False} for session in found['sessions']]
    assert validate_solution(data, {'status': 'FEASIBLE', 'sessions': late}) == []
    course_batch = {course['id']: course['batch'] for course in data['courses']}
    scheduled = {'b1': [], 'b2': []}
    for session in late:
        scheduled[course_batch[session['course']]].append(session)
    return data, scheduled


def test_leftover_time_moves_sessions_into_preferred_windows(monkeypatch):
    data, scheduled = draft_at_ten(monkeypatch)
    monkeypatch.setattr(home_priority, 'IMPROVEMENT_TIME_RATIO', 1.0)

    # The draft took 10 s of a 60 s attempt, so up to 10 s may improve it.
    improved, summary = home_priority._improve_batches(data, ['b1', 'b2'], scheduled, 60, monotonic() - 10)

    combined = [session for batch in ('b1', 'b2') for session in improved[batch]]
    assert summary['semesters_considered'] == 2 and summary['semesters_improved'] == 2
    assert all(session['start_tick'] < TEN_AM and session['preference_satisfied'] for session in combined)
    assert validate_solution(data, {'status': 'FEASIBLE', 'sessions': combined}) == []
    assert summary['seconds'] <= 10


def test_the_pass_never_runs_into_the_attempt_limit(monkeypatch):
    data, scheduled = draft_at_ten(monkeypatch)
    monkeypatch.setattr(home_priority, 'IMPROVEMENT_TIME_RATIO', 5.0)
    ends = []

    def improve(scoped, draft):
        # When this re-solve would have to stop at the latest.
        ends.append(monotonic() + scoped['config']['time_limit_sec'])
        return {'status': 'UNKNOWN', 'sessions': []}

    monkeypatch.setattr(home_priority, 'improve', improve)
    # 40 s used of a 60 s attempt with a 3 s margin: every re-solve must end
    # by 57 s. Unused time rolls over, so the second semester may get more.
    started = monotonic() - 40
    _, summary = home_priority._improve_batches(data, ['b1', 'b2'], scheduled, 60, started)
    assert summary['semesters_improved'] == 0 and len(ends) == 2
    assert all(end <= started + 57 + 0.05 for end in ends)

    # Too little time left: the draft is returned untouched without trying.
    ends.clear()
    unchanged, summary = home_priority._improve_batches(data, ['b1', 'b2'], scheduled, 60, monotonic() - 56)
    assert summary is None and ends == [] and unchanged is scheduled


def test_a_worse_or_incomplete_result_is_never_kept(monkeypatch):
    data, scheduled = draft_at_ten(monkeypatch)
    monkeypatch.setattr(home_priority, 'IMPROVEMENT_TIME_RATIO', 1.0)
    outcomes = iter([
        # Same quality is not an improvement.
        lambda draft: {'status': 'FEASIBLE', 'sessions': deepcopy(draft)},
        # A dropped session can never be kept, whatever its score.
        lambda draft: {'status': 'FEASIBLE', 'sessions': []},
    ])
    monkeypatch.setattr(home_priority, 'improve', lambda _scoped, draft: next(outcomes)(draft))

    improved, summary = home_priority._improve_batches(data, ['b1', 'b2'], scheduled, 60, monotonic() - 10)

    assert summary['semesters_improved'] == 0 and improved == scheduled


@pytest.mark.parametrize('clash', [False, True], ids=['valid-change-kept', 'room-clash-rejected'])
def test_the_combined_result_is_revalidated_before_it_replaces_the_draft(monkeypatch, clash):
    data = prepare_snapshot(snapshot())
    monkeypatch.setattr(home_priority, 'MIN_IMPROVEMENT_SECONDS', 0.0)
    monkeypatch.setattr(home_priority, 'IMPROVEMENT_TIME_RATIO', 50.0)
    # Score sessions marked "improved" as better, so every re-solve is accepted
    # per semester and only the whole-timetable check decides.
    monkeypatch.setattr(home_priority, '_quality', lambda _data, sessions: (
        0, 0, sum(not session.get('improved') for session in sessions)))

    def improve(_scoped, draft):
        moved = {'start_tick': 0, 'room': 'room1', 'borrowed': False} if clash else {}
        return {'status': 'FEASIBLE', 'sessions': [{**session, **moved, 'improved': True} for session in draft]}

    monkeypatch.setattr(home_priority, 'improve', improve)

    # As if finding the draft took 10 s of the 60 s attempt.
    result = home_priority._generate_large_department(deepcopy(data), 60, monotonic() - 10)

    assert validate_solution(data, result) == []
    assert result['optimization_status'] == 'SEMESTER_IMPROVEMENT'
    if clash:
        # Both classes in room1 at 08:00 would clash: the valid draft is kept.
        assert result['quality']['semesters_improved'] == 0
        assert not any(session.get('improved') for session in result['sessions'])
    else:
        assert result['quality']['semesters_improved'] == 2
        assert all(session.get('improved') for session in result['sessions'])


def test_job_reports_the_quality_pass_without_a_time_limit_warning(monkeypatch):
    monkeypatch.setattr(api, 'prepare_snapshot', lambda payload: payload)
    monkeypatch.setattr(api, 'validate_solution', lambda _payload, _result: [])
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    quality = {'semesters_considered': 3, 'semesters_improved': 2, 'seconds': 41.0,
               'before': {'preferences_met': 12, 'preferences_total': 21, 'short_days': 30, 'borrowed': 4},
               'after': {'preferences_met': 17, 'preferences_total': 21, 'short_days': 24, 'borrowed': 4}}
    monkeypatch.setattr(api, 'generate_home_first', lambda _payload: {
        'status': 'FEASIBLE', 'sessions': [{'course': 'c1'}],
        'optimization_status': 'SEMESTER_IMPROVEMENT', 'quality': quality,
    })
    api._JOBS['quality'] = {'job_id': 'quality', 'status': 'queued'}

    try:
        api._run_job('quality', {'config': {}})
        job = api._JOBS['quality']
        assert job['status'] == 'completed' and job['quality'] == quality
        assert not any('[OPTIMIZATION]' in warning for warning in job['warnings'])
        assert api.JobResult(**job).quality == quality
    finally:
        api._JOBS.pop('quality', None)


@pytest.mark.parametrize('ratio', [0.0])
def test_the_pass_can_be_turned_off(monkeypatch, ratio):
    data = prepare_snapshot(snapshot())
    monkeypatch.setattr(home_priority, 'IMPROVEMENT_TIME_RATIO', ratio)
    result = home_priority._generate_large_department(deepcopy(data), 60, monotonic())
    assert result['optimization_status'] == 'SKIPPED_LARGE_SNAPSHOT' and result['quality'] is None
