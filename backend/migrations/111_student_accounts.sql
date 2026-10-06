ALTER TABLE people
  ADD COLUMN IF NOT EXISTS user_id TEXT REFERENCES "user"(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS people_one_user_per_organization_idx
  ON people(organization_id, user_id)
  WHERE user_id IS NOT NULL AND archived_at IS NULL;
