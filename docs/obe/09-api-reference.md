# Module 9 — OBE API reference

All paths are served by the auth service under the management API
(the web app calls them as `/api/management/...`). Every route needs a signed-in
member of an organization with the OBE module enabled. "Scope" = the user's
role and departments (see [README](README.md#roles-at-a-glance)).

This table is checked by `auth-service/tests/obe-docs.test.js` against the
routers. Keep one row per route, with the method and path in backticks exactly
as registered.

## Program governance (`obe-governance-router.js`)

| Method | Path | Who | Purpose | Module |
|---|---|---|---|---|
| `GET` | `/academics/obe/governance` | In scope | Departments, courses, programs, versions, specifications, references, evaluations | 1, 2 |
| `POST` | `/academics/obe/programs` | Admin of the department | Create a program | 1 |
| `POST` | `/academics/obe/programs/:programId/versions` | Admin of the department | Draft a program version | 1 |
| `POST` | `/academics/obe/program-versions/:versionId/publish` | Different admin + reason | Publish a version | 1 |
| `POST` | `/academics/obe/course-specifications` | Admin of the department | Draft a course specification | 2 |
| `POST` | `/academics/obe/course-specifications/:specificationId/approve` | Different admin + reason | Approve a specification | 2 |
| `PUT` | `/academics/offerings/:id/obe/course-specification` | Admin of the department | Assign a specification (before the course file exists) | 2 |
| `GET` | `/academics/offerings/:id/obe/governance` | In scope | Offering's spec, PEOs/PLOs, evidence, CQI, moderations | 5 |
| `POST` | `/academics/offerings/:id/obe/evidence` | In scope | Register evidence | 5 |
| `POST` | `/academics/offerings/:id/obe/cqi` | In scope | Propose a CQI action | 5 |
| `PUT` | `/academics/offerings/:id/obe/cqi/:actionId` | Admin | Move a CQI action to its next state | 5 |
| `POST` | `/academics/offerings/:id/obe/moderations` | Admin (role rules) | Record a moderation review | 5 |
| `POST` | `/academics/offerings/:id/obe/surveys` | In scope | Record a course exit survey | 5 |
| `GET` | `/academics/offerings/:id/obe/surveys` | In scope | Course exit surveys and derived indirect CLO % | 5 |
| `POST` | `/academics/offerings/:id/obe/remediations` | In scope | Plan remediation for an unmet outcome | 5 |
| `GET` | `/academics/offerings/:id/obe/remediations` | In scope | List remediations | 5 |
| `PUT` | `/academics/offerings/:id/obe/remediations/:remediationId` | In scope | Move remediation to its next state | 5 |
| `POST` | `/academics/obe/programs/:programId/surveys` | Admin of the department | Record a graduating/alumni/employer survey | 5 |
| `GET` | `/academics/obe/programs/:programId/surveys` | In scope | Program surveys with percentages | 6 |
| `POST` | `/academics/obe/programs/:programId/committee-meetings` | Admin of the department | Record a committee meeting | 5 |
| `GET` | `/academics/obe/programs/:programId/committee-meetings` | In scope | List committee meetings | 5 |
| `GET` | `/academics/obe/program-versions/:versionId/coverage` | In scope | Curriculum coverage | 6 |
| `GET` | `/academics/obe/programs/:programId/attainment` | In scope | Program PLO attainment | 6 |
| `GET` | `/academics/obe/programs/:programId/students` | Admin of the department | Per-student program PLO results | 6 |
| `GET` | `/academics/obe/programs/:programId/peo-attainment` | In scope | PEO attainment evidence | 6 |
| `GET` | `/academics/obe/programs/:programId/longitudinal` | In scope | PLO trends over semesters | 6 |
| `GET` | `/academics/obe/programs/:programId/sar` | Admin of the department | SAR data package (audited) | 6 |
| `POST` | `/academics/obe/accreditation-references` | Owner / org admin | Draft an approved HEC/PEC/institution excerpt | 7 |
| `POST` | `/academics/obe/accreditation-references/:referenceId/approve` | Owner / org admin + reason | Approve a reference | 7 |
| `POST` | `/academics/obe/agent-evaluation-cases` | Owner / org admin | Create a model evaluation case | 7 |
| `POST` | `/academics/obe/agent-evaluation-cases/:caseId/approve` | Different owner / org admin | Approve an evaluation case | 7 |
| `POST` | `/academics/obe/agent-evaluation-cases/:caseId/run` | Owner / org admin | Run the configured model on a case | 7 |

## Course file and AI review (`academic-router.js`)

| Method | Path | Who | Purpose | Module |
|---|---|---|---|---|
| `GET` | `/academics/offerings/:id/obe` | In scope | Course file, attainment, scrutiny, attendance; `?format=json\|csv` exports | 3 |
| `PUT` | `/academics/offerings/:id/obe` | In scope | Save a course-file revision | 3 |
| `POST` | `/academics/offerings/:id/obe/:action(approve\|reopen)` | Admin, not the last preparer | Approve, or reopen with a reason | 3 |
| `POST` | `/academics/offerings/:id/obe/workflows` | In scope | Run an AI review | 7 |
| `GET` | `/academics/offerings/:id/obe/workflows` | In scope | List AI reviews | 7 |
| `POST` | `/academics/offerings/:id/obe/workflows/:workflowId/:decision` | Admin, not the requester | Approve or reject an AI review with a reason | 7 |

## Status codes

`400` invalid input (message names the rule) · `403` role, scope or module ·
`404` not found in your scope · `409` state conflict (stale revision, separation
of duties, locked record, missing prerequisite) · `503` AI review unavailable.

## Agent service (internal only)

| Method | Path | Notes |
|---|---|---|
| `POST` | `/v1/obe/workflows` | Requires `X-iridai-agent-secret`; not exposed publicly |
| `GET` | `/health` | Configuration status |
