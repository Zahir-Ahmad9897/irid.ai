-- Courses are available for scheduling by default. Match each catalog course to
-- its department's active semester at the same curriculum level. This is a
-- one-time backfill: a later explicit deactivation remains authoritative.
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS semester_id UUID REFERENCES academic_semesters(id) ON DELETE RESTRICT;

UPDATE courses AS course
SET active_semester_id = active_semester.id
FROM academic_semesters AS curriculum_semester,
     academic_semesters AS active_semester
WHERE course.active_semester_id IS NULL
  AND course.archived_at IS NULL
  AND curriculum_semester.id = course.semester_id
  AND active_semester.organization_id = course.organization_id
  AND active_semester.department_id = course.department_id
  AND active_semester.academic_level = curriculum_semester.academic_level
  AND active_semester.is_active
  AND active_semester.archived_at IS NULL;
