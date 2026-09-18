# UET Mardan Pilot Plan

This document extracts the necessary operational features for the initial university pilot deployment.

## Pilot Scope

- **Target**: UET Mardan (Single institution/tenant).
- **Users**: Org Admins (IT), Department Admins (Clerks), Teachers, Students (Biometric targets).
- **Goal**: Validate face recognition accuracy, PAD reliability, and attendance workflow in live classrooms.

## Required Capabilities (PILOT_REQUIRED)

These MUST be completed before the pilot goes live.

1. **Course-Level Attendance Policy (GAP-ATT-001/002)**
   - Need to implement 75% calculation logic.
2. **HEC/PEC Export (GAP-EXPORT-001)**
   - Need to export attendance sheets as CSV for course files.
3. **Camera Health Probes (GAP-CAM-001)**
   - Cannot rely on manual checking; if a camera goes offline, IT must be alerted immediately.
4. **Tenant Isolation Fix (GAP-SEC-001)**
   - Must secure `GET /audit-log` before real names and data are loaded.

## Post-Pilot Enhancements (POST_PILOT)

These can be deferred until after initial validation.

1. Terminology abstraction (GAP-MULTI-001) — "Student" and "Semester" are fine for UET Mardan.
2. Automated retention/purging of old logs (GAP-PRIV-001) — Storage will be sufficient for the pilot duration.
3. Formal consent tracking UI (GAP-PRIV-002) — Can be handled via paper forms initially.
4. Full accessibility overhaul (GAP-A11Y-001).

## Out of Scope

1. Fully integrating with an existing university ERP (standalone operation for pilot).
2. Advanced student-facing portals (teachers and admins only for now).
