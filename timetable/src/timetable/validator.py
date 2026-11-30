"""Independent validation of generated timetable drafts.

The CP-SAT model is the planner; this module is the fail-closed acceptance
boundary.  It deliberately rebuilds the hard-constraint contract from plain
input/output data so a solver, decomposition, or future heuristic regression
cannot publish an invalid or incomplete draft.
"""
from __future__ import annotations

from collections import Counter, defaultdict
import math


def _ticks(value: str, tick_minutes: int) -> int:
    hour, minute = (int(part) for part in value.split(':'))
    return (hour * 60 + minute) // tick_minutes


def _overlap(first, second) -> bool:
    return first['day'] == second['day'] and first['start'] < second['end'] and second['start'] < first['end']


def validate_solution(data: dict, result: dict) -> list[str]:
    """Return stable, non-sensitive violations for a purported successful draft."""
    if result.get('status') not in ('OPTIMAL', 'FEASIBLE'):
        return ['[RESULT] Solver result is not successful.']

    cfg = data['config']
    tick_minutes = int(cfg['tick_minutes'])
    day_start = _ticks(cfg['day_start_time'], tick_minutes)
    day_end = _ticks(cfg['day_end_time'], tick_minutes)
    break_start = _ticks(cfg['break_start_time'], tick_minutes) - day_start
    break_end = _ticks(cfg['break_end_time'], tick_minutes) - day_start
    ticks_per_day = day_end - day_start
    num_days = len(cfg['working_days'])
    relaxed = set(result.get('relaxed_constraints', []))

    departments = {row['id']: row for row in data['departments']}
    teachers = {row['id']: row for row in data['teachers']}
    rooms = {row['id']: row for row in data['rooms']}
    batches = {row['id']: row for row in data['batches']}
    sections = {row['id']: row for row in data['sections']}
    courses = {row['id']: row for row in data['courses']}
    sections_by_batch = defaultdict(list)
    for section in data['sections']:
        sections_by_batch[section['batch_id']].append(section['id'])

    def course_length(course):
        if course.get('session_hours') is not None:
            return int(round(float(course['session_hours']) * 60 / tick_minutes))
        if course['req_room_type'] == 'lab':
            return int(round(3 * 60 / tick_minutes))
        return {3: 3, 2: 4}.get(course['credit_hours'], 2)

    expected = {}
    for course in data['courses']:
        requested = course.get('sections')
        course_sections = sections_by_batch[course['batch']] if requested is None else requested
        groups = [course_sections] if course.get('is_merged') else [[section] for section in course_sections]
        frequency = int(course.get('sessions_per_week') or (
            2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1
        ))
        for group in groups:
            for occurrence in range(frequency):
                key = (course['id'], tuple(sorted(group)), occurrence)
                expected[key] = {
                    'length': course_length(course), 'teacher': course['teacher'],
                    'batch': course['batch'], 'room_type': course['req_room_type'],
                }

    violations = []
    actual_keys = Counter()
    normalized = []
    for raw in result.get('sessions', []):
        try:
            key = (raw['course'], tuple(sorted(raw['sections'])), int(raw['occurrence']))
            actual_keys[key] += 1
            spec = expected.get(key)
            if spec is None:
                violations.append(f'[COMPLETENESS] Unexpected session {key[0]} occurrence {key[2]}.')
                continue
            session = {
                **raw, 'key': key, 'day': int(raw['day']), 'start': int(raw['start_tick']),
                'length': int(raw['length']),
            }
            session['end'] = session['start'] + session['length']
            session['spec'] = spec
            normalized.append(session)
        except (KeyError, TypeError, ValueError):
            violations.append('[RESULT] A generated session is malformed.')

    for key in expected:
        count = actual_keys[key]
        if count != 1:
            violations.append(
                f'[COMPLETENESS] Course {key[0]} occurrence {key[2]} for sections {list(key[1])} '
                f'appears {count} time(s), expected exactly once.'
            )

    occupation = {'teacher': defaultdict(list), 'room': defaultdict(list), 'section': defaultdict(list)}
    teacher_daily = defaultdict(int)
    course_days = defaultdict(list)
    teacher_section_days = Counter()

    for session in normalized:
        spec = session['spec']
        course = courses[session['course']]
        batch = batches[spec['batch']]
        room = rooms.get(session.get('room'))
        if session.get('teacher') != spec['teacher'] or session.get('teacher') not in teachers:
            violations.append(f"[TEACHER] Course {session['course']} uses an unexpected teacher.")
        elif bool(session.get('cross_dept_teacher')) != (teachers[spec['teacher']]['home_dept'] != batch['dept']):
            violations.append(f"[RESULT] Course {session['course']} has incorrect visiting-teacher metadata.")
        if session['length'] != spec['length']:
            violations.append(f"[COURSE] Course {session['course']} has an incorrect session duration.")
        active_days = batch.get('active_days', list(range(num_days)))
        if session['day'] not in active_days:
            violations.append(f"[SEMESTER] Course {session['course']} is outside its active weekdays.")
        if not 0 <= session['day'] < num_days or session['start'] < 0 or session['end'] > ticks_per_day:
            violations.append(f"[TIME] Course {session['course']} is outside the teaching day.")
        if session['start'] < break_end and session['end'] > break_start:
            violations.append(f"[TIME] Course {session['course']} overlaps the configured break.")

        if room is None:
            violations.append(f"[ROOM] Course {session['course']} uses an unknown room.")
        else:
            home = batch['dept']
            if room['type'] != spec['room_type']:
                violations.append(f"[ROOM] Course {session['course']} uses the wrong room type.")
            section_sizes = [sections[section].get('student_count') for section in session['sections']]
            required_capacity = sum(section_sizes) if section_sizes and all(size is not None for size in section_sizes) else None
            if required_capacity is not None and (room.get('capacity') is None or int(room['capacity']) < required_capacity):
                violations.append(f"[ROOM] Course {session['course']} exceeds room capacity.")
            if data.get('enforce_ownership', True) and room['dept'] != home \
                    and home not in room.get('allowed_departments', []):
                violations.append(f"[ROOM] Course {session['course']} uses an unauthorized foreign room.")
            distance = math.hypot(
                float(departments[home].get('x', 0)) - float(departments[room['dept']].get('x', 0)),
                float(departments[home].get('y', 0)) - float(departments[room['dept']].get('y', 0)),
            )
            if distance > float(cfg['max_borrow_distance_m']):
                violations.append(f"[ROOM] Course {session['course']} exceeds the borrowing distance.")
            expected_borrowed = room['dept'] != home
            if bool(session.get('borrowed')) != expected_borrowed:
                violations.append(f"[RESULT] Course {session['course']} has incorrect borrowing metadata.")

        interval = {'day': session['day'], 'start': session['start'], 'end': session['end'], 'room': session.get('room')}
        occupation['teacher'][session.get('teacher')].append(interval)
        occupation['room'][session.get('room')].append(interval)
        for section in session['sections']:
            occupation['section'][section].append(interval)
            teacher_section_days[(session.get('teacher'), section, session['day'])] += 1
        teacher_daily[(session.get('teacher'), session['day'])] += session['length']
        course_days[(session['course'], tuple(sorted(session['sections'])))].append(session['day'])

    for blocked in data.get('blocked_sessions', []):
        interval = {
            'day': int(blocked['day']), 'start': int(blocked['start_tick']),
            'end': int(blocked['start_tick']) + int(blocked['length']), 'room': blocked.get('room'),
        }
        if blocked.get('teacher') is not None:
            occupation['teacher'][blocked['teacher']].append(interval)
            teacher_daily[(blocked['teacher'], interval['day'])] += int(blocked['length'])
        if blocked.get('room') is not None:
            occupation['room'][blocked['room']].append(interval)
        for section in blocked.get('sections', []):
            occupation['section'][section].append(interval)

    for kind, resources in occupation.items():
        for resource_id, intervals in resources.items():
            ordered = sorted(intervals, key=lambda item: (item['day'], item['start'], item['end']))
            for first, second in zip(ordered, ordered[1:]):
                if _overlap(first, second):
                    violations.append(f'[{kind.upper()}] {resource_id} has overlapping sessions.')

    walking_speed = float(cfg['walking_speed_m_per_min'])
    for teacher_id, intervals in occupation['teacher'].items():
        ordered = sorted(intervals, key=lambda item: (item['day'], item['start'], item['end']))
        for first, second in zip(ordered, ordered[1:]):
            if first['day'] != second['day'] or first.get('room') not in rooms or second.get('room') not in rooms:
                continue
            first_owner = departments[rooms[first['room']]['dept']]
            second_owner = departments[rooms[second['room']]['dept']]
            distance = math.hypot(
                float(first_owner.get('x', 0)) - float(second_owner.get('x', 0)),
                float(first_owner.get('y', 0)) - float(second_owner.get('y', 0)),
            )
            required_gap = math.ceil(distance / walking_speed / tick_minutes)
            if second['start'] - first['end'] < required_gap:
                violations.append(f'[TEACHER] {teacher_id} has insufficient travel time on day {first["day"]}.')

    for (teacher_id, day), used in teacher_daily.items():
        maximum = teachers.get(teacher_id, {}).get('max_daily_ticks')
        if maximum is not None and used > int(maximum):
            violations.append(f'[TEACHER] {teacher_id} exceeds its daily teaching limit on day {day}.')

    for (teacher_id, section_id, day), count in teacher_section_days.items():
        if count > 1 and cfg.get('teacher_once_per_section_per_day', True):
            violations.append(f'[TEACHER] {teacher_id} meets section {section_id} more than once on day {day}.')
    for (course_id, section_group), days in course_days.items():
        if len(days) != len(set(days)) and cfg.get('siblings_different_days', True):
            violations.append(f'[COURSE] {course_id} repeats for the same section group on one day.')

    section_days = defaultdict(list)
    for session in normalized:
        for section in session['sections']:
            section_days[(section, session['day'])].append(session)
    minimum = int(cfg.get('min_sessions_per_active_day', 1))
    max_idle = cfg.get('max_section_idle_minutes')
    for (section, day), day_sessions in section_days.items():
        density_is_hard = cfg.get('constraint_modes', {}).get('section_daily_minimum', 'soft') == 'hard'
        if density_is_hard and len(day_sessions) < minimum:
            violations.append(f'[SECTION] {section} is below the minimum sessions on used day {day}.')
        idle_mode = cfg.get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale')
        if max_idle is not None and idle_mode != 'off' and 'section_idle_gap' not in relaxed:
            ordered = sorted(day_sessions, key=lambda item: item['start'])
            for first, second in zip(ordered, ordered[1:]):
                lunch = max(0, min(second['start'], break_end) - max(first['end'], break_start))
                if (second['start'] - first['end'] - lunch) * tick_minutes > int(max_idle):
                    violations.append(f'[SECTION] {section} exceeds the maximum idle gap on day {day}.')

    pins = {
        (pin['course'], tuple(sorted(pin['sections'])), int(pin['occurrence'])): pin
        for pin in data.get('pinned_sessions', [])
    }
    by_key = {session['key']: session for session in normalized}
    for key, pin in pins.items():
        session = by_key.get(key)
        if session and (session['day'], session['start'], session.get('room')) != (
                int(pin['day']), int(pin['start_tick']), pin['room']):
            violations.append(f'[PIN] Course {key[0]} does not preserve its pinned placement.')

    return sorted(set(violations))
