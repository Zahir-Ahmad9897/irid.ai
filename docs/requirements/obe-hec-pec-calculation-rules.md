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
