# Browser console and network

2026-11-29. Browser Runtime and Network events were examined per capture, including console warnings and errors, JavaScript exceptions, failed transport and HTTP 4xx/5xx responses. Request paths are logged without headers, queries or bodies. The final captures use local fixtures. The initial OBE fixture failure and direct-entry redirects are recorded in ISSUES.md.

| Page or role | Observed browser warnings, errors or failed requests | Local API paths observed |
| --- | --- | --- |
| home | None observed | `GET /api/auth/get-session` |
| login | None observed | `GET /api/auth/get-session` |
| signup | None observed | `GET /api/auth/get-session` |
| two-factor | None observed | `GET /api/auth/get-session` |
| forgot-password | None observed | `GET /api/auth/get-session` |
| reset-password | None observed | `GET /api/auth/get-session` |
| verify-email | None observed | `GET /api/auth/get-session` |
| accept-invitation | None observed | `GET /api/auth/get-session` |
| missing-route | None observed | `GET /api/auth/get-session` |
| welcome | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| tasks | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/auth/token`<br>`GET /api/logs`<br>`GET /api/tenant-identities` |
| dashboard | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/auth/token`<br>`GET /api/identities`<br>`GET /api/logs` |
| incidents | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/incidents`<br>`GET /api/management/academic/catalog` |
| logs | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/auth/token`<br>`GET /api/logs` |
| live | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/cameras` |
| recognize | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| enroll | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academic/catalog` |
| bulk-enroll | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academic/catalog` |
| administration | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academic/correction-requests`<br>`GET /api/management/academic/catalog`<br>`GET /api/management/cameras`<br>`GET /api/management/academic/semester-change-requests` |
| semester-scheduling | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academic/catalog`<br>`GET /api/management/academic/semester-change-requests` |
| gradebook | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academics/offerings` |
| attendance-reports | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academics/offerings` |
| announcements | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/announcements` |
| attendance | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/cameras` |
| reports | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/auth/token`<br>`GET /api/reports/recognition` |
| timetable | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academic/catalog` |
| entities | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academic/catalog`<br>`GET /api/management/department-enrollments`<br>`GET /api/auth/token`<br>`GET /api/tenant-identities` |
| account-security | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| teaching | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/teacher/schedule` |
| shell-teacher | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| shell-owner | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| shell-department-admin | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| shell-super-admin | None observed | `GET /api/auth/get-session`<br>`GET /api/management/notifications`<br>`GET /api/management/context` |
| shell-student | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| shell-log-viewer | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| shell-external-user | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications` |
| obe | None observed | `GET /api/auth/get-session`<br>`GET /api/management/context`<br>`GET /api/management/notifications`<br>`GET /api/management/academics/obe/governance`<br>`GET /api/management/academics/offerings` |

## Phase 1 shared foundations

Chrome recorded zero uncaught exceptions, warning or error console events, or failed HTTP requests in 10 specimen observations and 390 application observations. The application count includes 370 route and role observations plus 20 populated Activity Log and Teacher Schedule observations. The runs used local synthetic responses and reduced-motion emulation. See [route observations](phase1-route-evidence.json) and [specimen observations](phase1-foundation-evidence.json).

## Phase 2 app shell

0 of 90 shell observations recorded a console or network event in the local synthetic run.

## Phase 3 · Sign-in

0 of 10 `/login` observations recorded a console error or warning, uncaught exception or failed request (local synthetic run, reduced motion). The validation-error state is triggered in the page and makes no network request.

## Phase 3 · Issue resolution pass

0 of 50 observations (login, missing-route, obe, teaching empty and filled) recorded a console, exception or network event.
