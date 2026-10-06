# Identity directory management

## FR-IDENTITY-010 — Unified organization directory

- **Goal:** Organization and department administrators see academic people as soon as they are registered, whether or not biometric enrollment is complete.
- **Preconditions:** The administrator has an active organization membership and an enabled academic/security module.
- **Expected behavior:** The directory reads active `people` records, supplements legacy biometric-only records, and reports separate student/faculty totals.
- **Failure behavior:** A scoped, actionable error is shown; fabricated empty counts are not displayed.
- **Authorization:** Organization administrators can view every department. Department administrators can view only assigned departments.
- **Acceptance:** A student registered by a Software department administrator appears in the organization administrator's student count and list without biometric enrollment.

## FR-IDENTITY-011 — Department filtering

- **Goal:** Organization administrators can filter students and faculty by department.
- **Expected behavior:** Search, type, pagination, totals, and department filters are applied server-side and remain tenant scoped.
- **Authorization:** A department administrator cannot expand the filter beyond assigned departments.
- **Acceptance:** Selecting Software returns only active Software people and a Software-scoped total.

## FR-IDENTITY-012 — Profile correction

- **Goal:** Authorized administrators can correct enrollment metadata.
- **Expected behavior:** Name and registration identifier are required; student batch/intake data and faculty specialization are validated by type. Expected completion remains system-derived.
- **Account behavior:** A linked login email is editable. Passwords are never returned or prefilled; administrators may enter a matching new-password pair of at least 12 characters, after which existing sessions are revoked. Blank password fields preserve the current credential.
- **Authorization:** Organization administrators may select any active department in their organization. Department administrators are limited to assigned departments.
- **Acceptance:** A saved correction is immediately visible in the directory and produces a tenant audit event.

## FR-DELETE-010 — Safe profile archival

- **Goal:** Authorized administrators can remove erroneous academic directory profiles without leaving biometric or scheduling state inconsistent.
- **Expected behavior:** Profiles without active biometric data can be archived with a reason. Active student course enrollments are dropped. Faculty and person rows receive an archive timestamp while all foreign-key-referenced scheduling, attendance, and assessment history remains stored.
- **Failure behavior:** Active biometric records block profile archival and direct the administrator to the audited biometric deletion workflow. A department administrator cannot archive faculty whose active teaching assignment extends outside that administrator's department scope.
- **Authorization:** Organization administrators may edit and archive any student or faculty profile in their organization. Department administrators may edit and archive only profiles in assigned departments; cross-department faculty cleanup requires an organization administrator.
- **Acceptance:** Archival is transactional, tenant scoped, audited, never leaves an active biometric identity pointing at an archived person, and does not erase historical academic evidence.
- **Discovery and recovery:** Archived profiles are excluded by default. Authorized administrators can include archived profiles in directory search and restore an archived profile within the same organization and department scope.
