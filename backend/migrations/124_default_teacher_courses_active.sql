-- Existing teacher course enrollments are active by default. This runs once;
-- later choices made through the teacher editor remain authoritative.
CREATE TABLE IF NOT EXISTS teacher_course_qualifications (
  teacher_id UUID NOT NULL REFERENCES teachers(id) ON DELETE CASCADE,
  course_id UUID NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  PRIMARY KEY (teacher_id,course_id)
);

INSERT INTO teacher_course_assignments (
  organization_id,
  teacher_id,
  course_id,
  semester_id,
  role,
  archived_at
)
SELECT teacher.organization_id,
       qualification.teacher_id,
       qualification.course_id,
       course.active_semester_id,
       CASE WHEN teacher.department_id = course.department_id THEN 'primary' ELSE 'secondary' END,
       NULL
FROM teacher_course_qualifications AS qualification
JOIN teachers AS teacher
  ON teacher.id = qualification.teacher_id
 AND teacher.archived_at IS NULL
JOIN courses AS course
  ON course.id = qualification.course_id
 AND course.organization_id = teacher.organization_id
 AND course.archived_at IS NULL
JOIN academic_semesters AS active_semester
  ON active_semester.id = course.active_semester_id
 AND active_semester.organization_id = course.organization_id
 AND active_semester.department_id = course.department_id
 AND active_semester.is_active
 AND active_semester.archived_at IS NULL
ON CONFLICT (teacher_id,course_id,semester_id) DO UPDATE
SET role = EXCLUDED.role,
    archived_at = NULL,
    created_at = NOW();
