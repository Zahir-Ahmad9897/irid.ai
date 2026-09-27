import json
import sys

LAB_TICKS = 4  # must match the lab length used in solver.py


def preflight(input_file):
    with open(input_file) as f:
        data = json.load(f)

    cfg = data['config']
    errors = []
    warnings = []

    # ---- basic reference checks ----
    t_ids = {t['id'] for t in data['teachers']}
    for c in data['courses']:
        if c['teacher'] not in t_ids:
            errors.append(f"Course {c['id']} references missing teacher {c['teacher']}")

    # ---- time geometry ----
    tick_min = cfg['tick_minutes']

    def to_ticks(hhmm):
        h, m = map(int, hhmm.split(':'))
        return (h * 60 + m) // tick_min

    day_start = to_ticks(cfg['day_start_time'])
    day_end   = to_ticks(cfg['day_end_time'])
    brk_start = to_ticks(cfg['break_start_time'])
    brk_end   = to_ticks(cfg['break_end_time'])

    morning_block   = brk_start - day_start
    afternoon_block = day_end - brk_end
    num_days = len(cfg['working_days'])

    # ---- lookups ----
    batch_dept = {b['id']: b['dept'] for b in data['batches']}
    secs_per_batch = {}
    for s in data['sections']:
        secs_per_batch[s['batch_id']] = secs_per_batch.get(s['batch_id'], 0) + 1

    def sess_len(c):
        if c['credit_hours'] == 3:
            return 3
        if c['credit_hours'] == 2:
            return 4
        return LAB_TICKS

    # ---- demand ----
    need = {}   # (dept, room_type) -> ticks
    lens = {}   # room_type -> set of session lengths
    for c in data['courses']:
        L = sess_len(c)
        n = 2 if c['credit_hours'] == 3 else 1
        secs = 1 if c.get('is_merged') else secs_per_batch.get(c['batch'], 0)
        t = c['req_room_type']

        if L > max(morning_block, afternoon_block):
            errors.append(f"Course {c['id']} needs {L} contiguous ticks but no block "
                          f"(morning={morning_block}, afternoon={afternoon_block}) is large enough")

        key = (batch_dept[c['batch']], t)
        need[key] = need.get(key, 0) + L * n * secs
        lens.setdefault(t, set()).add(L)

    # ---- supply (block-packing aware) ----
    # A room can host floor(block / L) sessions per block; sessions cannot cross the break.
    # Use the worst case over the session lengths present for that room type.
    def usable_per_day(t):
        return min((morning_block // L) * L + (afternoon_block // L) * L for L in lens[t])

    cap = {}
    for r in data['rooms']:
        if r['type'] not in lens:
            continue
        k = (r['dept'], r['type'])
        cap[k] = cap.get(k, 0) + usable_per_day(r['type']) * num_days

    # per-department shortfall: warning only (borrowing may fix it)
    for k, req in sorted(need.items()):
        avail = cap.get(k, 0)
        if req > avail:
            warnings.append(f"[CAPACITY] {k[0]} {k[1]} needs {req} ticks, has {avail} natively. "
                            f"Will attempt cross-department borrowing.")

    # global shortfall: hard error (borrowing cannot fix it)
    for t in lens:
        total_need = sum(v for (d, tt), v in need.items() if tt == t)
        total_cap  = sum(v for (d, tt), v in cap.items() if tt == t)
        if total_need > total_cap:
            errors.append(f"[GLOBAL] {t}: needs {total_need} ticks, max usable {total_cap} "
                          f"even with full borrowing")
        else:
            print(f"[OK] {t}: demand {total_need} ticks <= global usable {total_cap}")

    if errors:
        print("PREFLIGHT FAILED:")
        for e in errors:
            print(e)
        sys.exit(1)
    else:
        for w in warnings:
            print(w)
        print("PREFLIGHT PASSED: Ready to solve.")


if __name__ == '__main__':
    preflight(sys.argv[1])