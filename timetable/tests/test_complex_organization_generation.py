from collections import Counter, defaultdict
from copy import deepcopy

from timetable import api
from timetable.home_priority import generate_home_first


def complex_organization_payload():
    departments = [
        {'id': 'engineering', 'name': 'Engineering', 'x': 0, 'y': 0},
        {'id': 'computing', 'name': 'Computing', 'x': 240, 'y': 0},
        {'id': 'sciences', 'name': 'Sciences', 'x': 480, 'y': 0},
    ]
    teachers = []
    rooms = []
    batches = []
    sections = []
    courses = []

    for department in departments:
        department_id = department['id']
        teachers.extend([
            {
                'id': f'{department_id}-teacher-a', 'name': f'{department_id.title()} Teacher A',
                'home_dept': department_id, 'max_daily_ticks': 12,
                'approved_course_ids': ['computing-shared-practice'] if department_id == 'engineering' else [],
            },
            {
                'id': f'{department_id}-teacher-b', 'name': f'{department_id.title()} Teacher B',
                'home_dept': department_id, 'max_daily_ticks': 12,
                'approved_course_ids': [],
            },
        ])
        rooms.append({
            'id': f'{department_id}-lecture-room', 'name': f'{department_id.title()} Lecture Room',
            'dept': department_id, 'type': 'lecture', 'capacity': 48,
            'allowed_departments': [],
        })
        if department_id != 'sciences':
            rooms.append({
                'id': f'{department_id}-lab', 'name': f'{department_id.title()} Lab',
                'dept': department_id, 'type': 'lab', 'capacity': 42,
                'allowed_departments': ['sciences'] if department_id == 'computing' else [],
            })
        batch_id = f'{department_id}-semester-5'
        section_id = f'{department_id}-section-a'
        batches.append({
            'id': batch_id, 'dept': department_id, 'semester': 'Semester 5',
            'active_days': [0, 1, 2, 3, 4],
        })
        sections.append({
            'id': section_id, 'batch_id': batch_id, 'name': 'A', 'student_count': 36,
        })
        courses.extend([
            {
                'id': f'{department_id}-core', 'name': f'{department_id.title()} Core',
                'batch': batch_id, 'teacher': f'{department_id}-teacher-a',
                'owner_department': department_id, 'credit_hours': 3,
                'req_room_type': 'lecture', 'session_hours': 1.5,
                'sessions_per_week': 2, 'is_merged': False, 'sections': [section_id],
            },
            {
                'id': f'{department_id}-seminar', 'name': f'{department_id.title()} Seminar',
                'batch': batch_id, 'teacher': f'{department_id}-teacher-b',
                'owner_department': department_id, 'credit_hours': 2,
                'req_room_type': 'lecture', 'session_hours': 1,
                'sessions_per_week': 2, 'is_merged': False, 'sections': [section_id],
            },
            {
                'id': f'{department_id}-lab-course', 'name': f'{department_id.title()} Laboratory',
                'batch': batch_id, 'teacher': f'{department_id}-teacher-b',
                'owner_department': department_id, 'credit_hours': 1,
                'req_room_type': 'lab', 'session_hours': 3,
                'sessions_per_week': 1, 'is_merged': False, 'sections': [section_id],
            },
        ])

    courses.append({
        'id': 'computing-shared-practice', 'name': 'Shared Engineering Practice',
        'batch': 'computing-semester-5', 'teacher': 'engineering-teacher-a',
        'owner_department': 'engineering', 'credit_hours': 1,
        'req_room_type': 'lecture', 'session_hours': 1,
        'sessions_per_week': 1, 'is_merged': False,
        'sections': ['computing-section-a'],
    })

    return {
        'data_source': 'manual',
        'config': {
            'tick_minutes': 30, 'day_start_time': '08:00', 'day_end_time': '17:00',
            'break_start_time': '13:00', 'break_end_time': '14:00',
            'working_days': ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
            'min_sessions_per_active_day': 1, 'preferred_sessions_per_active_day': 2,
            'walking_speed_m_per_min': 80, 'max_borrow_distance_m': 1000,
            'weights': {'teacher_gaps': 1, 'borrowed_room_dist': 1},
            'time_limit_sec': 30, 'num_workers': 1, 'variation_seed': 7,
        },
        'departments': departments, 'teachers': teachers, 'rooms': rooms,
        'batches': batches, 'sections': sections, 'courses': courses,
    }


def assert_valid_timetable(payload, sessions):
    config = payload['config']
    ticks_per_day = int((17 - 8) * 60 / config['tick_minutes'])
    break_start = int((13 - 8) * 60 / config['tick_minutes'])
    break_end = int((14 - 8) * 60 / config['tick_minutes'])
    courses = {course['id']: course for course in payload['courses']}
    rooms = {room['id']: room for room in payload['rooms']}
    teachers = {teacher['id']: teacher for teacher in payload['teachers']}
    batches = {batch['id']: batch for batch in payload['batches']}
    sections = {section['id']: section for section in payload['sections']}

    expected = Counter({course['id']: course['sessions_per_week'] for course in payload['courses']})
    assert Counter(session['course'] for session in sessions) == expected

    resources = defaultdict(list)
    daily_teacher_ticks = Counter()
    for session in sessions:
        course = courses[session['course']]
        room = rooms[session['room']]
        batch = batches[course['batch']]
        assert session['teacher'] == course['teacher']
        assert session['day'] in batch['active_days']
        assert 0 <= session['start_tick'] < ticks_per_day
        assert session['start_tick'] + session['length'] <= ticks_per_day
        assert session['start_tick'] + session['length'] <= break_start or session['start_tick'] >= break_end
        assert room['type'] == course['req_room_type']
        assert room['dept'] == batch['dept'] or batch['dept'] in room.get('allowed_departments', [])
        assert room['capacity'] >= sum(sections[section]['student_count'] for section in session['sections'])
        daily_teacher_ticks[session['teacher'], session['day']] += session['length']
        resources['teacher', session['teacher'], session['day']].append(session)
        resources['room', session['room'], session['day']].append(session)
        for section in session['sections']:
            resources['section', section, session['day']].append(session)

    for (teacher_id, _day), used_ticks in daily_teacher_ticks.items():
        assert used_ticks <= teachers[teacher_id]['max_daily_ticks']
    for assigned in resources.values():
        ordered = sorted(assigned, key=lambda item: item['start_tick'])
        assert all(
            first['start_tick'] + first['length'] <= second['start_tick']
            for first, second in zip(ordered, ordered[1:])
        )


def test_all_departments_generate_a_complete_conflict_free_timetable():
    payload = complex_organization_payload()
    result = generate_home_first(payload)

    assert result['status'] in ('OPTIMAL', 'FEASIBLE')
    assert result['phase'] == 'shared'
    assert len(result['sessions']) == 16
    assert_valid_timetable(payload, result['sessions'])
    assert any(session['borrowed'] and session['course'] == 'sciences-lab-course' for session in result['sessions'])
    assert any(session['cross_dept_teacher'] and session['course'] == 'computing-shared-practice' for session in result['sessions'])


def test_general_manual_workspace_completes_through_the_job_api():
    payload = complex_organization_payload()
    payload['departments'] = [payload['departments'][0]]
    payload['teachers'] = [teacher for teacher in payload['teachers'] if teacher['home_dept'] == 'engineering']
    payload['rooms'] = [room for room in payload['rooms'] if room['dept'] == 'engineering']
    payload['batches'] = [batch for batch in payload['batches'] if batch['dept'] == 'engineering']
    payload['sections'] = [section for section in payload['sections'] if section['batch_id'] == 'engineering-semester-5']
    payload['courses'] = [course for course in payload['courses'] if course['batch'] == 'engineering-semester-5']
    job_id = 'complex-general-manual'
    api._JOBS[job_id] = {'job_id': job_id, 'status': 'queued'}

    api._run_job(job_id, deepcopy(payload))

    job = api._JOBS[job_id]
    assert job['status'] == 'completed'
    assert job['solver_status'] in ('OPTIMAL', 'FEASIBLE')
    assert len(job['sessions']) == 5
    assert_valid_timetable(payload, job['sessions'])
