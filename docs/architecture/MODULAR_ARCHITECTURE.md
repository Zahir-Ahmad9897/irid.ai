# irid.ai modular architecture

Status: authoritative target and migration guide  
Last reviewed: 2026-09-19

## Architectural objective

irid.ai is a modular monorepo with four deployable runtime modules. Each module
owns a cohesive capability, exposes a small interface, and keeps implementation
details private. PostgreSQL is shared infrastructure, not a shortcut around
module interfaces. Raw images remain transient and biometric vectors remain
inside the biometric module.

```text
Browser operator interface
        |
        +-- session, administration, academics, OBE records --> auth-service
        |                                                        |
        |                                                        +--> PostgreSQL
        |
        +-- short-lived JWT + transient image -----------------> backend
                                                                 |
                                                                 +--> PostgreSQL
                                                                 +--> Qdrant

auth-service -- private authenticated OBE review request --> obe-agent-service
                                                          |
                                                          +--> Groq-compatible LLM
```

## Runtime modules and ownership

| Module | Owns | Must not own |
|---|---|---|
| `frontend` | Operator workflows, accessible interaction state, typed client adapters | Authorization truth, biometric decisions, academic calculations |
| `auth-service` | Accounts, sessions, roles, tenant membership, entitlements, academic/OBE records and audit transactions | Face inference, vectors, raw image storage |
| `backend` | Protected image validation, detection, liveness, embedding, vector search, recognition evidence | Session issuance, passwords, academic approvals |
| `obe-agent-service` | Governed evidence review orchestration and bounded advisory output | Marks mutation, approval, certification claims, direct database access |

## Trust seams

### Browser to auth-service

- Better Auth session cookies are the authentication interface.
- Every tenant mutation is authorized server-side.
- Browser roles and hidden navigation are never authoritative.

### Browser to backend

- The interface is a short-lived signed JWT plus an explicit request schema.
- The backend validates issuer, audience, signature, expiry, role, tenant and
  entitlement before expensive biometric processing.
- Responses expose match evidence, never raw embeddings.

### Auth-service to OBE agent

- The interface is a private HTTP request authenticated with
  `OBE_AGENT_SHARED_SECRET`.
- Input is a saved, bounded evidence snapshot. Output is advisory structured
  JSON requiring independent human approval.
- The agent module has no database credentials and no academic write tools.

### External LLM provider

- The OBE module owns one OpenAI-compatible provider interface.
- Provider credentials are injected through ignored environment files.
- Provider errors are translated to safe module errors; secrets and evidence
  bodies are not logged.

## Internal module layout

New code should converge on feature-oriented packages without moving files only
for appearance. A package earns a seam when it has a production adapter and a
test adapter, or when it hides meaningful domain behavior.

```text
frontend/src/
  app/                 routing, providers, shell
  features/
    identity/          enrollment, directory, bulk enrollment
    recognition/       live and uploaded recognition
    attendance/        capture, review, finalization
    academics/         scheduling, gradebook, OBE workspace
    administration/    tenants, departments, cameras, accounts
  shared/              UI primitives, hooks, formatting
  infrastructure/      auth and HTTP adapters

auth-service/src/
  app/                 Express composition and lifecycle
  modules/
    identity-access/   Better Auth, sessions, roles, permissions
    tenancy/           organizations, departments, entitlements
    academics/         courses, offerings, scheduling, gradebook
    attendance/        sessions, policies, reports
    obe/               deterministic records, approvals, agent client
    audit/             attributable tenant events
  infrastructure/      PostgreSQL and HTTP adapters

backend/
  api/                 FastAPI composition, schemas, transport concerns
  src/
    recognition/       decode -> detect -> align -> embed -> decide
    liveness/           presentation-attack state and inference
    gallery/            vector-store interface and Qdrant adapter
    attendance/         capture semantics and evidence rules
    identity/           enrollment/deletion consistency workflow
    infrastructure/    configuration, PostgreSQL, model loading

obe-agent-service/app/
  main.py              application entry point only
  config.py            validated environment configuration
  models.py            external request and result contract
  provider.py          OpenAI-compatible LLM adapter
  workflow.py          LangGraph construction and specialist policies
```

## Dependency rules

1. Domain logic must not import web frameworks, environment variables or
   concrete database/HTTP clients.
2. Transport handlers validate input, call one module interface and translate
   known failures; they do not contain business workflows.
3. Infrastructure adapters may depend on domain contracts. Domain modules may
   not depend on infrastructure adapters.
4. Cross-runtime behavior uses explicit HTTP/JWT contracts. One runtime must not
   read another runtime's tables to bypass its interface.
5. Database migrations are append-only and ordered. Runtime startup must not
   silently invent a competing schema.
6. Tests target observable behavior at module interfaces. Internal seams use
   in-memory adapters; tests must not use real biometric galleries.

## Current structural findings

The runtime split is sound, but three files are too shallow at their present
seams and concentrate unrelated behavior:

- `auth-service/src/management.js` mixes tenancy, identity, cameras and
  operational administration.
- `auth-service/src/academic-router.js` mixes scheduling, attendance, gradebook
  and OBE transport.
- `frontend/src/pages/AcademicWorkspace.jsx` mixes several academic workflows
  in one page implementation.

These should be extracted feature by feature with contract tests, not split by
line count. `backend/api/main.py` should similarly become thin routers only
after endpoint contract coverage exists.

## Migration sequence

1. **Repository hygiene (current phase):** one authoritative architecture,
   dated archive manifests, ignored runtime artifacts, and accurate startup docs.
2. **OBE agent depth:** isolate configuration, provider, workflow and transport;
   add a fake provider test adapter.
3. **Auth vertical slices:** extract tenancy, cameras, academics, attendance and
   OBE routes behind router factories while preserving paths and transactions.
4. **Frontend vertical slices:** move each route with its client adapter, state
   and focused UI into `features/`; retain shared primitives only when reused.
5. **Biometric workflow:** extract endpoint-independent enrollment, recognition
   and deletion workflows with Qdrant/PostgreSQL test adapters.
6. **Contract enforcement:** add OpenAPI/schema checks between runtimes and
   integration tests for JWT, tenant isolation, enrollment consistency and OBE
   approval governance.

## Definition of done for a migrated feature

- One documented interface with explicit authorization and failure behavior.
- No secret, image or embedding persistence/logging regression.
- Existing external path and response compatibility, or a versioned migration.
- Focused tests at the module interface plus relevant negative security tests.
- Service build/tests and `docker compose config` pass.
- Old implementation and tests are removed rather than layered underneath.
