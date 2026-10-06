ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS active_semester_id UUID REFERENCES academic_semesters(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS courses_active_semester_idx
  ON courses(organization_id,department_id,active_semester_id)
  WHERE active_semester_id IS NOT NULL AND archived_at IS NULL;

COMMENT ON COLUMN courses.active_semester_id IS
  'Explicit currently active semester for scheduling; NULL means the course is inactive and excluded from teacher assignment and timetable generation.';
