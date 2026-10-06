CREATE TABLE IF NOT EXISTS academic_correction_requests (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    requested_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    kind TEXT NOT NULL CHECK (kind IN ('attendance','mark')),
    target_key TEXT NOT NULL,
    session_id UUID REFERENCES class_sessions(id) ON DELETE RESTRICT,
    offering_id UUID REFERENCES course_offerings(id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    component_code TEXT,
    previous_value JSONB NOT NULL,
    proposed_value JSONB NOT NULL,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) >= 5),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    reviewed_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    review_reason TEXT,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK ((kind='attendance' AND session_id IS NOT NULL AND offering_id IS NULL AND component_code IS NULL)
        OR (kind='mark' AND offering_id IS NOT NULL AND session_id IS NULL AND component_code IS NOT NULL)),
    CHECK ((status='pending' AND reviewed_by_user_id IS NULL AND reviewed_at IS NULL)
        OR (status IN ('approved','rejected') AND reviewed_by_user_id IS NOT NULL AND reviewed_at IS NOT NULL))
);

CREATE UNIQUE INDEX IF NOT EXISTS academic_correction_one_pending_target_idx
    ON academic_correction_requests(organization_id,target_key)
    WHERE status='pending';

CREATE INDEX IF NOT EXISTS academic_correction_admin_queue_idx
    ON academic_correction_requests(organization_id,department_id,status,created_at DESC);

