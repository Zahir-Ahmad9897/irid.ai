# Organization-wide timetable resource pooling

## FR-TIMETABLE-RESOURCE-POOL-001 — Organization administrator room and lab pooling

- **Goal:** Allow an organization administrator or owner to generate timetables using any active room or lab owned by the same organization when a department's own capacity is insufficient.
- **Preconditions:** The actor has authenticated `owner` or `org_admin` timetable access, and every submitted resource is revalidated against the actor's organization by the trusted gateway.
- **Expected behavior:** Owned rooms and labs are preferred first. Foreign-department rooms and labs are eligible without individual sharing grants and are marked as borrowed in generated output.
- **Calendar behavior:** Semester active weekdays restrict that semester's sessions, not room availability. Rooms and labs remain available across all five organization working days. Borrowed sessions prefer days when the room owner's active semesters do not meet; borrowing on owner-active days remains allowed when required and conflict-free.
- **Failure behavior:** A department administrator remains limited to owned and explicitly granted rooms. A client-supplied pooling policy that does not match the authenticated role is rejected before solver execution.
- **Authorization:** Role and tenant scope are server-authoritative; client role state never grants access.
- **Acceptance criteria:** Organization-admin generation can resolve a home lab shortage from another department's compatible capacity; home capacity wins whenever it can satisfy the schedule; department-admin generation cannot enable unrestricted pooling.
- **Verification evidence:** Gateway scope tests, solver home-priority tests, preflight tests, and frontend payload contract tests.
