# Qdrant migration and academic fairness requirements

## Biometric vector storage

- **FR-VECTOR-001** — Every enrollment, search, person deletion, and organization deletion requires a non-empty organization identifier. Qdrant applies this scope in its payload filter. Missing scope fails closed.
- **FR-VECTOR-002** — ArcFace remains 512-dimensional, float32, L2-normalized, and compared with cosine similarity. A candidate is a match only when its score satisfies the caller's existing threshold.
- **FR-VECTOR-003** — Qdrant is the production vector-store adapter. Recognition code depends only on the VectorStore interface.
- **FR-VECTOR-004** — Stored payload contains verified organization, person, department, person type, display name, and model version. No raw image is persisted.
- **FR-VECTOR-005** — Startup fails safely when the configured collection is unavailable or incompatible. Runtime timeouts/unavailability never produce a match.
- **FR-VECTOR-006** — Biometric reset removes vector/enrollment state only. Accounts, organizations, roles, departments, cameras, entitlements, audit history, attendance, and academic records remain.

## Marks and attendance fairness

- **FR-GRADE-001** — Teachers may edit assigned-course results until 24 hours after first submission. The server enforces the deadline and the UI displays a decreasing countdown only after submission.
- **FR-GRADE-002** — Department administrators may correct results only in assigned departments; organization administrators may correct results only in their organization. Every correction records before/after values and a reason.
- **FR-GRADE-003** — A department-admin correction notifies the teacher. An organization-admin correction notifies the teacher and assigned department administrators.
- **FR-ATTEND-001** — Post-finalization attendance corrections follow the same scope, reason, audit, before/after, and notification rules as marks.
- **FR-NOTIFY-001** — Notification visibility is server-derived. Teacher/student announcements may be department/semester targeted; platform-owner messages may target organization administrators without exposing tenant data.
- **FR-NOTIFY-002** — Student, teacher, department-admin, and organization-admin users have a usable header notification surface. Unread state is not communicated by color alone.

## Verification evidence

Acceptance requires unit tests for vector validation/thresholds, adapter tests for tenant filters and deletion, authorization/integration tests for corrections and announcements, frontend component/build checks for countdown and role visibility, and Docker system checks for Qdrant persistence and service failure behavior.
