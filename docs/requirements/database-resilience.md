# Database resilience requirements

## NFR-DB-001 — Bounded database waits and graceful degradation

- Goal: prevent a PostgreSQL outage, slow query, or exhausted pool from indefinitely occupying API workers.
- Expected behavior: connection establishment, startup waiting, pool acquisition, and SQL statements all have explicit configurable deadlines.
- Failure behavior: runtime acquisition and operational failures become a privacy-safe `503 Service Unavailable` response with `Retry-After: 5`; internal connection details are logged only as exception class names.
- Readiness: `/health` returns `503` unless both PostgreSQL and Qdrant are ready. `/health/live` reports process liveness independently for orchestrators that distinguish liveness and readiness probes.
- Configuration: pool sizing remains deployment-controlled rather than assuming that a larger default is safe for every PostgreSQL plan.
- Acceptance: tests prove bounded acquisition, transaction-local statement timeout setup, safe HTTP translation, and dependency-aware readiness.
