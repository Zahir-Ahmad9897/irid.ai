# ADVERSARIAL TEST CATALOG

This catalog defines adversarial scenarios based on the AS-IS architecture, prioritizing tenant isolation, presentation attacks, and concurrency limits.

## 1. Tenant Isolation (P0)

These tests target the multi-tenant data boundaries enforced by the `organization_id` column and Qdrant payloads.

| Scenario | Attack Vector | Expected Defense | Test Status |
|---|---|---|---|
| **Cross-Tenant Vector Lookup** | Tenant A uploads Tenant B's student photo via `/recognize/base64`. | The `vector_store.py` Qdrant client injects Tenant A's `organization_id` into the filter. The search yields `uncertain` or no match. | `TO BE AUTOMATED` |
| **Cross-Tenant Audit Query** | Tenant A queries `GET /audit-log`. | The API must restrict results to Tenant A's `organization_id`. | ❌ **FAILS** (See GAP-SEC-001) |
| **Cross-Tenant Identity Deletion** | Tenant A calls `DELETE /tenant-identities/{TenantB_ID}`. | The DB query `WHERE id=$1 AND organization_id=$2` returns 0 rows. 404 returned. | `TO BE AUTOMATED` |
| **Cross-Tenant Session Hijack** | Tenant A teacher tries to start an attendance session in Tenant B's room. | The `GET /teacher/schedule` query and session start query strictly filter by `t.organization_id`. | `TO BE AUTOMATED` |

## 2. Presentation Attack Detection (PAD) (P1)

These tests target the MiniFASNetV2 liveness detection and the temporal quorum logic.

| Scenario | Attack Vector | Expected Defense | Test Status |
|---|---|---|---|
| **Static Photo Attack** | Attacker holds a high-res photo to the attendance camera. | MiniFASNetV2 returns a spoof score > threshold. Temporal aggregator flags `SPOOF`. | `MANUAL ONLY` |
| **Video Replay Attack** | Attacker plays a video of the student on a tablet. | Screen moiré and bezel detection trigger PAD. | `MANUAL ONLY` |
| **Flicker Attack** | Attacker rapidly moves a photo to bypass temporal quorum. | Quorum requires 2/3 LIVE votes over ≥3 frames. Flickering yields insufficient valid frames. | `MANUAL ONLY` |
| **Endpoint Bypass** | Attacker calls `/recognize` directly without a camera stream ID. | API enforces `attendance` camera purpose requiring PAD. Rejects requests without video context. | `TO BE AUTOMATED` |

## 3. Concurrency and Locking (P2)

These tests target the thread locks in `recognizer.py` and `vector_store.py`.

| Scenario | Attack Vector | Expected Defense | Test Status |
|---|---|---|---|
| **Model Thundering Herd** | 50 concurrent requests hit a cold backend before models are loaded. | `_liveness_lock` in `recognizer.py` queues requests while exactly 1 thread loads the ONNX model. | `TO BE AUTOMATED` |
| **Simultaneous Enrollment** | Two admins enroll the same student ID simultaneously. | `UNIQUE (organization_id, registration_number)` constraint throws IntegrityError. | `TO BE AUTOMATED` |
| **Simultaneous Class Start** | Two teachers attempt to start a session in the same room. | `pg_advisory_xact_lock` in `management.js` ensures only one transaction can acquire the camera. | `TO BE AUTOMATED` |
| **Concurrent Qdrant Upserts** | 100 concurrent identity enrollments. | `_client_lock` in `vector_store.py` sequences Qdrant writes. | `TO BE AUTOMATED` |

## 4. Authorization & RBAC (P1)

| Scenario | Attack Vector | Expected Defense | Test Status |
|---|---|---|---|
| **Super Admin Snooping** | A platform owner attempts to list biometric identities. | `require_module` explicitly blocks `super_admin`. | `TO BE AUTOMATED` |
| **Module Bypass** | Tenant without Attendance module attempts to start a class. | JWT `modules` array lacks `attendance_beta`, API returns 403. | `TO BE AUTOMATED` |
| **Department Crossing** | Admin of Dept A tries to edit a student in Dept B. | `access.py` strictly intersects requested ID with `AccessContext.department_ids`. | `TO BE AUTOMATED` |
| **After-Hours Grade Edit** | Teacher edits grade 25 hours after submission. | `management.js` checks `editable_until`. Returns 423. | `TO BE AUTOMATED` |
