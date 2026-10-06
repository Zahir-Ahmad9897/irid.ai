# Timetable cleanup archive — 2026-09-27

This directory preserves timetable experiments and generated artifacts that are
not referenced by the production application. It is retained for historical
comparison only and must not be imported or executed by the active services.

## Archived groups

- `experimental-tt/`: standalone Flask/CP-SAT prototype originally stored in
  `timetable/tt/`, including its sample data and generated workbooks.
- `legacy-solver/`: the first command-line timetable implementation originally
  stored in `timetable/archive/`.
- `generated-output/`: generated workbook output originally stored in
  `timetable/output/`.

## Active implementation

The supported timetable service remains under `timetable/src/timetable/`, with
tests under `timetable/tests/`. The React timetable interface remains under
`frontend/src/`.

## Verification basis

Before archiving, repository-wide reference searches found no active source,
configuration, test, or startup command that referenced these three groups.
The active timetable test suite and frontend timetable tests were run after the
move to confirm that no runtime import depended on them.
