"""Minimal-change regeneration against the live timetable (FR-TIMETABLE-STABILITY-001).

Mid-semester changes (a teacher leaves, a room closes, a course is added)
should not reshuffle every class students and teachers already know. The live
timetable arrives as ``reference_sessions`` (attached by the gateway from
PostgreSQL, never from the browser). Placements that still satisfy every
per-class rule are kept; only the semesters with a class that must change are
re-solved, first with their valid classes pinned and then freely, while every
other semester stays exactly as it is. If neither works, the normal full
generation runs with the live timetable as its search hint.
"""
from collections import Counter, defaultdict
from copy import deepcopy
import math
from time import monotonic

from timetable.home_priority import _generate_large_department, generate_home_first, prepare_snapshot
from timetable.validator import validate_solution

# Share of the attempt budget each repair tier may use; unused time rolls on.
KEEP_TIER_SHARE = 0.5
SEMESTER_TIER_SHARE = 0.5
MIN_TIER_SECONDS = 2.0


def _minutes(value):
    hour, minute = (int(part) for part in str(value).split(':')[:2])
    return hour * 60 + minute


def _course_length(course, tick):
    if course.get('session_hours') is not None:
        return int(round(float(course['session_hours']) * 60 / tick))
    if course['req_room_type'] == 'lab':
        return int(round(3 * 60 / tick))
    return {3: 3, 2: 4}.get(course['credit_hours'], 2)


def _frequency(course):
    return int(course.get('sessions_per_week') or (
        2 if course['req_room_type'] != 'lab' and course['credit_hours'] == 3 else 1))


def _groups(data, course):
    by_batch = defaultdict(list)
    for section in data['sections']:
        by_batch[section['batch_id']].append(section['id'])
    requested = course.get('sections')
    selected = by_batch[course['batch']] if requested is None else requested
    return [selected] if course.get('is_merged') else [[section] for section in selected]


def reference_placements(data, rows):
    """Map live entries onto this snapshot's session keys.

    A live entry identifies its source course, semester and section. The
    snapshot's implicit default section ``<semester>:A`` matches the stored
    section with code ``A``. A course's entries take occurrences in weekday and
    time order. Returns ``(placements, removed)``: placements by session key,
    and how many live entries no longer correspond to any required class.
    """
    cfg = data['config']
    tick = int(cfg['tick_minutes'])
    day_start = _minutes(cfg['day_start_time'])
    snapshot_sections = {section['id'] for section in data['sections']}
    grouped = defaultdict(list)
    for index, row in enumerate(rows or []):
        try:
            semester = str(row['semester_id'])
            section = str(row.get('section_id') or '')
            if section not in snapshot_sections and str(row.get('section_code') or 'A') == 'A' \
                    and f'{semester}:A' in snapshot_sections:
                section = f'{semester}:A'
            start, end = _minutes(row['start_time']), _minutes(row['end_time'])
            grouped[(str(row['course_id']), semester, section)].append({
                'index': index, 'day': int(row['day_of_week']) - 1,
                'start_minutes': start - day_start, 'length_minutes': end - start,
                'room': str(row['room_id']), 'teacher': str(row['teacher_id']),
            })
        except (KeyError, TypeError, ValueError):
            continue
    placements, consumed = {}, set()
    for course in data['courses']:
        source = str(course.get('source_course_id') or course['id'])
        for group in _groups(data, course):
            ordered = sorted(group)
            live = sorted(grouped.get((source, str(course['batch']), ordered[0]), []),
                          key=lambda item: (item['day'], item['start_minutes']))
            for occurrence, item in enumerate(live[:_frequency(course)]):
                consumed.add(item['index'])
                for other in ordered[1:]:  # merged sections share one class
                    consumed.update(entry['index'] for entry in grouped.get((source, str(course['batch']), other), [])
                                    if (entry['day'], entry['start_minutes']) == (item['day'], item['start_minutes']))
                aligned = item['start_minutes'] % tick == 0 and item['length_minutes'] % tick == 0
                placements[(course['id'], tuple(ordered), occurrence)] = {
                    'course': course['id'], 'sections': ordered, 'occurrence': occurrence, 'day': item['day'],
                    'start_tick': item['start_minutes'] // tick if aligned else None,
                    'length': item['length_minutes'] // tick if aligned else None,
                    'room': item['room'], 'teacher': item['teacher'],
                }
    valid_rows = sum(1 for items in grouped.values() for _ in items)
    return placements, valid_rows - len(consumed)


def _decorate(data, placement):
    """Add the result metadata the validator checks to a kept placement."""
    cfg = data['config']
    tick = int(cfg['tick_minutes'])
    rooms = {room['id']: room for room in data['rooms']}
    teachers = {teacher['id']: teacher for teacher in data['teachers']}
    course = next(item for item in data['courses'] if item['id'] == placement['course'])
    home = next(batch['dept'] for batch in data['batches'] if batch['id'] == course['batch'])
    teacher = teachers[placement['teacher']]
    satisfied = None
    if teacher.get('preferred_start_time') and teacher.get('preferred_end_time'):
        day_start = _minutes(cfg['day_start_time'])
        begin = day_start + placement['start_tick'] * tick
        satisfied = (_minutes(teacher['preferred_start_time']) <= begin
                     and begin + placement['length'] * tick <= _minutes(teacher['preferred_end_time']))
    return {**placement, 'borrowed': rooms[placement['room']]['dept'] != home,
            'cross_dept_teacher': teacher['home_dept'] != home, 'preference_satisfied': satisfied}


def keepable(data, placements):
    """Placements that still meet every single-class rule and do not conflict.

    Checked here: teacher, duration, weekday, teaching hours and break, room
    type, capacity, ownership and distance; then, in a fixed order, overlaps
    of teacher, room and section, teacher daily limits, one meeting per
    teacher and section per day, and one class per course and section per
    day. Rules spanning several classes (student idle gaps, daily minimums,
    travel time) are left to the solver and the final validator.
    """
    cfg = data['config']
    tick = int(cfg['tick_minutes'])
    day_start = _minutes(cfg['day_start_time'])
    ticks_per_day = (_minutes(cfg['day_end_time']) - day_start) // tick
    break_start = (_minutes(cfg['break_start_time']) - day_start) // tick
    break_end = (_minutes(cfg['break_end_time']) - day_start) // tick
    num_days = len(cfg['working_days'])
    courses = {course['id']: course for course in data['courses']}
    batches = {batch['id']: batch for batch in data['batches']}
    rooms = {room['id']: room for room in data['rooms']}
    teachers = {teacher['id']: teacher for teacher in data['teachers']}
    departments = {department['id']: department for department in data['departments']}
    sizes = {section['id']: section.get('student_count') for section in data['sections']}
    kept = {}
    busy = defaultdict(list)
    daily = Counter()
    met = Counter()
    course_days = defaultdict(set)
    for key in sorted(placements, key=lambda item: (str(item[0]), item[1], item[2])):
        placement = placements[key]
        course = courses[placement['course']]
        batch = batches[course['batch']]
        room = rooms.get(placement['room'])
        start, length, day = placement['start_tick'], placement['length'], placement['day']
        if start is None or length != _course_length(course, tick) or placement['teacher'] != course['teacher'] \
                or placement['teacher'] not in teachers:
            continue
        end = start + length
        if not 0 <= day < num_days or day not in batch.get('active_days', range(num_days)) \
                or start < 0 or end > ticks_per_day or (start < break_end and end > break_start):
            continue
        if room is None or room['type'] != course['req_room_type']:
            continue
        need = [sizes.get(section) for section in placement['sections']]
        if need and all(size is not None for size in need) and int(room.get('capacity') or 0) < sum(need):
            continue
        home = batch['dept']
        if data.get('enforce_ownership', True) and room['dept'] != home \
                and home not in room.get('allowed_departments', []):
            continue
        distance = math.hypot(float(departments[home].get('x', 0)) - float(departments[room['dept']].get('x', 0)),
                              float(departments[home].get('y', 0)) - float(departments[room['dept']].get('y', 0)))
        if distance > float(cfg['max_borrow_distance_m']):
            continue
        teacher = placement['teacher']
        resources = [('teacher', teacher), ('room', room['id']), *(('section', section) for section in placement['sections'])]
        if any(day == other_day and start < other_end and other_start < end
               for resource in resources for other_day, other_start, other_end in busy[resource]):
            continue
        limit = teachers[teacher].get('max_daily_ticks')
        if limit is not None and daily[(teacher, day)] + length > int(limit):
            continue
        if cfg.get('teacher_once_per_section_per_day', True) \
                and any(met[(teacher, section, day)] for section in placement['sections']):
            continue
        group = (course['id'], tuple(placement['sections']))
        if cfg.get('siblings_different_days', True) and day in course_days[group]:
            continue
        for resource in resources:
            busy[resource].append((day, start, end))
        daily[(teacher, day)] += length
        for section in placement['sections']:
            met[(teacher, section, day)] += 1
        course_days[group].add(day)
        kept[key] = placement
    return kept


def _scope(data, batch_ids):
    scoped = deepcopy(data)
    scoped['batches'] = [batch for batch in data['batches'] if batch['id'] in batch_ids]
    scoped['sections'] = [section for section in data['sections'] if section['batch_id'] in batch_ids]
    scoped['courses'] = [course for course in data['courses'] if course['batch'] in batch_ids]
    return scoped


def _all_keys(data):
    return {(course['id'], tuple(sorted(group)), occurrence): course['batch']
            for course in data['courses'] for group in _groups(data, course)
            for occurrence in range(_frequency(course))}


def generate_minimal_change(payload, reference_rows):
    """Generate a timetable that keeps as much of the live one as possible.

    Returns a normal generation result with ``stability_tier``: ``keep``
    (affected semesters re-solved around their still-valid classes),
    ``semesters`` (affected semesters re-solved freely) or ``full``.
    """
    data = prepare_snapshot(payload)
    started = monotonic()
    budget = float(data['config']['time_limit_sec'])
    placements, _removed = reference_placements(data, reference_rows)
    kept = keepable(data, placements)
    keys = _all_keys(data)
    affected = {batch for key, batch in keys.items() if key not in kept}
    unaffected = {batch for batch in keys.values()} - affected
    fixed = [_decorate(data, placement) for key, placement in kept.items() if keys.get(key) in unaffected]

    def attempt(tier, share, pinned):
        remaining = budget - (monotonic() - started)
        limit = remaining * share
        if limit < MIN_TIER_SECONDS:
            return None
        if not affected:
            # Same idle-gap policy as the decomposed plan every re-solve uses.
            idle_relaxed = data['config'].get('max_section_idle_minutes') is not None and \
                data['config'].get('constraint_modes', {}).get('section_idle_gap', 'relax_at_scale') == 'relax_at_scale'
            sessions, relaxed = fixed, ['section_idle_gap'] if idle_relaxed else []
        else:
            sub = _scope(data, affected)
            sub['blocked_sessions'] = [*data.get('blocked_sessions', []), *fixed]
            if pinned:
                sub['pinned_sessions'] = [placement for key, placement in kept.items() if keys.get(key) in affected]
                # A class that must change starts from its old slot when possible
                # (for example a new teacher taking over the same time).
                sub['hint_sessions'] = [placement for key, placement in placements.items()
                                        if keys.get(key) in affected and key not in kept
                                        and placement['start_tick'] is not None]
            else:
                # Free re-solve: start near the live timetable, skip the quality
                # pass so soft goals do not move classes that could stay.
                sub['hint_sessions'] = [placement for key, placement in placements.items()
                                        if keys.get(key) in affected and placement['start_tick'] is not None]
                sub['config']['quality_pass'] = False
            result = _generate_large_department(sub, limit, monotonic())
            if result['status'] not in ('OPTIMAL', 'FEASIBLE'):
                return None
            sessions, relaxed = [*fixed, *result['sessions']], result.get('relaxed_constraints', [])
        candidate = {'status': 'FEASIBLE', 'sessions': sessions, 'relaxed_constraints': relaxed}
        if validate_solution(data, candidate):
            return None
        return {**candidate, 'phase': 'minimal-change', 'stability_tier': tier,
                'home_sessions': sum(not session.get('borrowed') for session in sessions),
                'wall_time': monotonic() - started, 'optimization_status': 'SKIPPED_LARGE_SNAPSHOT'}

    for tier, share, pinned in (('keep', KEEP_TIER_SHARE, True), ('semesters', SEMESTER_TIER_SHARE, False)):
        if tier == 'semesters' and not affected:
            break
        result = attempt(tier, share, pinned)
        if result:
            return result
    full = deepcopy(payload)
    full['hint_sessions'] = [placement for placement in placements.values() if placement['start_tick'] is not None]
    full['config']['time_limit_sec'] = max(1.0, budget - (monotonic() - started))
    return {**generate_home_first(full), 'stability_tier': 'full'}


def stability_report(data, reference_rows, sessions, tier):
    """Compare a result with the live timetable and mark each class.

    Adds ``change`` to every session: ``unchanged``, ``changed`` (a different
    time, room or teacher) or ``added`` (no live class to compare with). Returns
    the counts, including live classes that are no longer required.
    """
    placements, removed = reference_placements(data, reference_rows)
    counts = Counter()
    for session in sessions:
        key = (session['course'], tuple(sorted(session['sections'])), int(session['occurrence']))
        live = placements.get(key)
        if live is None:
            change = 'added'
        elif (live['day'], live['start_tick'], live['room'], live['teacher']) == (
                int(session['day']), int(session['start_tick']), session['room'], session['teacher']):
            change = 'unchanged'
        else:
            change = 'changed'
        session['change'] = change
        counts[change] += 1
    return {'tier': tier, 'live_classes': len(reference_rows or []), 'unchanged': counts['unchanged'],
            'changed': counts['changed'], 'added': counts['added'], 'removed': removed}
