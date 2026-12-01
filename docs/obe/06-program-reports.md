# Module 6 — Program reports and SAR data package

Code: `auth-service/src/obe-governance-router.js` (`programCourseFiles`,
`reportVersion`, `peoReport` and the report routes),
`auth-service/src/obe-governance.js` (`analyzeProgramCoverage`,
`aggregateStudentProgramAttainment`, `analyzeLongitudinalAttainment`,
`peoAttainment`). UI: OBE page → "Program attainment and accreditation
reports" (`ProgramReports` in `ObeGovernance.jsx`).

## Which data a report uses

```mermaid
flowchart TD
  Q[Report request<br/>programVersionId?, intakeYear?, targets] --> R[Approved course files whose<br/>specification belongs to this program]
  R --> V{More than one program version<br/>and none chosen?}
  V -->|yes| X[400: choose programVersionId]
  V -->|no| W[Credit hours from that version's curriculum]
  W --> I{intakeYear given?}
  I -->|yes| F[Keep students with that enrollment_year]
  I -->|no| A[All students in the snapshots]
  F --> OUT[Report]
  A --> OUT
```

## Reports ✅

| Report | Endpoint | Who | Content |
|---|---|---|---|
| Coverage | `GET /academics/obe/program-versions/:versionId/coverage?minCourses=` | In-scope users | Per PLO: courses mapping and assessing it; PLOs below `minCourses`; missing GAs; PLOs without a PEO; WK coverage; complex problems and missing WP/EA. Uses approved specifications. |
| Program attainment | `GET /academics/obe/programs/:programId/attainment` | In-scope users | Credit- and mapping-weighted class result (`results`, omitted when filtered by batch) and per-student-based result per PLO (`studentResults`). |
| Student PLO results | `GET /academics/obe/programs/:programId/students?studentId=` | Administrators | Each student's program PLO % with contributing courses, names and registration numbers. |
| PEO attainment | `GET /academics/obe/programs/:programId/peo-attainment` | In-scope users | Direct (mapped PLOs) and indirect (alumni/employer) evidence per PEO. |
| Longitudinal | `GET /academics/obe/programs/:programId/longitudinal` | In-scope users | PLO observations over semesters; flags two or more consecutive below-target observations. Not filtered by version. |
| Surveys | `GET /academics/obe/programs/:programId/surveys` | In-scope users | Program surveys with outcome percentages. |
| SAR data | `GET /academics/obe/programs/:programId/sar` | Administrators | See below. |

Common query parameters: `programVersionId`, `intakeYear` (four-digit year),
`target` (cohort, default 60), `studentTarget` (default 50). Invalid values → 400.

## SAR data package ✅

A JSON file (`format: ssms-obe-sar-data-v1`) for preparing a self-assessment
report. It contains: program and version, mission, PEOs, PLOs, curriculum,
coverage, direct PLO attainment (cohort level), PEO attainment, survey
summaries, counts of CQI actions, remediations and evidence by type, and
committee meetings. It contains **no student names or IDs**. Each export is
audited as `EXPORT_OBE_SAR`.

It is **not an official HEC or PEC template**. Map its sections onto the
proforma your accrediting body issues.

## How to (administrator / QEC)

1. Open "Program attainment and accreditation reports".
2. Choose the program and, if it has several published versions, the version.
3. Optionally enter an intake year and adjust the targets.
4. Use **Curriculum coverage** before a cycle starts, **Student PLO attainment**
   and **PEO attainment** after course files are approved, and
   **Download SAR data** when preparing the self-assessment report.

## Proposed ➕

- Printable report views per section.
- Reporting views in PostgreSQL if reports become slow at scale (measure first).
