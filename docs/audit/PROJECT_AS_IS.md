# irid.ai — Project AS-IS Architecture

> Reconstructed from repository evidence on 2026-09-18. Every claim cites actual code.

## 1. Service Topology

```text
┌─────────────────┐     ┌──────────────────────┐     ┌───────────────────┐
│   React/Vite    │────▶│  Better Auth (Node)  │────▶│   PostgreSQL 16   │
│   (Tailwind)    │     │  Express + JWT/JWKS   │     │   (pgvector img)  │
│   Port 3000     │     │  Port 3005            │     │   Port 5432       │
└───────┬─────────┘     └──────────────────────┘     └─────────┬─────────┘
        │                                                       │
        │ JWT Bearer                                            │
        ▼                                                       │
┌─────────────────┐     ┌──────────────────────┐               │
│   FastAPI/ONNX  │────▶│   Qdrant v1.15.5     │               │
│   Port 8000     │     │   Port 6333           │               │
│   (Backend)     │─────│───────────────────────│───────────────┘
└─────────────────┘     └──────────────────────┘
```

**Docker Compose services**: `qdrant`, `postgres`, `auth-service`, `backend`, `frontend` (nginx).  
**Source**: [docker-compose.yml](file:///D:/FaceRecognition/docker-compose.yml)

---

## 2. Frontend

**Stack**: React 18, Vite, Tailwind CSS, react-router-dom v6  
**Source**: [frontend/src/App.jsx](file:///D:/FaceRecognition/frontend/src/App.jsx)

### Routes (12 pages)

| Route | Page | Roles | Module Gate |
|---|---|---|---|
| `/login` | LoginPage | Public | — |
| `/dashboard` | DashboardPage | org_admin, department_admin | — |
| `/logs` | LogsPage | org_admin, department_admin, log_viewer | security |
| `/live` | LivePage | org_admin, department_admin | security |
| `/recognize` | RecognizePage | org_admin, department_admin | security |
| `/enroll` | EnrollPage | org_admin, department_admin | — |
| `/bulk-enroll` | BulkEnrollPage | org_admin, department_admin | — |
| `/entities` | EntitiesPage | org_admin, department_admin | — |
| `/administration` | AdministrationPage | super_admin, org_admin, department_admin | — |
| `/teaching` | TeacherSchedulePage | teacher | attendance_beta |
| `/gradebook` | GradebookPage | teacher, department_admin, org_admin | attendance_beta |
| `/announcements` | AnnouncementsPage | org_admin, department_admin, teacher | — |

### Key Components (21)

Role-aware sidebar, app header, app footer, protected route with module gating, bounding box overlay with HUD-style corner brackets, liveness status indicator, upload zone, device settings modal, data grid, status banner, camera admin panel, academic admin panel, department enrollment directory, organization directory, organization department directory, attendance webcam panel, course gradebook, administrative gradebook, announcements form, credential password field, UI primitives.

---

## 3. Auth Service

**Stack**: Node.js, Express, Better Auth v1.x, PostgreSQL  
**Source**: [auth-service/src/auth.js](file:///D:/FaceRecognition/auth-service/src/auth.js), [management.js](file:///D:/FaceRecognition/auth-service/src/management.js)

### Authentication
- Email/password with minimum 12 characters
- Public sign-up disabled (`disabledPaths: ['/sign-up/email']`)
- Session: 8-hour expiry, 15-minute update age
- Session-creation hook gates login to users with `super_admin` role OR an authorized membership
- JWT plugin: EdDSA/ES256, 15-minute tokens, custom payload with tenant context

### JWT Payload
```json
{
  "sub": "user-id", "email": "...", "name": "...",
  "role": "user|super_admin",
  "organization_id": "...",
  "organization_role": "owner|org_admin|department_admin|teacher|log_viewer",
  "department_ids": ["uuid-1", "uuid-2"],
  "modules": ["security", "attendance_beta"]
}
```

### Management API (33 routes)

**Platform**: GET /context, GET /organizations, POST /organizations, DELETE /organizations/:id, PUT /entitlements  
**Departments**: POST /departments, GET /organization/departments, DELETE /organization/departments/:id, DELETE /organization/department-admins/:id, POST /organization/departments/:id/administrator  
**Enrollment directory**: GET /department-enrollments  
**Academic**: GET /academic/catalog, POST /academic/teachers, POST /academic/resources (room/semester/course/timetable)  
**Teacher schedule**: GET /teacher/schedule  
**Teacher gradebook**: GET /teacher/gradebook/:id, PUT /teacher/gradebook/:id/scores, POST /teacher/gradebook/:id/submit  
**Admin gradebook**: GET /academic/gradebook/:id, PUT /academic/gradebook/:id/scores  
**Attendance sessions**: POST /teacher/sessions/start, POST /teacher/sessions/:id/end, GET /teacher/sessions/:id/attendance, PUT /teacher/sessions/:id/attendance, POST /teacher/sessions/:id/finalize  
**Admin attendance**: PUT /academic/sessions/:id/attendance  
**Cameras**: GET /cameras, POST /cameras, PUT /cameras/:id/state, DELETE /cameras/:id  
**Notifications**: GET /notifications, PATCH /notifications/:id/read  
**Announcements**: GET /announcements, POST /announcements  

### RBAC (6 roles)

| Role | Scope | Key Permissions |
|---|---|---|
| `super_admin` | Platform | Manage organizations, entitlements. Blocked from tenant biometric data. |
| `owner` | Organization | Full organization access (same as org_admin in practice). |
| `org_admin` | Organization | Departments, faculty, students, biometrics, cameras, logs, custom fields. |
| `department_admin` | Department(s) | Students, faculty, courses, timetable, enrollment, custom fields. |
| `teacher` | Assigned courses | Attendance (start/end/review/finalize), gradebook, read students. |
| `log_viewer` | Organization | Read security logs and department info only. |

**Source**: [permissions.js](file:///D:/FaceRecognition/auth-service/src/permissions.js), [access.py](file:///D:/FaceRecognition/backend/src/access.py)

---

## 4. Backend (FastAPI)

**Stack**: FastAPI, ONNX Runtime, OpenCV, InsightFace, psycopg 3, Qdrant client  
**Source**: [backend/api/main.py](file:///D:/FaceRecognition/backend/api/main.py)

### API Endpoints (10)

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | None | Service health + model readiness |
| POST | `/enroll` | enrollment_user | File upload enrollment |
| POST | `/enroll/base64` | enrollment_user | Base64 transient enrollment |
| POST | `/recognize` | security_user | File upload recognition |
| POST | `/recognize/base64` | security_user | Base64 transient recognition |
| POST | `/attendance/sessions/{id}/recognize/base64` | attendance_user + teacher | Teacher webcam attendance recognition |
| GET | `/identities` | security_user | List enrolled identities |
| GET | `/tenant-identities` | enrollment_user + org_admin | Organization identity directory |
| DELETE | `/tenant-identities/{id}` | enrollment_user + org_admin | Delete identity with audit |
| DELETE | `/identities/{name}` | security_user + org_admin | Legacy name-based identity deletion |
| GET | `/audit-log` | security_user + admin | Global audit log |
| GET | `/logs` | security_user | Organization-scoped recognition logs |

### Biometric Pipeline

```text
Camera/Upload
  ↓
SCRFD Detection (buffalo_l, 640×640)
  ↓
Face Alignment (5-point landmark affine warp to 112×112)
  ↓
ArcFace Embedding (iResNet50 INT8/FP32, 512-D, L2-normalized)
  ↓
[If attendance camera] MiniFASNetV2 PAD (80×80 crop, softmax[1])
  ↓
[If video mode] Temporal Liveness Aggregation (IoU tracking, ≥3 frames, ⅔ quorum)
  ↓
Qdrant Cosine Search (organization_id + model_version filtered, top-1)
  ↓
Threshold Acceptance (default 0.4, configurable per request)
  ↓
Domain Action (log + optional attendance record update)
```

**Source**: [recognizer.py](file:///D:/FaceRecognition/backend/src/recognizer.py), [liveness.py](file:///D:/FaceRecognition/backend/src/liveness.py), [align.py](file:///D:/FaceRecognition/backend/src/align.py)

---

## 5. Vector Store

**Implementation**: Qdrant v1.15.5 via `QdrantVectorStore` adapter  
**Collection**: `iridai_arcface_v1` (512-D, cosine, on-disk payload)  
**Payload indexes**: `organization_id`, `person_id`, `model_version` (keyword)  
**Tenant isolation**: Every search/upsert/delete includes mandatory `organization_id` filter  
**Retry**: Exponential backoff, configurable attempts (default 3)  
**Source**: [vector_store.py](file:///D:/FaceRecognition/backend/src/vector_store.py)

FAISS is referenced in the old README but is no longer used in the active codebase. The import path and runtime code exclusively use `QdrantVectorStore`.

---

## 6. Database Schema

**14 migrations** covering:

| Migration | Tables/Changes |
|---|---|
| `init_db()` | `system_logs`, `audit_logs` (runtime creation) |
| `002` | Liveness metadata columns |
| `003` | `departments`, `department_admin_assignments`, `people`, `custom_field_definitions` |
| `004` | `cameras`, `ephemeral_visitors` |
| `005` | `organization_entitlements`, `platform_subscription_audit`, `rooms`, `academic_semesters`, `courses`, `teachers`, `course_offerings`, `course_enrollments`, `timetable_entries`, `class_sessions`, `attendance_records`, `tenant_audit_events` |
| `006` | `biometric_identity_records` |
| `007` | Teacher scheduling columns |
| `008` | Department academics columns |
| `009` | Camera configuration columns |
| `010` | `people.enrolled_by_user_id`, `biometric_identity_records.person_id` |
| `011` | `people.semester_id/batch_number`, `assessment_scores` |
| `012` | `courses.delivery_type`, `lab_scores`, `gradebook_submissions`, `user_notifications` |
| `013` | `announcements` |
| `014` | `academic_semesters.semester_type` |

**Source**: [backend/migrations/](file:///D:/FaceRecognition/backend/migrations/)

---

## 7. Attendance Domain

### State Machine

```text
SCHEDULED ──[teacher starts]──▶ ACTIVE ──[teacher ends]──▶ REVIEW ──[teacher finalizes]──▶ FINALIZED
                                                              │
                                                              └──[admin corrects after finalization]
    ↓
CANCELLED
```

### Evidence Model

| Evidence Status | Meaning |
|---|---|
| `not_seen` | Student was enrolled but no face was detected during the session |
| `live_match` | Biometric face match with PAD verification (automatic) |
| `uncertain` | Face detected but below threshold or PAD uncertain |
| `face_unavailable` | Face detection or alignment failed |
| `manual` | Teacher or admin manually set the status |

### Academic Status

| Status | Meaning |
|---|---|
| `unresolved` | Default for all enrolled students at session start |
| `present` | Auto-set from `live_match`, or teacher review |
| `absent` | Teacher review |
| `late` | Teacher review (reason required) |
| `excused` | Teacher review (reason required) |

**Source**: [attendance.py](file:///D:/FaceRecognition/backend/src/attendance.py), [migration 005](file:///D:/FaceRecognition/backend/migrations/005_entitlements_and_attendance.sql)

---

## 8. Multi-Tenancy

- All domain tables have `organization_id` foreign key to `organization(id)` with `ON DELETE CASCADE`
- Qdrant payload filter includes `organization_id` on every operation
- Department admins are scoped via `department_admin_assignments` join
- Module entitlements (`security`, `attendance_beta`) enforced in both JWT payload and server-side checks
- Super admin explicitly blocked from tenant biometric APIs

---

## 9. Security Properties

| Property | Implementation |
|---|---|
| JWT verification | EdDSA/ES256 via JWKS endpoint, issuer/audience/expiry validated |
| Super admin isolation | `require_module()` and `require_enrollment_user()` raise 403 for super_admin |
| Camera credentials | Encrypted via `encryptCameraSecret()` |
| Upload limits | 10 MB per image |
| CORS | Configurable origins |
| Public signup | Disabled |
| Session gate | Login requires authorized membership |

---

## 10. Operational Configuration

| Config | Source | Default |
|---|---|---|
| `DATABASE_URL` | env | Required |
| `AUTH_JWKS_URL` | env | Required |
| `AUTH_ISSUER` | env | Required |
| `QDRANT_URL` | env | `http://qdrant:6333` |
| `QDRANT_COLLECTION` | env | `iridai_arcface_v1` |
| `LIVENESS_LIVE_THRESHOLD` | env | `0.80` |
| `LIVENESS_SPOOF_THRESHOLD` | env | `0.20` |
| `LIVENESS_TEMPORAL_MIN_FRAMES` | env | `3` |
| `LIVENESS_TEMPORAL_WINDOW` | env | `5` |
| `ARCFACE_MODEL_VERSION` | env | `iresnet50_arcface_int8.onnx` |

---

## 11. Dead/Legacy Code

| Item | Location | Status |
|---|---|---|
| FAISS references | README.md | **Stale** — actual runtime uses Qdrant. No FAISS imports in active code. |
| `init_db()` table creation | [db.py](file:///D:/FaceRecognition/backend/src/db.py) | **Duplicated** — creates `system_logs` and `audit_logs` that should be migration-managed only. |
| `GET /audit-log` | [main.py L517-523](file:///D:/FaceRecognition/backend/api/main.py#L517-L523) | **Broken scope** — queries without `organization_id` filter; uses legacy `require_admin()`. |
| `DELETE /identities/{name}` | [main.py L487-514](file:///D:/FaceRecognition/backend/api/main.py#L487-L514) | **Legacy** — name-based deletion superseded by `DELETE /tenant-identities/{id}`. |
| `update_gradebook.py` | Root | **Utility script** — not part of main application. |
| `update_management.py` | Root | **Utility script** — not part of main application. |
