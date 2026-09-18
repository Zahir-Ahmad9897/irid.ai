CREATE TABLE IF NOT EXISTS announcements (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID REFERENCES departments(id) ON DELETE CASCADE,
    semester_id UUID REFERENCES academic_semesters(id) ON DELETE CASCADE,
    sender_user_id TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
    target_role TEXT NOT NULL,
    message TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS announcements_organization_idx ON announcements(organization_id, created_at DESC);
