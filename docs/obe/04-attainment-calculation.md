# Module 4 — Attainment calculation

All attainment numbers are computed by deterministic code. The AI review never
calculates or changes them.

Code: `auth-service/src/obe.js` (`calculateAttainment`, version
`obe-attainment-v2`), `auth-service/src/obe-governance.js`
(`aggregateStudentProgramAttainment`, `aggregateProgramAttainment`,
`peoAttainment`, `surveyOutcomePercentages`).
Rules and tests: [../requirements/obe-hec-pec-calculation-rules.md](../requirements/obe-hec-pec-calculation-rules.md).

## Pipeline

```mermaid
flowchart LR
  M[Marks per question<br/>or rubric levels] --> SC[Student CLO %<br/>earned / possible]
  SC --> CC[Cohort CLO<br/>% of students ≥ student target]
  CC --> DI[CLO % = direct × w_d + indirect × w_i]
  IND[Indirect % from course<br/>exit survey or entered] --> DI
  SC --> SP[Student course PLO %<br/>mapping-weighted mean of the student's CLO %]
  DI --> CP[Cohort course PLO %<br/>mapping-weighted]
  SP --> SNAP[(Approval snapshot)]
  CP --> SNAP
  SNAP --> PSP[Student program PLO %<br/>weight = credit hours × mapping weight]
  PSP --> PC[Program PLO:<br/>share of students ≥ student target<br/>vs cohort target]
  PC --> PEO[PEO direct evidence<br/>mean of mapped PLO shares]
  SURV[Alumni / employer survey %] --> PEO2[PEO indirect evidence]
```

## Course level ✅ (`calculateAttainment`)

1. **Student CLO %** = sum of earned marks ÷ sum of maxima over the CLO's
   questions. `excused` questions leave both; `absent` scores 0; `incomplete`
   or a missing mark makes the result pending; `withdrawn` removes the student.
2. **Cohort CLO direct %** = students with CLO % ≥ *student target* ÷ assessed students.
3. **CLO %** = direct × directWeight + indirect × indirectWeight (policy). If
   indirect weight > 0 and no indirect value exists, the CLO result is pending.
4. **Cohort attained** when CLO % ≥ *cohort target*.
5. **Course PLO** (cohort) = weighted mean of mapped CLO % (weight = mapping
   strength, or 1 when the policy uses `equal`).
6. **Student course PLO %** = weighted mean of that student's own CLO % over the
   mapped CLOs, judged against the student target.

## Program level ✅ (`aggregateStudentProgramAttainment`)

- Input: approved course files of **one** program version (never mixed; module 6).
- Each course contributes the student's course PLO %, weighted by
  **credit hours (from the curriculum) × total mapping weight** of the course to
  that PLO. Courses missing from the curriculum count as 1 credit hour and are
  listed in `unweightedCourses`.
- **Student program PLO %** = weighted mean; attained when ≥ student target.
- **Program PLO result** = share of assessed students who attained it; attained
  when that share ≥ cohort target. The mean percentage is also reported.
- An `intakeYear` filter restricts students to one batch (`people.enrollment_year`).

Example (test OBE-17): EE101 (3 credits) 40%, EE201 (1 credit) 70% →
(40×3 + 70×1) ÷ 4 = 47.5% → not attained at a 50% target.

## PEO level ✅ (`peoAttainment`)

- **Direct**: mean program-PLO share of the PLOs mapped to the PEO.
- **Indirect**: latest alumni and employer survey percentage for the PEO.
- They are reported side by side, not combined; the program committee judges.

## Surveys ✅ (`surveyOutcomePercentages`)

Percentage = responses at or above the agreement level (default 4 on a 1–5
scale) ÷ responses for that item.

## Defaults

| Setting | Default | Where set |
|---|---|---|
| Student target / cohort target (course) | 50 / 60 | Academic policy (`academic-policy.js`) |
| Program report targets | student 50, cohort 60 | Query parameters `studentTarget`, `target` |
| Mapping method | strength_weighted | Academic policy |
| Survey agreement level | 4 | Per survey |

These are institution choices, not HEC/PEC values.
