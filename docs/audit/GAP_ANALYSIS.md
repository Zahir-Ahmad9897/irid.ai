# Gap analysis — evidence review, 2026-11-28

The review table below supersedes the historical inventory further down. Status
refers to the original gap, not certification of a production-ready feature.
The original summary says 15 gaps but lists 13.

| ID | Reviewed status | Evidence / remaining work |
| --- | --- | --- |
| GAP-ATT-001 | Original gap closed | `auth-service/src/academic-policy.js` and `academic-router.js` implement course policies and calculations. Effective-dated university-wide settings remain separate work. |
| GAP-ATT-002 | Original gap closed | Offering attendance route returns percentages and policy source; `academic.integration.test.js` covers the workflow. |
| GAP-EXPORT-001 | Partial | CSV attendance, assessment and OBE exports exist in `academic-router.js`; a PDF accreditation course-file pack remains open. |
| GAP-SEC-001 | Original backend audit-read gap closed | `/audit-log` requires organization administration; repository uses authenticated tenant scope and scoped security-barrier views; migration 102 forces audit RLS. Backend audit isolation tests exist. This is not proof of all-table RLS or isolation of every route. |
| GAP-SEC-002 | Original gap closed | `backend/src/db.py:init_db()` opens the pool without creating tables; migrations own schema. |
| GAP-PRIV-001 | Partial | Migration 103 and `src/retention.py` implement cleanup. Verify tenant policy provisioning and DELETE authorization under a non-superuser production role. |
| GAP-PRIV-002 | Original enrollment gap closed | Migration 104 and enrollment persistence require granted versioned consent; withdrawal disables eligibility. Self-service consent/export and lifecycle deletion remain work. |
| GAP-RBAC-001 | Original gap closed | `api/security.py:require_admin()` delegates to server-side owner/org-admin checks and rejects platform administrators. `test_security_permissions.py` covers allowed and denied roles. |
| GAP-TEST-001 | Original gap closed | Backend, auth, frontend and timetable suites and CI exist. Tests do not prove all integrations or RLS roles. |
| GAP-CAM-001 | Open | Persistent proactive camera monitoring and alerts remain work. |
| GAP-OPS-001 | Partial | Auth/timetable readiness and coordinated expiry added in the current phase. Structured request logging, metrics, tracing and dashboards remain open. |
| GAP-A11Y-001 | Partial; rendered verification needed | Accessibility contracts have automated coverage. Use `docs/testing/manual-test-checklist.md`; do not infer WCAG conformance from source tests. |
| GAP-MULTI-001 | Open | Per-university terminology and translations remain work; existing locale support is not a complete terminology system. |

Additional launch gates are tracked in
[multi-university launch hardening](../requirements/multi-university-launch-hardening.md).
Migration 134 now adds forced direct/inherited tenant RLS. Shared request context
wires operational queries to transaction-local tenant settings; authentication
and maintenance use separate control access. Non-superuser policy and request
scope tests pass locally. Provisioning the separate database roles and the full
PostgreSQL 16 staging route matrix remain launch gates.
The current vector store is Qdrant, not FAISS. See the
[recovery runbook](../operations/backup-recovery.md).

## Historical inventory (superseded)

The descriptions and Open labels below record the original audit findings;
use the reviewed statuses above for present decisions.

This document details the architectural, security, privacy, and UX gaps identified during the comprehensive repository audit against UET Mardan requirements and production standards.

## Executive Summary

- **Total Gaps**: 15
- **Critical (P0/P1)**: 4 (Tenant isolation breach, missing core attendance logic, missing export)
- **High (P2)**: 9 (Schema dual-paths, missing tests, lack of retention policies)
- **Medium/Low (P3)**: 2 (Terminology abstractions, consent tracking)

---

## GAP-ATT-001: Missing Core Attendance Policy Logic

- **Area**: Attendance Domain
- **Type**: `ARCHITECTURE_GAP`
- **Severity**: P1 (High)
- **Status**: Open
- **Current Behavior**: The system tracks raw `present`/`absent` status per session but lacks the concept of a course-level policy.
- **Expected Behavior**: System must support configurable policies (e.g., 75% minimum, late windows, excused absence logic) per course or department.
- **Evidence**: `attendance.py` only models session state; no aggregation logic exists.
- **Recommendation**: Implement `AttendancePolicy` entity and aggregation endpoints for course-level reporting.
- **Required Tests**: Unit tests for policy calculation (75% threshold, late -> absent conversion rules).

## GAP-ATT-002: Missing Attendance Calculation/Reporting

- **Area**: Attendance Domain
- **Type**: `MISSING_FEATURE`
- **Severity**: P1 (High)
- **Status**: Open
- **Current Behavior**: No endpoint exists to calculate a student's overall attendance percentage for a course offering.
- **Expected Behavior**: An API endpoint and UI view to calculate and display real-time attendance percentages.
- **Evidence**: `auth-service/src/management.js` lacks aggregation endpoints.
- **Recommendation**: Add a fast SQL aggregation query for attendance percentages grouped by offering and student.

## GAP-EXPORT-001: Missing Course File Export

- **Area**: Reporting
- **Type**: `MISSING_FEATURE`
- **Severity**: P1 (High)
- **Status**: Open
- **Current Behavior**: Teachers cannot export attendance or gradebook data.
- **Expected Behavior**: System must export data in a format suitable for HEC/PEC course files (CSV/PDF).
- **Evidence**: No export endpoints in `management.js`.
- **Recommendation**: Add CSV export endpoints for `/teacher/sessions/:id/attendance` and `/teacher/gradebook/:id`.

## GAP-SEC-001: Cross-Tenant Audit Log Exposure

- **Area**: Security
- **Type**: `SECURITY_RISK`
- **Severity**: P0 (Critical)
- **Status**: Open
- **Current Behavior**: The `GET /audit-log` endpoint in FastAPI queries `audit_logs` without filtering by `organization_id`.
- **Expected Behavior**: All tenant data must be strictly isolated by `organization_id`.
- **Evidence**: [backend/api/main.py L517-523]
- **Recommendation**: Refactor endpoint to require `organization_id` or remove it if `tenant_audit_events` supersedes it.
- **Required Tests**: Integration test verifying tenant A cannot see tenant B's audit logs.

## GAP-SEC-002: Dual-Path Schema Definition

- **Area**: Database / Security
- **Type**: `ARCHITECTURE_GAP`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: `db.py`'s `init_db()` executes raw SQL to create `system_logs` and `audit_logs` at startup, bypassing migrations.
- **Expected Behavior**: All schema definitions must reside exclusively in `/migrations`.
- **Evidence**: [backend/src/db.py L20-40]
- **Recommendation**: Remove table creation from `init_db()` and rely solely on migration scripts.

## GAP-PRIV-001: Infinite Log Retention

- **Area**: Privacy
- **Type**: `PRIVACY_RISK`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: `system_logs` and `audit_logs` accumulate indefinitely.
- **Expected Behavior**: Privacy-sensitive biometric recognition logs should be purged after a configured retention period (e.g., 30 days).
- **Evidence**: No cleanup cron or TTL mechanism exists.
- **Recommendation**: Implement a background task or pg_cron job to purge old logs based on tenant settings.

## GAP-PRIV-002: Missing Biometric Consent

- **Area**: Privacy
- **Type**: `MISSING_FEATURE`
- **Severity**: P3 (Low)
- **Status**: Open
- **Current Behavior**: Students are enrolled by admins without recorded consent.
- **Expected Behavior**: The system should log implicit or explicit consent metadata during enrollment.
- **Evidence**: `people` and `biometric_identity_records` lack consent tracking fields.
- **Recommendation**: Add a `consent_recorded_at` timestamp or generic custom field for consent tracking.

## GAP-RBAC-001: Broken `require_admin` Scope

- **Area**: RBAC
- **Type**: `SECURITY_RISK`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: `require_admin` in `security.py` checks for a generic `admin` role, which doesn't match the new Better Auth tenant roles (`org_admin`, `department_admin`).
- **Expected Behavior**: It should use `access.py`'s dynamic tenant roles.
- **Evidence**: [backend/api/security.py L43-46]
- **Recommendation**: Remove `require_admin` and fully migrate to `access.py:authorize()`.

## GAP-TEST-001: Missing Test Suites

- **Area**: Testing
- **Type**: `MISSING_TEST`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: No automated test suites (`pytest`, `jest`, etc.) exist in the repository.
- **Expected Behavior**: Critical invariants (tenant isolation, PAD thresholds, auth) must have automated verification.
- **Evidence**: Absence of `tests/` directories or test runners in `package.json`.
- **Recommendation**: Establish a `pytest` suite for the backend and `vitest` for the auth service.

## GAP-CAM-001: Camera Health Monitoring

- **Area**: Operations / Cameras
- **Type**: `ARCHITECTURE_GAP`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: Cameras are defined but their actual RTSP stream health is only known when a stream is actively opened.
- **Expected Behavior**: System should proactively monitor enabled cameras and alert on failure.
- **Evidence**: `cameras.last_tested_at` exists but no background checker updates it.
- **Recommendation**: Implement a lightweight background worker to periodically probe RTSP URLs.

## GAP-OPS-001: Missing Observability

- **Area**: Operations
- **Type**: `ARCHITECTURE_GAP`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: Logs are written to stdout without structure (JSON). No metrics endpoint exists.
- **Expected Behavior**: Production system needs structured logging and Prometheus metrics for scaling.
- **Evidence**: Standard `print()` and basic `logging` used throughout.
- **Recommendation**: Add a structured JSON logger and a `/metrics` endpoint.

## GAP-A11Y-001: Undocumented Accessibility Fallbacks

- **Area**: UX / Accessibility
- **Type**: `UX_GAP`
- **Severity**: P2 (Medium)
- **Status**: Open
- **Current Behavior**: UI lacks ARIA labels; manual attendance fallback exists but is not prominent in the workflow.
- **Expected Behavior**: UI must be navigable by keyboard, and the non-biometric fallback must be clearly documented.
- **Evidence**: Manual code review of React components.
- **Recommendation**: Conduct an accessibility audit of the Vite frontend and add ARIA roles/labels.

## GAP-MULTI-001: Terminology Hardcoding

- **Area**: Multi-tenancy
- **Type**: `ARCHITECTURE_GAP`
- **Severity**: P3 (Low)
- **Status**: Open
- **Current Behavior**: UI hardcodes "Student", "Semester", "Registration Number".
- **Expected Behavior**: A generic multi-tenant SaaS should allow terminology abstraction (e.g., "Employee", "Q1", "Employee ID").
- **Evidence**: Hardcoded strings in `frontend/src/`.
- **Recommendation**: Implement a lightweight terminology/i18n dictionary context in the frontend.
