# Redesign changelog

## 2026-11-29 · Phase 0

| Files | Change | Audit and heuristic | Image |
| --- | --- | --- | --- |
| `capture-baseline.cjs`, `baseline-evidence.json`, `screens/`, `SCREENS.md` | Captured the unmodified app across public routes, protected workflows, themes and role shells. | A01–A31. Visibility of system status, consistency and recognition over recall are the recurring review themes. | [Before images](SCREENS.md) |
| `AUDIT.md`, `DECISIONS.md`, `ISSUES.md` | Documented route goals and friction, compared three directions and selected Examination ledger for review. Logged issues separately. | A14, A21–A24, A28 and A31. Match between system and real world, visibility and consistency. | [Teacher schedule baseline](screens/teaching/before-sparse-1280-light.png) |
| `VERIFICATION.md`, `CONSOLE.md`, `A11Y.md` | Logged the test/build result, observed browser events, 320 px reflow, focus sample and measured token contrast. | A16, A21, A31 and A32. Error prevention, efficient navigation and visibility of system status. | [Timetable baseline](screens/timetable/before-sparse-360-light.png) |

## 2026-11-29 · Phase 1

| Files | Change | Audit and heuristic | Image |
| --- | --- | --- | --- |
| `frontend/src/index.css`, `frontend/tailwind.config.js`, `frontend/public/fonts/` | Added Examination ledger tokens, self-hosted fonts and a dedicated focus ring. | A32. Visible keyboard focus and consistent control hierarchy. | [Primitive sheet](screens/foundations/primitive-sheet.png) |
| `frontend/src/ledger.css`, `frontend/src/components/ledger.jsx`, `ui.jsx`, `DataGrid.jsx`, `StatusBanner.jsx` | Added and adopted the shared primitives for forms, actions, registers, tabs, dialogs and operator feedback. | A08, A16 and A31. Visibility of system status, consistency and user control. | [Entry logs before and after](PHASE1-SCREENS.md#logs) |
| `frontend/tests/theme-palette.test.js`, `frontend/qa/`, `docs/redesign/` | Replaced frozen blue/green declarations in palette tests with contrast contracts. Added a separately built specimen and browser evidence for both themes and responsive widths. | A32. Validate tokens through their rendered controls and existing consumers. | [Phase 1 image index](PHASE1-SCREENS.md) |

## Phase 2 app shell

The desktop sidebar now exposes the role-filtered workspace links and institution switcher. The top bar shows the current location and retains the grouped shortcuts at 1536 px and above. Mobile keeps the drawer and shows the current workflow in the header. The brand links to Welcome.

## 2026-11-29 · Phase 3

| Files | Change | Audit and heuristic | Image |
| --- | --- | --- | --- |
| `frontend/src/pages/LoginPage.jsx`, `frontend/src/ledger.css` | Sign-in rebuilt as a ruled register sheet using the `Button` and `Field` primitives. Password sign-in leads. "Forgot password?" follows the password field in tab order. SSO is a titled section that names the email it will use and explains its disabled state in text. Account request and the pending-account rule move to the footer. Decorative icon tile and entrance animation removed. Submit, validation, SSO call and redirect logic unchanged. | A02 (P1). Heuristics 4 consistency, 8 minimalist design, 1 visibility of status (SSO availability), 5 error prevention (format example in the email error). | [Sign-in before/after](PHASE3-SCREENS.md#sign-in--login-a02) |
| `docs/redesign/capture-baseline.cjs` | Added `--phase3`: writes to `screens/<route>/phase3/` and `phase3-page-evidence.json` so earlier images stay intact, retries the Chrome port-file read (EBUSY), and captures extra in-page states (login: empty submit → validation error). | Evidence tooling. | [Evidence](phase3-page-evidence.json) |
| `frontend/src/pages/LoginPage.jsx` | Imported `authClient` so institution sign-in can reach the SSO client instead of failing every time (I07, owner-approved behaviour fix). | Heuristic 9, help users recover from errors: the previous error message was false. | n/a |
| `frontend/src/App.jsx`, `frontend/src/pages/NotFoundPage.jsx` | Route-level lazy loading and a real not-found page (I06, I02). | Heuristic 1 visibility (unknown address is stated); performance budget. | [Not found](screens/missing-route/phase3/after-idle-1280-light.png) |
| `frontend/src/pages/TeacherSchedulePage.jsx` | Empty schedule explains the cause and offers two next steps (I03). | Heuristics 1 and 9; recognition over recall. | [Empty schedule](screens/teaching/phase3/after-sparse-360-light.png) |
| `frontend/src/components/obe/ObeGovernance.jsx` | `scope="col"` on all table headers (I04). | WCAG 1.3.1 info and relationships. | n/a |

## 2026-11-29 · Phase 3, audit fixes batch 1

| Files | Change | Audit and heuristic |
| --- | --- | --- |
| `TwoFactorPage.jsx` | Ledger sheet; the code type in use is named in the kicker, label, hint and button; "Use a recovery code instead" moved to its own section away from the primary action. | A04 · 1, 5 |
| `AccountRecoveryPage.jsx` | Each mode states its purpose first. Reset: rules as a field hint, length and mismatch errors on the fields. Invitation: two steps with text state (signed in / accept). | A06, A07, A08, A09 · 1, 5, 6, 9 |
| `Sidebar.jsx`, `AttendancePage.jsx` | "Attendance" renamed "Attendance cameras", with a link to Attendance reports for student records. | A26 · 2, 4 |
| `AcademicWorkspace.jsx` | Empty course list explains why and gives a role-specific next step (teachers: My classes; admins: Administration); a hint says what appears after choosing a course. Covers gradebook, attendance reports and OBE. | A22, A24 · 1, 6 |
| `DataGrid.jsx`, `ledger.css` | Below 640 px each grid row stacks as a labelled record, so every column is visible without sideways scrolling (all DataGrid users, including logs). | A14 · 1, 7 |
| `LivePage.jsx` | Camera picker and Camera settings grouped; header gives the three-step order; each score reads "Similarity score … judged against the server-set acceptance threshold". Entrance animation removed. | A15 · 1, 6 (partial, see ISSUES) |
| `capture-baseline.cjs` | Records full browser-log text in phase-3 runs; longer wait for logs. | Evidence tooling |

## 2026-11-29 · Phase 3, audit fixes batches 2-4

| Files | Change | Audit · heuristics |
| --- | --- | --- |
| `SignupPage.jsx`, `ledger.css` | Ledger sheet; account type is a native radio group (Step 1) with the approval terms directly under it; details are Step 2; mismatch error on the confirm field. | A03 · 2, 5 |
| `WelcomePage.jsx` | Role's next action is the single primary button beside the title; scope (role, institution) as an annotation; secondary destinations as a ruled list; module names spelled properly. | A10 · 2, 8 |
| `MyTasksPage.jsx` | Count cards removed; counts in the "Action queue" heading so the first actionable item is near the top. | A11 · 1, 7 |
| `DashboardPage.jsx` | Recent activity first with "N unidentified to review"; quick-action tiles become a compact list after it. | A12 · 7, 8 |
| `TwoFactorPage.jsx` (setup) | When two-factor is on: clear state, what to keep, who to contact, one return action. | A05 |
| `ReportsPage.jsx` | Period label sits on the counts it describes. | A27 |
| `RecognizePage.jsx` | Steps 1-3 (image, run, review); text status on each result ("Review required" / "No match"); score tied to the server-set threshold. | A16 · 1, 5 |
| `EnrollPage.jsx` | Person details and login account grouped; authorization moved next to the final Enroll action; disabled button lists what is still needed. | A17 · 5, 8 |
| `BulkEnrollPage.jsx`, `lib/bulkEnrollment.js`, `tests/bulkEnrollment.test.js` | Each row names its missing fields (`missingBulkFields`, tested to agree with `validBulkCandidate`); authorization and a ready/needs-edits/duplicates summary sit with the run action. | A18 · 1, 5 |
| `IncidentsPage.jsx` | "Incident register" heading with count and filter; New incident button reports its expanded state. | A13 · 4, 7 |
| `AnnouncementsPage.jsx`, `AnnouncementsForm.jsx` | Inbox first with unread count in its heading; compose below for senders; explicit recipients line before sending. | A25 · 2, 5 |
| `EntitiesPage.jsx` | "Showing N of M … matching …" with Clear search. | A29 · 6, 7 |
| `AdministrationPage.jsx`, `tests/administration-password.test.js` | Correction queue first; scope annotation. Test updated to the new order (queue still role- and module-gated). | A19 · 4, 7 |
| `AcademicAdministration.jsx` | Duplicate semester header replaced by the three-step sequence (dates, requests, activation). | A20 · 1, 8 |
| `TimetableGenerator.jsx`, `TimetableProductPage.jsx` | Readiness summary and step position under the generator title; scheduling rules folded into a summary showing current values; compact mode cards on phones. | A28 · 1, 6, 7 |
| `AcademicWorkspace.jsx` | OBE course file header: state stamp, revision, approval date, policy targets; teachers see program governance folded. | A23 · 1, 6, 8 |
| `LandingPage.jsx` | Palette moved to ledger tokens (works in dark mode); "Review ready" badge replaced with "Example view". | A01 · 2, 8 |

### Rebrand · SSMS

| File | Change |
|---|---|
| `components/BrandMark.jsx` (new) | `BrandMark` and `BrandLockup`: owner-supplied SSMS badge logo with the SSMS wordmark. |
| `Sidebar.jsx`, `PublicSiteChrome.jsx`, `LandingPage.jsx` | PNG and icon-tile logos replaced by the SSMS mark and wordmark. |
| `index.html`, `App.jsx`, `AppFooter.jsx`, `LoginPage.jsx`, `AcademicWorkspace.jsx` | Titles and copy renamed to SSMS; theme-color follows light and dark. |
| `public/ssms-logo.png`, `docs/assets/ssms-logo.png`, `index.html` | SSMS logo, also used as favicon; old `favicon.svg` removed; old PNG logos moved to `archive/2026-11-29-rebrand/`. |
| `TimetableGenerator.jsx`, `LogsPage.jsx`, `tests/timetable-sections.test.js` | Export file names `ssms-timetable-*.xlsx`, `ssms-visible-logs.csv`. |
| `auth-service` `auth.js`, `email.js`, `server.js`; `backend/api/main.py`; `.env.example` | App name, 2FA issuer, email subjects, API title. |
