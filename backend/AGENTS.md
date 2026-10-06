# irid.ai Backend — Agent Instructions

These instructions extend the repository-level `AGENTS.md` for `backend/`.

## Scope

The backend is a FastAPI service that owns protected biometric inference workflows and operational/audit persistence. Current code uses:

- FastAPI 0.115
- Pydantic 2.x
- psycopg 3 + connection pooling
- PyJWT crypto verification
- NumPy/OpenCV
- InsightFace SCRFD detection
- ArcFace-style 512-D embeddings through ONNX Runtime
- Qdrant cosine-similarity vector search

Treat model and similarity behavior as ML-sensitive code.

## Architecture Boundaries

- Authentication/session creation belongs to the Better Auth service, not FastAPI.
- FastAPI verifies access tokens/JWKS and enforces protected API authorization.
- PostgreSQL stores operational/audit events owned by the backend.
- Qdrant stores tenant-scoped biometric vectors and identity payloads.
- Browser-provided images should be decoded in memory and not persisted unless explicitly required.

Do not reintroduce obsolete SQLite authentication or duplicate auth flows if legacy files exist.

## Before Editing

Inspect relevant files in:

- `api/main.py`
- `api/security.py`
- `api/schemas.py`
- `src/recognizer.py`
- `src/align.py`
- `src/config.py`
- `src/db.py`
- `tests/`

Trace routes through service logic and persistence. Search frontend call sites for changed response fields.

## FastAPI Rules

- Keep endpoint handlers thin.
- Put reusable decoding, validation, inference, and persistence behavior into testable functions/modules.
- Use explicit Pydantic request/response models for JSON APIs.
- Return deliberate status codes and safe error messages.
- Never leak stack traces, filesystem model paths, secrets, token contents, raw embeddings, or internal exception details to clients.
- Bound payload sizes before expensive work.
- Validate thresholds and domain values instead of trusting arbitrary floats/strings.
- Avoid blocking or repeated heavyweight model initialization inside request handlers.

## Authentication and Authorization

Protected endpoints must verify signed access tokens using the configured JWKS/issuer/audience contract.

Administrative operations must enforce admin authorization on the backend. Frontend route guards are UX only.

Add negative tests for:

- missing token
- malformed token
- invalid signature
- wrong issuer
- wrong audience
- expired token
- insufficient role

Avoid permissive fallback behavior if the auth service/JWKS endpoint is unavailable.

## Image Handling

For enrollment and recognition:

- reject invalid/corrupt images
- enforce byte-size limits before decode
- consider dimensions/pixel-count decompression risk
- avoid trusting file extension or user-provided MIME type alone
- avoid writing uploaded images to disk
- release references promptly after processing

If changing browser-base64 contracts, check payload inflation and proxy/server limits.

## Biometric Pipeline Rules

Do not change any of these casually:

- color conversion
- face alignment
- crop size
- normalization constants
- embedding dimensionality
- L2 normalization
- similarity metric
- Qdrant collection distance and vector configuration
- default acceptance threshold

Before changing one, explain expected impact and add evaluation/regression evidence.

The current search semantics use normalized embeddings with cosine similarity. Preserve the mathematical compatibility between embedding normalization, Qdrant distance, and threshold interpretation.

## Recognition Semantics

A score is a similarity value, not a calibrated probability unless calibration has been demonstrated.

Do not label similarity as probability in APIs/docs/UI contracts.

Validate recognition thresholds to a defined safe range. If allowing operator adjustment, document bounds and consequences.

## Enrollment Semantics

Enrollment must reject ambiguous input when more than one face is detected unless product requirements explicitly define a selection flow.

Consider duplicate identity/sample behavior deliberately. Do not silently create confusing duplicates without documented semantics.

Enrollment mutations should either complete consistently or surface failure without claiming success.

## Qdrant Consistency

Treat each vector and its identity payload as one tenant-scoped logical record.

For every mutation verify:

- every operation includes the authoritative `organization_id` filter
- collection vector size and distance match the embedding contract
- upserts do not silently lose identity payload metadata
- deletion preserves tenant boundaries and is idempotent

When practical, write to temporary files and replace atomically to reduce crash-corruption risk.

Never use real biometric vectors in tests. Use Qdrant's in-memory client with synthetic vectors.

## Database Rules

Use parameterized SQL only.

Keep transactions short. Ensure mutations that need atomicity share a transaction boundary.

Schema/index changes need an explicit migration strategy for production; startup `CREATE TABLE IF NOT EXISTS` is not a substitute for mature migrations as the schema grows.

For log endpoints, prefer server-side filtering/pagination rather than returning unbounded data.

Do not persist raw images or embeddings in operational log tables.

## Privacy and Logging

Allowed logs should focus on operational metadata. Avoid personally unnecessary fields.

Never log:

- base64 image payloads
- raw image bytes
- embeddings
- Authorization headers
- JWTs
- passwords
- secrets

Use stable request/error identifiers if traceability is needed.

## Backend Tests

Run at minimum after relevant changes:

```powershell
python -m compileall -q backend
pytest -q backend/tests
```

If working from inside `backend/`:

```powershell
python -m compileall -q .
pytest -q
```

Add tests for changed invariants, especially auth, threshold behavior, no/multiple-face enrollment, Qdrant tenant isolation, malformed image input, and deletion.

For database changes, add integration tests against PostgreSQL when practical rather than mocking all SQL behavior.

## Formal/Property Verification Targets

Best candidates in this service:

1. gallery index/name consistency
2. enrollment state transition: validate -> embed -> mutate -> persist
3. deletion state transition and failure recovery
4. authorization transition for admin-only operations
5. recognition decision property: `matched => best_similarity >= threshold`

Use property-based or state-machine tests before introducing TLA+/Alloy. Use formal specification only when the state/concurrency risk justifies the maintenance cost.
