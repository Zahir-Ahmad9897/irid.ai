DROP INDEX IF EXISTS teacher_course_assignments_one_primary_idx;

CREATE TABLE IF NOT EXISTS course_offering_teachers (
  offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
  teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('lead','co_teacher')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (offering_id,teacher_id)
);

INSERT INTO course_offering_teachers(offering_id,teacher_id,role)
SELECT id,teacher_id,'lead' FROM course_offerings
ON CONFLICT DO NOTHING;

CREATE INDEX IF NOT EXISTS course_offering_teachers_teacher_idx
  ON course_offering_teachers(teacher_id,offering_id);
