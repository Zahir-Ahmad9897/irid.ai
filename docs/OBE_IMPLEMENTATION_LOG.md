# OBE implementation log

## Scope

This release implements governed, human-controlled outcome-based education records. It does not claim PEC or HEC accreditation and does not allow an AI workflow to approve or mutate academic records.

## Completed features

- `OBE-GOV-001`: Organization/department-scoped program register.
- `OBE-GOV-002`: Immutable published program versions containing PEOs, PLOs, curriculum and source provenance.
- `OBE-GOV-003`: Versioned course specifications containing CLO domain/taxonomy, strength-based PLO mappings, teaching plan and assessment blueprint.
- `OBE-POL-001`: Versioned policy-owned individual/cohort targets, direct/indirect weights, mapping method and moderation rule.
- `OBE-ASMT-001`: Question metadata validation, explicit incomplete/absent/excused/withdrawn states, and independent moderation records.
- `OBE-CALC-001`: Deterministic question-to-CLO attainment and strength-weighted course contribution to PLOs.
- `OBE-PROG-001`: Program-level PLO aggregation from approved course-file snapshots only.
- `OBE-EVID-001`: Tenant-scoped evidence register using references, optional SHA-256 hashes and metadata; files are not persisted here.
- `OBE-CQI-001`: Root cause, action, success measure, due date, state and follow-up-ready CQI records.
- `OBE-APPROVAL-001`: Governed course files require an independent approver; policy can require approved pre-assessment moderation.
- `OBE-AI-001`: LangGraph preflight, specialist analysis, grounding/contradiction verification, bounded correction metadata, input hashing and mandatory human review.
- `OBE-UX-001`: Role-aware, keyboard-operable progressive-disclosure forms with explicit empty, loading, warning, error and success states.

## Role ownership

- Organization administrator: publishes institutional policy versions and can govern programs across the institution.
- Department administrator: governs assigned programs, PEO/PLO/curriculum versions, course specifications, moderation and approvals.
- Teacher: prepares offering evidence, assessments, marks, teaching delivery evidence and CQI proposals using approved records.
- AI agents: analyze immutable saved evidence and propose findings only. They cannot change marks, outcomes, policies, decisions or approvals.

## State and control model

- Program version: `draft -> published` (published is immutable).
- Course specification: `draft -> approved` (approved is immutable).
- Course file: `draft -> approved -> reopened draft`, with revision checks and audit events.
- CQI: `proposed -> approved -> in_progress -> verification -> effective/ineffective -> closed`.
- Agent output: `awaiting_review -> approved/rejected`; requester cannot review their own output.

## Verification evidence

- Auth-service syntax checks passed.
- Auth-service tests passed: 46/46, including migration execution and governance calculations.
- Frontend tests passed: 13/13.
- Frontend production build passed.
- Python source compilation passed.
- Host Python agent tests are blocked by an unrelated global `langgraph`/`langchain-core` version conflict; the Compose image installs the pinned requirements in isolation.

## Operational note

Migration `022_obe_governance.sql` is additive. Do not delete PostgreSQL volumes. Rebuild the three changed application images and let the existing migration runner apply the schema.
