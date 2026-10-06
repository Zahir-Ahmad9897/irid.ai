from copy import deepcopy

from timetable.solver import solve


def snapshot():
    return {
        'config': {
            'tick_minutes': 30,
            'day_start_time': '08:00',
            'day_end_time': '17:00',
            'break_start_time': '13:00',
            'break_end_time': '14:00',
            'working_days': ['Mon'],
            'min_sessions_per_active_day': 1,
            'preferred_sessions_per_active_day': 3,
            'max_section_idle_minutes': 60,
            'walking_speed_m_per_min': 80,
            'max_borrow_distance_m': 1000,
            'weights': {'teacher_gaps': 0, 'borrowed_room_dist': 1},
            'time_limit_sec': 30,
            'num_workers': 1,
        },
        'departments': [{'id': 'department', 'x': 0, 'y': 0}],
        'teachers': [
            {'id': f'teacher-{index}', 'home_dept': 'department', 'max_daily_ticks': 18}
            for index in range(3)
        ],
        'rooms': [
            {'id': f'room-{index}', 'dept': 'department', 'type': 'lecture', 'capacity': 40}
            for index in range(3)
        ],
        'batches': [{'id': 'semester', 'dept': 'department', 'active_days': [0]}],
        'sections': [{'id': 'section', 'batch_id': 'semester', 'student_count': 30}],
        'courses': [
            {
                'id': f'course-{index}', 'batch': 'semester', 'teacher': f'teacher-{index}',
                'credit_hours': 1, 'session_hours': 1, 'sessions_per_week': 1,
                'req_room_type': 'lecture', 'sections': ['section'],
            }
            for index in range(3)
        ],
    }


def test_section_classes_have_at_most_one_hour_between_consecutive_sessions():
    data = snapshot()
    data['pinned_sessions'] = [
        {'course': f'course-{index}', 'sections': ['section'], 'occurrence': 0,
         'day': 0, 'start_tick': index * 2, 'room': f'room-{index}'}
        for index in range(3)
    ]
    result = solve(data)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    sessions = sorted(result['sessions'], key=lambda item: item['start_tick'])
    gaps = [current['start_tick'] - (previous['start_tick'] + previous['length'])
            for previous, current in zip(sessions, sessions[1:])]
    assert gaps and max(gaps) <= 2


def test_pinned_classes_with_a_large_unfilled_gap_are_infeasible():
    data = deepcopy(snapshot())
    data['courses'] = data['courses'][:2]
    data['teachers'] = data['teachers'][:2]
    data['pinned_sessions'] = [
        {'course': 'course-0', 'sections': ['section'], 'occurrence': 0, 'day': 0, 'start_tick': 0, 'room': 'room-0'},
        {'course': 'course-1', 'sections': ['section'], 'occurrence': 0, 'day': 0, 'start_tick': 12, 'room': 'room-1'},
    ]

    result = solve(data)

    assert result['status'] == 'INFEASIBLE'
