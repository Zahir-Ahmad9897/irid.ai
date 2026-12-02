# AI and application security checklist

The "AI engineering" security and LLM topics, checked against this code base on
2026-12-02. The AI part of SSMS is the OBE review agent
(`obe-agent-service/`, called by `auth-service/src/obe-agent-client.js`); it has
no tools, no memory, no RAG and no browsing, which removes several risks
outright. Details of the OBE guardrails: [docs/obe/08-security-and-guardrails.md](../obe/08-security-and-guardrails.md).

✅ = implemented (with the code) · ➕ = proposed, in priority order · — = not applicable.

## LLM and agent security

| Topic | Status | Where / what |
|---|---|---|
| PII redaction | ✅ | Marks and per-student rows removed; names, registration numbers, emails, CNIC and phone numbers scrubbed from every free-text field (`auth-service/src/obe-privacy.js`) |
| Data leakage / data privacy | ✅ | Only scrubbed, aggregated evidence leaves; logs carry IDs and hashes, never student data (`AGENTS.md`, `observability.js`) |
| Output validation | ✅ | JSON-only, shape and length checks (`obe-agent-service/app/llm.py`, `obe-agent-client.js`); claim check against the deterministic calculation (`obe-agent-guard.js`) |
| Grounding with IDs | ✅ | Findings must cite evidence IDs that exist (`workflow.py`) |
| Human approval for actions | ✅ | Every recommendation needs an administrator's decision; the requester cannot approve (`academic-router.js`) |
| Least-privilege tools / tool sandboxing / authorization for agents | ✅ by design | The agent has no tools and cannot write anything |
| Fail-closed vs fail-open | ✅ | Agent unreachable or timed out → no AI result is stored; the deterministic calculation still works (`obe-agent-client.js`, `OBE_AGENT_TIMEOUT_MS`) |
| Secrets management / API key rotation | ✅ partly | Keys only in environment variables; production refuses weak secrets (`runtime-config.js`, `runtime_config.py`). ➕ A secrets manager with rotation for production |
| Audit logging | ✅ | Input hash, versions, correlation ID and duration stored per AI review; attributed audit events |
| Prompt injection / indirect prompt injection | ✅ | Evidence is delimited as untrusted data and the agent has no tools, so injection can at worst distort text. Every course-file string sent to the agent is scanned for instruction-like text ("ignore previous instructions", role changes, role tags, "respond only with … approved"); matches are stored with the review as `inputCheck` and shown to the reviewer as a warning. Text is flagged, never changed (FR-OBE-AGENT-GUARD-002, `scanForInstructionText` in `obe-agent-guard.js`, tests in `obe-agent-guard.test.js`) |
| **Jailbreaks / red teaming** | ➕ 1 | Add adversarial cases (instruction-like text in CLO descriptions, fake evidence IDs) to the evaluation set (`obe-evaluation.js`) |
| Content moderation | ➕ 2 | Scan AI output for personal data and certification claims ("accredited", "certified") before display |
| OWASP Top 10 for LLMs | ➕ | Map each item once the two items above exist |
| Memory poisoning, MCP server trust, RAG access control, never trusting client-sent history, data poisoning | — | No memory, MCP, RAG or chat history; no model training |

## Application security (all services)

| Topic | Status | Where / what |
|---|---|---|
| Input guardrails | ✅ | Payload and image size limits before decode, schema validation (Pydantic, policy modules) |
| Authentication and sessions | ✅ | Better Auth, 8-hour sessions, 15-minute JWTs, per-account sign-in lockout (`sign-in-lockout.js`) |
| Tenant isolation | ✅ | PostgreSQL row-level security on every tenant table, tested (`operational-rls.integration.test.js`); Qdrant filters by organization |
| Rate limiting | ✅ | Shared PostgreSQL counters (`rate-limit-store.js`, `backend/src/rate_limit.py`) |
| Dependency scanning, secret scanning, code scanning, workflow scanning, image scanning | ✅ | [ci-security-scanning.md](ci-security-scanning.md) |
| Containers without root | ✅ | Unified, auth and OBE agent images (not yet run in Docker — see the scanning doc) |
| Model supply chain | ✅ | ArcFace and liveness models pinned by revision and SHA-256; the SCRFD detector (`buffalo_l/det_10g.onnx`, downloaded by insightface by name) is checked against its SHA-256 before recognition starts (FR-RECOG-MODEL-PIN-002, `verify_detector_model` in `backend/src/recognizer.py`) |
| Runtime scanning (Nuclei), AI pentest (Strix) | ➕ | Staging only, with written authorization |
