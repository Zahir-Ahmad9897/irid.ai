# SSMS (Smart Security & Management System) — Repository Agent Instructions

## Mission

Work on `SSMS` (Smart Security & Management System, formerly irid.ai) as a production-oriented, privacy-aware biometric recognition platform. Optimize for correctness, security, accessibility, maintainability, measurable UX quality, and evidence-based verification. Do not treat it as a generic dashboard or a toy face-recognition demo.

The repository architecture is expected to be:

- `frontend/`: React 18 + Vite + Tailwind operator interface.
- `auth-service/`: Better Auth + PostgreSQL, owning users, sessions, roles, and JWT/JWKS issuance.
- `backend/`: FastAPI + PostgreSQL + InsightFace/SCRFD + ArcFace/ONNX Runtime + FAISS.
- `docker-compose.yml`: local orchestration for PostgreSQL, auth service, backend, and frontend.

Images are intended to be processed transiently. Do not introduce image persistence unless explicitly required and reviewed as a privacy change.

## Source of Truth

Before changing code:

1. Read this file and the nearest scoped `AGENTS.md`.
2. Inspect the current code, not only README claims.
3. Inspect dependency manifests and environment examples.
4. Trace the end-to-end flow across frontend, auth service, backend, PostgreSQL, and FAISS when the task crosses service boundaries.
5. Search usages before renaming, removing, or changing contracts.
6. Distinguish implemented behavior from demo, fallback, dead, legacy, generated, or stale files.

When code and documentation conflict, treat executable code and tests as the current implementation, then update stale documentation if the requested change makes that appropriate.

## Operating Mode

For non-trivial tasks follow:

`Investigate -> Model requirements -> Plan smallest safe change -> Implement -> Verify -> Inspect diff -> Report evidence`

Do not immediately code after receiving an ambiguous high-level request such as "improve the UI". First inspect the relevant workflows and derive measurable requirements.

Prefer incremental, reviewable patches. Avoid broad rewrites unless the evidence clearly shows that local changes cannot satisfy the requirement.

## Product Principles

The UI and behavior should communicate:

- precision
- trust
- security
- operational awareness
- biometric intelligence
- calm professionalism
- clear human control

Avoid generic SaaS-template output, excessive gradients, decorative dashboards, fake metrics, unnecessary glassmorphism, animation-heavy interactions, and visual effects that reduce operational clarity.

The product must never imply that a biometric similarity score is certainty. Avoid language such as "100% verified" unless the underlying system can actually justify it. Prefer terms such as match, no match, similarity, confidence/similarity score, threshold, and review required, according to the actual model semantics.

## Functional Requirements Discipline

For major features create or update explicit requirements before substantial implementation.

Use identifiers such as:

- `FR-AUTH-001`
- `FR-ENROLL-001`
- `FR-RECOG-001`
- `FR-IDENTITY-001`
- `FR-AUDIT-001`

Each requirement should define:

- user/system goal
- preconditions
- expected behavior
- failure behavior
- authorization expectations
- acceptance criteria
- verification evidence

Never mark a feature complete merely because a screen exists.

## Non-Functional Requirements

Consider and verify, where relevant:

### Security

- authentication and authorization
- JWT issuer/audience/signature validation
- role enforcement on the server
- session expiry and revocation behavior
- upload and payload limits
- input validation
- CORS
- secrets handling
- rate limiting and abuse resistance
- auditability of sensitive actions
- dependency risk

### Privacy

Treat as sensitive:

- face images
- biometric embeddings
- identity metadata
- recognition events
- authentication/session data

Do not log raw face images, raw embeddings, passwords, bearer tokens, refresh/session tokens, private keys, secrets, or full sensitive request bodies.

### Accessibility

Target WCAG 2.2 AA where practical. Verify keyboard operation, focus visibility/order, semantic structure, labels, contrast, reduced motion, modal focus behavior, 320 CSS-pixel reflow, and non-color-only status communication.

### Performance

Measure rather than guess. Consider initial JS cost, unnecessary React renders, image preprocessing, inference/model warmup, recognition latency, FAISS query behavior, database queries, large logs, and bulk enrollment.

### Reliability

Design explicit idle/loading/success/empty/error states and recovery behavior for network loss, backend unavailability, auth expiry, model-load failure, invalid media, partial bulk failure, and persistence errors.

## Critical System Invariants

Preserve these unless the architecture is intentionally changed and verified:

### INV-AUTH-001
Unauthenticated requests must not successfully execute protected backend operations.

### INV-AUTH-002
Client-side roles are never authoritative. Administrative authorization must be enforced by a trusted server component.

### INV-PRIV-001
Raw biometric embeddings must not appear in normal client API responses or application logs.

### INV-PRIV-002
Transient recognition/enrollment images must not become persisted artifacts by accident.

### INV-RECOG-001
An identity must not be returned as a match when the configured acceptance rule is not satisfied.

### INV-FAISS-001
The FAISS index and its identity-name mapping must remain logically aligned: every index position used for lookup must map to the intended identity.

### INV-ENROLL-001
A failed enrollment must not create a partially valid enrollment state.

### INV-DELETE-001
Identity deletion must be admin-authorized and must not leave the gallery in a silently inconsistent state.

### INV-AUDIT-001
Security-sensitive identity mutations should be attributable to an authenticated actor in the audit trail.

When modifying code that can violate an invariant, add or update tests that target that invariant.

## Formal-Methods Mindset

Do not claim "formal verification" from ordinary unit tests.

For critical stateful behavior, first express the state machine or contract:

- states
- inputs/events
- preconditions
- transitions
- postconditions
- forbidden states
- invariants

Use the strongest practical verification technique for the task:

1. static/type/schema validation
2. unit tests
3. integration/contract tests
4. property-based tests
5. model-based/state-machine tests
6. formal model/specification (e.g. TLA+/Alloy) only when the state/concurrency risk justifies it

Record what was actually verified and what remains an assumption.

## API Contract Rules

For every changed API verify:

- method
- path
- authentication
- authorization
- request schema/content type
- response schema
- status codes
- error body behavior
- frontend call site compatibility

Do not fix backend contract drift with fragile frontend parsing unless backward compatibility explicitly requires it.

## Data and Persistence

PostgreSQL owns operational/audit/auth metadata according to service boundaries. FAISS owns nearest-neighbor vector search state. Do not casually move responsibilities between them.

Do not modify or commit generated/local runtime data as part of normal feature work, including local DBs, FAISS indexes, biometric mappings, caches, model weights, or `.env` files.

Treat any existing checked-out/generated biometric or DB data as local runtime state, not source code.

## Secrets

Never expose or commit:

- `.env`
- database passwords
- Better Auth secrets
- JWT signing material
- bearer tokens
- API keys
- private keys

Use `.env.example` for names and safe placeholders only.

If a secret appears in tracked code, report it and replace it with configuration; do not repeat the secret in the completion report.

## UI/UX Quality Gate

For UI work, inspect the rendered workflow if browser tooling is available.

A screen is not done until relevant checks pass:

- clear primary task and hierarchy
- consistent design tokens
- responsive behavior
- keyboard operation
- visible focus
- accessible labels/names
- meaningful loading/empty/error/success states
- safe destructive actions
- no console errors introduced
- no broken network calls introduced
- no fake data presented as real production data
- terminology matches biometric semantics
- visual density appropriate for an operator interface

For broad redesign requests, audit first and implement in phases rather than rewriting all pages at once.

## Testing Baseline

Run the narrowest relevant checks first, then broader checks when practical.

Repository-level baseline:

```powershell
cd frontend; npm run build
cd ..\auth-service; node --check src/server.js; node --check src/auth.js
cd ..; python -m compileall -q backend
docker compose config
```

Also run service-specific tests defined by scoped instructions.

Do not claim a command passed unless it actually ran successfully.

## Docker Rules

Use Docker Compose as the integration truth when verifying cross-service configuration.

Safe routine commands include:

```text
docker compose config
docker compose build
docker compose up
docker compose ps
docker compose logs
```

Never delete named volumes, production-like data, or caches as a "fix" unless explicitly requested.

## Git Rules

Before finishing a substantial change inspect `git diff` and `git status`.

Do not automatically:

- force push
- rewrite history
- delete branches
- delete user data
- commit secrets
- commit generated runtime data
- push to remote

unless the user explicitly requested the specific action.

## Web Research

Use current official documentation when behavior is version-dependent, especially for Better Auth, FastAPI, Pydantic, React, Vite, Tailwind, InsightFace, ONNX Runtime, FAISS, PostgreSQL/psycopg, Docker, and security guidance.

Prefer official docs and upstream repositories over blogs. Check installed versions before applying version-specific APIs.

## Completion Report

For substantial tasks report concisely:

1. Objective/root cause
2. Requirements or invariants affected
3. Files changed
4. Design/architecture decisions
5. Verification commands actually run
6. Results
7. Security/privacy/accessibility implications
8. Remaining risks or unverified assumptions
9. Highest-value next step
