-- Explicit planning inputs used by the organization timetable generator.
-- Defaults reproduce the existing UET schedule while allowing each institution,
-- semester, course and resource to be configured independently.

ALTER TABLE academic_semesters DROP CONSTRAINT IF EXISTS academic_semesters_level_check;
ALTER TABLE academic_semesters ADD CONSTRAINT academic_semesters_level_check
  CHECK (academic_level IS NULL OR academic_level BETWEEN 1 AND 14);

ALTER TABLE academic_semesters
  ADD COLUMN IF NOT EXISTS active_weekdays SMALLINT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5]::SMALLINT[];
UPDATE academic_semesters
   SET active_weekdays=(SELECT array_agg(day::smallint ORDER BY day)
                          FROM generate_series(1, active_days) day);
ALTER TABLE academic_semesters DROP CONSTRAINT IF EXISTS academic_semesters_active_weekdays_check;
ALTER TABLE academic_semesters ADD CONSTRAINT academic_semesters_active_weekdays_check CHECK (
  cardinality(active_weekdays) BETWEEN 1 AND 5
  AND active_weekdays <@ ARRAY[1,2,3,4,5]::SMALLINT[]
);

ALTER TABLE courses ADD COLUMN IF NOT EXISTS session_hours NUMERIC(3,1);
ALTER TABLE courses ADD COLUMN IF NOT EXISTS sessions_per_week SMALLINT;
UPDATE courses SET
  session_hours=CASE WHEN delivery_type='lab' THEN 3 WHEN credit_hours=3 THEN 1.5 ELSE credit_hours END,
  sessions_per_week=CASE WHEN delivery_type='lecture' AND credit_hours=3 THEN 2 ELSE 1 END
WHERE session_hours IS NULL OR sessions_per_week IS NULL;
ALTER TABLE courses ALTER COLUMN session_hours SET NOT NULL;
ALTER TABLE courses ALTER COLUMN session_hours SET DEFAULT 1.5;
ALTER TABLE courses ALTER COLUMN sessions_per_week SET NOT NULL;
ALTER TABLE courses ALTER COLUMN sessions_per_week SET DEFAULT 1;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_session_hours_check;
ALTER TABLE courses ADD CONSTRAINT courses_session_hours_check
  CHECK (session_hours BETWEEN 0.5 AND 3 AND session_hours * 2 = trunc(session_hours * 2));
ALTER TABLE courses DROP CONSTRAINT IF EXISTS courses_sessions_per_week_check;
ALTER TABLE courses ADD CONSTRAINT courses_sessions_per_week_check CHECK (sessions_per_week BETWEEN 1 AND 5);

ALTER TABLE teachers ADD COLUMN IF NOT EXISTS scheduling_type TEXT NOT NULL DEFAULT 'primary';
ALTER TABLE teachers DROP CONSTRAINT IF EXISTS teachers_scheduling_type_check;
ALTER TABLE teachers ADD CONSTRAINT teachers_scheduling_type_check
  CHECK (scheduling_type IN ('primary','secondary-capable'));

ALTER TABLE rooms ADD COLUMN IF NOT EXISTS borrowable BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE rooms ADD COLUMN IF NOT EXISTS room_type TEXT NOT NULL DEFAULT 'lecture';
ALTER TABLE rooms DROP CONSTRAINT IF EXISTS rooms_room_type_check;
ALTER TABLE rooms ADD CONSTRAINT rooms_room_type_check CHECK(room_type IN ('lecture','lab'));
UPDATE rooms SET borrowable=TRUE
 WHERE EXISTS (SELECT 1 FROM room_department_grants grant_row
               WHERE grant_row.room_id=rooms.id AND grant_row.revoked_at IS NULL);

ALTER TABLE organization_settings ADD COLUMN IF NOT EXISTS day_start TIME NOT NULL DEFAULT '08:00';
ALTER TABLE organization_settings ADD COLUMN IF NOT EXISTS day_end TIME NOT NULL DEFAULT '17:00';
ALTER TABLE organization_settings ADD COLUMN IF NOT EXISTS break_start TIME NOT NULL DEFAULT '13:00';
ALTER TABLE organization_settings ADD COLUMN IF NOT EXISTS break_duration_minutes SMALLINT NOT NULL DEFAULT 60;
ALTER TABLE organization_settings DROP CONSTRAINT IF EXISTS organization_settings_timetable_day_check;
ALTER TABLE organization_settings ADD CONSTRAINT organization_settings_timetable_day_check CHECK (
  day_start < break_start AND break_start < day_end
  AND break_duration_minutes BETWEEN 30 AND 180
  AND break_start + make_interval(mins => break_duration_minutes) < day_end
);

CREATE TABLE IF NOT EXISTS teacher_course_assignments (
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  semester_id UUID NOT NULL REFERENCES academic_semesters(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('primary','secondary')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ,
  PRIMARY KEY (teacher_id, course_id, semester_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS teacher_course_assignments_one_primary_idx
  ON teacher_course_assignments(course_id,semester_id)
  WHERE role='primary' AND archived_at IS NULL;
CREATE INDEX IF NOT EXISTS teacher_course_assignments_scope_idx
  ON teacher_course_assignments(organization_id,semester_id,course_id)
  WHERE archived_at IS NULL;

INSERT INTO teacher_course_assignments(organization_id,teacher_id,course_id,semester_id,role)
SELECT DISTINCT co.organization_id,co.teacher_id,co.course_id,co.semester_id,
       CASE WHEN t.department_id=co.department_id THEN 'primary' ELSE 'secondary' END
  FROM course_offerings co JOIN teachers t ON t.id=co.teacher_id
 WHERE co.archived_at IS NULL
ON CONFLICT DO NOTHING;

ALTER TABLE department_course_customizations ADD COLUMN IF NOT EXISTS session_hours NUMERIC(3,1);
ALTER TABLE department_course_customizations ADD COLUMN IF NOT EXISTS sessions_per_week SMALLINT;
