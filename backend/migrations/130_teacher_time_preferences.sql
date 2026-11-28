ALTER TABLE teachers
  ADD COLUMN IF NOT EXISTS preferred_start_time TIME,
  ADD COLUMN IF NOT EXISTS preferred_end_time TIME,
  ADD COLUMN IF NOT EXISTS preference_priority TEXT NOT NULL DEFAULT 'low';

ALTER TABLE teachers DROP CONSTRAINT IF EXISTS teachers_preference_priority_check;
ALTER TABLE teachers ADD CONSTRAINT teachers_preference_priority_check
  CHECK (preference_priority IN ('low', 'medium', 'high', 'maximum'));

ALTER TABLE teachers DROP CONSTRAINT IF EXISTS teachers_preference_window_check;
ALTER TABLE teachers ADD CONSTRAINT teachers_preference_window_check
  CHECK ((preferred_start_time IS NULL AND preferred_end_time IS NULL)
    OR (preferred_start_time IS NOT NULL AND preferred_end_time IS NOT NULL
      AND preferred_start_time < preferred_end_time));
