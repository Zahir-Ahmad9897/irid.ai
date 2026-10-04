# Biometric recognition threshold requirements

## FR-RECOG-003 — Safe similarity decision boundary

- Goal: prevent callers or internal integrations from making recognition permissive enough to accept unrelated faces.
- Preconditions: embeddings are normalized and compared with Qdrant cosine similarity.
- Expected behavior: recognition uses the server-owned default (`0.4`). Compatibility request fields accept only finite values in the approved `0.3–0.8` operating envelope and cannot override server policy.
- Failure behavior: API values outside the envelope receive validation errors; direct recognizer calls fail before face detection, embedding extraction, or vector search.
- Authorization: changing the deployment threshold is an operator calibration decision, not a tenant request parameter.
- Acceptance: multipart, base64, attendance, and direct recognizer paths reject unsafe values; boundary values remain valid.
- Evidence limitation: similarity is not a calibrated probability. The operating envelope is a safety constraint and does not claim a particular false-match rate without dataset-specific evaluation.
