import json
import sys

def verify(in_file, out_file):
    with open(in_file) as f: indata = json.load(f)
    with open(out_file) as f: outdata = json.load(f)

    if outdata['status'] not in ['OPTIMAL', 'FEASIBLE']:
        print("Output does not contain a solved timetable.")
        return

    cfg = indata['config']
    tick_min = cfg['tick_minutes']

    def to_ticks(hhmm):
        h, m = map(int, hhmm.split(':'))
        return (h * 60 + m) // tick_min

    day_start = to_ticks(cfg['day_start_time'])
    day_end   = to_ticks(cfg['day_end_time'])
    brk_start = to_ticks(cfg['break_start_time']) - day_start
    brk_end   = to_ticks(cfg['break_end_time']) - day_start
    ticks_per_day = day_end - day_start

    teacher_max = {t['id']: t['max_daily_ticks'] for t in indata['teachers']}
    min_sess_per_day = cfg['min_sessions_per_active_day']

    errors = []
    t_occ, r_occ, s_occ = {}, {}, {}
    t_day_ticks = {}     # (teacher, day) -> total ticks
    sec_day_sessions = {}  # (section, day) -> count
    sec_day_intervals = {}  # (section, day) -> (start, end, course)

    for sess in outdata['sessions']:
        day = sess['day']
        st = sess['start_tick']
        lg = sess['length']

        if st < brk_end and st + lg > brk_start:
            errors.append(f"Break collision in {sess['course']}")

        if st < 0 or st + lg > ticks_per_day:
            errors.append(f"Session {sess['course']} out of day bounds (start={st}, len={lg}, ticks_per_day={ticks_per_day})")

        for t in range(st, st + lg):
            gt = day * ticks_per_day + t

            if gt in t_occ.setdefault(sess['teacher'], []): errors.append(f"Double booking: Teacher {sess['teacher']} at Tick {gt}")
            t_occ[sess['teacher']].append(gt)

            if gt in r_occ.setdefault(sess['room'], []): errors.append(f"Double booking: Room {sess['room']} at Tick {gt}")
            r_occ[sess['room']].append(gt)

            for sec in sess['sections']:
                if gt in s_occ.setdefault(sec, []): errors.append(f"Double booking: Section {sec} at Tick {gt}")
                s_occ[sec].append(gt)

        key = (sess['teacher'], day)
        t_day_ticks[key] = t_day_ticks.get(key, 0) + lg

        for sec in sess['sections']:
            skey = (sec, day)
            sec_day_sessions[skey] = sec_day_sessions.get(skey, 0) + 1
            sec_day_intervals.setdefault(skey, []).append((st, st + lg, sess['course']))

    for (t, day), ticks in t_day_ticks.items():
        cap = teacher_max.get(t)
        if cap is not None and ticks > cap:
            errors.append(f"Teacher {t} exceeds max_daily_ticks on day {day}: {ticks} > {cap}")

    batch_by_section = {section['id']: section['batch_id'] for section in indata['sections']}
    if 'max_section_idle_minutes' in cfg:
        max_idle_ticks = int(cfg['max_section_idle_minutes']) // tick_min
        for (sec, day), intervals in sec_day_intervals.items():
            ordered = sorted(intervals)
            for previous, current in zip(ordered, ordered[1:]):
                idle_ticks = current[0] - previous[1]
                if idle_ticks > max_idle_ticks:
                    errors.append(
                        f"Section {sec} has a {idle_ticks * tick_min}-minute idle gap on day {day} "
                        f"between {previous[2]} and {current[2]}"
                    )
    active_days_by_batch = {batch['id']: batch.get('active_days', list(range(len(cfg['working_days'])))) for batch in indata['batches']}
    if min_sess_per_day >= 2:
        for sec, batch in batch_by_section.items():
            for day in active_days_by_batch[batch]:
                count = sec_day_sessions.get((sec, day), 0)
                if count < min_sess_per_day:
                    errors.append(f"Section {sec} has only {count} session(s) on active day {day}, below min_sessions_per_active_day={min_sess_per_day}")
    else:
        for (sec, day), count in sec_day_sessions.items():
            if count > 0 and count < min_sess_per_day:
                errors.append(f"Section {sec} has only {count} session(s) on day {day}, below min_sessions_per_active_day={min_sess_per_day}")

    if errors:
        print("VERIFIER FAILED:")
        for e in errors: print(e)
    else:
        print("VERIFIER PASSED: 0 Violations (No double-bookings, break collisions, teacher overload, or min-session violations)")

if __name__ == '__main__':
    verify(sys.argv[1], sys.argv[2])
