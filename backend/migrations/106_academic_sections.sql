CREATE TABLE IF NOT EXISTS academic_sections (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  semester_id UUID NOT NULL REFERENCES academic_semesters(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at TIMESTAMPTZ,
  UNIQUE (semester_id, code)
);
CREATE INDEX IF NOT EXISTS academic_sections_scope_idx ON academic_sections(organization_id, department_id, semester_id) WHERE archived_at IS NULL;
