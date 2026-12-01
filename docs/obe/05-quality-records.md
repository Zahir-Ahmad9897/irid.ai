# Module 5 — Quality records

Evidence, CQI actions, moderation, surveys, student remediation and committee
meetings. All are tenant-scoped, attributed to the acting user and written to
`tenant_audit_events`.

Code: `auth-service/src/obe-governance-router.js`, validators in
`auth-service/src/obe-governance.js`. Tables: `obe_evidence_items`,
`obe_cqi_actions`, `obe_assessment_moderations` (migrations `022`, `128`),
`obe_survey_results`, `obe_student_remediations`, `obe_committee_meetings`
(migration `143`). UI: course offering → evidence panel
(`frontend/src/components/obe/OfferingEvidence.jsx`).

## Evidence ✅

Types: course_outline, assessment, rubric, sample_script, solution, survey,
moderation, result, minutes, cqi, other. Stored as a title, a controlled
reference (e.g. a document-management ID) and an optional SHA-256 hash — the
file itself is not stored. ➕ Proposed: object storage for the files.

## CQI actions ✅

```mermaid
stateDiagram-v2
  [*] --> proposed
  proposed --> approved: different admin
  approved --> in_progress
  in_progress --> verification
  verification --> effective: different admin + follow-up
  verification --> ineffective: different admin + follow-up
  ineffective --> in_progress
  effective --> closed: follow-up
  closed --> [*]
```

A CQI action must name a CLO/PLO of the offering and may link only that
offering's evidence. Audit: `CREATE_CQI_ACTION`, `TRANSITION_CQI_ACTION`.

## Moderation ✅

Roles: subject_expert (department admin), qec_reviewer and department_approver
(owner/org admin). The moderator cannot be the course-file preparer, and one
person cannot fill two roles for the same revision. When the policy requires
moderation, approval needs approved pre-assessment reviews from a subject expert
and a QEC reviewer (module 3).

## Surveys ✅

| Instrument | Recorded on | Rates | Used for |
|---|---|---|---|
| course_exit | course offering (teacher or admin) | CLOs | Indirect CLO % in the course file (module 3) |
| graduating_exit | program (admin) | PLOs | Program surveys list, SAR |
| alumni | program (admin) | PLOs, PEOs | PEO indirect evidence |
| employer | program (admin) | PLOs, PEOs | PEO indirect evidence |

Only counts per Likert level 1–5 are stored, never respondents. Each item total
must be 1..respondents; `invited` (optional) gives the response rate. An
instrument may link registered `survey` evidence. Audit: `RECORD_OBE_SURVEY`.

## Student remediation ✅

```mermaid
stateDiagram-v2
  [*] --> planned: student enrolled AND assessed AND did not attain
  planned --> in_progress
  in_progress --> attained: re-assessed % + note
  in_progress --> not_attained: re-assessed % + note
```

- Baseline % is taken from the approved snapshot (or the live calculation for a draft).
- Only one open plan (planned / in_progress) per student and outcome.
- Audit: `PLAN_OBE_REMEDIATION`, `TRANSITION_OBE_REMEDIATION`.

## Committee meetings ✅

Committees: industrial_advisory_board, board_of_studies,
departmental_obe_committee, qec_review, board_of_faculty, academic_council,
other. An industrial advisory board meeting needs at least one external member
present. Each decision may name program PEOs/PLOs and one CQI action of the
program's offerings; minutes may link registered `minutes` evidence.
Audit: `RECORD_OBE_COMMITTEE_MEETING`.

## Screens ✅

- Course exit survey and student follow-up: on the course file (module 3).
- Program surveys (graduating exit, alumni, employer) and committee meetings: OBE
  page → "Program surveys and committee meetings"
  (`frontend/src/components/obe/ProgramQualityRecords.jsx`). Survey rows are the
  latest published version's PLOs (and PEOs for alumni/employer); committee
  decisions tick that version's PEOs/PLOs.

## Proposed ➕

- Linking a committee decision to a CQI action and attaching minutes evidence in
  the form (the API supports both today).
