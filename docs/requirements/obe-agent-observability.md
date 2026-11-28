# OBE agent observability requirements

## FR-OBE-AGENT-006 — Privacy-preserving workflow drill-down

**Goal:** let authorized academic reviewers diagnose and reproduce an agent run without exposing individual student evidence.

**Expected behavior:** every new run records a correlation ID, canonical input hash, elapsed agent-service duration, requester, reviewer, source revision, configuration versions, deterministic preflight, verification status, and cited evidence identifiers. The course workspace exposes these fields in an expandable audit detail.

**Privacy:** drill-down must not return the raw frozen input snapshot, student identifiers, individual marks, prompts, secrets, or provider request bodies.

**Failure behavior:** malformed hashes and negative durations are rejected by database constraints. A model-backed service hash is preferred; deterministic test mode computes a local snapshot hash.

**Authorization:** details use the existing tenant- and offering-scoped workflow endpoint.

**Acceptance evidence:** route contract tests assert metadata projection and omission of `input_snapshot`; frontend tests assert accessible drill-down labels.
