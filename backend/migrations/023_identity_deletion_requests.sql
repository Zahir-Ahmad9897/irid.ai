CREATE TABLE IF NOT EXISTS identity_deletion_requests (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE RESTRICT,
    identity_record_id UUID NOT NULL REFERENCES biometric_identity_records(id) ON DELETE RESTRICT,
    person_id UUID REFERENCES people(id) ON DELETE RESTRICT,
    requested_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    reason TEXT NOT NULL CHECK (char_length(trim(reason)) BETWEEN 5 AND 500),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','failed')),
    reviewed_by_user_id TEXT REFERENCES "user"(id) ON DELETE RESTRICT,
    review_reason TEXT,
    requested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reviewed_at TIMESTAMPTZ,
    UNIQUE (identity_record_id, status)
);

CREATE INDEX IF NOT EXISTS identity_deletion_requests_review_idx
    ON identity_deletion_requests (organization_id, status, requested_at DESC);
