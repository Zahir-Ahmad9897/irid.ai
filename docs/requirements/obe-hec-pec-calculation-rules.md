# OBE calculation and governance rules (HEC/PEC-informed)

Engineering interpretations of public PEC evaluator guidance (PLO attainment at
student and cohort level, one learning domain per CLO, independent review, CQI
traceability). Not a compliance certification; thresholds remain institution
policy. Calculation version: `obe-attainment-v2`. Approved snapshots keep the
version they were approved under.

| ID | Rule | Verification |
| --- | --- | --- |
| FR-OBE-CALC-001 | `excused` marks leave the student's numerator and denominator; a student excused from every question of a CLO is excluded from that CLO's cohort. `absent` scores zero; `incomplete` keeps the result pending. | `tests/obe-hec-pec-rules.test.js` OBE-01 |
| FR-OBE-CALC-002 | A student with a `withdrawn` mark leaves every outcome denominator instead of blocking approval. `rosterSize` stays the full roster; `assessedStudents` and `excludedStudents` are reported. | OBE-01 |
| FR-OBE-CALC-003 | Each PLO reports per-student attainment (mapping-weighted mean of the student's CLO percentages against the student target) plus `studentAttainmentPercentage`. Agent payloads withhold per-student rows. | OBE-02 |
| FR-OBE-CALC-004 | The policy `mappingMethod` (`strength_weighted` or `equal`) is applied to course and program PLO aggregation. | OBE-03 |
| FR-OBE-SPEC-001 | A CLO maps to each PLO at most once; its taxonomy level must belong to its declared domain (C1–C6, P1–P7, A1–A5, shared by all layers); an unknown PLO domain is rejected. | OBE-04, OBE-05 |
| FR-OBE-SPEC-002 | A course specification's weekly plan and assessment blueprint must satisfy course-file rules before the specification can be approved. | OBE-06 |
| FR-OBE-CQI-001 | CQI actions name a CLO/PLO defined for the offering, link only that offering's evidence, and have a real due date. | OBE-07, route test |
| FR-OBE-GOV-001 | Program-version publication, course-specification approval, CQI approval and CQI effectiveness decisions need a different person from the author, and publication/approval need a reason. | route test |
| FR-OBE-AUDIT-001 | Evidence registration, CQI creation/transition, moderation and specification assignment write attributed `tenant_audit_events`. | route test |
| FR-OBE-PROG-001 | Program attainment and longitudinal views respect department scope and reject targets outside 0–100 with 400. | route test |
| FR-OBE-GOV-002 | A course file cannot be approved by its last preparer, with or without an assigned specification. | `academic.integration.test.js`, OBE routes test |
| FR-OBE-SPEC-003 | A question/blueprint item with a taxonomy level must be in its CLO's domain and not below the CLO's level. | OBE-11 |
| FR-OBE-RUBRIC-001 | Analytic rubrics (criteria with scored levels); rubric questions are scored per criterion and their maximum equals the rubric's top total; questions on psychomotor/affective CLOs must use a rubric. | OBE-12 |
| FR-OBE-FILE-001 | Course files link best/average/worst sample scripts and a solution per assessment to this offering's `sample_script`/`solution` evidence; scrutiny lists gaps; policy `requireCourseFileArtifacts` makes them an approval condition; the course-file export includes the attendance record. | OBE-13, OBE routes test |
| FR-OBE-CEP-001 | Complex engineering problems: WP1 plus at least one of WP2–WP7, optional EA1–EA5; CLO knowledge profile WK1–WK8. | OBE-14 |
| FR-OBE-PLO-001 | Program versions declare the accreditation body; PEC versions map every PLO to a graduate attribute, cover GA1–GA12, state a mission and map every PEO to PLOs. | OBE-15, OBE routes test |
| FR-OBE-PLO-002 | `GET /academics/obe/program-versions/:id/coverage` reports courses mapping/assessing each PLO against an institution `minCourses`, missing GAs, PLOs without a PEO, WK coverage and CEP attributes. | OBE-16, OBE routes test |
| FR-OBE-PROG-002 | Program PLO attainment is computed per student (credit hours × mapping weight) and judged against the student target; cohort result = share of attaining students. `GET .../programs/:id/students` (administrators). | OBE-17, OBE routes test |
| FR-OBE-PROG-003 | Program results never mix program versions (400 until `programVersionId` is chosen); `intakeYear` limits results to one batch. | OBE routes test |
| FR-OBE-PEO-001/002 | PEOs map to PLOs; `GET .../peo-attainment` reports mapped-PLO direct evidence beside the latest alumni/employer survey (not combined). | OBE-21, OBE routes test |
| FR-OBE-SURVEY-001 | Course exit, graduating exit, alumni and employer surveys store aggregated Likert counts only; the latest course exit survey replaces typed indirect CLO values on save and records its provenance. | OBE-18, OBE routes test |
| FR-OBE-REMEDIATION-001 | Per-student remediation only for an enrolled student's assessed, unmet CLO/PLO; planned → in_progress → attained/not_attained with a re-assessed percentage; one open plan per outcome. | OBE-19, OBE routes test |
| FR-OBE-COMMITTEE-001 | Committee meetings (IAB needs ≥ 1 external member) with decisions traced to program PEOs/PLOs and CQI actions. | OBE-20, OBE routes test |
| FR-OBE-SAR-001 | `GET .../programs/:id/sar` returns an audited, identity-free data package (mission, PEOs, PLOs, curriculum, coverage, attainment, surveys, CQI, remediation, evidence, committees). It is **not** an official HEC/PEC template. | OBE routes test |
| FR-OBE-AGENT-PRIV-002 | Before an AI review, course-file free text is scrubbed of enrolled students' names and registration numbers, emails, CNIC and phone numbers; codes, dates and IDs are untouched. | `obe-privacy.test.js` |
| FR-OBE-AGENT-GUARD-001 | AI review sentences naming one outcome with a percentage must match the calculation (±0.5 points); unknown outcome codes are flagged; the result is stored and shown as unverified statements. | `obe-agent-guard.test.js` |
| FR-OBE-UI-001 | The course file takes per-question marks itself (codes ab/ex/wd/in, CSV import, rubric scoring); gradebook component totals do not feed OBE attainment. | `frontend/tests/obe-marks.test.js`, `obe-continuity-template.test.js` |

Migration `143_obe_hec_pec_completeness.sql` adds the evidence types, program-version accreditation body and mission, and the survey, remediation and committee tables with tenant RLS. Vocabularies follow the PEC Manual of Accreditation 2019 (12 GAs, WK1–WK8, WP1–WP7, EA1–EA5); confirm against the manual in force.
