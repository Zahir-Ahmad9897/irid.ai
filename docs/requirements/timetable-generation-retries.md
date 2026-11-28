# Predictable timetable generation retries

## FR-TIMETABLE-RETRY-001 — Automatic bounded generation attempts

- **Goal:** Automatically recover from search-order dead ends without requiring the administrator to repeatedly press Generate.
- **Preconditions:** Preflight validation succeeds and an authorized timetable generation job is accepted.
- **Expected behavior:** The service performs up to three full attempts. Each attempt uses a distinct deterministic seed and the large-organization path schedules every department as one model so shared teachers are coordinated before another department reserves resources. Attempts receive 140, 80, and 80 seconds respectively, giving a predictable five-minute maximum search budget. Later attempts materially change the department and recovery ordering rather than repeating the same search.
- **Failure behavior:** Hard preflight errors fail immediately without retries. If all attempts fail, the final solver diagnostic is returned with no partial timetable.
- **Authorization:** Existing timetable authentication, role, tenant, and resource-pooling enforcement remains unchanged across every attempt.
- **Acceptance criteria:** Job polling exposes attempt number, maximum attempts, per-attempt progress, attempt limit, and estimated remaining seconds. A successful attempt ends retries immediately. A large valid timetable may declare only configured soft-policy relaxations; it must still pass the independent hard-constraint validator. The frontend presents an accessible progress bar and retry status.
- **Verification evidence:** Timetable API retry tests and frontend source-contract tests.

## FR-TIMETABLE-DIAGNOSTIC-001 — Actionable failure recovery

- **Goal:** Explain why generation stopped and take the administrator directly to the relevant repair workflow.
- **Expected behavior:** Preflight and solver failures retain their real status and return structured teacher, room/lab, semester/section, and course diagnostics where applicable. Each diagnostic includes a concise corrective action and an authorized internal settings path.
- **Failure behavior:** The system must not present a timeout as proven infeasibility or replace a specific validation failure with a generic shared-resource message.
- **Authorization:** Repair links navigate only to existing screens; server-side authorization remains authoritative for every subsequent mutation.
- **Acceptance criteria:** Constrained departments are scheduled before departments with sufficient home capacity; unresolved failures show “How to resolve this” cards and direct settings links; no partial timetable is presented as successful.
