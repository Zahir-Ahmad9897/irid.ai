# TARGET ARCHITECTURE

This document outlines the desired future state of the irid.ai platform, addressing the gaps identified in the AS-IS architecture.

## 1. Attendance Policy Abstraction (GAP-ATT-001)

Move from simple session-level raw evidence to a course-level aggregated policy model.

**New Entities**:
- `AttendancePolicy`: Defines the minimum percentage (e.g., 75%), late window thresholds, and auto-fail rules. Can be attached to a `Department` or a specific `Course`.
- `AttendanceSummary`: A materialized view or fast-path query calculating the current percentage for a student in an offering.

**Migration Path**:
- Add `attendance_policies` table.
- Modify `/teacher/gradebook/:id` to include live attendance percentages calculated from `attendance_records` status counts.

## 2. Reporting & Export (GAP-EXPORT-001)

Provide HEC/PEC compliant course file exports.

**Implementation**:
- Add `GET /academic/gradebook/:id/export` (CSV generation in `management.js`).
- Add `GET /teacher/sessions/:id/export` (CSV attendance sheet).
- Utilize standard CSV serialization. No heavy PDF dependencies initially.

## 3. Operations & Observability (GAP-OPS-001 & GAP-CAM-001)

Move from raw stdout to structured telemetry.

**Implementation**:
- **Backend**: Implement `structlog` for JSON-formatted logs. Add `/metrics` via `prometheus_client`.
- **Camera Health**: Add an `asyncio` background task in the backend that pings enabled camera RTSP streams every 5 minutes and updates `cameras.last_tested_at`.
- **Retention**: Implement a `DELETE FROM system_logs WHERE timestamp < NOW() - INTERVAL '30 days'` pg_cron job or equivalent background task.

## 4. Strict Database Migrations (GAP-SEC-002)

Eliminate the dual-path schema creation.

**Migration Path**:
- Remove `CREATE TABLE` and `ALTER TABLE` statements from `backend/src/db.py:init_db()`.
- Ensure all schema changes are exclusively handled by `backend/migrations/*.sql`.

## 5. Unified Authorization (GAP-RBAC-001 & GAP-SEC-001)

Remove legacy auth checks and enforce strict tenant boundaries everywhere.

**Implementation**:
- Remove `require_admin()` from `backend/api/security.py`.
- Ensure `GET /audit-log` is replaced by or strictly filters on `organization_id` utilizing the `authorize()` context from `access.py`.

## 6. Test Suite Baseline (GAP-TEST-001)

Establish the testing foundations for CI/CD.

**Implementation**:
- **Backend**: `pytest` suite targeting `test_recognizer.py` (mocking models), `test_attendance.py` (state machine), and `test_vector_store.py` (tenant isolation).
- **Auth Service**: `vitest` suite testing RBAC logic and JWT payload generation.
- **Frontend**: Playwright or Cypress for core workflows (Enrollment, Session Start).
