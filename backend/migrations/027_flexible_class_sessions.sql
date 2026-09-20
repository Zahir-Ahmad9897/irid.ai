-- A timetable occurrence is a planning default, not the identity of an
-- attendance session. Numbered sessions may therefore share the same planned
-- date/time, while active teaching resources remain exclusive.
ALTER TABLE class_sessions
  DROP CONSTRAINT IF EXISTS class_sessions_timetable_entry_id_scheduled_start_key;

DROP INDEX IF EXISTS class_sessions_timetable_entry_id_scheduled_start_key;

-- Fail with an actionable message instead of an opaque unique-index error if
-- historical data violates the new active-resource invariant. Operators must
-- end/review those sessions rather than having a migration silently choose one.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM class_sessions
     WHERE state = 'active'
     GROUP BY teacher_id HAVING COUNT(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM class_sessions
     WHERE state = 'active'
     GROUP BY actual_room_id HAVING COUNT(*) > 1
  ) OR EXISTS (
    SELECT 1 FROM class_sessions
     WHERE state = 'active' AND camera_id IS NOT NULL
     GROUP BY camera_id HAVING COUNT(*) > 1
  ) THEN
    RAISE EXCEPTION 'Resolve overlapping active class sessions before applying migration 027';
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS class_sessions_one_active_teacher_idx
  ON class_sessions (teacher_id)
  WHERE state = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS class_sessions_one_active_room_idx
  ON class_sessions (actual_room_id)
  WHERE state = 'active';

CREATE UNIQUE INDEX IF NOT EXISTS class_sessions_one_active_camera_idx
  ON class_sessions (camera_id)
  WHERE state = 'active' AND camera_id IS NOT NULL;
