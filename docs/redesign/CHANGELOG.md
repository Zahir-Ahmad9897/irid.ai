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
