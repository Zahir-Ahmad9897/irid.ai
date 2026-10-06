# Home-department-first timetable generation

## FR-TT-001: Ownership and sharing

Teachers and rooms retain one owning department. A cross-department teaching
assignment names an exact course; a room grant names the borrowing department.
Neither changes ownership. Grants must be resolved from trusted server records,
not accepted as authorization from browser-supplied solver input. Missing grants
fail closed. Organization boundaries may never be crossed.

## FR-TT-002: Complete home-preferred draft

Given a validated snapshot of all participating departments, schedule courses
using their own teachers and suitable own rooms first, then add approved
visiting-teacher courses and courses requiring borrowed rooms. Prefer own rooms
before optimizing travel or idle gaps. Home-stage placements may be rearranged
when pinning them would reject an otherwise feasible complete draft. Failure
returns no partial timetable and never silently drops courses.

Large multi-department snapshots may be decomposed by department. Schedule the
largest department first and carry every placed shared-room and teacher interval
forward as a hard reservation. The combined result must preserve global resource
non-overlap and teacher daily-load constraints.

## FR-TT-003: Sections

A batch with no explicit sections receives A. Explicit sections remain distinct;
lab groups are not automatically treated as sections. Duplicate or dangling IDs
and missing course/teacher/batch references are rejected before solving.

One course may have multiple teachers. When an administrator selects a section
for a teacher, that exact teacher-course-section assignment overrides the
course-level assignment and each section is generated independently. With no
section selection, multiple assigned teachers are co-teachers of one generated
offering and must not create duplicate class slots. All co-teachers may access
the shared class, attendance review, and the existing assessment edit window.

## FR-TT-004: Safe publication

Generate -> review/edit -> apply, or discard. Applying revalidates qualifications,
active semesters and weekdays, room sharing grants, teaching hours, sections, and
teacher/room/section conflicts inside one PostgreSQL transaction. It creates or
reuses course offerings and persists every generated slot, or rolls the entire
operation back. Applying a new generated timetable atomically archives the
previous active slots for the selected departments and makes the new result the
source of teacher dashboards. Active classes block replacement. Never present a
solver draft as saved or applied before that transaction succeeds.

Faculty primary/secondary course selections are authoritative assignments for
the matching active semester, not merely solver suggestions. Saving a faculty
record updates that assignment; generation must use it and publication must
preserve the generated teacher on each course offering.

## FR-TT-005: Supervised academic work

A course explicitly classified as `supervised` represents individual academic
work such as a general project, capstone, or FYP. It must be excluded from
timetable readiness checks, generation, and publication, and must not require a
class teacher, shared room, or recurring weekly slot. Its absence from a
generated timetable is intentional and must be explained in the UI rather than
reported as missing data.

The course-owning department controls this classification. Student-to-supervisor
allocation is a separate academic record and must not be inferred from timetable
teacher assignments. Reclassifying the course as `timetabled` restores the
normal teacher, room, and slot requirements.

## Verification / implementation boundary

The solver unit tests verify grant rejection, default A, native-room preference,
safe home-placement fallback, decomposed shared-resource reservations, and no
successful partial output. Solver grants are input contracts, not an
authentication mechanism. Institution mode must resolve grants from trusted
database records; manual mode treats the authenticated user's private workspace
as the source of the planning snapshot. Transactional publication remains a
separate integration requirement.

PDF resource import must preserve provenance and flag missing course codes,
visiting-teacher ownership and missing term dates instead of inventing them.
