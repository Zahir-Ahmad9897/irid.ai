from copy import deepcopy

from timetable import api


def dynamic_payload():
    return {
        'data_source': 'manual',
        'config': {
            'tick_minutes': 30,
            'day_start_time': '08:00',
            'break_start_time': '13:00',
            'break_end_time': '14:00',
            'day_end_time': '17:00',
            'working_days': ['Day Alpha', 'Day Beta'],
            'min_sessions_per_active_day': 1,
            'preferred_sessions_per_active_day': 2,
            'walking_speed_m_per_min': 80,
            'max_borrow_distance_m': 1500,
            'time_limit_sec': 10,
            'num_workers': 1,
            'weights': {'teacher_gaps': 0, 'borrowed_room_dist': 1},
        },
        'departments': [{'id': 'external-department-47', 'name': 'Dynamic Department', 'x': 0, 'y': 0}],
        'teachers': [{
            'id': 'external-teacher-91', 'name': 'Dynamic Teacher',
            'home_dept': 'external-department-47', 'max_daily_ticks': 10,
            'approved_course_ids': ['external-course-23'],
        }],
        'rooms': [{
            'id': 'external-room-12', 'name': 'Dynamic Room',
            'dept': 'external-department-47', 'type': 'lecture',
            'capacity': 40, 'allowed_departments': [],
        }],
        'batches': [{
            'id': 'external-semester-8', 'dept': 'external-department-47',
            'semester': 'Custom Term', 'active_days': [0, 1],
        }],
        'sections': [{
            'id': 'external-section-blue', 'batch_id': 'external-semester-8',
            'name': 'Blue', 'student_count': 30,
        }],
        'courses': [{
            'id': 'external-course-23', 'name': 'Dynamic Systems',
            'batch': 'external-semester-8', 'teacher': 'external-teacher-91',
            'owner_department': 'external-department-47', 'credit_hours': 2,
            'req_room_type': 'lecture', 'session_hours': 1,
            'sessions_per_week': 2, 'is_merged': False,
            'sections': ['external-section-blue'],
        }],
    }


def test_dynamic_external_workspace_generates_without_catalog_specific_ids():
    job_id = 'dynamic-feasible'
    api._JOBS[job_id] = {'job_id': job_id, 'status': 'queued'}

    api._run_job(job_id, dynamic_payload())

    job = api._JOBS[job_id]
    assert job['status'] == 'completed'
    assert job['solver_status'] in ('OPTIMAL', 'FEASIBLE')
    assert len(job['sessions']) == 2
    assert {session['course'] for session in job['sessions']} == {'external-course-23'}


def test_dynamic_external_workspace_reports_actionable_room_capacity_failure():
    payload = deepcopy(dynamic_payload())
    payload['sections'][0]['student_count'] = 75
    job_id = 'dynamic-room-failure'
    api._JOBS[job_id] = {'job_id': job_id, 'status': 'queued'}

    api._run_job(job_id, payload)

    job = api._JOBS[job_id]
    assert job['status'] == 'failed'
    assert '75 students' in job['error']
    assert 'no owned or approved borrowable lecture' in job['error']
    assert 'Increase room capacity' in job['error']
