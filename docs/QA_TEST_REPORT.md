# QA test report

The latest HEC/PEC-informed fail-first tests and remaining accreditation gaps are
recorded in `docs/OBE_REGULATORY_QA.md`.

The reviewed student/faculty photo-card workflow, metadata invariants and
remaining boundaries are recorded in `docs/BULK_ENROLLMENT_CONTRACT.md`.

Branch: `codex/modular-obe-improvements`

## Defects reproduced and resolved

| ID | Severity | Reproduction | Resolution |
|---|---|---|---|
| QA-OBE-001 | High | Approve a complete OBE file, drop its marked student, then read the approved file. The API returned HTTP 500 because it recalculated against the live roster before using the immutable snapshot. | Approved reads and exports now use the approval roster and attainment snapshot without live recalculation. Integration regression retained. |
| QA-AUTH-001 | High | Live recognition requests a JWT every 900 ms. The 60/15-minute auth limiter blocks a normal session in about one minute. | Added expiry-aware token caching, concurrent request deduplication, cache clearing on login/logout, a strict sign-in limit and a separate operational auth limit. |
| QA-ENROLL-001 | High | The bulk screen submitted only photo and name, but the backend requires registration number and department; every bulk student request failed with HTTP 400. | Added an explicit `REGISTRATION__STUDENT_NAME` contract, editable validation, department selection, keyboard activation and complete multipart metadata. |

## Automated adversarial coverage

| Area | Cases |
|---|---|
| Tenant/vector isolation | Cross-tenant identical vectors, model mismatch, empty roster, roster outsider closer than member, scoped and idempotent deletion, concurrent enrollment/search |
| Authentication | Token reuse, expiry safety window, 50 concurrent callers, failed refresh recovery, login/logout cache invalidation boundary |
| OBE | Optimistic revision conflict, approval/reopen state machine, immutable snapshot after roster change, outside-roster marks, duplicates, missing marks, target boundaries, 250 randomized complete matrices |
| Assessments | Component maximum boundaries, incomplete submission rejection, immutable edit window, tenant/role isolation, policy versus legacy route isolation |
| Attendance | Pending evidence, cancelled/excused rules, session/hour bases, invalid duration, 500 randomized histories and percentage invariants |
| Subscription | Inactive/future/expired decisions, invalid tier/date/quota keys, integer boundaries, camera/identity quota enforcement paths |
| Input security | Non-finite values, oversized decoded pixels, malformed vectors, CSV spreadsheet-formula prefixes, bounded OBE collections |
| Camera/PAD | Purpose separation, unavailable PAD fail-closed behavior, temporal liveness, configured security camera liveness |

## Manual and environment-dependent test queue

- Real PostgreSQL lock/concurrency stress with multiple service replicas.
- Qdrant network interruption during enroll/delete and recovery observation.
- RTSP ingestion is not implemented and cannot be acceptance-tested yet.
- Physical replay/presentation attacks under target cameras and lighting.
- WCAG 2.2 AA keyboard, screen-reader, contrast and 320-pixel reflow audit.
- Backup/restore, failover, load, penetration and incident-response exercises.
- Institution-approved HEC/PEC policy and OBE evidence validation.

Automated success is not regulatory certification or biometric accuracy evidence.
