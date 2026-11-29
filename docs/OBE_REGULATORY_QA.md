# HEC/PEC-informed OBE adversarial QA

Date reviewed: 2026-09-19

This review creates engineering tests from public source material. It is not a
certification, legal opinion or claim that irid.ai is HEC/PEC compliant.

## Sources reviewed

- HEC Quality Assurance describes educational quality as maintained and enhanced
  through interacting factors that include assessment procedures, governance and
  learning environment:
  https://www.hec.gov.pk/english/services/universities/QA/Pages/default.aspx
- PEC's Program Evaluator workshop describes assessment as collecting evidence,
  evaluation as interpreting it and producing improvement action, CLO contribution
  to program outcomes, attainment demonstration, rubrics and CQI:
  https://www.pec.org.pk/wp-content/uploads/2021/04/Workshop-for-Program-Evaluators.pdf
- PEC Program Evaluator Guidelines identify review of CLO/PLO CQI processes:
  https://www.pec.org.pk/wp-content/uploads/2021/08/Program-Evaluators-Guidelines.pdf
- The FYP proposal's cited comparison article emphasizes centralized data,
  customizable workflows, role-based access, audit readiness and modularity:
  https://kroolo.com/blog/university-management-software

Only the official HEC/PEC sources are treated as regulatory or accreditation
evidence. The Kroolo article is product-comparison context, not an authority.

## Fail-first findings resolved

| Test | Failure reproduced | Resolution |
| --- | --- | --- |
| Failed CLO marked accreditation-ready | Yes | Readiness now fails when any measured CLO/PLO is below its saved target and names each gap. |
| Accreditation review without policy provenance | Yes | A versioned institutional policy is now required for readiness. |
| Duplicate or blank weekly distribution | Yes | Week numbers must be unique and topics non-empty. |
| CQI action without action/owner | Yes | Both accountable owner and non-blank action are mandatory. |
| Requester approves own agent workflow | Yes | A different authorized user must review it. |
| Reviewer accepts analysis after source revision changed | Yes | Review fails closed; staff must run a new workflow. |

## Second review (2026-11-29)

Requirements: `docs/requirements/obe-hec-pec-calculation-rules.md`. Each
finding was reproduced by a failing test before the fix.

| Finding | Resolution |
| --- | --- |
| Excused marks scored as zero; one withdrawn mark made the course file permanently incomplete | Excused questions leave the student's maximum; withdrawn students leave the cohort (calculation `obe-attainment-v2`). |
| PLO attainment only at cohort level | Per-student PLO results and student attainment percentage added; withheld from agents. |
| `mappingMethod: "equal"` accepted but never applied | Applied to course and program PLO aggregation. |
| Duplicate CLO→PLO mappings double-counted in program results | Rejected in course files and specifications. |
| Taxonomy differed across layers (A6 accepted, P6/P7 rejected); domain/level mismatch accepted; bad PLO domain silently became cognitive | One shared taxonomy; mismatch and unknown domain rejected. |
| Specification blueprint/weekly plan unvalidated | Validated before approval. |
| Evidence/CQI/moderation validation errors and bad dates returned 500 | Return 400. CQI outcome and evidence links are verified against the offering. |
| Authors could publish/approve their own program versions, specifications and CQI | Independent approver and reason required. |
| Evidence, CQI, moderation and specification assignment were not audited | Attributed audit events written in the same transaction. |
| Program analytics ignored department scope; `?target=abc` returned 500 | Scoped like the governance listing; target validated. |

## Still unsupported and therefore not compliance claims

- Program Educational Objectives and PEO-to-PLO lifecycle.
- Institution-configurable direct/indirect assessment weighting.
- Multi-course, multi-cohort program-level PLO aggregation.
- Rubric criteria and psychomotor/affective domain evidence.
- SAR criterion packaging and official PEC templates.
- Knowledge-group and OBE committee meeting/minutes workflows.
- Independent institutional validation of formulas, targets and policy versions.
- Model-backed agents, prompt-injection defense and approved policy retrieval.

These items should be implemented from institution-approved templates and the
currently applicable PEC manual, then validated by the university's OBE/QA
committee before pilot use.
