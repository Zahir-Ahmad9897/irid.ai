# Audit tenant-isolation requirement

## FR-AUDIT-001 — Tenant-scoped audit reads

- Goal: audit activity from one organization must never be disclosed or inferable by another organization.
- Preconditions: the caller has a verified tenant membership and the organization-admin role.
- Expected behavior: the organization scope comes only from the authenticated principal; every audit query has an explicit parameterized organization predicate and executes through a transaction-local tenant context against a PostgreSQL security-barrier view. Forced row-level-security policies apply even to the table owner.
- Failure behavior: missing organization context fails before SQL; an unlisted role receives `403`; an unmatched tenant returns an empty collection without confirming whether another tenant's record exists.
- Department scope: department administrators cannot access the organization-wide deletion audit endpoint. If department audit access is introduced later, it must include both organization and assigned-department predicates.
- Legacy data: `audit_logs` has no application reader. A scoped database view exists for any approved migration/readback; direct unscoped access must not be introduced.
- Acceptance evidence: negative tests exercise two tenants, missing scope, department-admin rejection, and organization scope derived from the authenticated user.
