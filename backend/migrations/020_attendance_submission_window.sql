ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ;
ALTER TABLE class_sessions ADD COLUMN IF NOT EXISTS teacher_editable_until TIMESTAMPTZ;

ALTER TABLE class_sessions DROP CONSTRAINT IF EXISTS class_sessions_attendance_window_check;
ALTER TABLE class_sessions ADD CONSTRAINT class_sessions_attendance_window_check CHECK (
    (submitted_at IS NULL AND teacher_editable_until IS NULL)
    OR (submitted_at IS NOT NULL AND teacher_editable_until = submitted_at + INTERVAL '48 hours')
);

CREATE INDEX IF NOT EXISTS class_sessions_teacher_edit_window_idx
    ON class_sessions (teacher_id, teacher_editable_until)
    WHERE state = 'finalized' AND teacher_editable_until IS NOT NULL;
