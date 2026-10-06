# Four-service deployment and camera recognition flow

## Deployable topology

Production has four independently managed units:

1. `frontend` serves the React application and is the public reverse proxy.
2. `backend` is a modular deployment containing FastAPI plus private Better
   Auth, timetable, and OBE processes. Only port 8000 is public inside the
   application network.
3. `postgres` is the authoritative transactional store.
4. `qdrant` is the tenant-filtered embedding store.

The private processes are retained because replacing Better Auth cryptography
or mixing model dependencies into one Python import graph creates unnecessary
risk. `backend/run_unified.py` supervises them as one scaling and billing unit.

The frontend consistently hashes `X-Recognition-Stream` so all frames in one
temporal liveness window reach the same backend replica. Stateless requests use
least-connections balancing. PostgreSQL holds shared rate limits and enrollment
state; Qdrant holds shared vectors.

Start with one backend replica. Scale it only when measured inference
saturation, queue rejection, or latency requires more capacity:

```powershell
docker compose up -d --scale backend=2
```

Do not independently scale the private auth, timetable, or OBE processes. They
scale with the backend deployment. PostgreSQL and Qdrant are not public HTTP
workers and cannot receive overflow biometric work.

## Low-latency camera workflow

1. The embedded camera detects motion/face presence locally and captures a
   tightly framed, adequately illuminated JPEG. It does not make the identity
   decision.
2. It reuses one HTTPS connection and sends multipart `POST /api/recognize`
   requests with a stable `stream_id` and matching `X-Recognition-Stream`.
3. The server validates authorization, tenant/camera scope, quota, byte size,
   image dimensions, and stream affinity before inference.
4. SCRFD detects the face and returns a box on every accepted frame.
5. MiniFASNet evaluates the face crop. Three temporally consistent observations
   are required by default; spoof or uncertain results fail closed.
6. Only after liveness becomes `live`, ArcFace creates the normalized embedding
   and Qdrant performs a tenant-filtered cosine search.
7. PostgreSQL verifies that the candidate is active and, for attendance, is on
   the current class roster before attendance is updated.
8. The response returns the box, liveness state, match/no-match result, and
   similarity. `Server-Timing` reports total server processing time. Raw frames
   and embeddings are not logged.

The browser client uses multipart JPEG rather than base64, avoiding base64's
size and encoding overhead. Its PAD sampling interval is 300 ms and requests
never overlap. Production enables liveness preloading and model warmup, moving
one-time model initialization to startup rather than the first student.

## Latency operating policy

There is no zero-latency biometric inference. Measure end-to-end camera-to-
decision time and tune against deployment hardware. Keep the security invariant
that identity is never disclosed before the liveness decision is `live`.

Track at minimum p50/p95/p99 request time, model processing time, 429/503 rate,
inference saturation, PostgreSQL pool use, and Qdrant search latency. The API
emits `Server-Timing` for this purpose.

For low cost, prefer faster inference hardware or one optimized backend replica
before adding replicas. Increase replicas when concurrent cameras, rather than
one-camera latency, are the bottleneck.
