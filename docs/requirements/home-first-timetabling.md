# Home-department-first timetable generation

## FR-TT-001: Ownership and sharing

Teachers and rooms retain one owning department. A cross-department teaching
assignment names an exact course; a room grant names the borrowing department.
Neither changes ownership. Grants must be resolved from trusted server records,
not accepted as authorization from browser-supplied solver input. Missing grants
fail closed. Organization boundaries may never be crossed.

## FR-TT-002: Two-stage draft

Given a validated snapshot of all participating departments, schedule courses
using their own teachers and suitable own rooms first. Freeze those placements.
Then schedule approved visiting-teacher courses and courses requiring borrowed
rooms. Prefer own rooms before optimizing travel or idle gaps. Failure in either
stage returns no complete timetable; never silently drop courses. A difficult
home-stage schedule requires administrator review, not automatic displacement.

## FR-TT-003: Sections

A batch with no explicit sections receives A. Explicit sections remain distinct;
lab groups are not automatically treated as sections. Duplicate or dangling IDs
and missing course/teacher/batch references are rejected before solving.

## FR-TT-004: Safe publication (integration requirement)

Draft -> reviewed -> published, or draft -> rejected. Before publication,
revalidate grants and lock an organization/term scheduling revision in PostgreSQL;
reject stale snapshots and teacher/room/section conflicts against published
schedules. Never present a solver draft as saved or published. Existing published
owner schedules must be included as fixed reservations before borrowing is enabled.

## Verification / implementation boundary

The solver unit tests verify grant rejection, default A, native-room preference,
preservation of home placements, and no successful partial output. Solver grants
are input contracts, not an authentication mechanism. Database-backed grant UI,
trusted snapshot construction and transactional publication are separate required
integration work. The current frontend payload is not yet a valid scheduling
snapshot: it lacks teacher assignments and sections. Do not enable cross-department
production generation until that integration is complete.

PDF resource import must preserve provenance and flag missing course codes,
visiting-teacher ownership and missing term dates instead of inventing them.
