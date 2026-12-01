# Module 3 — Course file

One course file per course offering: outline, CLOs/PLOs, assessment questions,
marks, rubrics, indirect evidence, weekly plan, sample scripts and solutions.

Code: `auth-service/src/academic-router.js` (routes `GET/PUT
/academics/offerings/:id/obe`, `POST …/obe/approve|reopen`),
`auth-service/src/obe.js` (`validateObe`, `calculateAttainment`, `scrutinize`).
Tables: `obe_course_files`, `obe_revisions` (migration `015`).
UI: OBE page → choose an offering (`frontend/src/pages/AcademicWorkspace.jsx`,
`frontend/src/components/obe/CourseFileArtifacts.jsx`).

## Save flow

```mermaid
flowchart TD
  A[Teacher clicks Save and calculate<br/>with the revision they loaded] --> B{Specification assigned<br/>and approved?}
  B -->|yes| C[Outline, CLOs, PLOs copied from spec;<br/>empty plan/questions seeded from spec]
  B -->|no| D[Document as entered]
  C --> E{Policy assigned?}
  D --> E
  E -->|yes| F[Targets and direct/indirect weights<br/>taken from the policy]
  E -->|no| G
  F --> G{Course exit survey recorded?}
  G -->|yes| H[Indirect CLO % replaced by survey %<br/>indirectSource recorded]
  G -->|no| I
  H --> I{validateObe}
  I -->|invalid| X[400 with the rule that failed]
  I -->|valid| J{Scripts/solutions link this offering's<br/>sample_script / solution evidence?}
  J -->|no| X
  J -->|yes| K{File approved?}
  K -->|yes| Y[409: reopen first]
  K -->|no| L{Revision matches?}
  L -->|no| Z[409: reload]
  L -->|yes| M[(Save revision N+1<br/>+ obe_revisions history<br/>+ audit SAVE_OBE)]
```

## Approval flow

```mermaid
flowchart TD
  A[Administrator: Approve saved revision] --> B{Teacher?}
  B -->|yes| X1[403]
  B -->|no| C{Approver = last preparer?}
  C -->|yes| X2[409: independent reviewer required]
  C -->|no| D{Spec assigned and policy<br/>requires moderation?}
  D -->|yes| E{Approved pre-assessment reviews<br/>by subject expert AND QEC,<br/>two different people?}
  E -->|no| X3[409]
  E -->|yes| F
  D -->|no| F{Policy requires artifacts?}
  F -->|yes, some missing| X4[409 lists missing scripts/solutions]
  F -->|no / complete| G{Marks complete, every CLO mapped,<br/>PLOs present, outline present?}
  G -->|no| X5[409]
  G -->|yes| H[(Approved: snapshot of roster,<br/>attainment, policy, calculation version)]
  H -->|Reopen with a reason| I[(Draft again)]
```

## Validation rules ✅ (`validateObe`)

| Rule | Test |
|---|---|
| Unique CLO/PLO codes with descriptions; every CLO maps to existing PLOs, each once, strength 1–3. | OBE-04 |
| Questions: unique code, valid CLO, positive maximum, recognised taxonomy level. | OBE-05 |
| A question's level must be in its CLO's domain and not below the CLO's level (when both are declared). | OBE-11 |
| **Rubrics**: criteria with 2–10 levels with distinct scores; a rubric question's maximum = sum of top levels; marks give one level per criterion; the score is derived. Questions on psychomotor/affective CLOs must use a rubric. | OBE-12 |
| **Complex engineering problem** on a question: WP1 + one of WP2–WP7, optional EA1–EA5. CLO knowledge profile WK1–WK8. | OBE-14 |
| **Sample scripts** (best/average/worst) and **solutions** per assessment (a question's `assessmentType`, else its code), each linking registered evidence, no duplicates. | OBE-13 |
| Marks: status `scored` (default), `absent` (counts 0), `excused` (removed from the maximum), `withdrawn` (student leaves the cohort), `incomplete` (blocks the result). | OBE-01 |
| Targets 0–100; direct + indirect weights total 1; mapping method `strength_weighted` or `equal`. | OBE-03 |

## What the screen shows ✅

- Calculated CLO/PLO attainment (live for drafts, the frozen snapshot once approved).
- **Scrutiny**: unassessed CLOs, unmapped CLOs, missing sample scripts and solutions.
- **Attendance link**: per-student attendance percentage and eligibility for the
  offering, when the attendance module is enabled.
- Exports: course file as JSON (includes attendance), attainment as CSV.

## Simplified screen ✅

Top to bottom, the course-file screen now shows:

1. **Checklist** — "N steps left before approval", each step with what to do
   (`CourseFileChecklist.jsx`, logic in `frontend/src/lib/obeChecklist.js`,
   tested in `frontend/tests/obe-checklist.test.js`). Steps: specification
   assigned (optional), saved, every CLO assessed, every CLO mapped, marks
   complete, indirect results (only when the policy weights them), sample
   scripts and solutions (required only when the policy says so), approved.
   The server still decides approval; the checklist only reads its results.
2. Outcomes, targets and **questions** (code, text, CLO, maximum, assessment
   type, rubric). Choosing a rubric sets the question's maximum to the rubric's top total.
3. **Rubrics** — rubric builder: criteria, levels with scores and descriptors
   (`RubricEditor.jsx`).
4. **Question marks** — grid of students × questions (`QuestionMarks.jsx`, logic
   `frontend/src/lib/obeMarks.js`, tested in `frontend/tests/obe-marks.test.js`).
   A cell takes a mark or a code: `ab` absent (0), `ex` excused, `wd` withdrawn,
   `in` incomplete. Blank stays incomplete. Rubric questions use **Score** (one
   level per criterion). CSV import: `registration,question,score`.
   Component grades (quiz/mid/final totals) stay on the separate marks page
   (`/gradebook`, table `academic_component_scores`); they do **not** feed OBE attainment.
5. Indirect evidence, sample scripts and solutions.
6. **Course exit survey** — counts per CLO and answer level (`CourseExitSurvey.jsx`).
7. **Students needing follow-up** — students below target per outcome, plan,
   start and record the re-assessed result (`StudentFollowUp.jsx`). The result
   is recorded as attained when it reaches the student target.

## How to (teacher)

1. Choose your offering. If a specification is assigned, CLOs and PLOs are already filled in.
2. Add assessment questions (assessment type, CLO, maximum, level).
3. Enter marks in **Question marks** (or import a CSV). For practical work, build a
   rubric first, set it on the question, then use **Score** per student.
4. Register scripts and solutions as evidence (type *sample script* / *solution*),
   then link them under "Sample scripts and solutions".
5. Save and calculate. Work through the checklist at the top until only approval is left.
6. Ask an administrator who did not prepare the file to approve it.

## Proposed ➕

- Renaming a rubric or criterion code does not update questions or marks that use
  it; the server then rejects the save with a clear message. Rename support could follow.
