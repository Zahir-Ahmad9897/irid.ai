-- Preserve existing calendars. Institutions opt in by editing their semester.
ALTER TABLE courses DROP CONSTRAINT courses_sessions_per_week_check,
  ADD CONSTRAINT courses_sessions_per_week_check CHECK (sessions_per_week BETWEEN 1 AND 7);
ALTER TABLE academic_semesters DROP CONSTRAINT academic_semesters_active_days_check,
  DROP CONSTRAINT academic_semesters_active_weekdays_check,
  ADD CONSTRAINT academic_semesters_active_days_check CHECK (active_days BETWEEN 1 AND 7),
  ADD CONSTRAINT academic_semesters_active_weekdays_check CHECK (
    cardinality(active_weekdays) BETWEEN 1 AND 7 AND active_weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[]
  );
