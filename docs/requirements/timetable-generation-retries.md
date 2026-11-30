# Predictable timetable generation retries

## FR-TIMETABLE-RETRY-001 — Automatic bounded generation attempts

- **Goal:** Automatically recover from search-order dead ends without requiring the administrator to repeatedly press Generate, and use the whole search time the administrator chose.
- **Preconditions:** Preflight validation succeeds and an authorized timetable generation job is accepted.
- **Expected behavior:** The service runs attempts until one succeeds, the search time limit is reached, or six attempts have run. Each attempt uses a distinct deterministic seed. Multi-department organizations are scheduled semester by semester first (largest and most teacher-contended semesters first); attempt 3 uses the department-at-a-time plan, and later attempts rotate the semester order. The time limit is split 200:50:50 over the first three attempts as a plan only: time an attempt does not use rolls over, and from attempt 3 an attempt may use all remaining time. Inside an attempt, each semester or department stops at its first valid draft, so its unused time flows to the next; a hard subproblem may use the time left after a minimum reserve for each later subproblem. Once the semester-by-semester timetable is complete, a bounded quality pass may use part of the remaining time (FR-TIMETABLE-QUALITY-001).
- **Evidence for the design (2026-11-30):** For a 5-department, 18-semester, 378-session organization on a 4-thread laptop, the former fixed slices ended a 15-minute job after 275 s with "Timed out". CP-SAT presolve probing then used 14.8 s of a 16.5 s solve for a 12-session semester. With probing disabled for first-feasible solves and the allocation above, the same job produced a complete, validated timetable. Semester-by-semester took 187 s; department-at-a-time used 409 s and failed.
- **Failure behavior:** Hard preflight errors fail immediately without retries. A semester or department that is infeasible with nothing else scheduled ends the job at once, because no other order can help. If no attempt succeeds, the last solver diagnostic is returned with no partial timetable.
- **Authorization:** Existing timetable authentication, role, tenant, and resource-pooling enforcement remains unchanged across every attempt.
- **Acceptance criteria:**
  - Job polling exposes the attempt number, the attempt cap, whole-search progress against the time limit, and the time left.
  - A successful attempt ends retries immediately.
  - A large valid timetable may declare only configured soft-policy relaxations, and it must still pass the independent hard-constraint validator.
  - The frontend presents an accessible progress bar and the retry status.
- **Verification evidence:**
  - `timetable/tests/test_api_home_priority.py` covers rollover, the attempt cap and progress.
  - `timetable/tests/test_search_budget.py` covers the split and the subproblem allocation.
  - `timetable/tests/test_home_priority.py` covers the strategy order.
  - Frontend source-contract tests.

## FR-TIMETABLE-DEADLINE-001 — The search time limit is a hard stop

- **Goal:** When the chosen search time limit is reached, generation stops at once and says so.
- **Expected behavior:** The limit runs from the start of the job. When it passes, the running CP-SAT search is interrupted through the shared cancellation probe within about half a second. The job then completes with `timed_out: true`, no sessions, and a message that names the limit, states that this does not prove the timetable impossible, and suggests a longer limit or relaxing a strict rule.
- **Failure behavior:** A timeout is never reported as proven infeasibility or as a user stop. A user stop remains a separate, failed-and-stopped outcome.
- **Acceptance criteria:**
  - A job never runs past its limit plus the interruption latency.
  - The progress bar is measured against the limit.
  - The time-left estimate never exceeds the limit.
- **Verification evidence:** `test_search_time_limit_is_a_hard_stop_reported_as_timed_out` and the offline replay of the 2026-11-30 job at 5 minutes, which stopped at 292 s with the time-out message.

## FR-TIMETABLE-QUEUE-001 — A busy solver queues jobs fairly and survives worker loss

- **Goal:** Many organizations can generate at the same time. A busy solver makes a job wait its turn instead of refusing it, and solver capacity can grow without changing the API service.
- **Preconditions:** A PostgreSQL job database with migration 131. The in-memory development mode has no queue.
- **Expected behavior:**
  - Admission accepts a job while queued plus running jobs are below `TIMETABLE_MAX_QUEUED_JOBS` (default 25). Workers claim the oldest queued job first.
  - Polling a queued job returns `queue_position` (1 means next). The page shows the place in line and that the search time starts only when generation begins; the time limit runs from the start of solving, never from submission.
  - Solving happens in threads inside the API service (`TIMETABLE_EMBEDDED_WORKERS`, default 2) and in any number of dedicated `python -m timetable.worker` processes (`docker compose --profile workers up --scale timetable-worker=N`), all sharing one queue.
  - A running job's lease (`TIMETABLE_JOB_LEASE_SECONDS`, default 90) is renewed every third of that period. If a worker dies, another worker reclaims the job within one lease period. A worker that shuts down hands its running job back at once. A job interrupted three times fails with "Worker interrupted repeatedly".
- **Fairness:** One active (queued or running) job per owner, and at most `TIMETABLE_MAX_JOBS_PER_ORGANIZATION` (default 2) per organization, so one tenant with many administrators cannot fill the queue. An external user is their own tenant.
- **Failure behavior:** HTTP 429 with a specific message: the owner already has a job, the organization reached its limit, or the service queue is full (`Retry-After: 60`). A worker whose lease was taken over is fenced out and cannot overwrite the result.
- **Authorization:** Unchanged. Jobs remain bound to the gateway-stamped owner; `queue_position` discloses only a count, never another tenant's job.
- **Acceptance criteria:**
  - More jobs than solver slots are accepted and complete in arrival order.
  - Positions are consecutive.
  - The per-owner, per-organization and service limits each return their own message.
  - A job from a dead or stopped worker is reclaimed.
- **Verification evidence:** `timetable/tests/test_job_queue.py`, including three PostgreSQL tests: admission and positions; six jobs from three organizations completing on two worker slots with at most two running at once; and lease expiry, fencing and hand-back. Also `frontend/tests/timetable-queue.test.js`.

## FR-TIMETABLE-QUALITY-001 — Leftover search time improves a large timetable

- **Goal:** A large organization's timetable is not just the first valid one. Time left in the search limit improves the soft goals, without risking the valid result or making the administrator wait for the whole limit.
- **Preconditions:** A complete timetable was found by the semester-by-semester plan (multi-department organizations of 200+ sessions, or single departments of 40+ sessions with several semesters). Smaller organizations already optimize inside one solve.
- **Expected behavior:**
  - Semesters with any soft-goal cost are revisited worst first. Each is re-solved with every other semester fixed and its current placement as the starting hint, under the solver's quality objective: no extra borrowing, then fewer days with fewer classes than preferred, then teacher time preferences by priority.
  - Unused time rolls over to the next semester.
  - The pass may take at most `TIMETABLE_IMPROVEMENT_TIME_RATIO` (default 1.0; 0 turns it off) times the time finding the timetable took. It always ends at least max(3 s, 5%) before the attempt's limit.
  - The job result carries `quality`: semesters considered and improved, seconds used, and before/after counts of met preferences, short days and borrowed rooms. The success message states the measured change; nothing is said when nothing improved.
- **Failure behavior:**
  - A semester's re-solve is kept only when it places every session and its cost strictly falls.
  - The combined timetable is re-validated with the independent hard-constraint validator; if it fails, the original draft is returned unchanged.
  - A stop request during the pass stops the job as usual.
- **Authorization:** Unchanged; the pass runs inside the owner's job.
- **Acceptance criteria:**
  - Improvement never lowers quality or borrows more.
  - It never turns a found timetable into a timeout.
  - It never exceeds its allowance.
- **Verification evidence:** `timetable/tests/test_quality_pass.py`: a real CP-SAT re-solve moves classes into the preferred window; the time allowance and deadline margin; worse or incomplete results are rejected; the revalidation fallback, both kept and rejected; the job report; and the off switch. Also `frontend/tests/timetable-queue.test.js` (the message). Offline replay of the 378-session, 18-semester organization (2026-11-30, 4-thread laptop, 20-minute limit):
  - The draft was found in 131 s, and the pass used 131 s (4.4 minutes in total, attempt 1).
  - 13 of 18 semesters improved.
  - Teacher time preferences met went from 10 to 13 of 21.
  - Days with fewer classes than preferred went from 50 to 31.
  - Borrowed rooms went from 66 to 47.
  - The result passed the validator.

## FR-TIMETABLE-DRAFT-001 — A generated timetable persists until its owner deletes it

- **Goal:** A generated timetable stays visible after refresh, logout, another browser or device, server job retention, and failed or stopped newer generations, until its owner deletes it.
- **Expected behavior:**
  - The timetable worker writes the latest successful result per owner and data source (`manual`, `system`) to `timetable_drafts` in the same transaction that completes the job.
  - The browser loads the server copy first. It keeps a local copy only to track a running job and as a fallback when the server cannot be reached. A timetable saved only in the browser before this feature is uploaded once.
  - Saving edits and applying update the server copy.
  - A new successful generation replaces the draft for that data source and clears its edits and applied state.
- **Failure behavior:**
  - A draft-storage fault never loses the finished job: the draft write is a savepoint, the job reports `draft_saved: false`, and the browser uploads the timetable itself.
  - Failed, timed-out or stopped generations never replace the draft.
  - A change or delete aimed at an older draft than the server's returns 409.
  - A failed delete leaves the timetable in place.
- **Authorization:**
  - Drafts are scoped by the gateway-stamped owner key, never a browser value. Other owners receive 404, and requests with no owner receive 403.
  - Delete removes only the generated draft; applied timetable entries stay active.
- **Acceptance criteria:**
  - Delete asks for confirmation, with the safe "Keep timetable" option focused.
  - The manual and system timetables never overwrite each other.
  - Request bodies are bounded at 5,000 rows.
- **Verification evidence:**
  - `timetable/tests/test_timetable_drafts.py`, including two PostgreSQL tests run against the live schema: atomic completion and the storage-fault path.
  - `backend/tests/test_timetable_draft_gateway.py`.
  - Frontend source-contract tests.
  - Migrations 137–139.

## FR-TIMETABLE-DIAGNOSTIC-001 — Actionable failure recovery

- **Goal:** Explain why generation stopped and take the administrator directly to the relevant repair workflow.
- **Expected behavior:** Preflight and solver failures retain their real status and return structured teacher, room/lab, semester/section, and course diagnostics where applicable. Each diagnostic includes a concise corrective action and an authorized internal settings path.
- **Failure behavior:** The system must not present a timeout as proven infeasibility or replace a specific validation failure with a generic shared-resource message.
- **Authorization:** Repair links navigate only to existing screens; server-side authorization remains authoritative for every subsequent mutation.
- **Acceptance criteria:** Unresolved failures show "How to resolve this" cards and direct settings links, and no partial timetable is presented as successful.
