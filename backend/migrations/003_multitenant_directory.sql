CREATE TABLE IF NOT EXISTS departments (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (organization_id, code)
);

CREATE TABLE IF NOT EXISTS department_admin_assignments (
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES member(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (department_id, member_id)
);

CREATE TABLE IF NOT EXISTS people (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID REFERENCES departments(id) ON DELETE RESTRICT,
    person_type TEXT NOT NULL CHECK (person_type IN ('student', 'faculty')),
    registration_number TEXT,
    name TEXT NOT NULL,
    enrollment_status TEXT NOT NULL DEFAULT 'not_enrolled'
        CHECK (enrollment_status IN ('not_enrolled', 'enrolled', 'suspended')),
    custom_values JSONB NOT NULL DEFAULT '{}'::jsonb,
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (person_type <> 'student' OR (department_id IS NOT NULL AND registration_number IS NOT NULL)),
    UNIQUE (organization_id, registration_number)
);

CREATE TABLE IF NOT EXISTS custom_field_definitions (
    id UUID PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
    department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    field_key TEXT NOT NULL CHECK (field_key ~ '^[a-z][a-z0-9_]{0,62}$'),
    label TEXT NOT NULL CHECK (char_length(label) BETWEEN 1 AND 80),
    field_type TEXT NOT NULL CHECK (field_type IN ('text', 'number', 'date', 'boolean', 'email', 'phone', 'choice')),
    required BOOLEAN NOT NULL DEFAULT FALSE,
    searchable BOOLEAN NOT NULL DEFAULT FALSE,
    unique_value BOOLEAN NOT NULL DEFAULT FALSE,
    choices JSONB,
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (department_id, field_key)
);

ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS department_id UUID;
ALTER TABLE system_logs ADD COLUMN IF NOT EXISTS person_id UUID;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS department_id UUID;
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS target_id TEXT;

CREATE INDEX IF NOT EXISTS departments_org_idx ON departments (organization_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS people_scope_idx ON people (organization_id, department_id, person_type) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS custom_fields_department_idx ON custom_field_definitions (department_id) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS system_logs_scope_idx ON system_logs (organization_id, department_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS audit_logs_scope_idx ON audit_logs (organization_id, department_id, timestamp DESC);
