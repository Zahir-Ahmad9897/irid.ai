ALTER TABLE courses ADD COLUMN IF NOT EXISTS delivery_type TEXT NOT NULL DEFAULT 'lecture' CHECK (delivery_type IN ('lecture','lab'));

CREATE TABLE IF NOT EXISTS lab_scores (
    offering_id UUID NOT NULL REFERENCES course_offerings(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES people(id) ON DELETE RESTRICT,
    component_code TEXT NOT NULL CHECK (component_code ~ '^task(0[1-9]|1[0-6])$' OR component_code IN ('lab_paper','viva')),
    score NUMERIC(8,4) NOT NULL CHECK (score >= 0),
    max_score NUMERIC(8,4) NOT NULL CHECK (max_score > 0),
    updated_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (offering_id,student_id,component_code),
    CHECK ((component_code LIKE 'task%' AND max_score=1.5625 AND score<=1.5625) OR (component_code='lab_paper' AND max_score=25 AND score<=25) OR (component_code='viva' AND max_score=50 AND score<=50))
);

CREATE TABLE IF NOT EXISTS gradebook_submissions (
    offering_id UUID PRIMARY KEY REFERENCES course_offerings(id) ON DELETE CASCADE,
    first_submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    editable_until TIMESTAMPTZ NOT NULL,
    submitted_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    CHECK (editable_until=first_submitted_at+INTERVAL '24 hours')
);

CREATE TABLE IF NOT EXISTS user_notifications (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    recipient_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    message TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    read_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS user_notifications_unread_idx ON user_notifications(recipient_user_id,created_at DESC) WHERE read_at IS NULL;
