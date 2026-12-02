# Backend engineering checklist

The "AI engineering" backend, system-design, evaluation and deployment topics,
checked against this code base on 2026-12-02. Security topics are in
[docs/security/ai-and-application-security-checklist.md](../security/ai-and-application-security-checklist.md).

✅ = implemented (with the code) · ➕ = proposed, in priority order · — = not applicable.

## Backend

| Topic | Status | Where / what |
|---|---|---|
| REST APIs, FastAPI, status codes | ✅ | `backend/api/`, Express routers in `auth-service/src/`; safe error bodies (`safe-router.js`, `api/core/errors.py`) |
| Async and await | ✅ | FastAPI async routes; inference runs in worker threads behind a capacity limit (`backend/src/capacity.py`) |
| SQL, transactions and ACID | ✅ | psycopg 3 / pg with parameters; multi-step changes in one transaction (offboarding, invoices, attendance) |
| Database indexing | ✅ | Indexes in migrations, e.g. `146_manual_invoicing.sql` |
| Database migrations | ✅ | Numbered SQL files in `backend/migrations/`, checksummed and applied under an advisory lock (`auth-service/src/migrations.js`). SQLAlchemy/Alembic is not used |
| Authentication with JWT | ✅ | Better Auth issues 15-minute JWTs; FastAPI verifies signature, issuer and audience via JWKS (`backend/api/security.py`) |
| Input validation | ✅ | Pydantic models; policy modules (`invoicing.js`, `academic-policy.js`, …) |
| Rate limiting | ✅ | `rate-limit-store.js`, `backend/src/rate_limit.py` |
| Idempotency keys | ✅ | `Idempotency-Key` on enrollment (`backend/api/routers/enrollment.py`); edge messages deduplicated (`edge_messages`) |
| Retries with backoff | ✅ | Qdrant calls (`vector_store.py` `_call`), notification listener reconnect (`src/edge/notify_listener.py`) |
| Background jobs / message queues | ✅ | Timetable job queue in PostgreSQL (`timetable/src/timetable/jobs.py`, `timetable.worker`); retention and session-expiry workers |
| Logging and monitoring | ✅ | Request IDs, JSON request logs, Prometheus `/metrics` (`auth-service/src/observability.js`, `backend/api/core/observability.py`) |
| Pagination | ✅ | Organization, directory and log lists (`page`/`pageSize`, capped at 100) |
| Layered architecture | ✅ | Routers → services → repositories in `backend/api/`; policy modules in `auth-service/src/` |
| **Error tracking** | ➕ 1 | Errors are logged by type and counted (`ssms_errors_total`); add an error tracker with alerts (self-hosted or hosted) once hosting is chosen |
| Caching with Redis | ➕ later | Not needed yet; PostgreSQL holds counters and queues. Revisit when measured load requires it |
| Webhooks, WebSockets, SSE, S3 uploads, OAuth 2.0 server | — | Not used; images are processed in memory and never stored |

## System design

| Topic | Status | Where / what |
|---|---|---|
| Multi-tenant design | ✅ | Row-level security, tenant-scoped Qdrant filters, per-tenant entitlements and limits |
| Timeouts | ✅ | DB statement timeout, Qdrant timeout, LLM timeout (`OBE_LLM_TIMEOUT_SECONDS`), agent call timeout |
| Load shedding | ✅ | Recognition capacity limit returns "busy, retry" instead of queueing (`backend/src/capacity.py`, `INFERENCE_MAX_IN_FLIGHT`) |
| Async job pipelines | ✅ | Timetable generation queue with one active job per owner |
| Token budgets | ✅ | `OBE_AGENT_MAX_INPUT_CHARS`, `OBE_AGENT_MAX_OUTPUT_TOKENS` |
| Circuit breaker for the OBE agent / LLM | ✅ | After 3 agent-service failures in a row (5xx, timeout, unreachable, invalid result) AI review fails at once for 30 s; the first call after the cooldown is a probe and one more failure reopens it; 4xx request errors do not count. Settings `OBE_AGENT_BREAKER_THRESHOLD`, `OBE_AGENT_BREAKER_COOLDOWN_MS` (FR-OBE-AGENT-BREAKER-001, `auth-service/src/obe-agent-client.js`, test in `obe-agent-client.test.js`). The breaker is per process |
| **Circuit breaker for Qdrant** | ➕ 2 | Qdrant calls already retry with backoff and time out; add a breaker if outages show workers waiting on it |
| **Provider rate limits / per-tenant AI quotas** | ➕ 3 | Limit AI reviews per university per day; record cost per request |
| Model fallbacks | ➕ | Optional second provider or self-hosted model for confidential tenants |
| Load balancing | ➕ | Needed when the unified container is split into separately scaled services |
| Semantic/prefix caching, vLLM, batching, speculative decoding, GPU serving, RAG vs fine-tuning | — | One small hosted LLM call per review; no RAG; inference is ONNX on CPU |

## Evaluations (AI review)

| Topic | Status | Where / what |
|---|---|---|
| Golden dataset, human labelling | ✅ | Evaluation cases with independent approval (`auth-service/src/obe-evaluation.js`) |
| Hallucination detection, faithfulness | ✅ | Evidence-ID check and numeric claim check (`obe-agent-guard.js`) |
| Tracing | ✅ partly | Correlation ID, input hash and duration per review; ➕ OpenTelemetry later |
| **Regression evals in CI (eval gate)** | ➕ 1 | Run the approved evaluation cases with a recorded model response in CI; block prompt or model changes that lower the pass rate |
| P95 latency, cost per request | ➕ | From `/metrics` histograms and provider usage |
| LLM as a judge, A/B tests, bandits, drift | ➕ later | Only after the eval gate exists |

## Deployment

| Topic | Status | Where / what |
|---|---|---|
| Docker, Docker Compose, environment configs | ✅ | `docker-compose.yml`, `.env.example` files, production config checks |
| CI/CD with GitHub Actions | ✅ | `ci.yml` (tests, builds, security scans), `deploy.yml` (Render hook after CI on main) |
| Health checks | ✅ | `/health`, `/health/ready`, `/health/live`; Compose healthchecks |
| Dependency scanning, container image scanning | ✅ | [docs/security/ci-security-scanning.md](../security/ci-security-scanning.md) |
| Model versioning | ✅ | Pinned model revisions and checksums; `ARCFACE_MODEL_VERSION` stored with every vector |
| Feature flags | ✅ | Per-university module entitlements |
| **Alerts and dashboards** | ➕ 1 | Scrape `/metrics`; alert on 5xx rate, p95 latency, restarts, backup age |
| **Rollbacks** | ➕ 2 | Write down how to redeploy the previous image; migrations are forward-only, so each must stay compatible with the previous release |
| Prompt versioning | ➕ | Store a prompt version with each AI review (versions of model and rules are already stored) |
| Blue/green, canary, rolling deploys, autoscaling | ➕ later | After the unified container is split |
| Kubernetes, Terraform, serverless, MLflow, Airflow, model registry | — | Not used |
