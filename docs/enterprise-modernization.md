# irid.ai Enterprise Modernization Blueprint

## Executive assessment

irid.ai has a credible recognition core—FastAPI, ONNX Runtime, InsightFace/ArcFace, and FAISS—but the original application was a prototype around that core. Authentication could silently create a demo admin session, API calls did not carry credentials, SQLite was opened from request handlers, navigation assumed a desktop viewport, upload validation failed silently, and accessibility behavior was only partial. Those issues matter more than decorative polish because they affect trust, auditability, and task completion.

The recommended v1 architecture is a React web client, a Better Auth Node service, a long-lived Python inference API, and PostgreSQL. The web client uses secure Better Auth session cookies; it obtains short-lived JWKS-verifiable JWTs only when calling the Python service. PostgreSQL stores users, sessions, roles, audit events, and operational logs. Images are decoded, resized, rewritten, compressed, and base64-encoded in the browser, then decoded in memory by FastAPI and discarded after inference.

Do not market this version as “enterprise-grade,” “secure,” or “accurate” without operational evidence. Enterprise readiness is a measured state: threat model, access-control tests, WCAG audit, recovery test, model evaluation, service-level objectives, incident process, and deployment evidence.

## Target architecture

```text
Browser
  ├─ /api/auth/* ───── Better Auth (Node) ───┐
  └─ /api/* + JWT ──── FastAPI inference ────┼── PostgreSQL
                              │               │   users, sessions,
                              └── ONNX/FAISS  │   logs, audit events
                                  CPU/GPU VM  ┘
```

This split matches the technologies’ strengths. Better Auth is a TypeScript authentication framework with first-class PostgreSQL, React, Admin, and JWT/JWKS support.^1 The JWT plugin is explicitly intended for external services and exposes a JWKS endpoint, so FastAPI can validate signatures, issuer, audience, expiry, and role without sharing the Better Auth database secret.^2 The Python service remains long-lived because model loading, native libraries, model files, and predictable warm latency fit a container/VM better than a frequently cold serverless function.

### Deployment recommendation

For v1, deploy the static React frontend to Vercel and the auth/inference containers to Railway, AWS, or GCP, with Neon PostgreSQL or the platform’s managed PostgreSQL. Place the services in the same region and expose them through one public origin or a carefully configured gateway. Neon’s pooled connection strings use PgBouncer and are intended for applications with many short-lived connections.^3

Avoid putting the current inference bundle on Vercel first. Vercel supports Python/FastAPI, but Functions have payload, bundle, memory, and duration constraints; the documented request/response body ceiling is 4.5 MB and the uncompressed Python bundle ceiling is 500 MB.^4 InsightFace, OpenCV, ONNX Runtime, model weights, and cold initialization make a container the lower-risk choice. Reconsider serverless only after measuring bundle size, cold start, memory, and p95 inference latency with the actual model.

## Database and identity model

Use one PostgreSQL cluster with separate logical ownership. Better Auth owns its generated auth tables. The application owns `system_logs`, `audit_logs`, and later `subjects`, `face_samples`, `cameras`, and `retention_jobs`. Never hand-edit Better Auth tables; use its migration system.

Recommended application schema for v2:

| Table | Purpose | Required controls |
|---|---|---|
| `subjects` | Tenant-scoped identity metadata | UUID, tenant ID, lifecycle status, consent reference, timestamps |
| `face_samples` | Embedding metadata, not raw images | Subject FK, model version, quality score, encrypted embedding or vector reference |
| `recognition_events` | Append-oriented operational evidence | Tenant, camera, decision, threshold, similarity, model version, request correlation ID |
| `audit_events` | Security-relevant administrative actions | Actor, action, target, before/after metadata, request ID, timestamp |
| `retention_policies` | Tenant retention configuration | Data class, duration, legal hold flag |

For a single small gallery, retaining FAISS is reasonable. For multi-tenant operational simplicity, benchmark pgvector before adding a second stateful index. pgvector supports 512-dimensional vectors and cosine indexes; HNSW has a stronger speed/recall trade-off while IVFFlat builds faster and uses less memory.^5 Its documentation also warns that shared approximate indexes and tenant filters can affect recall, recommending partitioning or separate tables for isolation.^5 This is an evidence-driven migration, not an automatic replacement: benchmark exact recall, HNSW recall, p95 latency, ingestion, backup, and tenant filtering against the expected gallery size.

## Authentication and authorization

Better Auth replaces all custom password hashing and session issuance. Use email/password for v1, secure HTTP-only cookies for the browser session, and a 15-minute external-service JWT for FastAPI. OWASP warns against storing session identifiers in `localStorage` or `sessionStorage` because origin JavaScript can read them; it recommends `Secure`, `HttpOnly`, and `SameSite` cookie controls and server-enforced expiration.^6

Roles should express job responsibilities:

| Role | Capabilities |
|---|---|
| `viewer` | View dashboard and permitted recognition results |
| `operator` | Run verification and view operational logs |
| `enroller` | Operator capabilities plus enrollment |
| `auditor` | Read immutable audit and recognition records; no biometric mutation |
| `admin` | User, role, camera, identity deletion, and policy management |

UI route guards are convenience only. Every FastAPI mutation and sensitive read must enforce authorization after JWT verification. Destructive actions must record the authenticated actor rather than a fixed `admin` string. Production should add verified email, password-reset delivery, rate limiting, lockout/abuse controls, optional passkeys or MFA, and admin provisioning through a controlled bootstrap process.

## Transient image pipeline

The v1 pipeline is:

1. Accept JPG, PNG, or WebP through a native file input.
2. Reject source files over 10 MB before decoding.
3. Decode in the browser and resize the longest edge to 1280 pixels.
4. Draw to a canvas with an opaque background, which rewrites the pixels and drops most source metadata.
5. Encode as JPEG with adaptive quality until the binary is at most 2.8 MB.
6. Convert the rewritten blob to base64 and send JSON over TLS.
7. Strictly base64-decode, size-check, and image-decode in FastAPI memory.
8. Run inference and discard request bytes and matrices when the request ends.

Canvas `toBlob()` supports selecting the output type and quality.^7 Base64 is roughly one-third larger than its binary source,^8 so compressing first is essential and the binary cap must leave space for JSON and headers. Base64 is a transport representation, not encryption, sanitization, persistence, or reliability by itself.

OWASP recommends defense in depth for uploads: allowlisted types, independent signature/content validation, size limits, authorization, and image rewriting.^9 The backend must not trust browser MIME type or extension. Add decompression-pixel limits, request timeouts, concurrency limits, and rate limits before public launch. Do not log base64 payloads, images, embeddings, JWTs, or full biometric results.

## WCAG 2.2 AA implementation standard

WCAG 2.2 is the target, with conformance evaluated per complete process rather than isolated components. W3C recommends WCAG 2.2 for current and future applicability.^10

| Area | Required product pattern | Verification |
|---|---|---|
| Structure | One `main`, labeled navigation, ordered headings, real buttons/links/labels | Browser accessibility tree and screen-reader landmarks |
| Keyboard | Every action reachable; no positive tabindex; Escape closes transient layers | Keyboard-only walkthrough |
| Bypass | First-focus skip link targets main content | Tab from browser chrome |
| Focus | Visible 2px+ indicator, logical order, not hidden by fixed header | 200%/400% zoom and keyboard |
| Dialog | Focus enters and stays inside; Escape closes; focus returns to invoker; background inert | APG dialog test sequence^11 |
| Contrast | Normal text at least 4.5:1; large text and meaningful non-text boundaries at least 3:1 | Automated scan plus manual token matrix^12 |
| Reflow | Core tasks work at 320 CSS px without two-dimensional page scrolling | 1280-wide viewport at 400% zoom^13 |
| Targets | At least 24×24 CSS px at AA; use 44×44 for primary/touch controls | Computed layout inspection |
| Status | Loading and result messages use appropriate live regions without stealing focus | Screen-reader test |
| Forms | Persistent labels, instructions before input, inline error association, error summary for long forms | Invalid-submit walkthrough |
| Authentication | Allow paste and password managers; avoid memory/puzzle tests | WCAG 3.3.8 review |
| Media/camera | Permission explanation, start/stop control, non-camera upload alternative | Denied-permission and keyboard tests |
| Motion | Respect `prefers-reduced-motion`; no essential motion | OS reduced-motion test |

WCAG is not satisfied by ARIA alone. Native HTML is preferred, automated checks cover only part of the standard, and manual testing must include keyboard, zoom/reflow, Windows High Contrast/forced colors, and at least NVDA+Firefox and VoiceOver+Safari.

## Low-cognitive-load HCI system

The interface should optimize frequent operational tasks, not maximize feature visibility. Nielsen’s heuristics emphasize system-status visibility, error prevention, and recognition over recall.^14 ISO 9241-210 frames human-centred design as an iterative lifecycle rather than a one-time styling exercise.^15 Apply those principles as follows:

- Use task verbs: “Verify image,” “Enroll identity,” and “Review activity.” Avoid internal nouns such as “entities” when a user-facing term exists.
- Show one primary action per task surface. Advanced thresholds belong under an explanation or a role-gated setting once safe defaults are validated.
- Keep navigation stable and group by workflow: Recognize, Enroll, Review, Admin.
- Preserve user input after recoverable failures. Say what happened, why, and how to fix it.
- Show upload preparation, upload, inference, and completion as distinct statuses when operations exceed one second.
- Never use color as the only carrier of known/unknown or success/error state; pair text and icon.
- Use progressive disclosure for model version, threshold details, bounding coordinates, and diagnostic metadata.
- Require confirmation for irreversible deletion and offer undo where the underlying storage design can support it.
- Replace unsupported confidence language. A cosine similarity is not a calibrated probability and should not be labeled “confidence” until calibration is demonstrated.
- Provide a visible privacy statement at the point of capture and enrollment, including purpose, retention, and operator responsibility.

## Biometric governance

Face recognition is a high-impact system even when presented as a class project. NIST’s demographic evaluation documents that face-recognition algorithms can exhibit demographic differentials,^16 and the NIST AI RMF provides a lifecycle for governing, mapping, measuring, and managing AI risks.^17 Before real-world use:

- define the permitted use case and explicitly prohibit covert surveillance;
- obtain an applicable legal/privacy review for every deployment jurisdiction;
- capture consent or another documented lawful basis and define deletion/appeal procedures;
- test false-match and false-non-match rates by representative demographic and environmental slices;
- calibrate thresholds against the actual deployment task and cost of errors;
- provide a human-review path for consequential outcomes;
- version the detector, embedder, threshold, and evaluation dataset in every deployment;
- encrypt backups and sensitive fields, restrict operator access, and test revocation;
- establish short retention defaults and automated deletion jobs;
- publish limitations and prohibit treating a match as sole proof of identity.

## Observability and operational readiness

Every request needs a correlation ID propagated from the gateway through auth, API, and logs. Emit structured JSON logs with event names, duration, model version, decision category, and error class—but no raw images, embeddings, secrets, session tokens, or unnecessary personal data. Add metrics for request rate, p50/p95/p99 latency, decode failures, no-face rate, multiple-face enrollment rejection, match/unknown distribution, DB pool saturation, model-load health, and auth failures.

Define service-level objectives only after baseline load tests. A reasonable first measurement target is 99.5% monthly API availability and a p95 single-image response target derived from the selected VM. Alerts should map to a documented response: inference health failure, sustained error rate, DB saturation, auth/JWKS failure, disk/volume pressure, and anomalous enrollment/deletion volume.

Backups are not complete until restore is tested. PostgreSQL needs automated backups and point-in-time recovery appropriate to the provider. FAISS/gallery data needs an authoritative reconstruction path; ideally embeddings live in a transactional store so the index is derived, versioned state.

## Delivery roadmap

### Phase 0 — completed foundation

- Remove offline/demo authentication bypass.
- Add Better Auth service with PostgreSQL, Admin role fields, and JWT/JWKS.
- Require JWT verification for FastAPI endpoints and server-side admin checks for deletion/audit.
- Replace SQLite operational persistence with pooled PostgreSQL.
- Add browser resize/rewrite/compress/base64 transport and strict backend decoding.
- Add responsive navigation, skip link, improved contrast tokens, larger targets, dialog focus containment, and clearer task language.

### Phase 1 — production-capable v1

- Pin and migrate Better Auth schema in CI/CD; bootstrap the first admin securely.
- Add Alembic migrations for application-owned tables instead of startup DDL.
- Add request IDs, structured logging, rate limits, CSP/security headers, CSRF review, and secrets management.
- Add server-side image signature and pixel-count validation.
- Add unit, API-contract, authorization, and upload-boundary tests.
- Add Playwright keyboard/zoom journeys and axe-core checks; complete manual WCAG audit.
- Run model evaluation and document threshold selection and limitations.
- Deploy preview and production environments with separate databases and secrets.

### Phase 2 — enterprise controls

- Tenant/organization isolation, invitation lifecycle, custom roles, SSO/SAML, and SCIM where required.
- Durable subject/embedding lifecycle with retention automation and consent evidence.
- Asynchronous bulk jobs with idempotency keys, queue, retry policy, progress, and cancellation.
- Signed object storage only if raw-image persistence receives explicit product, legal, and security approval.
- High availability, restore drills, vulnerability scanning, SBOM, dependency updates, and incident playbooks.
- Independent accessibility, penetration, privacy, and bias evaluations.

## Patterns deliberately removed

The modernization rejects prototype habits: silent demo fallbacks; client-only authorization; hand-built password/session logic; tokens in Web Storage; hard-coded `admin` audit actors; SQLite as a shared production database; unbounded list endpoints; desktop-only fixed navigation; silent upload rejection; color-only state; placeholder security/accuracy claims; indiscriminate animation; excessive cards; hidden controls on hover; and “enterprise-grade” branding without evidence.

## Sources

1. Better Auth, “[Installation](https://better-auth.com/docs/installation).”
2. Better Auth, “[JWT](https://better-auth.com/docs/plugins/jwt).”
3. Neon, “[Connection pooling](https://neon.com/docs/connect/connection-pooling).”
4. Vercel, “[Vercel Functions Limits](https://vercel.com/docs/functions/limitations).”
5. pgvector, “[pgvector README](https://github.com/pgvector/pgvector).”
6. OWASP, “[Session Management Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).”
7. MDN, “[HTMLCanvasElement: toBlob()](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/toBlob).”
8. MDN, “[Base64](https://developer.mozilla.org/en-US/docs/Glossary/Base64).”
9. OWASP, “[File Upload Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).”
10. W3C, “[Web Content Accessibility Guidelines (WCAG) 2.2](https://www.w3.org/TR/WCAG22/).”
11. W3C WAI-ARIA APG, “[Dialog (Modal) Pattern](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/).”
12. W3C WAI, “[Understanding Success Criterion 1.4.3: Contrast (Minimum)](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html).”
13. W3C WAI, “[Understanding Success Criterion 1.4.10: Reflow](https://www.w3.org/WAI/WCAG21/Understanding/reflow.html).”
14. Nielsen Norman Group, “[10 Usability Heuristics for User Interface Design](https://www.nngroup.com/articles/ten-usability-heuristics/),” reviewed January 30, 2024.
15. ISO, “[ISO 9241-210:2019](https://www.iso.org/standard/77520.html).”
16. NIST, “[Face Recognition Vendor Test Part 3: Demographic Effects](https://www.nist.gov/publications/face-recognition-vendor-test-part-3-demographic-effects),” NISTIR 8280.
17. NIST, “[AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework).”
