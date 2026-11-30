"""FR-TIMETABLE-STABILITY-001: regenerate while keeping the live timetable.

Only semesters with a class that must change are re-solved; every other
semester keeps each class exactly (day, time, room and teacher). The result is
still checked by the independent validator, and the report counts what stayed,
what changed, what was added and which live classes are no longer needed.
"""
from copy import deepcopy

import pytest

from timetable import api, stability
from timetable.home_priority import generate_home_first, prepare_snapshot
from timetable.stability import generate_minimal_change, keepable, reference_placements, stability_report
from timetable.validator import validate_solution


def snapshot():
    return {
        'config': {
            'tick_minutes': 30, 'day_start_time': '08:00', 'day_end_time': '14:00',
            'break_start_time': '12:00', 'break_end_time': '12:30',
            'working_days': ['Mon', 'Tue', 'Wed'], 'min_sessions_per_active_day': 1,
            'walking_speed_m_per_min': 80, 'max_borrow_distance_m': 1000,
            'weights': {'teacher_gaps': 0, 'borrowed_room_dist': 1},
            'time_limit_sec': 40, 'num_workers': 1, 'generation_seed': 1,
        },
        'departments': [{'id': 'dept', 'x': 0, 'y': 0}],
        'teachers': [{'id': f't{index}', 'home_dept': 'dept', 'max_daily_ticks': 10} for index in range(1, 5)],
        'rooms': [{'id': f'room{index}', 'dept': 'dept', 'type': 'lecture', 'capacity': 60} for index in range(1, 4)],
        'batches': [{'id': f'b{index}', 'dept': 'dept'} for index in range(1, 4)],
        # b3 has no explicit section: the snapshot uses the implicit "b3:A".
        'sections': [{'id': 's1', 'batch_id': 'b1', 'student_count': 30},
                     {'id': 's2', 'batch_id': 'b2', 'student_count': 30}],
        'courses': [
            {'id': 'c1', 'batch': 'b1', 'teacher': 't1', 'credit_hours': 3, 'req_room_type': 'lecture', 'sessions_per_week': 2},
            {'id': 'c1b', 'batch': 'b1', 'teacher': 't2', 'credit_hours': 1, 'req_room_type': 'lecture', 'sessions_per_week': 1},
            {'id': 'c2', 'batch': 'b2', 'teacher': 't2', 'credit_hours': 3, 'req_room_type': 'lecture', 'sessions_per_week': 2},
            {'id': 'c3', 'batch': 'b3', 'teacher': 't3', 'credit_hours': 3, 'req_room_type': 'lecture', 'sessions_per_week': 2},
        ],
    }


def _time(minutes):
    return f'{minutes // 60:02d}:{minutes % 60:02d}'


def live_rows(data, sessions):
    """What PostgreSQL holds after applying ``sessions`` (one row per section)."""
    batches = {course['id']: course['batch'] for course in data['courses']}
    rows = []
    for session in sessions:
        for section in session['sections']:
            implicit = section.endswith(':A')
            rows.append({
                'course_id': session['course'], 'semester_id': batches[session['course']],
                'section_id': f"uuid-{batches[session['course']]}-a" if implicit else section,
                'section_code': 'A' if implicit else 'X',
                'room_id': session['room'], 'teacher_id': session['teacher'], 'day_of_week': session['day'] + 1,
                'start_time': _time(480 + 30 * session['start_tick']),
                'end_time': _time(480 + 30 * (session['start_tick'] + session['length'])),
            })
    return rows


def placement_map(sessions):
    return {(s['course'], tuple(sorted(s['sections'])), s['occurrence']): (s['day'], s['start_tick'], s['room'], s['teacher'])
            for s in sessions}


@pytest.fixture(scope='module')
def live():
    data = prepare_snapshot(snapshot())
    result = generate_home_first(deepcopy(snapshot()))
    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    return result['sessions'], live_rows(data, result['sessions'])


def batch_of(data):
    return {course['id']: course['batch'] for course in data['courses']}


def test_live_entries_map_to_session_keys_including_the_implicit_section(live):
    sessions, rows = live
    placements, removed = reference_placements(prepare_snapshot(snapshot()), rows)
    assert removed == 0
    assert {key: (p['day'], p['start_tick'], p['room'], p['teacher']) for key, p in placements.items()} \
        == placement_map(sessions)
    assert ('c3', ('b3:A',), 1) in placements


def test_unchanged_data_keeps_every_class(live):
    sessions, rows = live
    data = prepare_snapshot(snapshot())
    result = generate_minimal_change(deepcopy(snapshot()), rows)
    assert result['stability_tier'] == 'keep'
    assert validate_solution(data, result) == []
    assert placement_map(result['sessions']) == placement_map(sessions)
    report = stability_report(data, rows, result['sessions'], result['stability_tier'])
    assert report == {'tier': 'keep', 'live_classes': len(rows), 'unchanged': len(sessions),
                      'changed': 0, 'added': 0, 'removed': 0}
    assert {session['change'] for session in result['sessions']} == {'unchanged'}


def test_a_new_teacher_changes_only_that_semester(live):
    sessions, rows = live
    changed = snapshot()
    changed['courses'][2]['teacher'] = 't4'  # c2 in b2 gets a new teacher
    data = prepare_snapshot(changed)
    result = generate_minimal_change(deepcopy(changed), rows)
    assert result['stability_tier'] == 'keep'
    assert validate_solution(data, result) == []
    before, after, batches = placement_map(sessions), placement_map(result['sessions']), batch_of(data)
    assert {key: value for key, value in after.items() if batches[key[0]] != 'b2'} \
        == {key: value for key, value in before.items() if batches[key[0]] != 'b2'}
    report = stability_report(data, rows, result['sessions'], 'keep')
    assert report['changed'] == 2 and report['unchanged'] == len(sessions) - 2
    assert all(session['teacher'] == 't4' for session in result['sessions'] if session['course'] == 'c2')


def test_a_closed_room_moves_only_the_classes_that_used_it(live):
    sessions, rows = live
    closed = sessions[0]['room']
    changed = snapshot()
    changed['rooms'] = [room for room in changed['rooms'] if room['id'] != closed]
    data = prepare_snapshot(changed)
    result = generate_minimal_change(deepcopy(changed), rows)
    assert validate_solution(data, result) == []
    assert all(session['room'] != closed for session in result['sessions'])
    batches = batch_of(data)
    touched = {batches[session['course']] for session in sessions if session['room'] == closed}
    before, after = placement_map(sessions), placement_map(result['sessions'])
    for key, value in before.items():
        if batches[key[0]] not in touched:
            assert after[key] == value
    report = stability_report(data, rows, result['sessions'], result['stability_tier'])
    assert report['changed'] >= sum(session['room'] == closed for session in sessions)


def test_a_new_course_is_added_around_every_existing_class(live):
    sessions, rows = live
    changed = snapshot()
    changed['courses'].append({'id': 'c4', 'batch': 'b1', 'teacher': 't4', 'credit_hours': 1,
                               'req_room_type': 'lecture', 'sessions_per_week': 1})
    data = prepare_snapshot(changed)
    result = generate_minimal_change(deepcopy(changed), rows)
    assert result['stability_tier'] == 'keep'
    assert validate_solution(data, result) == []
    report = stability_report(data, rows, result['sessions'], 'keep')
    assert (report['unchanged'], report['changed'], report['added']) == (len(sessions), 0, 1)


def test_a_dropped_course_is_reported_as_removed(live):
    sessions, rows = live
    changed = snapshot()
    changed['courses'] = [course for course in changed['courses'] if course['id'] != 'c1b']
    data = prepare_snapshot(changed)
    result = generate_minimal_change(deepcopy(changed), rows)
    report = stability_report(data, rows, result['sessions'], result['stability_tier'])
    assert report['removed'] == 1 and report['unchanged'] == len(sessions) - 1


def test_conflicting_or_invalid_live_classes_are_not_kept():
    data = prepare_snapshot(snapshot())
    base = {'course': 'c1', 'sections': ['s1'], 'day': 0, 'start_tick': 0, 'length': 3, 'room': 'room1', 'teacher': 't1'}
    placements = {
        ('c1', ('s1',), 0): {**base, 'occurrence': 0},
        # Same day as its sibling, so it cannot stay.
        ('c1', ('s1',), 1): {**base, 'occurrence': 1, 'start_tick': 4},
        # Same room and time as c1's first class.
        ('c2', ('s2',), 0): {**base, 'course': 'c2', 'sections': ['s2'], 'occurrence': 0, 'teacher': 't2'},
        # Overlaps the break.
        ('c3', ('b3:A',), 0): {**base, 'course': 'c3', 'sections': ['b3:A'], 'occurrence': 0, 'teacher': 't3',
                                'room': 'room3', 'start_tick': 7},
        # Wrong teacher for the course.
        ('c3', ('b3:A',), 1): {**base, 'course': 'c3', 'sections': ['b3:A'], 'occurrence': 1, 'teacher': 't4',
                                'room': 'room3', 'day': 1},
    }
    assert list(keepable(data, placements)) == [('c1', ('s1',), 0)]


def test_repair_widens_to_free_semesters_then_to_full_generation(live, monkeypatch):
    sessions, rows = live
    changed = snapshot()
    changed['courses'][2]['teacher'] = 't4'
    data = prepare_snapshot(changed)
    real = stability._generate_large_department

    def no_pinned_solution(sub, limit, started):
        if sub.get('pinned_sessions') is not None:
            return {'status': 'UNKNOWN', 'sessions': []}
        assert sub['config']['quality_pass'] is False
        return real(sub, limit, started)

    monkeypatch.setattr(stability, '_generate_large_department', no_pinned_solution)
    result = generate_minimal_change(deepcopy(changed), rows)
    assert result['stability_tier'] == 'semesters'
    assert validate_solution(data, result) == []
    batches, before, after = batch_of(data), placement_map(sessions), placement_map(result['sessions'])
    assert all(after[key] == value for key, value in before.items() if batches[key[0]] != 'b2')

    monkeypatch.setattr(stability, '_generate_large_department', lambda *_args: {'status': 'UNKNOWN', 'sessions': []})
    seen = {}

    def full(payload):
        seen['hints'] = len(payload['hint_sessions'])
        return {'status': 'FEASIBLE', 'sessions': []}

    monkeypatch.setattr(stability, 'generate_home_first', full)
    result = generate_minimal_change(deepcopy(changed), rows)
    assert result['stability_tier'] == 'full' and seen['hints'] == len(rows)


def _run(monkeypatch, payload, generated):
    monkeypatch.setattr(api, 'prepare_snapshot', lambda value: deepcopy(value))
    monkeypatch.setattr(api, 'validate_solution', lambda _payload, _result: [])
    monkeypatch.setattr(api.preflight_module, 'preflight', lambda _path: None)
    calls = []

    def minimal(attempt_payload, rows):
        calls.append(('minimal', rows, 'reference_sessions' in attempt_payload))
        return {**generated, 'stability_tier': 'keep'}

    def full(_payload):
        calls.append(('full',))
        return dict(generated)

    monkeypatch.setattr(api, 'generate_minimal_change', minimal)
    monkeypatch.setattr(api, 'generate_home_first', full)
    monkeypatch.setattr(api, 'stability_report', lambda _data, rows, sessions, tier: {
        'tier': tier, 'live_classes': len(rows), 'unchanged': len(sessions), 'changed': 0, 'added': 0, 'removed': 0})
    api._JOBS['stable'] = {'job_id': 'stable', 'status': 'queued', 'owner': 'member:o:u'}
    try:
        api._run_job('stable', payload)
        return dict(api._JOBS['stable']), calls, deepcopy(api._DRAFTS.get(('member:o:u', 'manual')))
    finally:
        api._JOBS.pop('stable', None)
        api._DRAFTS.pop(('member:o:u', 'manual'), None)


def test_job_reports_stability_and_never_stores_the_live_timetable_in_the_draft(monkeypatch):
    rows = [{'course_id': 'c1'}]
    generated = {'status': 'FEASIBLE', 'sessions': [{'course': 'c1'}], 'optimization_status': 'SKIPPED_LARGE_SNAPSHOT'}
    job, calls, draft = _run(monkeypatch, {'config': {}, 'change_policy': 'minimal', 'reference_sessions': rows}, generated)
    assert job['status'] == 'completed' and calls == [('minimal', rows, False)]
    assert job['stability'] == {'tier': 'keep', 'live_classes': 1, 'unchanged': 1, 'changed': 0, 'added': 0, 'removed': 0}
    assert api.JobResult(**job).stability == job['stability']
    assert 'reference_sessions' not in draft['snapshot']


def test_without_a_live_timetable_or_with_the_full_policy_generation_is_normal(monkeypatch):
    generated = {'status': 'FEASIBLE', 'sessions': [{'course': 'c1'}]}
    job, calls, _draft = _run(monkeypatch, {'config': {}, 'change_policy': 'minimal', 'reference_sessions': []}, generated)
    assert calls == [('full',)] and job['stability'] == {'tier': 'none', 'live_classes': 0}
    job, calls, _draft = _run(monkeypatch, {'config': {}, 'change_policy': 'full', 'reference_sessions': [{'x': 1}]}, generated)
    assert calls == [('full',)] and job.get('stability') is None
