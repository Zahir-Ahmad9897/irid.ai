-- Archived semesters should not reserve names for future schedules.
ALTER TABLE academic_semesters
  DROP CONSTRAINT IF EXISTS academic_semesters_department_id_name_key;

CREATE UNIQUE INDEX IF NOT EXISTS academic_semesters_active_department_name_idx
  ON academic_semesters(department_id, name)
  WHERE archived_at IS NULL;
