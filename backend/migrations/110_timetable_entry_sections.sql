ALTER TABLE timetable_entries
  ADD COLUMN IF NOT EXISTS section_id UUID REFERENCES academic_sections(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS timetable_entries_section_schedule_idx
  ON timetable_entries(section_id, day_of_week, start_time, end_time)
  WHERE archived_at IS NULL AND section_id IS NOT NULL;
