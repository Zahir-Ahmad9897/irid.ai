# Biometric enrollment integrity requirements

## FR-ENROLL-001 — Durable cross-store enrollment

- Goal: report success only when one verified vector and its authoritative directory record are active for the intended tenant/person.
- Preconditions: the caller is authorized, metadata belongs to the tenant, one face is present, and the embedding passes validation.
- States: `pending → vector_committed → active`; `pending|vector_committed → failed`.
- Expected behavior: PostgreSQL creates pending metadata and a durable operation atomically; Qdrant receives a deterministic point ID; organization, person, and idempotency key are read back; PostgreSQL activates only after verification.
- Failure behavior: non-active candidates cannot match. Timeouts and database failures return `503` and leave a recoverable operation.
- Authorization: every transition and verification is scoped by the authoritative organization ID. Organization A's vector cannot activate organization B's record.
- Idempotency: `Idempotency-Key` retries reuse the operation and point. Reuse with different metadata is rejected.
- Reconciliation: startup and periodic recovery activate verified partial writes, fail missing vectors, remove orphan vectors, and fail active records whose vectors disappeared. Pending and vector-committed identities are never treated as orphans; a fresh PostgreSQL ownership check occurs immediately before compensating deletion to close the cross-store snapshot race.
- Privacy: operations store identifiers, state, and a metadata fingerprint—never image bytes or embeddings.
