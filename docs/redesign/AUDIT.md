# Phase 0 route and workflow audit

Baseline 2026-11-29 · commit `4cc93e4`. The [image index](SCREENS.md) links to the running frontend at each audited route. The data source was an isolated local fixture server with synthetic roles and mostly empty or sparse lists. The listed actions describe the work users come to do. Findings about deeper states use source inspection where the fixture did not reach them.

P0 blocks the task, P1 slows it, and P2 is polish. The heuristic numbers refer to Nielsen's list. [Nielsen's ten usability heuristics](https://www.nngroup.com/articles/ten-usability-heuristics/)

| Item and route | Primary user goal and action | Friction and design response | Severity / heuristic |
| --- | --- | --- | --- |
| A01 `/` | Visitor identifies a relevant workflow and requests access or signs in | The simulated workspace and certification-like “Review ready” cue compete with entry points. Give the visitor a clearer path based on their role. | P1 · 2, 8 |
| A02 `/login` | Approved operator signs in | Password, SSO, account request and recovery appear together. Keep password sign-in prominent and associate SSO with the entered institution email. | P1 · 4, 8 |
| A03 `/signup` | Applicant chooses an account type and submits | The account type controls and approval terms need to read as one decision before the form. | P1 · 2, 5 |
| A04 `/two-factor` | Operator verifies an authenticator code | Recovery-code mode sits close to the primary action. Group method and input feedback so the operator can reliably tell which code is requested. | P1 · 1, 5 |
| A05 `/account-security` | Operator sets up or checks MFA | Enabled status and return link form a dead end for someone looking for the next supported step. Separate setup instructions, current state and completion. | P2 |
| A06 `/forgot-password` | Operator requests a reset email | Generic approval text leads before the recovery instructions. Lead with the email action and place eligibility feedback beside it. | P2 |
| A07 `/reset-password` | Operator sets a new password | Password requirements and confirmation appear across multiple labels and status states. Put requirements and mismatch feedback next to the relevant fields. | P1 · 5, 9 |
| A08 `/verify-email` | Operator requests a verification message | Copy inherited from recovery does little to distinguish verification from reset. State what the message is for before the form. | P2 |
| A09 `/accept-invitation` | Invitee signs in and accepts | The sign-in link and general navigation use similar weight. Make the invited-account step and subsequent acceptance distinct. | P1 · 1, 6 |
| A10 `/welcome` | Operator opens their role's first workspace | The banner, access pills and equal cards give broad institutional tasks similar weight, including scheduling guidance on the teacher view. Put the role's next action and active scope first. | P1 · 2, 8 |
| A11 `/tasks` | Teacher or reviewer opens a pending item | Counts and groups can stand ahead of the actionable queue. Put the first actionable record, state and ownership together. | P1 · 1, 7 |
| A12 `/dashboard` | Administrator identifies work requiring attention | Quick-action tiles compete with the operational record. Use scope, exceptions and action rows as the reading order. | P1 · 7, 8 |
| A13 `/incidents` | Security operator finds an incident or records one | Creation and investigation share a crowded heading and filter area on phones. Favor the incident register and keep creation near its heading. | P1 · 4, 7 |
| A14 `/logs` | Security operator filters and exports the displayed records | The 360 px populated table leaves status and similarity outside the initial table viewport. Keep the export scope near the action and give the essential row data a narrow-screen layout. | P1 · 1, 5, 7 |
| A15 `/live` | Operator chooses a camera and starts check-in | Camera settings and preview compete with initial camera selection. Group device, feed state and run controls. Show available threshold beside similarity evidence. | P1 · 1, 6 |
| A16 `/recognize` | Operator loads an authorized image and reviews candidates | At 320 px the first sampled main target is the same picker each cycle. Review picker focus and make the image selection, threshold and results read in sequence. | P1 · 1, 5 |
| A17 `/enroll` | Operator completes a student or teacher enrollment | Person type, institution details, consent and capture introduce many decisions close together. Use labeled groups and separate the final action from capture controls. | P1 · 5, 8 |
| A18 `/bulk-enroll` | Operator reviews a queue and enrolls eligible records | Defaults, consent, upload and row-level problems are distributed. Keep readiness and the next correction with each candidate. | P1 · 1, 5 |
| A19 `/administration` | Registrar or platform owner opens a provisioning or governance task | Operational and provisioning tools compete as cards. Prioritize the existing role's queues and show the institution or department scope alongside them. | P1 · 4, 7 |
| A20 `/semester-scheduling` | Organization admin schedules or activates a semester | The page and embedded administration repeat the scheduling hierarchy. Use a clear sequence of scope, dates and activation, with state beside each semester. | P1 · 1, 8 |
| A21 `/teaching` | Teacher starts a scheduled class or resumes attendance review | The empty message gives no action. In source, start settings and review are separate surfaces; preserve room/time context and show the nearest appropriate next step. | P1 · 1, 6 |
| A22 `/gradebook` | Teacher enters marks or administrator reviews assessed results | The course selector blocks progress when empty without a prominent next step. In populated views, group marks with their maxima and submission status. | P1 · 1, 6 |
| A23 `/obe` | Teacher prepares a course file or reviewer examines institution evidence | Governance, course-file work and review are presented in the same workspace. Expose the main task per role, chunk editor fields and put revision, approval and target context with evidence. | P1 · 1, 6, 8 |
| A24 `/attendance-reports` | Teacher or administrator reviews a course and exports attendance | The course selector and empty state provide little guidance to the next task. Keep denominators, policy targets and exclusions beside available results. | P1 · 1, 6 |
| A25 `/announcements` | Authorized user reads or sends an announcement | Inbox counts and compose are prominent even when the next task is reading. Make audience confirmation clear and give read-only roles a direct inbox. | P1 · 2, 5 |
| A26 `/attendance` | Administrator checks camera readiness for attendance | The label can suggest roster review, while the screen routes users to camera tasks. Clarify the distinction in navigation and on the page. | P1 · 2, 4 |
| A27 `/reports` | Reviewer filters recognition counts by date | Expectation of the reporting scope is separated from the date control and count blocks. Keep the period and count labels together. | P2 |
| A28 `/timetable` | Scheduler verifies inputs, generates and reviews a timetable | At 360 px the setup mode and day-settings panels take the first screen. Surface readiness and step position while preserving the distinction between generated and applied results. | P1 · 1, 6, 7 |
| A29 `/entities` | Administrator finds and reviews a student or faculty record | Record type, department and other filters compete for first focus. Make the current search scope and available row actions easy to scan. | P1 · 6, 7 |
| A30 `*` | Visitor recovers from an unknown link | The router silently lands on home. Record the route behavior for later discussion. | P2 |
| A31 Signed-in shell | Every role finds their next authorized workspace | At desktop size navigation is across the header while the mostly empty rail takes 208 px. At phone size the route list sits behind the drawer. Give the active task and institution context a consistent home at each width. | P1 · 4, 6, 7 |
| A32 Shared focus treatment | Keyboard user identifies the focused control in either theme | Dark focus token measures 2.81:1 against canvas and 2.31:1 against the elevated surface, below the brief's 3:1 target. Check a dedicated focus token against both surfaces and selected rows. | P1 · 1, 4 |

## Source map

- `App.jsx` and `ProtectedRoute.jsx` define the route and entitlement map. `AppHeader.jsx`, `Sidebar.jsx`, `AppFooter.jsx` and `PublicSiteChrome.jsx` own the active navigation and framing.
- `AcademicWorkspace.jsx` serves attendance reports, assessments and OBE. `ObeGovernance.jsx` and `OfferingEvidence.jsx` sit inside OBE. `GradebookPage.jsx`, `CourseGradebook.jsx`, `AdministrativeGradebook.jsx` and `CourseOfferingSelector.jsx` are source inventory entries. `/gradebook` currently mounts `AcademicWorkspace`.
- `TeacherSchedulePage.jsx` combines timetable, start and review. `AttendanceWebcamPanel.jsx`, `WebcamPreflight.jsx` and `ClassAttendanceHistory.jsx` supply capture and history. `LivePage.jsx` and `RecognizePage.jsx` use the biometric feedback, overlay, liveness, upload and device primitives. The enrollment pages combine identity fields and capture consent.
- `AdministrationPage.jsx` composes organization, signup approval, camera, academic and directory tools. `SemesterSchedulingPage.jsx` uses the same administration component in its semester mode. `TimetableProductPage.jsx` composes system data and the manual workspace around the generator.
- `ui.jsx`, `DataGrid.jsx`, `StatusBanner.jsx`, `LatestItems.jsx` and `CredentialPasswordField.jsx` provide shared pieces. Other forms and feedback live in their workflow components, which contributes to inconsistent structure.
- The platform administrator role is `super_admin`. The owner membership resolves to the same frontend effective role as an organization administrator, so its baseline navigation intentionally reflects that mapping. The teacher, department admin, student, log viewer and external user shells are captured separately.

| Role | Route scope to preserve | First task to emphasize in the redesign |
| --- | --- | --- |
| Owner and organization administrator | Institution overview, identity and security operations, organization administration, semester scheduling, assessments, OBE, attendance reports and timetable | Find a pending institution review, then see the institution and relevant record together |
| Department administrator | Department academic setup and authorized academic, identity, security and scheduling records | Open work in the assigned department with scope visible beside the task |
| Teacher | My classes, tasks, announcements, assessments, course files and attendance reports according to modules | Start the next class or continue an existing review |
| Platform administrator | Platform provisioning and subscription administration | Review pending access and institution setup |
| Student | Announcements and account controls | Open unread institution announcements |
| Log viewer | Authorized logs, incidents, reports and tasks | Review the current incident or activity queue |
| External timetable user | Manual timetable workspace and account controls | Resume the manual workspace |

## Baseline limits

Fixture responses focus on first-visit reading order and navigation. The capture does not exercise physical camera permission, uploaded images, a live institution login, populated gradebook and OBE records, scheduled solver execution or destructive actions. Filled teacher schedule and entry-log samples are isolated fixture records. Use workflow-specific data and states during each page redesign.

## Token inventory

| Area | Present | Consolidation target |
| --- | --- | --- |
| Surfaces and borders | `surface-base`, `surface-elevated`, `surface-card`, `surface-hover`, `border-subtle`, `border-hover`. Base and canvas are equal in light mode. Card and elevated are equal in both. `glass-border` aliases the subtle border. | Use canvas, paper and selected surface for distinct jobs. Separate reading rules from control boundaries. |
| Text and numerical data | `on-surface`, variant and muted. Tailwind sets system sans and a Roboto Mono fallback stack. Scale spans 11/14 to 32/40 px. Inline sizes such as `text-[10px]` and `tracking-[0.14em]` recur. | Specify editorial type, tabular data, label rhythm and usage without one-off sizes. |
| Accent and status | Cobalt in light, green in dark. Light warning and info share cobalt. Dark warning/info text is white. Dark overrides force some accent and success text to white. Cyan and violet both alias secondary. | Retain one brass accent in both themes and give statuses semantic text or icons. |
| Layout and controls | 4/8/16/24/32/48 px spacing. `btn-primary`, `btn-secondary`, `input-flat`, `flat-card` coexist with form-local components and large arbitrary table minimum widths (e.g. 560, 680, 1080 px). | Share control heights, padding and focus. Give wide datasets a deliberate narrow-screen treatment. |
| Radius, elevation and motion | Six radii plus full. Two variable shadows. `animate-slide-up` and pulse variants coexist with a global reduced-motion rule. | Use one main panel radius, limited dialog elevation and motion for state changes. |
