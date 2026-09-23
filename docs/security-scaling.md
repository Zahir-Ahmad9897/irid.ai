# Security service scaling and routing

The current application has three application-service boundaries:

1. **Frontend gateway** — React assets and NGINX ingress.
2. **Auth and academic control plane** — Better Auth, organization and attendance management.
3. **Security inference** — FastAPI, face detection, liveness, matching, and recognition logs.

PostgreSQL and Qdrant remain shared data services. There is no separately deployed
OBE agent in this repository; creating one is a distinct feature, not a routing
change. Do not duplicate auth or academic workers merely to absorb camera traffic.

## Requirements and invariants

| ID | Goal and precondition | Behavior and failure | Verification |
| --- | --- | --- | --- |
| FR-SCALE-001 | A protected security request reaches the frontend gateway. | Non-video requests choose the backend with the fewest active connections. If all workers are unavailable, the gateway returns an error; it does not return a synthetic recognition result. | NGINX configuration and an integration load test. |
| FR-SCALE-002 | A video request has a valid stream ID and bearer token. | Its header must equal the payload stream ID. The gateway consistently routes its frames to one worker while membership is stable. Missing or conflicting headers fail with HTTP 400 in the scaled Compose deployment. On a worker failure or scale event, its temporal PAD history resets and must gather new evidence before returning LIVE. Authorization remains enforced in FastAPI. | Affinity validation tests and multi-replica camera test. |
| FR-SCALE-003 | A worker is at its bounded inference limit. | Return HTTP 503 with Retry-After, without retaining a queue of face images. The next frame may retry; the gateway does not replay a submitted enrollment. | Concurrency and cancellation tests. |
| FR-SCALE-004 | Workers share Qdrant and PostgreSQL. | Identity changes and logs are visible across workers. Images remain transient; no worker stores biometric galleries in a local writable directory. | Multi-replica enrollment and recognition integration test. |

## Run and adjust

```sh
docker compose up -d --build
docker compose ps
docker compose up -d --scale backend=3
```

Two security replicas run by default. The Compose override changes the number
of available workers; NGINX uses Docker DNS to discover changed replica
addresses. The gateway needs NGINX 1.27.3 or newer for dynamic upstream
resolution. The auth/academic service remains one instance. The FastAPI service
has no published host port in Compose; only the frontend gateway exposes HTTP.

`INFERENCE_MAX_IN_FLIGHT` defaults to two requests per replica. Tune it against
actual camera frame size, CPU, model memory, PostgreSQL connections and Qdrant
latency. Each additional replica loads its own models and opens its own DB
pool; capacity is constrained by the host and the shared databases.

**Load balancing does not create servers automatically.** Compose can be scaled
manually as shown. Automatic scale-out based on CPU or queue metrics requires
an orchestrator and explicit thresholds, resource requests, warmup/readiness,
and scale-down policy. A full worker receives a 503, which a live camera can
retry on its next frame; enrollment clients must not blindly replay after an
uncertain outcome.

## Deployment checks

1. Run `docker compose config` and `docker compose exec frontend nginx -t`.
2. Wait until both security containers report healthy. Each worker loads its
   own models; the first start may require model downloads.
3. With two cameras and distinct stream IDs, verify frames within each stream
   stay on one worker. Increase replicas and confirm newly started streams
   spread across them. An existing stream may reset PAD history when the pool
   membership changes.
4. Enroll a synthetic identity, recognize it through more than one worker,
   then delete it. Confirm Qdrant and the directory agree and the audit event
   exists. Never use a real person's biometric image for a synthetic test.
5. Saturate workers with synthetic requests, confirm prompt 503 responses, and
   observe CPU, memory, p95 latency, database connections, and failed requests
   before selecting a production replica count.

NGINX open source uses passive upstream failure detection. The Compose health
check is a readiness signal for operations, but it is not an active NGINX
health check. Consistent hashing can route an existing stream to a different
replica after a failure; temporal PAD then fails closed until enough fresh
frames are observed.
