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
sequential LLM specialists. Better Auth remains responsible for tenant access,
frozen snapshots, PostgreSQL persistence and audit. The agent service has no
public host port and accepts requests only with the shared internal secret.

The earlier deterministic JavaScript implementation remains only as an explicit
test fixture. Production does not silently fall back to it: a missing key,
timeout or invalid model response returns a supportive unavailable message and
saves no workflow result.

## Specialist contracts

- Evidence agent freezes the course-file revision, aggregate roster size and policy reference. Student identifiers and individual marks never cross the agent-service boundary.
- Quality-assurance agent performs deterministic completeness and mapping checks.
- Continuous-improvement agent identifies CLOs below the institution's saved target.
- Accreditation agent reports evidence readiness only; it never claims HEC/PEC certification.
- Human reviewer accepts or rejects the analysis once, with a mandatory reason.

Every output includes evidence identifiers and `requiresHumanApproval: true`.
Workflow inputs, outputs, requester, reviewer and decision are tenant-scoped and
auditable in PostgreSQL.

The workflow register exposes an expandable, privacy-preserving audit detail with
the correlation ID, input hash, duration, requester/reviewer attribution,
configuration versions, verification outcome and cited evidence IDs. It does not
return the raw frozen snapshot or individual student evidence to the browser.

Institution administrators can promote a sanitized workflow snapshot into a model
evaluation draft. A different administrator approves its expectations before the
configured model is run. Versioned pass/fail evidence is retained for the model,
prompt, agent, policy and calculation configuration used for that run.

Program governance also exposes longitudinal PLO observations from approved course
files and flags two or more consecutive below-target observations as a recurring-gap
review signal. Policy-required course approval now needs distinct subject-expert and
QEC pre-assessment reviews; the saved preparer cannot moderate their own revision.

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

The agent service calls any OpenAI-compatible chat API. Defaults
(`obe-agent-service/app/config.py`): base URL `https://api.groq.com/openai/v1`,
model `openai/gpt-oss-20b`, provider label `groq`. Set `OBE_LLM_API_KEY` (or
`GROQ_API_KEY`); `OBE_LLM_BASE_URL` and `OBE_LLM_MODEL` switch to another
provider or a self-hosted server. Never put the key in source code, browser
configuration, logs or committed files. Full module docs: `docs/obe/07-ai-review.md`.

The graph deliberately has no write tools. Each specialist receives the frozen
course-file snapshot with aggregate CLO/PLO attainment, roster and mark counts,
and the policy reference; it can
only return findings and recommendations marked for human approval. The auth
service re-locks the source revision after inference and rejects stale output.

Before the request leaves the trusted auth service, deterministic attainment is
calculated and every individual mark and student-level attainment row is removed.
The agent service and external model receive no student IDs, registration numbers,
names, or individual scores from the structured OBE evidence contract.

Remaining production gates include institution approval for external model
processing, provider retention review, cost budgets and OpenTelemetry traces.
The governed accreditation-reference library supplies only institution-approved,
versioned metadata and bounded excerpts; it does not claim that a reference is
applicable to a program, upload source documents, or independently certify HEC/PEC
compliance. Qdrant retrieval is not exposed to the graph.

Course-file text is serialized as an explicitly delimited untrusted JSON data
block. The authorized task stays in a separate system message. Model output must
cite supplied evidence identifiers; missing or invented citations fail workflow
verification and may enter the bounded correction loop.
