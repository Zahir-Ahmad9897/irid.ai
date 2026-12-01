# OBE module documentation

Outcome-Based Education (OBE) in SSMS: program outcomes, course files,
attainment, quality records, accreditation reports and the optional AI review.

**Audience:** teachers, department administrators, QEC/accreditation staff and
the engineers who maintain the module.

## How these docs stay accurate

1. Every behaviour described here names the source file that implements it.
   If the doc and the code disagree, the code is right and the doc is a bug.
2. Each item is marked **✅ implemented** or **➕ proposed**. Proposed items are
   design intent, not behaviour.
3. The endpoint table in [09-api-reference.md](09-api-reference.md) is checked
   by `auth-service/tests/obe-docs.test.js`: adding, renaming or removing an
   OBE route without updating the table fails the test suite.
4. A change to an OBE screen, rule or endpoint updates the matching module
   doc in the same commit.

## Modules

| # | Module | Who uses it | Doc |
|---|---|---|---|
| 1 | Program setup (programs, PEOs, PLOs, curriculum) | Department / institution admin | [01-program-setup.md](01-program-setup.md) |
| 2 | Course specifications (CLOs, blueprint, weekly plan) | Department admin | [02-course-specification.md](02-course-specification.md) |
| 3 | Course file (questions, marks, artifacts, approval) | Teacher, then an independent reviewer | [03-course-file.md](03-course-file.md) |
| 4 | Attainment calculation (course, program, PEO) | Automatic | [04-attainment-calculation.md](04-attainment-calculation.md) |
| 5 | Quality records (evidence, CQI, moderation, surveys, remediation, committees) | Teacher, admin, QEC | [05-quality-records.md](05-quality-records.md) |
| 6 | Program reports and SAR data package | Department admin, QEC | [06-program-reports.md](06-program-reports.md) |
| 7 | AI review (LangGraph agent service) | Teacher requests, admin decides | [07-ai-review.md](07-ai-review.md) |
| 8 | Security and guardrails | Engineers, security review | [08-security-and-guardrails.md](08-security-and-guardrails.md) |
| 9 | API reference | Engineers | [09-api-reference.md](09-api-reference.md) |

Calculation and governance rules with their test IDs:
[../requirements/obe-hec-pec-calculation-rules.md](../requirements/obe-hec-pec-calculation-rules.md).

## End-to-end flow

```mermaid
flowchart TD
  subgraph Setup["1-2 Setup (admin)"]
    P[Create program] --> V[Draft program version<br/>PEOs, PLOs, curriculum,<br/>accreditation body, mission]
    V --> VP{Independent admin<br/>publishes?}
    VP -->|yes, with reason| PV[(Published version<br/>immutable)]
    PV --> S[Draft course specification<br/>CLOs, blueprint, weekly plan]
    S --> SA{Independent admin<br/>approves?}
    SA -->|yes, with reason| AS[(Approved specification<br/>immutable)]
    AS --> ASG[Assign to course offering]
  end

  subgraph Course["3 Course file (teacher)"]
    ASG --> CF[Save course file<br/>outline/CLOs/PLOs copied from spec]
    CF --> VAL{Validation:<br/>taxonomy, rubrics,<br/>CEP, artifacts}
    VAL -->|fail| CF
    VAL -->|pass| CALC[Attainment calculated<br/>per student and cohort]
    SUR[Course exit survey] -.->|indirect CLO %| CF
    EV[Registered evidence<br/>scripts, solutions] -.-> CF
    CALC --> MOD{Moderation required<br/>by policy?}
    MOD -->|yes| MR[Subject expert + QEC<br/>pre-assessment reviews]
    MOD -->|no| APR
    MR --> APR{Approve<br/>by someone other<br/>than the preparer}
    APR -->|approved| SNAP[(Approval snapshot<br/>frozen attainment)]
    APR -->|reopen with reason| CF
  end

  subgraph Quality["5 Quality loop"]
    CALC --> REM[Student remediation<br/>for unmet outcomes]
    CALC --> CQI[CQI actions<br/>proposed -> approved -> ... -> closed]
  end

  subgraph AI["7 Optional AI review"]
    CF -.->|request| AG[LangGraph agents<br/>no write tools]
    AG --> HUM{Admin accepts<br/>or rejects}
  end

  subgraph Reports["6 Program reports (admin / QEC)"]
    SNAP --> PA[Per-student program PLO attainment]
    AS --> COV[Curriculum coverage]
    PA --> PEO[PEO attainment]
    PSUR[Alumni / employer surveys] --> PEO
    COMM[Committee meetings] --> SAR
    PA --> SAR[SAR data package]
    COV --> SAR
    PEO --> SAR
    CQI --> SAR
    REM --> SAR
  end
```

## Roles at a glance

| Action | Teacher (own offering) | Department admin (own departments) | Owner / org admin |
|---|---|---|---|
| Create program / version | – | ✅ | ✅ |
| Publish version / approve specification | – | ✅ (not own draft) | ✅ (not own draft) |
| Save course file, add evidence, CQI, surveys, remediation | ✅ | ✅ | ✅ |
| Approve / reopen course file | – | ✅ (not last preparer) | ✅ (not last preparer) |
| Decide on an AI review | – | ✅ (not the requester) | ✅ (not the requester) |
| Per-student program report, SAR, program surveys, committees | – | ✅ | ✅ |

Role checks live in `auth-service/src/academic-router.js` (`member`, `offering`)
and `auth-service/src/obe-governance-router.js` (`membership`,
`requireAdministrator`, `permittedDepartment`, `scopedOffering`, `scopedProgram`).
The OBE module must be enabled for the organization (`obeEnabled`).

## Where the code is

| Part | Location |
|---|---|
| Web UI | `frontend/src/pages/AcademicWorkspace.jsx` (`/obe`), `frontend/src/components/obe/` |
| Course-file rules and calculation | `auth-service/src/obe.js` |
| Program, specification, reports, quality records | `auth-service/src/obe-governance.js`, `obe-governance-router.js` |
| Course file, policy and AI-review routes | `auth-service/src/academic-router.js` |
| Taxonomy and PEC vocabularies | `auth-service/src/obe-taxonomy.js`, `obe-accreditation.js` |
| AI review service | `obe-agent-service/app/` |
| Database | `backend/migrations/015`, `022`, `126`–`129`, `143` |
