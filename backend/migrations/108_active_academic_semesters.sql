ALTER TABLE academic_semesters
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE academic_semesters
   SET academic_level = substring(name FROM '([1-8])')::smallint
 WHERE academic_level IS NULL
   AND name ~ '[1-8]';

UPDATE academic_semesters
   SET semester_type = CASE WHEN academic_level % 2 = 1 THEN 'fall' ELSE 'spring' END
 WHERE academic_level BETWEEN 1 AND 8;

CREATE INDEX IF NOT EXISTS academic_semesters_active_scope_idx
  ON academic_semesters(organization_id, department_id, academic_level)
  WHERE is_active AND archived_at IS NULL;
