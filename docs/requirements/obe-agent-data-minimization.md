# OBE agent data minimization

## OBE-PRIV-001

**Goal:** Agent-assisted OBE review uses only the minimum academic evidence needed for aggregate quality analysis.

**Preconditions:** An authorized user requests analysis of a saved course-file revision with a current offering roster.

**Expected behavior:** The trusted auth service calculates attainment locally and sends the agent service only aggregate CLO/PLO results, roster size, mark-record count, course-file metadata, and policy metadata.

**Failure behavior:** Invalid marks, an out-of-scope student, or invalid course evidence fails before any agent request is made. The system does not fall back to sending raw evidence.

**Authorization:** Existing tenant, offering, entitlement, and human-review authorization remains mandatory.

**Forbidden state:** Agent-service requests, external-model prompts, and stored agent input snapshots must not contain student IDs, registration numbers, names, individual scores, or student-level attainment rows.

**Acceptance criteria:**

- Individual marks are replaced with an empty list before the boundary.
- Aggregate attainment contains no per-student rows.
- The roster is represented only by its count.
- Focused contract tests inspect serialized outbound payloads.
- Existing deterministic attainment and governed human-review tests continue to pass.
