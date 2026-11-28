# Timetable constraint contract

## FR-TIMETABLE-CONSTRAINT-001 — Hard scheduling invariants

- **Goal:** Every timetable returned as successful is complete and safe to apply for arbitrary tenant-owned identifiers and catalog sizes within service limits.
- **Preconditions:** The trusted gateway has established tenant, role, department scope, resource ownership, and organization-pooling policy.
- **Hard constraints:**
  - every required course/section occurrence appears exactly once;
  - a course uses its assigned teacher, configured duration and required room type;
  - sessions use only the semester's active weekdays and remain inside the teaching day without crossing the break;
  - teachers, rooms and sections never overlap, including reservations from earlier decomposition stages;
  - room seating capacity, sharing authorization and borrowing-distance limits are satisfied;
  - teacher daily limits and inter-department travel time are satisfied;
  - recurring occurrences for the same course/section group use distinct days;
  - a teacher meets the same section at most once per day;
  - pinned placements remain unchanged.
- **Failure behavior:** No partial result is returned as successful. Invalid input, proven infeasibility, timeout, and invalid solver output remain distinct states.
- **Acceptance:** An independent post-solve validator reconstructs these rules from the submitted snapshot and rejects any incomplete or invalid draft.

## FR-TIMETABLE-CONSTRAINT-002 — Soft preferences

- **Goal:** Improve timetable quality without turning an otherwise valid timetable into an error.
- **Soft constraints:** own-department rooms first; borrowed rooms on owner-inactive days first; teacher preferred windows in maximum/high/medium/low order; fewer student idle gaps; preferred sessions per used day; borrowed travel distance; seeded draft variation.
- **Expected behavior:** Hard feasibility is established before optional optimization. An optimization timeout returns the valid draft with a warning.
- **Configurable policy:** `constraint_modes.section_daily_minimum` is `soft` by default and may be explicitly changed to `hard`. `constraint_modes.section_idle_gap` supports `hard`, `relax_at_scale`, and `off`.
- **Acceptance:** A soft preference alone never causes failed generation.

## FR-TIMETABLE-CONSTRAINT-003 — Organization capacity and borrowing

- **Goal:** Treat capacity as a necessary precondition while preserving collision correctness.
- **Expected behavior:** Required weekly room/lab hours include duration, frequency and section multiplicity. Supply uses block-packable hours before and after the break across every organization working day. Semester active weekdays restrict students, not room availability.
- **Organization admin:** All same-tenant compatible resources form one pool. Home resources are preferred; only the remaining departmental need is borrowed. A capacity error is emitted only when required compatible hours exceed reachable compatible hours.
- **Important distinction:** Aggregate hours cannot prove schedulability because teacher, section, recurrence, seat-capacity and simultaneous-use constraints may still conflict. Such failures must be reported under their actual category, never as a capacity shortage.

## FR-TIMETABLE-CONSTRAINT-004 — Controlled relaxation and verification

- **Expected behavior:** Large snapshots may decompose by department or semester. Every prior teacher/room interval becomes a hard reservation. Later attempts must change the decomposition order or strategy.
- **Relaxation:** Only policies declared relaxable may be omitted, and the result records `relaxed_constraints` and produces an operator warning.
- **Successful-run communication:** Capacity satisfied through authorized borrowing is reported in the capacity comparison, not as a warning. Successful runs expose only actionable policy/preference review items, hide internal solver-path terminology, and state that hard constraints passed independent validation.
- **Forbidden states:** relaxing collision, completeness, active-day, break, capacity, ownership, teacher-limit, recurrence, travel, or pin constraints; accepting output only because CP-SAT reported `FEASIBLE`.
- **Verification evidence:** solver, preflight, independent-validator, retry, gateway and frontend tests.

## FR-TIMETABLE-CONSTRAINT-005 — SaaS resource bounds

- **Goal:** Prevent one tenant's combinatorial input from exhausting shared solver capacity.
- **Expected behavior:** Limits apply to expanded weekly sessions and estimated session-to-room assignment choices, rather than fixed department names or demo data. Deployment operators may raise reviewed limits through `TIMETABLE_MAX_EXPANDED_SESSIONS` and `TIMETABLE_MAX_ROOM_ASSIGNMENT_CANDIDATES`.
- **Job retention:** Terminal in-memory jobs expire and the store is capped through `TIMETABLE_JOB_RETENTION_SECONDS` and `TIMETABLE_MAX_RETAINED_JOBS`.
- **Collection limits (one contract for every data source):** the gateway rejects, before any database or solver work, more than 50 departments, 2000 teachers, 2000 rooms/labs, 64 active semesters, 1400 sections, or 10000 course assignments, naming the collection, the submitted count, and the limit. The auth-service workspace policy (`TIMETABLE_WORKSPACE_LIMITS`) mirrors these numbers, and the solver request model keeps larger defensive bounds so a request accepted by the gateway is never rejected later with a raw validation list.
- **Job ownership (INV-AUTH-001):** the gateway stamps every proxied timetable request with a server-derived owner key (`x-timetable-owner`, client values are discarded). The solver binds each job to that key and answers an unknown or foreign job with the same 404, so a leaked job id cannot disclose another tenant's schedule.
- **Fairness:** at most one active generation per owner and `TIMETABLE_MAX_CONCURRENT_JOBS` per process (both answer 429 with a retry hint); the service clamps CP-SAT threads to `TIMETABLE_MAX_SOLVER_WORKERS`; an active job with no update for twice the retry budget is expired as failed.
- **Error envelope:** gateway and solver HTTP errors use `{ "detail": string }`; non-JSON upstream failures are rewritten into that envelope and transport errors become 503. Job outcomes keep `status` plus `error` and `diagnostics`, where each diagnostic is routed from the message's leading `[TAG]`.
- **Failure behavior:** Oversized requests are rejected before CP-SAT model construction with a safe message recommending a smaller scope or reviewed quota change.
