# Announcement requirements

## Authorization and delivery

- **FR-ANN-001** — An organization administrator can create an organization-scoped announcement only for department administrators in the same organization. Other requested audiences fail with `403`.
- **FR-ANN-002** — A department administrator can create an announcement only for teachers in one of the administrator's assigned departments. An unassigned or omitted department fails with `403` or `400`.
- **FR-ANN-003** — Teachers receive only announcements explicitly delivered to their user account. Department administrators receive only announcements explicitly delivered to their user account.
- **FR-ANN-004** — Creating an announcement, all recipient notifications, and the `CREATE_ANNOUNCEMENT` tenant audit event are one PostgreSQL transaction. A failure leaves none of them committed.
- **FR-ANN-005** — The Announcements route is visible to organization administrators, department administrators, and teachers. Only authorized senders see the composer.
- **FR-ANN-006** — A recipient can mark only their own notification as read. The unread count and announcement inbox reflect that state.

## Acceptance evidence

- Announcement policy unit tests cover every sender role and forbidden audience override.
- The frontend production build succeeds with the role-aware route and navigation item.
- Auth-service syntax checks and tests succeed.
- Compose configuration validates, the migration is applied, and all services report healthy/running.

## Live camera dispatch

- **FR-LIVE-001** — Live Recognition lists every enabled camera in the administrator's authorized scope and selects the first available camera automatically.
- **FR-LIVE-002** — Entrance, interior, and exit cameras classify accepted live faces as known or unknown and write security recognition events.
- **FR-LIVE-003** — Attendance cameras return face detections, but update attendance only for an active session assigned to that camera, a matched biometric identity mapped to a student on that session roster, and an accepted liveness result.
- **FR-ATT-004** — A teacher may operate the browser webcam for an active class. The server derives the configured attendance camera from the teacher-owned session and does not grant the teacher general security recognition access.
- **FR-ATT-005** — A class awaiting attendance review does not hide the next weekly class action. The teacher can review the previous session or prepare the following occurrence independently.

## Unified identity enrollment

- **FR-ENROLL-002** — Enrollment explicitly offers Student and Teacher paths to organization and department administrators.
- **FR-ENROLL-003** — Teacher enrollment requires a biometric image, teacher ID, name, specialization, login email, and initial password. The image remains transient after biometric processing.
- **FR-ENROLL-004** — The teacher login and scheduling record reuse the faculty `people` row created by biometric enrollment; Academic Setup must not create a duplicate faculty person.
- **FR-ENROLL-005** — Successfully linked teachers appear in the academic catalog and therefore in timetable teacher selection.
- **FR-ENROLL-006** — If account linking fails after biometric enrollment, the UI identifies the partial state and offers account-link retry without resubmitting the biometric image.
