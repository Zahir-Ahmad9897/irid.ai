# Module 8 — Security and guardrails

Layered controls for a confidential OBE deployment. ✅ = implemented (with the
code that does it), ➕ = proposed.

```mermaid
flowchart TD
  U[User request] --> AU[Authentication + role + department scope<br/>+ OBE entitlement]
  AU --> DB[(PostgreSQL with tenant row-level security)]
  AU --> DM[1 Data minimisation]
  DM --> IG[2 Input guardrails]
  IG --> MC[3 Controlled model call]
  MC --> OG[4 Output guardrails]
  OG --> VL[5 Verify ⇄ correct loop]
  VL --> HU[6 Human decision]
  HU --> AE[7 Audit + evaluation]
```

## Platform ✅

| Control | Where |
|---|---|
| Server-side roles and department scope on every OBE route | `academic-router.js`, `obe-governance-router.js` |
| Tenant isolation in the database (RLS), including the migration-143 tables | migrations `134`, `143` |
| Separation of duties: author ≠ publisher/approver; preparer ≠ approver/moderator; requester ≠ AI-review reviewer | routes (modules 1–3, 5, 7) |
| Immutable published versions, approved specifications and approved references | triggers in migrations `022`, `126` |
| Attributed audit events for every OBE mutation and SAR export | `tenant_audit_events` |
| Optimistic concurrency on course files (revision check) | `PUT /academics/offerings/:id/obe` |

## AI review layers

| # | Layer | ✅ Implemented | ➕ Proposed |
|---|---|---|---|
| 1 | Data minimisation | Marks and per-student rows removed before the request leaves (`minimizeObeEvidenceForAgents`). Every string in the course file except identifier fields (codes, IDs, dates, levels; `STRUCTURAL_KEYS`) is scrubbed, including fields the module does not know about: enrolled students' names and registration numbers → `[student]`, emails, CNIC numbers and phone numbers → `[email]`, `[id-number]`, `[phone]`; the count is sent as `marksSummary.freeTextRedactions` (`auth-service/src/obe-privacy.js`, tests `obe-privacy.test.js`, `sqa-obe.test.js`) | Names of people not on the roster (e.g. staff) are not detected; names under 3 characters are skipped |
| 2 | Input guardrails | Input size limit; deterministic preflight checks (`workflow.py`) | Prompt-injection pattern scan on free-text fields |
| 3 | Controlled model call | Evidence delimited as untrusted data; must cite evidence IDs; temperature 0; JSON-only; output token cap; timeout; **no tools** (`llm.py`, `workflow.py`) | Self-hosted model for confidential tenants; written data-retention terms if a hosted API is used |
| 4 | Output guardrails | Shape and length validation; every recommendation `requiresHumanApproval`; accreditation note "not certification" (`normalize_result`); auth service validates the result contract (`obe-agent-client.js`). **Claim check**: a sentence naming one CLO/PLO with a percentage must match the calculation (attainment, direct, indirect, student-level or a target, ±0.5 points); unknown CLO/PLO codes are flagged (PEOs are program-level and not checked); results are saved as `claimCheck` and shown to the reviewer as unverified statements (`auth-service/src/obe-agent-guard.js`, tests `obe-agent-guard.test.js`) | Scan output for personal data and certification claims |
| 5 | Verify ⇄ correct | Cited evidence IDs must exist; contradiction checks; at most 2 corrections (`workflow.py`) | Run the claim check inside the graph so a mismatch triggers a correction; show "unverified" when corrections run out |
| 6 | Human decision | Administrator, not the requester, decides once with a reason; stale results rejected (`academic-router.js`, `decideWorkflow`) | — |
| 7 | Audit and evaluation | Input hash, versions, correlation ID, duration stored; evaluation cases with independent approval (`obe-evaluation.js`) | Evaluation suite as a required gate before any model or prompt change |

## Service hardening

| ✅ Implemented | ➕ Proposed |
|---|---|
| Agent service has no public port; shared secret compared with `secrets.compare_digest` (`security.py`) | Mutual TLS between auth and agent services |
| Secrets read from the environment, never committed | Secrets manager with rotation in production |
| Logs carry IDs and hashes, not student data (project rule, `AGENTS.md`) | A test that fails if OBE logs contain marks or names |
| — | Per-tenant rate limits and AI-review quotas |
| — | Encryption at rest for the database and evidence files; per-tenant export |

## Privacy notes ✅

- The SAR data package contains no student identities.
- Surveys store aggregated counts only.
- Per-student program results are limited to administrators.
