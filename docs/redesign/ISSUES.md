# Issues and backend asks

2026-11-29. Logged for review during the redesign.

| ID | Finding | Evidence and treatment |
| --- | --- | --- |
| I01 | Direct protected entry redirected through sign-in to Welcome in the first synthetic run. | `frontend/src/components/ProtectedRoute.jsx:18`, `frontend/src/context/AuthContext.jsx:16`, `frontend/src/pages/LoginPage.jsx:21`. Reproduce with a seeded live session before attributing it to production. Baseline images of protected routes enter via the signed-in shell. |
| I02 | An unknown URL silently redirects home. | `frontend/src/App.jsx:154`. Screenshot records the fallback. Route behavior falls outside the UI changes authorized for this redesign. |
| I03 | At 1280 px the teacher shell reserves the desktop rail while exposing navigation mainly in the header. At 320 px the empty Teacher Schedule provides no focusable action in main. | `frontend/src/components/Sidebar.jsx:223`, `frontend/src/pages/TeacherSchedulePage.jsx:578`. Track A21 and A31. |
| I04 | Some OBE tables omit explicit column scope even though the governance register uses it. | `frontend/src/components/obe/ObeGovernance.jsx:90`, `:116`, `:127`. Check populated records in the OBE redesign phase. |
| I05 | Initial audit fixture omitted `programVersions` and `courseSpecifications`, causing a local TypeError in governance. | `frontend/src/components/obe/ObeGovernance.jsx:155`. Corrected the fixture to match the service fields and recaptured OBE. The failed images are audit artifacts, separate from the final image index. |
| I06 | Baseline Vite reports chunks above 500 kB. | Build output in [VERIFICATION.md](VERIFICATION.md). Keep the preexisting warning visible when measuring the redesign. |

## Backend asks

- Confirm when approval actor, time and revision are available on each OBE evidence view. Show available metadata in the redesign and leave absent context empty until the contract can supply it. `frontend/src/pages/AcademicWorkspace.jsx:214`
- Confirm that every recognition result surface can read the calibrated acceptance threshold for that specific result. Show similarity and available threshold together. `frontend/src/pages/RecognizePage.jsx:103`
- Confirm which attendance responses expose the count of excused or withdrawn students excluded from calculations. Present the denominator and exclusions only when the record supports them. `frontend/src/pages/AcademicWorkspace.jsx:874`

## Phase 1 follow-up

- Existing route-specific styles include hard-coded public landing colors. The landing pass can bring those surfaces into the ledger palette as a complete workflow change.
- The A32 focus-token contrast failure is resolved for the shared surfaces measured in [A11Y.md](A11Y.md). Screen-reader and production data checks remain open.

## Phase 2 app shell

The desktop navigation portion of I03 has been addressed. The empty teacher schedule's main action remains a workflow-level issue. This shell work required no backend changes.

## Phase 3

| ID | Finding | Evidence and treatment |
| --- | --- | --- |
| I07 | Institution SSO can never work: `LoginPage.jsx` calls `authClient.signIn.sso(...)` but never imports `authClient`. The click throws a ReferenceError, which the `catch` turns into "Institution sign-in is unavailable for this address." This predates the redesign. | `frontend/src/pages/LoginPage.jsx`, function `InstitutionSignIn` (`authClient` exported from `frontend/src/auth-client.js:6`). Not fixed, because behaviour changes are out of the redesign's scope. One-line fix: `import { authClient } from '../auth-client.js';`. Needs owner approval. |

I07 resolved 2026-11-29 at the owner's request: `LoginPage.jsx` now imports `authClient` from `../auth-client.js` (which registers `ssoClient`). Frontend tests 159/159 pass and the build succeeds. The SSO redirect itself was not exercised against a live identity provider.

### Resolution pass, 2026-11-29 (owner request: "fix all")

| ID | Outcome |
| --- | --- |
| I01 | Closed, by design. `postLoginDestination` deliberately ignores `state.from` and only honours bounded `/accept-invitation` returns, which blocks open redirects. `tests/public-onboarding.test.js` pins this behaviour. No change. |
| I02 | Fixed. `path="*"` now renders `NotFoundPage.jsx`, which states the requested address and links to Welcome (signed in) or Home (visitor). [After](screens/missing-route/phase3/after-idle-1280-light.png) |
| I03 | Fixed. The empty teacher schedule explains who assigns courses and offers "Open my tasks" and "Read announcements". At 320 px, keyboard focus now reaches both actions in `main`. [After](screens/teaching/phase3/after-sparse-360-light.png) |
| I04 | Fixed. Every `<th>` in `ObeGovernance.jsx` has `scope="col"`. |
| I05 | Already resolved in Phase 0. |
| I06 | Fixed for the main bundle. Routes in `App.jsx` are lazy-loaded behind a `Suspense` status message; Landing and Login stay eager. Main JS went from 779.49 kB to 305.01 kB (93.71 kB gzip). The remaining >500 kB warning is ExcelJS, already loaded only on export. |
| I07 | Fixed earlier today. |

Backend asks: the OBE exclusions ask is now answered. The course-file attainment response (`obe-attainment-v2`) returns `assessedStudents` and `excludedStudents` per CLO, and the OBE table shows them. The approval-metadata and per-result recognition-threshold asks still need backend contracts and stay open.

### Batch 1 notes (2026-11-29)

| ID | Note |
| --- | --- |
| I08 | `frontend/src/pages/GradebookPage.jsx` is not routed anywhere (`/gradebook` renders `AcademicWorkspace module="assessments"`). Dead code; candidate for removal after owner review. |
| I09 | A15 is only partly fixable in the frontend: `RecognitionResponse` (`backend/api/schemas.py:57`) does not return the applied threshold, and the server ignores the client value. The live page states the comparison in text; showing the actual number needs the backend to return it. |

### Status after batches 2-4 (2026-11-29)

All 32 audit items have a Phase 3 change. Partial or dependent:
- A15 / A16 threshold value: needs `RecognitionResponse` to return the applied threshold (I09).
- A23 approver identity: the course-file record shows approval date, revision and targets; showing *who* approved needs the API to return the approver's name (existing backend ask).
- A28: readiness is summarised first; the generator component (848 lines) was not restructured further.
- A05: there is no in-app way to regenerate recovery codes or turn two-factor off; the page now says so instead of implying a next step that does not exist.
