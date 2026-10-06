CREATE TABLE IF NOT EXISTS semester_change_requests (
  id UUID PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization(id) ON DELETE CASCADE,
  department_id UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  semester_id UUID NOT NULL REFERENCES academic_semesters(id) ON DELETE CASCADE,
  requested_by_user_id TEXT NOT NULL,
  proposed_starts_on DATE NOT NULL,
  proposed_ends_on DATE NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by_user_id TEXT,
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT semester_change_dates_valid CHECK (proposed_ends_on >= proposed_starts_on)
);
CREATE INDEX IF NOT EXISTS semester_change_requests_scope_idx ON semester_change_requests(organization_id, department_id, status, created_at DESC);
