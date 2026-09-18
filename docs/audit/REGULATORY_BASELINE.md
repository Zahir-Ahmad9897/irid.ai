# REGULATORY BASELINE

This document establishes the regulatory and production standards that irid.ai must meet, evaluating current compliance and implementation paths.

## 1. HEC/PEC (Higher Education Commission / Pakistan Engineering Council)

These are absolute requirements for the target institution (UET Mardan).

| Ref | Requirement | Applicability | irid.ai Implementation Status |
|---|---|---|---|
| REG-HEC-001 | Minimum 75% attendance for exam eligibility. | IMPLEMENT NATIVELY | ❌ **NON-COMPLIANT** No calculation or policy enforcement exists. |
| REG-HEC-002 | Exemption allowance up to 10% for medical/sports. | IMPLEMENT NATIVELY | ❌ **NON-COMPLIANT** Teacher can excuse absences, but no structured allowance logic. |
| REG-PEC-001 | Outcome Based Education (OBE) integration. | INTEGRATE | ⚠️ **PARTIAL** Gradebook exists but has no OBE mapping or CLO/PLO links. |
| REG-PEC-002 | Verifiable course files. | EXPORT/REPORT | ❌ **NON-COMPLIANT** No export format available for course files. |
| REG-PEC-003 | Continuous assessment records. | STORE MINIMAL EVIDENCE | ✅ **COMPLIANT** Assessment & lab scores are tracked in PostgreSQL. |
| REG-PEC-004 | Clear separation of lecture vs. lab. | IMPLEMENT NATIVELY | ✅ **COMPLIANT** Implemented via `courses.delivery_type` and separate score tables. |

## 2. Privacy & Biometric Processing (Global Standards)

Must adhere to modern biometric privacy principles (e.g., GDPR, local equivalents).

| Ref | Requirement | Applicability | irid.ai Implementation Status |
|---|---|---|---|
| REG-PRIV-001 | Explicit consent before processing. | IMPLEMENT NATIVELY | ❌ **NON-COMPLIANT** No consent tracking or documented mechanism. |
| REG-PRIV-002 | Transient processing of biometric samples. | N/A | ✅ **COMPLIANT** `POST /recognize/base64` does not persist images. |
| REG-PRIV-003 | Reversible/revocable biometric templates. | OUT OF SCOPE | ⚠️ **ACCEPTED RISK** Standard ArcFace embeddings are used. |
| REG-PRIV-004 | Data minimization. | N/A | ❌ **NON-COMPLIANT** Recognition logs are retained indefinitely. |
| REG-PRIV-005 | Secure storage of templates. | IMPLEMENT NATIVELY | ✅ **COMPLIANT** Qdrant on-disk payload with access controls. |

## 3. Production Security (OWASP / Enterprise)

| Ref | Requirement | Applicability | irid.ai Implementation Status |
|---|---|---|---|
| REG-SEC-001 | Tenant isolation in SaaS environments. | N/A | ⚠️ **PARTIAL** Good in DB/Qdrant, but broken in `/audit-log` endpoint. |
| REG-SEC-002 | Least privilege access. | IMPLEMENT NATIVELY | ✅ **COMPLIANT** 6 distinct roles with server-side enforcement. |
| REG-SEC-003 | Secure credential storage. | N/A | ✅ **COMPLIANT** Camera credentials encrypted; users via Better Auth. |
| REG-SEC-004 | Comprehensive audit logging. | IMPLEMENT NATIVELY | ⚠️ **PARTIAL** `tenant_audit_events` exists but coverage is incomplete. |
| REG-SEC-005 | Rate limiting & abuse protection. | IMPLEMENT NATIVELY | ❌ **NON-COMPLIANT** No rate limiting implemented on API. |

## 4. Accessibility (WCAG 2.2 AA)

| Ref | Requirement | Applicability | irid.ai Implementation Status |
|---|---|---|---|
| REG-A11Y-001 | Keyboard navigation. | N/A | ⚠️ **PARTIAL** Basic React components, but complex UI needs testing. |
| REG-A11Y-002 | Screen reader support (ARIA). | N/A | ⚠️ **PARTIAL** Minimal ARIA labels in current frontend. |
| REG-A11Y-003 | Non-biometric fallback. | N/A | ✅ **COMPLIANT** Teachers can manually mark attendance (`manual` status). |
| REG-A11Y-004 | Color contrast & visual clarity. | N/A | ⚠️ **UNKNOWN** Tailwind UI requires contrast audit. |
