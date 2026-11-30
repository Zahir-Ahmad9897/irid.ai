# Predictable timetable generation retries

## FR-TIMETABLE-RETRY-001 — Automatic bounded generation attempts

- **Goal:** Automatically recover from search-order dead ends without requiring the administrator to repeatedly press Generate, and use the whole search time the administrator chose.
- **Preconditions:** Preflight validation succeeds and an authorized timetable generation job is accepted.
- **Expected behavior:** The service runs attempts until one succeeds, the search time limit is reached, or six attempts have run. Each attempt uses a distinct deterministic seed. Multi-department organizations are scheduled semester by semester first (largest and most teacher-contended semesters first); attempt 3 uses the department-at-a-time plan, and later attempts rotate the semester order. The time limit is split 200:50:50 over the first three attempts as a plan only: time an attempt does not use rolls over, and from attempt 3 an attempt may use all remaining time. Inside an attempt, each semester or department stops at its first valid draft, so its unused time flows to the next; a hard subproblem may use the time left after a minimum reserve for each later subproblem.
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
