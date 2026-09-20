ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS offering_id UUID;
ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS class_number INTEGER;

UPDATE class_sessions cs
   SET offering_id = te.offering_id
  FROM timetable_entries te
 WHERE cs.timetable_entry_id = te.id
   AND cs.offering_id IS NULL;

WITH numbered AS (
  SELECT id,
         ROW_NUMBER() OVER (
           PARTITION BY offering_id
           ORDER BY scheduled_start, created_at, id
         )::INTEGER AS number
    FROM class_sessions
   WHERE class_number IS NULL
)
UPDATE class_sessions cs
   SET class_number = numbered.number
  FROM numbered
 WHERE cs.id = numbered.id;

ALTER TABLE class_sessions ALTER COLUMN offering_id SET NOT NULL;
ALTER TABLE class_sessions ALTER COLUMN class_number SET NOT NULL;
ALTER TABLE class_sessions
  ADD CONSTRAINT class_sessions_offering_fk
  FOREIGN KEY (offering_id) REFERENCES course_offerings(id) ON DELETE RESTRICT;
ALTER TABLE class_sessions
  ADD CONSTRAINT class_sessions_class_number_positive CHECK (class_number > 0);
CREATE UNIQUE INDEX IF NOT EXISTS class_sessions_offering_class_number_idx
  ON class_sessions (offering_id, class_number);

