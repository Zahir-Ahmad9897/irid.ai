-- Scheduling-only faculty may exist before an account or biometric enrollment.
-- They remain tenant/department scoped and cannot authenticate until provisioned.
ALTER TABLE teachers ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE academic_semesters ADD COLUMN IF NOT EXISTS academic_level SMALLINT;
UPDATE academic_semesters
   SET academic_level = substring(name FROM '^[1-8]')::smallint
 WHERE academic_level IS NULL AND name ~ '^[1-8](st|nd|rd|th)$';
ALTER TABLE academic_semesters DROP CONSTRAINT IF EXISTS academic_semesters_level_check;
ALTER TABLE academic_semesters ADD CONSTRAINT academic_semesters_level_check
  CHECK (academic_level IS NULL OR academic_level BETWEEN 1 AND 8);
CREATE UNIQUE INDEX IF NOT EXISTS academic_semesters_department_level_idx
  ON academic_semesters(department_id, academic_level) WHERE academic_level IS NOT NULL AND archived_at IS NULL;

CREATE TABLE IF NOT EXISTS room_department_grants (
  room_id UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  granted_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (room_id, department_id)
);
CREATE INDEX IF NOT EXISTS room_department_grants_active_idx
  ON room_department_grants(department_id, room_id) WHERE revoked_at IS NULL;
