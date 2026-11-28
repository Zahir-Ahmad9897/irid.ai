# Production OBE agent evaluation requirements

## FR-OBE-AGENT-010 — Institution-reviewed model test cases

Institution administrators create evaluation drafts only from previously persisted,
aggregate-only workflow snapshots. A different administrator must approve the expected
verification outcome, required agents, required citations, and maximum finding count.
Only approved cases may call the configured model. Every run records pass/fail reasons,
result summary, model/provider, agent version, prompt version, policy version,
calculation version, input hash, duration, requester, and timestamp. Evaluation results
are evidence for review, not proof of general model correctness or accreditation.
