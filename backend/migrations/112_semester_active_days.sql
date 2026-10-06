-- Each department semester controls how many weekdays are available to the
-- timetable solver. Existing semesters preserve the former Monday-Friday rule.
ALTER TABLE academic_semesters
  ADD COLUMN IF NOT EXISTS active_days SMALLINT NOT NULL DEFAULT 5;

ALTER TABLE academic_semesters
  DROP CONSTRAINT IF EXISTS academic_semesters_active_days_check;

ALTER TABLE academic_semesters
  ADD CONSTRAINT academic_semesters_active_days_check
  CHECK (active_days BETWEEN 1 AND 5);
