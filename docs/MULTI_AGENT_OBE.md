# Governed multi-agent OBE workflow

## Implemented boundary

The OBE agent layer is an optional feature of irid.ai. It does not replace the
security, attendance, assessment or deterministic OBE services. Agents read a
saved course-file revision, produce evidence-linked findings and wait for an
authorized human decision. They cannot change marks, mappings, attainment,
policy or approved evidence.

## Workflow

`saved OBE revision -> evidence agent -> QA agent -> improvement agent -> accreditation-readiness agent -> human review`

The active implementation uses a private FastAPI + LangGraph service with four
sequential Grok specialists. Better Auth remains responsible for tenant access,
frozen snapshots, PostgreSQL persistence and audit. The agent service has no
public host port and accepts requests only with the shared internal secret.

The earlier deterministic JavaScript implementation remains only as an explicit
test fixture. Production does not silently fall back to it: a missing key,
timeout or invalid model response returns a supportive unavailable message and
saves no workflow result.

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

## Model configuration

Copy `.env.example` to `.env` and set `XAI_API_KEY`. The default provider URL is
`https://api.x.ai/v1` and the model is configurable with `XAI_MODEL`. Never put
the key in source code, browser configuration, logs or committed files.

The graph deliberately has no write tools. Each specialist receives the frozen
course-file snapshot, bounded roster identifiers and policy reference; it can
only return findings and recommendations marked for human approval. The auth
service re-locks the source revision after inference and rejects stale output.

Remaining production gates include institution approval for external model
processing, prompt-injection evaluation, provider retention review, cost
budgets, OpenTelemetry traces and authorized retrieval of approved HEC/PEC
documents. Qdrant retrieval is not yet exposed to the graph.
