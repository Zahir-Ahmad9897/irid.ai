ALTER TABLE academic_policy_versions
    ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES departments(id) ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS academic_policy_department_idx
    ON academic_policy_versions (organization_id, department_id, created_at DESC);
