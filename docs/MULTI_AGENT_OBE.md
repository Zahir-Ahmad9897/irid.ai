# Governed multi-agent OBE workflow

## Implemented boundary

The OBE agent layer is an optional feature of irid.ai. It does not replace the
security, attendance, assessment or deterministic OBE services. Agents read a
saved course-file revision, produce evidence-linked findings and wait for an
authorized human decision. They cannot change marks, mappings, attainment,
policy or approved evidence.

## Workflow

`saved OBE revision -> evidence agent -> QA agent -> improvement agent -> accreditation-readiness agent -> human review`

The first implementation uses an explicit JavaScript state machine rather than
an unrestricted LLM swarm. This makes the authorization, evidence and approval
contract testable. A future LangGraph/FastAPI service may implement model-backed
reasoning behind the same contract, but its tools must remain narrow and the
PostgreSQL records must remain authoritative.

## Specialist contracts

- Evidence agent freezes the course-file revision, roster identifiers and policy reference.
- Quality-assurance agent performs deterministic completeness and mapping checks.
- Continuous-improvement agent identifies CLOs below the institution's saved target.
- Accreditation agent reports evidence readiness only; it never claims HEC/PEC certification.
- Human reviewer accepts or rejects the analysis once, with a mandatory reason.

Every output includes evidence identifiers and `requiresHumanApproval: true`.
Workflow inputs, outputs, requester, reviewer and decision are tenant-scoped and
auditable in PostgreSQL.

## API

- `POST /academics/offerings/:id/obe/workflows`
- `GET /academics/offerings/:id/obe/workflows`
- `POST /academics/offerings/:id/obe/workflows/:workflowId/approve`
- `POST /academics/offerings/:id/obe/workflows/:workflowId/reject`

Creation requires the OBE entitlement and course access. Only an owner,
organization administrator or in-scope department administrator can make the
human decision. The UI exposes both course review and accreditation-readiness
workflows.

## Future model-backed phase

Use LangGraph for stateful orchestration, Pydantic schemas for structured
outputs, a provider-neutral model adapter, Qdrant retrieval for approved policy
documents, and OpenTelemetry traces. Before enabling it, add prompt-injection
tests, retrieval authorization, model/data-retention configuration, cost and
timeout budgets, and institution approval for external model processing.

