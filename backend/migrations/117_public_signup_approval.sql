ALTER TABLE external_timetable_subscriptions
  DROP CONSTRAINT IF EXISTS external_timetable_subscriptions_status_check;

ALTER TABLE external_timetable_subscriptions
  ADD CONSTRAINT external_timetable_subscriptions_status_check
  CHECK (status IN ('pending', 'active', 'suspended', 'rejected'));

ALTER TABLE organization
  DROP CONSTRAINT IF EXISTS organization_lifecycle_status_check;

ALTER TABLE organization
  ADD CONSTRAINT organization_lifecycle_status_check
  CHECK (lifecycle_status IN ('pending', 'active', 'suspended', 'deletion_requested', 'quarantined', 'rejected'));

CREATE TABLE IF NOT EXISTS public_signup_requests (
  id UUID PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('external_user', 'org_admin')),
  organization_id TEXT UNIQUE REFERENCES organization(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_plan TEXT NOT NULL DEFAULT 'alpha' CHECK (requested_plan IN ('alpha', 'beta', 'gamma', 'sigma')),
  reviewed_by_user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL,
  review_note TEXT,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK ((account_type = 'org_admin') = (organization_id IS NOT NULL)),
  CHECK (review_note IS NULL OR char_length(trim(review_note)) BETWEEN 3 AND 500)
);

CREATE INDEX IF NOT EXISTS public_signup_requests_status_created_idx
  ON public_signup_requests(status, created_at DESC);
