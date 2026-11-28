# Governed accreditation-reference requirements

## FR-OBE-AGENT-005 — Approved external-reference evidence

**Goal:** permit accreditation-readiness reviews to use institution-approved HEC, PEC, institutional, or other controlled references without treating arbitrary course text or model knowledge as authority.

**Preconditions:** an organization owner or organization administrator records the reference metadata and a bounded excerpt, then separately approves that version with a reason.

**Expected behavior:** approved versions are immutable, tenant-scoped, audited, and included in the frozen agent input with deterministic evidence identifiers. Draft and retired references never reach the agent service. The record stores a controlled source reference and optional SHA-256 hash; it does not upload or persist the source document.

**Failure behavior:** unknown authorities, invalid dates or hashes, overlong values, duplicate versions, cross-tenant identifiers, and non-draft approvals are rejected.

**Authorization:** teachers and department administrators may read metadata, but only organization owners and organization administrators may create or approve institution-wide references.

**Acceptance evidence:** validator tests cover authority and hash constraints; agent tests verify reference evidence IDs; migration constraints enforce tenant ownership, lifecycle consistency, uniqueness, and immutability.
