# irid.ai Auth Service — Agent Instructions

These instructions extend the repository-level `AGENTS.md` for `auth-service/`.

> Note: this scope is based on the repository architecture contract documented in the root README and Docker Compose: Better Auth + PostgreSQL, with JWT/JWKS issuance consumed by FastAPI. Inspect the actual auth-service code before making changes.

## Service Ownership

This service should own:

- user accounts
- password/session authentication according to Better Auth configuration
- sessions
- role fields/administration
- short-lived API JWT issuance
- JWKS exposure/rotation behavior supported by the chosen Better Auth setup

It should not own biometric inference, FAISS state, recognition logs, or face image processing.

## Security Rules

- Use Better Auth primitives rather than implementing custom password hashing/session crypto unless the architecture explicitly requires it.
- Keep `BETTER_AUTH_SECRET` and database credentials out of source control and logs.
- Configure trusted origins narrowly.
- Do not enable public admin signup for convenience.
- Treat role changes as privileged operations.
- Use secure cookie/session settings appropriate to the deployment environment.
- Define production issuer/audience/origin values explicitly; do not rely on localhost defaults.
- Do not expose signing private material through JWKS; publish only the appropriate public key material.

## JWT Contract With FastAPI

Before changing token behavior, inspect both services and preserve agreement on:

- issuer (`iss`)
- audience (`aud`)
- subject (`sub`)
- role claim representation
- expiry (`exp`)
- key identifier (`kid`)
- signing algorithm
- JWKS URL and key rotation behavior

Add integration/contract verification whenever this contract changes.

## Database and Migration Rules

For local development, automatic migrations may be acceptable if the current project documents them.

For production-oriented changes, prefer explicit one-off migration execution over every application instance mutating schema during startup.

Never wipe auth tables or reset passwords/sessions as a routine troubleshooting step.

## Verification

At minimum run syntax/build/test commands defined by the actual `package.json`.

The repository baseline currently expects syntax checks similar to:

```powershell
node --check src/server.js
node --check src/auth.js
```

If tests exist, run them. If changing JWT/JWKS behavior, verify a token issued by this service is accepted by FastAPI and that invalid issuer/audience/signature/expiry variants are rejected.
