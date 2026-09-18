CREATE TABLE IF NOT EXISTS biometric_identity_records (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID REFERENCES departments(id) ON DELETE RESTRICT,
    gallery_name TEXT NOT NULL,
    display_name TEXT NOT NULL,
    enrolled_by_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
    enrolled_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    archived_at TIMESTAMPTZ,
    UNIQUE (organization_id, department_id, gallery_name)
);

CREATE INDEX IF NOT EXISTS biometric_identity_department_idx
    ON biometric_identity_records (organization_id, department_id, enrolled_at DESC)
    WHERE archived_at IS NULL;

