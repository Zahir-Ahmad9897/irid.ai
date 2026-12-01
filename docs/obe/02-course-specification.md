# Module 2 — Course specifications

The approved, versioned definition of a course inside one program version:
CLOs, their PLO mappings, assessment blueprint and weekly plan.

Code: `auth-service/src/obe-governance.js` (`validateCourseSpecification`,
`validateBlueprint`, `validateWeeklyPlan`), routes in
`auth-service/src/obe-governance-router.js`, taxonomy in
`auth-service/src/obe-taxonomy.js`. Table: `obe_course_specifications`
(migration `022`). UI: "Approve course specifications" in `ObeGovernance.jsx`.

## Flow

```mermaid
flowchart LR
  A[Admin drafts specification<br/>course + published program version] --> B{validateCourseSpecification}
  B -->|invalid| A
  B -->|valid| C[(Draft spec v N)]
  C --> D{Approver = author?}
  D -->|yes| X[409]
  D -->|no, with reason| E[(Approved spec<br/>immutable)]
  E --> F[Assign to a course offering]
  F --> G{Course file already exists?}
  G -->|yes| Y[409: locked]
  G -->|no| H[Offering uses this spec]
```

## Rules ✅

| Rule | Where |
|---|---|
| The program version must be **published** and belong to the course's department. | specification route |
| Every CLO has a domain and a taxonomy level of that domain: C1–C6, P1–P7, A1–A5. | `levelMatchesDomain` |
| Every CLO maps to at least one PLO of the version, each at most once, strength 1, 2 or 3. | `validateCourseSpecification` |
| A CLO may list a knowledge profile `WK1`–`WK8`. | `validateKnowledgeProfile` |
| Blueprint items: unique code, a CLO of this spec, positive maximum, optional `taxonomyLevel`, `assessmentType`, `weight`, `rubric`, `complexProblem`. | `validateBlueprint` |
| A blueprint item's level must be in its CLO's domain and **not below** the CLO's level. | `questionLevelProblem` |
| `complexProblem` needs WP1 plus at least one of WP2–WP7; optional EA1–EA5. | `validateComplexProblem` |
| Weekly plan: unique week numbers 1–100 with non-empty topics. | `validateWeeklyPlan` |
| Approval by a different administrator with a reason; assignment is audited (`ASSIGN_COURSE_SPECIFICATION`). | routes |
| The assigned specification cannot change after the offering's course file exists. | `PUT /academics/offerings/:id/obe/course-specification` |

## How to (administrator)

1. Choose the course and the published program version.
2. Fill the rows (form logic `courseSpecificationPayload` in
   `frontend/src/lib/obeProgramForm.js`):
   - **CLOs**: code, description, domain, level (only the chosen domain's levels),
     tick one or more PLOs of the chosen program version and pick each one's strength
     1–3, and optionally tick the knowledge profile WK1–WK8.
   - **Weekly teaching plan**: week and topic (the next week number is pre-filled).
   - **Assessment blueprint**: code, type, CLO (from the CLO rows), maximum marks,
     level (levels of that CLO's domain), weight, and for a complex engineering
     problem tick WP (WP1 plus at least one of WP2–WP7) and optionally EA.
   - Give the approved source (e.g. committee minutes). "Use Deep Learning template"
     fills the rows with an example to review.
3. A different administrator approves it.
4. Assign it to each offering **before** the teacher saves the course file.

## Proposed ➕

- Teaching methods per CLO in the form (API accepts them).
