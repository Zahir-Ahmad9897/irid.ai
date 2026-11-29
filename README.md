# SSMS · Smart Security & Management System

![SSMS logo](./docs/assets/ssms-logo.png)

> **A production-oriented, privacy-aware biometric recognition and attendance platform.**

SSMS (Smart Security & Management System) is designed to provide secure, tenant-isolated face recognition capabilities with a primary focus on academic attendance, presentation attack detection (PAD), and role-based access control.

The initial deployment target is **UET Mardan**, operating as a pilot to validate accuracy, Liveness detection, and workflow integration in real classrooms, adhering to Higher Education Commission (HEC) and Pakistan Engineering Council (PEC) standards.

---

## Architecture Overview

SSMS is a multi-tenant SaaS application with independently bounded Docker Compose services: the frontend gateway, auth and academic control plane, and security inference tier. PostgreSQL and Qdrant provide the shared data services.

```text
Browser → Frontend / NGINX gateway → Auth + academic control plane → PostgreSQL
                             └──────→ Security inference replicas → Qdrant
                                               └───────────────→ PostgreSQL
```

NGINX balances ordinary security calls across available replicas and keeps
video frames from one stream on the same replica for temporal liveness checks.
The auth/academic service remains single-instance. The OBE agent described in
project plans is not a deployed service in this repository. See
[Security service scaling](docs/security-scaling.md) for startup, routing,
failure behavior, and capacity limits.

### Technology Stack

*   **Frontend**: React 18, Vite, Tailwind CSS, react-router-dom v6. Role-aware UI with module-gated routing.
*   **Auth Service**: Node.js, Express, Better Auth v1.x. Manages users, tenants (organizations), roles, and issues short-lived JWTs via a JWKS endpoint.
*   **Backend**: Python, FastAPI, ONNX Runtime. Executes the biometric inference pipeline.
*   **OBE Agent Service**: Private FastAPI + LangGraph orchestration using an environment-configured xAI/Grok model; it has no academic write tools and requires human approval.
*   **Vector Database**: Qdrant (v1.15.5) for tenant-isolated biometric similarity search.
*   **Relational Database**: PostgreSQL 16 (pgvector image) for operational data, academic records, and audit logs.

---

## Biometric Inference Pipeline

The core face recognition workflow operates entirely locally (no cloud APIs) using ONNX models:

1.  **Detection**: SCRFD (`buffalo_l`, 640x640) detects faces and 5-point landmarks.
2.  **Alignment**: Affine warp normalizes the face crop to 112x112 based on landmarks.
3.  **Embedding**: ArcFace (iResNet50 INT8) extracts a 512-dimensional L2-normalized feature vector.
4.  **Liveness/PAD**: (If applicable) MiniFASNetV2 evaluates an 80x80 crop to detect presentation attacks (photos/screens).
5.  **Temporal Aggregation**: (Video mode) Requires a quorum of "LIVE" frames (e.g., 2 out of 3 valid frames) to pass PAD.
6.  **Similarity Search**: Qdrant performs a cosine distance search, strictly filtered by the tenant's `organization_id`.
7.  **Threshold Acceptance**: Matches must exceed a configurable threshold (default `0.40`).

---

## Comprehensive Feature Inventory

### 1. Identity & Organization Management
*   **Multi-tenant Isolation**: Strict data segregation via `organization_id` in Postgres and Qdrant payloads.
*   **Platform Administration**: Super-admins manage organizations and module entitlements (`security`, `attendance_beta`). *Super-admins are explicitly blocked from accessing tenant biometric data.*
*   **Biometric Directory**: Organization admins can view, search, and delete biometric identity records with full audit trails.
*   **Bulk Enrollment**: Batch-enroll multiple identities with real-time upload progress tracking.
*   **Custom Fields**: Define department-scoped custom metadata fields (text, number, date, choice) for identities.

### 2. Academic & Attendance Domain (Attendance Beta)
*   **Department Scoping**: Department admins have constrained views limited to their assigned departments.
*   **Academic Configuration**: Manage semesters, courses, teachers, and assign course offerings.
*   **Timetable Engine**: Schedule recurring class entries with designated rooms, days, and times.
*   **Session Lifecycle**: Teacher-operated state machine: `Scheduled` ➔ `Active` ➔ `Review` ➔ `Finalized`.
*   **Biometric Evidence Integration**: Real-time webcam recognition logs `live_match` evidence with mandatory Presentation Attack Detection (PAD).
*   **Teacher Review**: Teachers manually resolve `uncertain` or `not_seen` records (Present, Absent, Late, Excused) before finalizing the session.
*   **Administrative Correction**: Department admins can correct finalized attendance records (requires a documented reason).

### 3. Grading & Assessment
*   **Enforced Weightings**: System enforces maximum scores for lectures (Quiz: 2.5, Assignment: 3, Mid: 25, Final: 50) and labs (Tasks: 1.5625, Lab Paper: 25, Viva: 50).
*   **Submission Workflow**: Teachers submit grades, initiating a 24-hour edit window.
*   **Administrative Gradebook**: Post-window corrections require an administrator and a documented reason, generating an audit event.

### 4. Security & Operations
*   **Role-Based Access Control (RBAC)**: Six distinct roles (`super_admin`, `owner`, `org_admin`, `department_admin`, `teacher`, `log_viewer`) with server-side enforcement.
*   **Camera Management**: Assign RTSP/WebRTC cameras to rooms, categorizing purpose (`entrance`, `interior`, `exit`, `attendance`). Attendance cameras mandate Liveness PAD.
*   **Encrypted Credentials**: Camera RTSP credentials are encrypted at rest.
*   **System Dashboard & Logs**: View recognition events, system health, and filter activity logs.
*   **Announcements & Notifications**: Targeted messaging system for internal communication.

---

## User Roles

| Role | Scope | Key Capabilities |
| :--- | :--- | :--- |
| **Super Admin** | Platform | Provision organizations, manage module entitlements. (No tenant data access). |
| **Org Admin (Owner)** | Organization | Full tenant access: manage departments, users, identities, cameras, view all logs. |
| **Department Admin** | Department | Manage students, faculty, courses, and timetable within assigned departments. |
| **Teacher** | Assigned Courses | Start/end class sessions, review attendance, manage gradebook. |
| **Log Viewer** | Organization | Read-only access to security logs and department directory. |

---

## Regulatory Context (HEC / PEC)

SSMS is being designed to support compliance with regional regulatory bodies:

*   **HEC (Higher Education Commission)**: The system tracks attendance to eventually support automated enforcement of the 75% exam eligibility rule.
*   **PEC (Pakistan Engineering Council)**: The architecture explicitly separates `Lecture` and `Lab` components, enforcing distinct grading schemas and component weightings required for engineering accreditation.

Current module ownership, trust seams, and remaining structural work are documented in
[`docs/architecture/MODULAR_ARCHITECTURE.md`](./docs/architecture/MODULAR_ARCHITECTURE.md).

---

## Getting Started

### LangGraph OBE testing with Groq

Copy the safe template and add a newly generated Groq key locally:

```powershell
Copy-Item .env.example .env
```

Edit `.env` and set `GROQ_API_KEY`. Never commit `.env`. Rebuild with
`docker compose up --build`. OBE course and accreditation reviews run four
private LangGraph specialists and still require a different authorized person
to approve or reject the persisted output.

### Prerequisites
*   Docker & Docker Compose
*   Node.js (for local frontend/auth dev)
*   Python 3.10+ (for local backend dev)

### Running via Docker
The easiest way to run the entire stack is via Docker Compose:

```bash
docker compose up -d
```
This starts PostgreSQL, Qdrant, the Auth Service, the FastAPI Backend, and the React Frontend.

### Verification
You can verify the system builds and passes basic checks:
```powershell
cd frontend; npm run build
cd ..\auth-service; node --check src/server.js; node --check src/auth.js
cd ..; python -m compileall -q backend
docker compose config
```

---

## Repository Map

*   `/frontend/`: React Vite application.
*   `/auth-service/`: Node.js Better Auth implementation and management APIs.
*   `/backend/`: FastAPI biometric inference server.
    *   `/backend/api/`: API route definitions.
    *   `/backend/src/`: Core logic (`recognizer.py`, `liveness.py`, `vector_store.py`, `attendance.py`).
    *   `/backend/migrations/`: Canonical PostgreSQL database schema definitions.
*   `/docs/`: Architecture guidelines and UI/UX standards.
    *   `/docs/architecture/`: Current modular architecture and dependency rules.
*   `/obe-agent-service/`: Private LangGraph OBE review orchestration.
*   `/archive/`: Historical, non-runtime material retained with dated manifests.

## Design Philosophy

The product UI and behavior are designed to communicate precision, trust, security, and calm professionalism. We avoid generic SaaS templates, excessive gradients, or "fake" dashboard metrics. See [docs/redesign/DECISIONS.md](./docs/redesign/DECISIONS.md) for the design system and its rationale.
