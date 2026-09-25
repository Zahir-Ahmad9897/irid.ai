# FR-RECOG-002 — Low-latency, liveness-gated camera recognition

- Goal: produce a prompt attendance/security result from transient embedded or
  browser camera frames without weakening presentation-attack controls.
- Preconditions: authenticated tenant actor or camera adapter, enabled camera,
  stable stream identifier, active models, PostgreSQL, and Qdrant.
- Expected behavior: detect first; accumulate bounded temporal PAD evidence;
  perform alignment, embedding, and tenant-filtered search only when live.
- Failure behavior: malformed, oversized, unauthorised, saturated, spoof, and
  uncertain inputs fail closed and never expose an identity.
- Authorization: organization and department/camera scope is derived from the
  verified token and server-side camera record.
- Acceptance: three default PAD observations can be submitted without client-
  imposed 900 ms gaps; requests do not overlap; model warmup occurs at startup;
  multipart transport avoids base64 overhead; latency is observable.
- Invariant: `matched => liveness.status == live` whenever PAD is required.
- Privacy: images are transient and raw bytes, embeddings, and bearer tokens are
  absent from application logs.
