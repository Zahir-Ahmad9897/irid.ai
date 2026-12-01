# Module 7 — AI review (LangGraph agent service)

An optional review of a saved course file. Agents write findings and
recommendations only; a person accepts or rejects them. Agents cannot change
marks, mappings, attainment, policies or approvals.

Code: auth side `auth-service/src/academic-router.js` (workflow routes),
`auth-service/src/obe-agent-client.js`, `auth-service/src/obe.js`
(`minimizeObeEvidenceForAgents`); agent side `obe-agent-service/app/`
(`api.py`, `workflow.py`, `llm.py`, `config.py`, `security.py`).
Table: `obe_agent_workflows` (migrations `018`, `125`, `127`).

## Request flow

```mermaid
sequenceDiagram
  actor T as Teacher / admin
  participant A as Auth service
  participant G as Agent service (LangGraph)
  participant L as LLM (Groq or self-hosted)
  actor R as Different administrator
  T->>A: POST /academics/offerings/:id/obe/workflows {course_review | accreditation_review}
  A->>A: Load saved course file, policy, approved accreditation references (≤25)
  A->>A: minimizeObeEvidenceForAgents: remove marks and per-student rows; scrub free text
  A->>G: POST /v1/obe/workflows + X-iridai-agent-secret (timeout 60 s)
  G->>G: preflight (deterministic completeness checks)
  loop evidence, quality_assurance, continuous_improvement, accreditation*
    G->>L: system prompt + task + evidence JSON (untrusted, delimited)
    L-->>G: JSON {findings, recommendations, evidenceIds, ...}
    G->>G: normalize_result (shape, lengths, requiresHumanApproval)
  end
  G->>G: verification (cited IDs exist, no contradictions)
  opt failed, at most 2 times
    G->>L: correction (fix unsupported claims only)
    G->>G: verification again
  end
  G-->>A: result + versions + inputHash
  A->>A: Validate result contract; claim check against the calculation; re-lock course file
  alt course file changed meanwhile
    A-->>T: 409, nothing saved
  else unchanged
    A->>A: Save workflow "awaiting_review"; audit RUN_OBE_AGENTS
    A-->>T: 201
  end
  R->>A: POST …/workflows/:id/approve|reject + reason
  A->>A: Not a teacher, not the requester, revision unchanged, decided once
  A->>A: Save decision; audit REVIEW_OBE_AGENT_OUTPUT
```

\* `accreditation` runs only for `accreditation_review`; for `course_review` it
is recorded as `not_requested`.

## LangGraph graph ✅ (`workflow.py`)

```mermaid
flowchart LR
  S((START)) --> P[preflight]
  P --> E[evidence]
  E --> Q[quality_assurance]
  Q --> C[continuous_improvement]
  C --> AC[accreditation]
  AC --> V[verification]
  V -->|passed, or preflight failed,<br/>or 2 corrections done| END((END))
  V -->|failed| CO[correction]
  CO --> V
```

- 7 nodes, **0 tools** (no write or external actions).
- Model calls per run: 3 (course review) or 4 (accreditation review), plus up to 2 corrections.

## Model configuration ✅ (`config.py`)

| Variable | Default |
|---|---|
| `OBE_LLM_BASE_URL` | `https://api.groq.com/openai/v1` |
| `OBE_LLM_MODEL` | `openai/gpt-oss-20b` |
| `OBE_LLM_PROVIDER` | `groq` |
| `OBE_LLM_API_KEY` (or `GROQ_API_KEY`, `XAI_API_KEY`) | none — required |
| `OBE_LLM_TIMEOUT_SECONDS` | 45 |
| `OBE_AGENT_MAX_OUTPUT_TOKENS` / `OBE_AGENT_MAX_INPUT_CHARS` | 900 / 60000 |

Any OpenAI-compatible server (e.g. self-hosted vLLM or Ollama) can be used by
changing the base URL and model; it must support `response_format: json_object`.
With `OBE_AGENT_MODE=deterministic_test` the auth service uses a local test
fixture (`obe-agents.js`) instead of the service — for tests only.

## Model evaluation ✅

Owners/org admins can turn a past workflow's minimized input into an evaluation
case; a **different** administrator approves its expectations; runs record
pass/fail with agent, prompt and model versions (`obe-evaluation.js`, migration
`129`). Use this before switching models or prompts.

## Naming

Recommendation codes from the continuous-improvement agent are `LLM_CQI_<n>`
(`llm.py`). Workflows saved before this change keep their old `GROK_CQI_<n>` codes.

## Proposed ➕

Run reviews as background jobs instead of a 60-second synchronous call; per-tenant
model choice (hosted or self-hosted); see module 8 for guardrail additions.
