# Bulk enrollment contract

Bulk enrollment is a reviewed batch workflow, not a filename-only import.

## Candidate lifecycle

1. An administrator selects student or faculty defaults and a department.
2. Multiple JPG/PNG passport-style photos are selected.
3. Each photo becomes a small preview card with an explicit incomplete/complete state.
4. Edit opens the shared accessible modal and collects name, registration/staff ID,
   department, and—only for students—semester and optional batch.
5. Save updates the candidate locally. Enrollment remains blocked until every
   pending candidate is valid and registration/staff IDs are unique in the batch.
6. The API receives the reviewed metadata for each photo and reports progress and
   per-candidate failures without discarding successful candidates.

## Invariants

- Raw photos remain transient and object-preview URLs are revoked.
- A candidate must be either `student` or `faculty`.
- Every candidate has a stable registration/staff ID and department.
- Students require a semester from the selected department; faculty do not carry
  student semester or batch metadata.
- Duplicate photos and duplicate candidate IDs are blocked in the current batch.
- An existing ID cannot switch between student and faculty or cross departments.
- Backend authorization and organization/department validation remain authoritative.

## Deliberate limits

- This workflow does not create login accounts for faculty.
- It does not automatically assign students to course offerings; that requires a
  separate reviewed roster action.
- Passport dimensions are presented consistently, but face quality and one-face
  requirements are validated by the biometric enrollment service.

