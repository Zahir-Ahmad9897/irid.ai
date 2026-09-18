CREATE TABLE IF NOT EXISTS organization_settings (
    organization_id TEXT PRIMARY KEY REFERENCES organization(id) ON DELETE CASCADE,
    timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS course_offerings_teacher_idx
    ON course_offerings (organization_id, teacher_id) WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS timetable_teacher_lookup_idx
    ON timetable_entries (offering_id, day_of_week, start_time) WHERE archived_at IS NULL;
