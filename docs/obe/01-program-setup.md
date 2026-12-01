# Module 1 — Program setup

Programs, versioned PEOs/PLOs/curriculum, and publication.

Code: `auth-service/src/obe-governance-router.js` (routes),
`auth-service/src/obe-governance.js` (`validateProgramVersion`),
`auth-service/src/obe-accreditation.js` (GA/WK/WP/EA codes).
Tables: `obe_programs`, `obe_program_versions` (migrations `022`, `143`).
UI: OBE page → "Create a program", "Define outcomes and curriculum",
"Review and publish" (`frontend/src/components/obe/ObeGovernance.jsx`).

## Flow

```mermaid
flowchart LR
  A[Admin creates program<br/>department, code, name, award] --> B[Admin saves draft version]
  B --> C{validateProgramVersion}
  C -->|invalid| B
  C -->|valid| D[(Draft v N)]
  D --> E{Publisher = author?}
  E -->|yes| X[409 refused]
  E -->|no, reason 5-500 chars| F[(Published v N<br/>immutable trigger)]
```

## Rules ✅

| Rule | Where |
|---|---|
| Only an owner, org admin or department admin of that department creates programs and versions. | `permittedDepartment` |
| Versions are numbered per program (1, 2, …); a published version cannot be edited (database trigger). | migration `022` |
| PEO and PLO codes are unique; PLO domain is cognitive (default), psychomotor or affective. | `validateProgramVersion` |
| A PLO may name one graduate attribute `GA1`–`GA12`. | `validateGraduateAttribute` |
| A PEO may list the PLOs that serve it (`ploCodes`), which must exist in the version. | `validateProgramVersion` |
| Curriculum rows: course code (once each) and credit hours 0–12. Credit hours weight program attainment (module 4). | `validateProgramVersion` |
| Accreditation body is `PEC`, `HEC` or `other` (default). | `validateProgramVersion` |
| **PEC versions** must: map every PLO to a GA, cover all 12 GAs, state a mission, and map every PEO to at least one PLO. | `validateProgramVersion` |
| Publishing needs a different administrator from the author and a reason; it is audited (`PUBLISH_PROGRAM_VERSION`). | `requireIndependentApprover`, `requireReason` |

## How to (administrator)

1. **Create a program**: choose the department, enter code (e.g. `BSEE`), name, award title.
2. **Define outcomes and curriculum** — one row per item, with *Add* and *Remove*:
   - **PLOs**: code, description, domain (dropdown), graduate attribute GA1–GA12 (dropdown).
   - **PEOs**: code, description, and tick the PLOs that serve it (ticks list the PLO codes entered above).
   - **Curriculum**: course (dropdown of the program's department courses) and credit hours.
   - Choose the accreditation body; for PEC also enter the mission. Hints under each
     section say what PEC requires.
   - Empty rows are ignored; a started row must be complete ("PLO row 2: fill in description").
3. **Review and publish**: a *different* administrator publishes the draft.

Form logic: `frontend/src/lib/obeProgramForm.js` (`programVersionPayload`),
rows: `frontend/src/components/obe/RowEditor.jsx`; tested in
`frontend/tests/obe-program-form.test.js`.

## Proposed ➕

- Copy a published version into a new draft instead of retyping it.
