# Implementation checkpoint

irid.ai remains the core security and institution management platform. OBE is an optional entitlement alongside security, attendance and assessments.

## GitHub checkpoint workflow

The user authorized remote commits and requested checkpoints approximately every five minutes during active implementation. Publish incremental work on `codex/modular-obe-improvements`; do not imply a checkpoint is a production release. Preserve the upstream history and all unchanged repository assets. The existing main-branch CI can trigger Render deployment.

## Implemented, awaiting final review

- Independent academic module entitlements and active institution selection.
- Versioned attendance and assessment policy configuration.
- Optional OBE course files, CLO/PLO mappings, question marks, deterministic attainment, scrutiny, approval/reopening, revisions and exports.
- Tenant-scoped audit access, current membership checks and server-controlled recognition thresholds.
- Manual attendance sessions and session-specific evidence checks.
- Ordered application migrations and academic lifecycle integration tests.

## Verification at this checkpoint

- Auth service: 24 tests passed, including a PGlite PostgreSQL-compatible migration and academic lifecycle integration test.
- The integration database adapter now derives SELECT row counts from returned rows. PGlite affectedRows does not represent SELECT result counts; the prior adapter caused a false missing-offering result.
- Frontend production build passed.
- Python compileall and auth-service syntax checks passed.
- Backend pytest was not run successfully in the current environment: pytest is unavailable.

PGlite does not replace a full PostgreSQL/Better Auth/Docker integration test. No browser accessibility audit, live camera validation, regulatory certification or production deployment is claimed.

## Next review priorities

1. Restrict teacher recognition candidates to the session roster.
2. Freeze the approved OBE roster/results so later enrollment changes cannot alter approved evidence.
3. Verify assessment completeness and prevent legacy grading routes bypassing configured policy.
4. Run backend security tests and full service integration, then inspect keyboard, responsive and error-state UI behavior.
5. Update the remaining architecture and operational documentation after verification.

AI-generated academic content is not implemented by the deterministic OBE calculations. Institution policy approval, HEC/PEC applicability and biometric model licensing require separate evidence before a pilot.
